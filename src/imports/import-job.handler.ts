import { Injectable } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import * as crypto from 'crypto';
import ExcelJS from 'exceljs';
import * as fs from 'fs';
import { nanoid } from 'nanoid';
import * as os from 'os';
import * as path from 'path';
import * as readline from 'readline';
import { Readable } from 'stream';
import { ClockService } from '../common/clock/clock.service';
import {
  BloodGroup,
  DuplicatePolicy,
  GuardianRelationship,
  HolderType,
  ImportRowStatus,
  ImportStage,
  ImportType,
  Job,
  JobType,
  LevelChangeSource,
  MaritalStatus,
  Prisma,
  RecordStatus,
  Sex,
  StaffType,
} from '../generated/prisma/client';
import { JobChunkContext, JobChunkResult, JobHandler } from '../jobs/job-handler.interface';
import { PrismaService } from '../prisma/prisma.service';
import {
  RECORDS_APPROVED_BATCH_EVENT,
  RecordApprovedEventPayload,
} from '../records/admin-records.service';
import { computeExtraYears } from '../records/level.util';
import { StorageService } from '../storage/storage.service';
import { extractCellPrimitive } from './cleaning.util';
import {
  CleanedRowOutcome,
  ImportReferenceCatalog,
  ImportRowCleanerService,
} from './import-row-cleaner.service';
import { mapHeaderToCanonicalField } from './import-schema.util';
import { openXlsxWorkbookStream } from './xlsx-stream.util';

const PARSE_CHUNK_SIZE = 250;
const COMMIT_BATCH_SIZE = 100;
const REPORT_CHUNK_SIZE = 250;

interface ParseJobPayload {
  action?: 'PARSE' | 'COMMIT';
  importJobId: string;
  skipErrors?: boolean;
}

interface ParsedSourceRow {
  sheet: string;
  rowNumber: number;
  raw: Record<string, unknown>;
}

function parseCsvLine(line: string): string[] {
  const cells: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"' && line[i + 1] === '"') {
        cur += '"';
        i += 1;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cur += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      cells.push(cur);
      cur = '';
    } else {
      cur += ch;
    }
  }
  cells.push(cur);
  return cells;
}

function toIsoDateOrNull(val: unknown): Date | null {
  if (typeof val !== 'string' || !val) return null;
  return new Date(`${val}T00:00:00.000Z`);
}

function isRowNonEmpty(values: unknown[]): boolean {
  return values.some((v) => {
    const prim = extractCellPrimitive(v);
    if (prim === null) return false;
    return String(prim).trim() !== '';
  });
}

@Injectable()
export class ImportJobHandler implements JobHandler {
  readonly type = JobType.IMPORT;

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly cleaner: ImportRowCleanerService,
    private readonly clock: ClockService,
    private readonly eventEmitter: EventEmitter2,
  ) {}

  async processChunk(job: Job, context: JobChunkContext): Promise<JobChunkResult> {
    const payload = (job.payload ?? {}) as unknown as ParseJobPayload;
    if (payload.action === 'COMMIT') {
      return this.processCommitChunk(job, payload, context);
    }
    return this.processParseChunk(job, payload, context);
  }

  private async processParseChunk(
    job: Job,
    payload: ParseJobPayload,
    _context: JobChunkContext,
  ): Promise<JobChunkResult> {
    const importJob = await this.prisma.importJob.findUnique({
      where: { id: payload.importJobId },
    });
    if (!importJob) {
      throw new Error(`ImportJob ${payload.importJobId} not found`);
    }

    const startOffset = job.cursor ? Number.parseInt(job.cursor, 10) || 0 : 0;
    const catalog = await this.cleaner.loadCatalog();
    const todayIso = this.clock.todayLagosIso();

    const { rows, reachedEof, lastGlobalSeq, duplicateSheetSkippedKeys } =
      await this.readChunkFromSource({
        fileKey: importJob.fileKey,
        importType: importJob.type,
        startOffset,
        limit: PARSE_CHUNK_SIZE,
      });

    if (rows.length > 0) {
      await this.persistParsedBatch({
        importJobId: importJob.id,
        importType: importJob.type,
        rows,
        catalog,
        todayIso,
        priorSheetKeys: duplicateSheetSkippedKeys,
      });
    }

    if (!reachedEof) {
      const totalPersisted = await this.syncImportJobCounts(importJob.id, ImportStage.PARSING);
      return {
        done: false,
        cursor: String(lastGlobalSeq),
        processedCount: totalPersisted,
        totalCount: Math.max(totalPersisted, lastGlobalSeq),
      };
    }

    const totalPersisted = await this.syncImportJobCounts(importJob.id, ImportStage.PREVIEW_READY);
    return {
      done: true,
      cursor: String(lastGlobalSeq),
      processedCount: totalPersisted,
      totalCount: totalPersisted,
    };
  }

  private async readChunkFromSource(params: {
    fileKey: string;
    importType: ImportType;
    startOffset: number;
    limit: number;
  }): Promise<{
    rows: ParsedSourceRow[];
    reachedEof: boolean;
    lastGlobalSeq: number;
    duplicateSheetSkippedKeys: Set<string>;
  }> {
    const isCsv = params.fileKey.toLowerCase().endsWith('.csv');
    const stream = await this.storage.getObjectStream(params.fileKey);
    if (isCsv) {
      return this.readCsvChunk(stream, params.startOffset, params.limit);
    }
    return this.readXlsxChunk(stream, params.importType, params.startOffset, params.limit);
  }

  private async readCsvChunk(
    stream: Readable,
    startOffset: number,
    limit: number,
  ): Promise<{
    rows: ParsedSourceRow[];
    reachedEof: boolean;
    lastGlobalSeq: number;
    duplicateSheetSkippedKeys: Set<string>;
  }> {
    const rl = readline.createInterface({ input: stream, crlfDelay: Infinity });
    stream.on('error', () => undefined);

    let headerMap: string[] | null = null;
    let sourceRowNumber = 0;
    let seq = 0;
    const collected: ParsedSourceRow[] = [];
    let reachedEof = true;

    try {
      for await (const line of rl) {
        sourceRowNumber += 1;
        if (!line.trim()) continue;
        const cells = parseCsvLine(line);
        if (!headerMap) {
          headerMap = cells.map((c) => mapHeaderToCanonicalField(c));
          continue;
        }
        if (!isRowNonEmpty(cells)) continue;

        const raw: Record<string, unknown> = {};
        for (let i = 0; i < headerMap.length; i += 1) {
          const field = headerMap[i];
          if (field) raw[field] = cells[i] ?? null;
        }

        seq += 1;
        if (seq <= startOffset) continue;

        collected.push({ sheet: 'CSV', rowNumber: sourceRowNumber, raw });
        if (collected.length >= limit) {
          reachedEof = false;
          break;
        }
      }
    } finally {
      rl.close();
      if (!stream.destroyed) stream.destroy();
    }

    return {
      rows: collected,
      reachedEof,
      lastGlobalSeq: seq,
      duplicateSheetSkippedKeys: new Set<string>(),
    };
  }

  private async readXlsxChunk(
    stream: Readable,
    importType: ImportType,
    startOffset: number,
    limit: number,
  ): Promise<{
    rows: ParsedSourceRow[];
    reachedEof: boolean;
    lastGlobalSeq: number;
    duplicateSheetSkippedKeys: Set<string>;
  }> {
    stream.on('error', () => undefined);
    const workbook = await openXlsxWorkbookStream(stream);

    const idField = importType === ImportType.STUDENTS ? 'matricNumber' : 'computerNumber';
    const priorSheetKeys = new Set<string>();
    const currentSheetKeys = new Set<string>();
    const collected: ParsedSourceRow[] = [];
    let seq = 0;
    let reachedEof = true;
    let stoppedEarly = false;

    try {
      for (const sheet of workbook.sheets) {
        const sheetName = sheet.name;
        const lowerName = sheetName.toLowerCase();
        if (lowerName === 'instructions' || lowerName === 'lists') {
          continue;
        }

        let headerMap: string[] | null = null;
        let skipSheetAsMetadata = false;
        currentSheetKeys.clear();

        const rowStream = await workbook.streamSheetRows(sheet);
        for await (const row of rowStream) {
          if (skipSheetAsMetadata) break;
          const values = Array.isArray(row.values) ? row.values.slice(1) : [];
          if (!isRowNonEmpty(values)) continue;

          if (!headerMap) {
            headerMap = values.map((cell) => {
              const prim = extractCellPrimitive(cell);
              return prim === null ? '' : mapHeaderToCanonicalField(String(prim));
            });
            const normalizedSet = new Set(headerMap.filter(Boolean));
            const isInstructionsSheet =
              normalizedSet.has('column') &&
              normalizedSet.has('required') &&
              normalizedSet.has('notes');
            const isListsSheet =
              normalizedSet.has('maritalStatus') &&
              normalizedSet.has('guardianRelationship') &&
              normalizedSet.has('campuses');
            if (isInstructionsSheet || isListsSheet) {
              skipSheetAsMetadata = true;
            }
            continue;
          }

          const raw: Record<string, unknown> = {};
          for (let i = 0; i < headerMap.length; i += 1) {
            const field = headerMap[i];
            if (field) {
              const val = extractCellPrimitive(values[i]);
              raw[field] = val instanceof Date ? val.toISOString().slice(0, 10) : val;
            }
          }

          const rawIdVal = raw[idField];
          const idKey =
            typeof rawIdVal === 'string' || typeof rawIdVal === 'number'
              ? String(rawIdVal).trim().replace(/\.+$/g, '').toUpperCase()
              : '';

          // Ignore rows duplicating IDs already parsed on an earlier sheet (e.g. duplicate TECHNOOGIST sheet)
          if (idKey && priorSheetKeys.has(idKey)) {
            continue;
          }
          if (idKey) {
            currentSheetKeys.add(idKey);
          }

          seq += 1;
          if (seq <= startOffset) {
            continue;
          }

          collected.push({ sheet: sheetName, rowNumber: row.number, raw });
          if (collected.length >= limit) {
            reachedEof = false;
            stoppedEarly = true;
            break;
          }
        }

        for (const k of currentSheetKeys) {
          priorSheetKeys.add(k);
        }

        if (stoppedEarly) break;
      }
    } finally {
      await workbook.close();
      if (!stream.destroyed) stream.destroy();
    }

    return {
      rows: collected,
      reachedEof,
      lastGlobalSeq: seq,
      duplicateSheetSkippedKeys: priorSheetKeys,
    };
  }

  private async persistParsedBatch(params: {
    importJobId: string;
    importType: ImportType;
    rows: ParsedSourceRow[];
    catalog: ImportReferenceCatalog;
    todayIso: string;
    priorSheetKeys: Set<string>;
  }): Promise<void> {
    // Check only coordinates overlapping this chunk for idempotent crash/retry resume
    const chunkRowNumbers = Array.from(new Set(params.rows.map((r) => r.rowNumber)));
    const existingRows = await this.prisma.importRow.findMany({
      where: {
        importJobId: params.importJobId,
        rowNumber: { in: chunkRowNumbers },
      },
      select: { sheet: true, rowNumber: true },
    });
    const existingCoordSet = new Set(existingRows.map((r) => `${r.sheet}:${r.rowNumber}`));
    const seenInBatch = new Map<string, Set<string>>();

    const toCreate: Prisma.ImportRowCreateManyInput[] = [];
    for (const row of params.rows) {
      const coord = `${row.sheet}:${row.rowNumber}`;
      if (existingCoordSet.has(coord)) continue;

      const cleaned: CleanedRowOutcome =
        params.importType === ImportType.STUDENTS
          ? this.cleaner.cleanStudentRow(row.raw, params.catalog)
          : this.cleaner.cleanStaffRow(row.raw, params.catalog, params.todayIso);

      if (cleaned.dedupeKey && cleaned.status !== ImportRowStatus.ERROR) {
        const sheetSeen = seenInBatch.get(row.sheet) ?? new Set<string>();
        if (sheetSeen.has(cleaned.dedupeKey)) {
          cleaned.messages.push(
            `Duplicate ID "${cleaned.dedupeKey}" on sheet "${row.sheet}" (duplicatePolicy applies on commit)`,
          );
          if (cleaned.status === ImportRowStatus.READY) {
            cleaned.status = ImportRowStatus.WARNING;
          }
        } else {
          sheetSeen.add(cleaned.dedupeKey);
          seenInBatch.set(row.sheet, sheetSeen);
        }
      }

      toCreate.push({
        importJobId: params.importJobId,
        sheet: row.sheet,
        rowNumber: row.rowNumber,
        raw: row.raw as Prisma.InputJsonObject,
        normalized: cleaned.normalized
          ? (cleaned.normalized as Prisma.InputJsonObject)
          : Prisma.JsonNull,
        status: cleaned.status,
        messages: cleaned.messages,
      });
    }

    if (toCreate.length > 0) {
      await this.prisma.importRow.createMany({ data: toCreate });
    }
  }

  private async syncImportJobCounts(
    importJobId: string,
    stage: ImportStage,
    extra?: { reportFileKey?: string | null },
  ): Promise<number> {
    const grouped = await this.prisma.importRow.groupBy({
      by: ['status'],
      where: { importJobId },
      _count: { _all: true },
    });

    const countMap = new Map<ImportRowStatus, number>();
    let total = 0;
    for (const g of grouped) {
      countMap.set(g.status, g._count._all);
      total += g._count._all;
    }

    await this.prisma.importJob.update({
      where: { id: importJobId },
      data: {
        stage,
        totalRows: total,
        readyCount: countMap.get(ImportRowStatus.READY) ?? 0,
        warningCount: countMap.get(ImportRowStatus.WARNING) ?? 0,
        errorCount: countMap.get(ImportRowStatus.ERROR) ?? 0,
        createdCount: countMap.get(ImportRowStatus.CREATED) ?? 0,
        updatedCount: countMap.get(ImportRowStatus.UPDATED) ?? 0,
        skippedCount: countMap.get(ImportRowStatus.SKIPPED) ?? 0,
        ...(extra?.reportFileKey !== undefined ? { reportFileKey: extra.reportFileKey } : {}),
      },
    });

    return total;
  }

  private async processCommitChunk(
    job: Job,
    payload: ParseJobPayload,
    _context: JobChunkContext,
  ): Promise<JobChunkResult> {
    const importJob = await this.prisma.importJob.findUnique({
      where: { id: payload.importJobId },
    });
    if (!importJob) {
      throw new Error(`ImportJob ${payload.importJobId} not found`);
    }

    const batch = await this.prisma.importRow.findMany({
      where: {
        importJobId: importJob.id,
        status: { in: [ImportRowStatus.READY, ImportRowStatus.WARNING] },
      },
      orderBy: [{ rowNumber: 'asc' }, { id: 'asc' }],
      take: COMMIT_BATCH_SIZE,
      select: {
        id: true,
        normalized: true,
        messages: true,
      },
    });

    if (batch.length > 0) {
      const approvedEvents = await this.commitBatchTransaction({
        importJobId: importJob.id,
        importType: importJob.type,
        duplicatePolicy: importJob.duplicatePolicy,
        adminId: job.createdById ?? importJob.createdById,
        rows: batch,
      });

      if (approvedEvents.length > 0) {
        await this.eventEmitter.emitAsync(RECORDS_APPROVED_BATCH_EVENT, {
          holderType: approvedEvents[0].holderType,
          recordIds: approvedEvents.map((e) => e.recordId),
          approvedById: approvedEvents[0].approvedById,
        });
      }
    }

    const remaining = await this.prisma.importRow.count({
      where: {
        importJobId: importJob.id,
        status: { in: [ImportRowStatus.READY, ImportRowStatus.WARNING] },
      },
    });

    if (remaining > 0) {
      const processedSoFar = await this.prisma.importRow.count({
        where: {
          importJobId: importJob.id,
          status: {
            in: [ImportRowStatus.CREATED, ImportRowStatus.UPDATED, ImportRowStatus.SKIPPED],
          },
        },
      });
      await this.syncImportJobCounts(importJob.id, ImportStage.COMMITTING);
      return {
        done: false,
        cursor: batch[batch.length - 1]?.id ?? null,
        processedCount: processedSoFar,
        totalCount: importJob.readyCount + importJob.warningCount || importJob.totalRows,
      };
    }

    // All committable rows processed -> generate result XLSX report
    const reportKey = await this.generateCommitReport(importJob.id);
    const totalRows = await this.syncImportJobCounts(importJob.id, ImportStage.DONE, {
      reportFileKey: reportKey,
    });

    return {
      done: true,
      resultFileKey: reportKey,
      processedCount: totalRows,
      totalCount: totalRows,
    };
  }

  private async commitBatchTransaction(params: {
    importJobId: string;
    importType: ImportType;
    duplicatePolicy: DuplicatePolicy;
    adminId: string;
    rows: Array<{
      id: string;
      normalized: Prisma.JsonValue;
      messages: Prisma.JsonValue;
    }>;
  }): Promise<RecordApprovedEventPayload[]> {
    const now = this.clock.now();
    const currentSession = await this.prisma.academicSession.findFirst({
      where: { isCurrent: true },
    });
    const entryRules = await this.prisma.programmeEntryRule.findMany();
    const ruleMap = new Map(entryRules.map((r) => [`${r.programmeId}:${r.entryModeId}`, r]));
    const sessions = await this.prisma.academicSession.findMany();
    const sessionYearMap = new Map(sessions.map((s) => [s.id, s.startYear]));

    return this.prisma.$transaction(
      async (tx) => {
        const eventsToEmit: RecordApprovedEventPayload[] = [];

        if (params.importType === ImportType.STUDENTS) {
          const matrics = Array.from(
            new Set(
              params.rows
                .map((r) => (r.normalized as Record<string, unknown> | null)?.matricNumber)
                .filter((m): m is string => typeof m === 'string' && m.length > 0),
            ),
          );
          const jambs = Array.from(
            new Set(
              params.rows
                .map((r) => (r.normalized as Record<string, unknown> | null)?.jambRegNo)
                .filter((j): j is string => typeof j === 'string' && j.length > 0),
            ),
          );

          const [existingStudents, existingJambs] = await Promise.all([
            matrics.length > 0
              ? tx.student.findMany({ where: { matricNumber: { in: matrics } } })
              : [],
            jambs.length > 0
              ? tx.student.findMany({
                  where: { jambRegNo: { in: jambs } },
                  select: { id: true, jambRegNo: true },
                })
              : [],
          ]);

          const existingByMatric = new Map(
            existingStudents.filter((s) => s.matricNumber).map((s) => [s.matricNumber!, s]),
          );
          const usedJambSet = new Set(existingJambs.map((s) => s.jambRegNo!).filter(Boolean));
          const createdMatricsInBatch = new Map<string, string>();

          const newStudentInputs: Prisma.StudentCreateManyInput[] = [];
          const newGuardianInputs: Prisma.GuardianCreateManyInput[] = [];
          const newHistoryInputs: Prisma.LevelHistoryCreateManyInput[] = [];
          const rowUpdates: Array<{
            id: string;
            status: ImportRowStatus;
            targetRecordId?: string;
            messages?: string[];
          }> = [];

          for (const row of params.rows) {
            const norm = (row.normalized ?? {}) as Record<string, unknown>;
            const existingMessages = Array.isArray(row.messages)
              ? row.messages.map((m) => (typeof m === 'string' ? m : JSON.stringify(m)))
              : [];

            const matricNumber = typeof norm.matricNumber === 'string' ? norm.matricNumber : '';
            const existing = existingByMatric.get(matricNumber);
            const batchCreatedId = createdMatricsInBatch.get(matricNumber);

            if (!existing && !batchCreatedId) {
              const jambRegNo =
                typeof norm.jambRegNo === 'string' && norm.jambRegNo ? norm.jambRegNo : null;
              if (jambRegNo && usedJambSet.has(jambRegNo)) {
                rowUpdates.push({
                  id: row.id,
                  status: ImportRowStatus.ERROR,
                  messages: [...existingMessages, `jambRegNo "${jambRegNo}" already exists`],
                });
                continue;
              }
              if (jambRegNo) usedJambSet.add(jambRegNo);

              const studentId = crypto.randomUUID();
              const level = typeof norm.level === 'number' ? norm.level : 100;
              createdMatricsInBatch.set(matricNumber, studentId);

              newStudentInputs.push({
                id: studentId,
                matricNumber,
                jambRegNo,
                firstName: (norm.firstName as string) ?? null,
                middleName: (norm.middleName as string | null) ?? null,
                lastName: (norm.lastName as string) ?? null,
                phone: (norm.phone as string | null) ?? null,
                email: (norm.email as string | null) ?? null,
                address: (norm.address as string | null) ?? null,
                sex: (norm.sex as Sex | null) ?? null,
                maritalStatus: (norm.maritalStatus as MaritalStatus | null) ?? null,
                bloodGroup: (norm.bloodGroup as BloodGroup | null) ?? null,
                campusId: (norm.campusId as string | null) ?? null,
                programmeId: (norm.programmeId as string | null) ?? null,
                entryModeId: (norm.entryModeId as string | null) ?? null,
                entrySessionId: (norm.entrySessionId as string | null) ?? null,
                level,
                extraYears: typeof norm.extraYears === 'number' ? norm.extraYears : 0,
                deferredYears: typeof norm.deferredYears === 'number' ? norm.deferredYears : 0,
                stateId: (norm.stateId as string | null) ?? null,
                lgaId: (norm.lgaId as string | null) ?? null,
                status: RecordStatus.APPROVED,
                approvedAt: now,
                approvedById: params.adminId,
                importSource: true,
              });

              const guardians = Array.isArray(norm.guardians)
                ? (norm.guardians as Array<{
                    title?: string | null;
                    name: string;
                    phone: string;
                    address: string;
                    relationship: GuardianRelationship;
                  }>)
                : [];
              for (const g of guardians) {
                newGuardianInputs.push({
                  studentId,
                  title: g.title ?? null,
                  name: g.name,
                  phone: g.phone,
                  address: g.address,
                  relationship: g.relationship,
                });
              }

              newHistoryInputs.push({
                studentId,
                fromLevel: level,
                toLevel: level,
                sessionId: currentSession?.id ?? null,
                source: LevelChangeSource.IMPORT,
                reason: 'Imported student record',
                changedById: params.adminId,
                changedAt: now,
              });

              rowUpdates.push({
                id: row.id,
                status: ImportRowStatus.CREATED,
                targetRecordId: studentId,
              });
              eventsToEmit.push({
                holderType: HolderType.STUDENT,
                recordId: studentId,
                approvedById: params.adminId,
              });
            } else if (params.duplicatePolicy === DuplicatePolicy.SKIP) {
              rowUpdates.push({
                id: row.id,
                status: ImportRowStatus.SKIPPED,
                targetRecordId: existing?.id ?? batchCreatedId,
                messages: [...existingMessages, 'Existing student skipped (SKIP policy)'],
              });
            } else if (existing) {
              const updateData: Prisma.StudentUncheckedUpdateInput = {};
              const nonEmptyFields: Array<[string, keyof Prisma.StudentUncheckedUpdateInput]> = [
                ['jambRegNo', 'jambRegNo'],
                ['firstName', 'firstName'],
                ['middleName', 'middleName'],
                ['lastName', 'lastName'],
                ['phone', 'phone'],
                ['email', 'email'],
                ['address', 'address'],
                ['sex', 'sex'],
                ['maritalStatus', 'maritalStatus'],
                ['bloodGroup', 'bloodGroup'],
                ['campusId', 'campusId'],
                ['programmeId', 'programmeId'],
                ['entryModeId', 'entryModeId'],
                ['entrySessionId', 'entrySessionId'],
                ['stateId', 'stateId'],
                ['lgaId', 'lgaId'],
              ];
              for (const [src, dest] of nonEmptyFields) {
                const v = norm[src];
                if (v !== null && v !== undefined && v !== '') {
                  (updateData as Record<string, unknown>)[dest] = v;
                }
              }

              if (typeof norm.level === 'number') {
                updateData.level = norm.level;
              }

              const effProg =
                (updateData.programmeId as string | undefined) ?? existing.programmeId;
              const effEm = (updateData.entryModeId as string | undefined) ?? existing.entryModeId;
              const effSess =
                (updateData.entrySessionId as string | undefined) ?? existing.entrySessionId;
              const rule = effProg && effEm ? ruleMap.get(`${effProg}:${effEm}`) : undefined;
              const entryStartYear = effSess ? sessionYearMap.get(effSess) : undefined;
              if (rule && entryStartYear && currentSession) {
                updateData.extraYears = computeExtraYears({
                  currentSessionStartYear: currentSession.startYear,
                  entrySessionStartYear: entryStartYear,
                  durationYears: rule.durationYears,
                  deferredYears: existing.deferredYears,
                });
              }

              await tx.student.update({ where: { id: existing.id }, data: updateData });

              if (typeof norm.level === 'number' && norm.level !== existing.level) {
                newHistoryInputs.push({
                  studentId: existing.id,
                  fromLevel: existing.level ?? norm.level,
                  toLevel: norm.level,
                  sessionId: currentSession?.id ?? null,
                  source: LevelChangeSource.IMPORT,
                  reason: 'Updated via bulk import',
                  changedById: params.adminId,
                  changedAt: now,
                });
              }

              rowUpdates.push({
                id: row.id,
                status: ImportRowStatus.UPDATED,
                targetRecordId: existing.id,
              });
            }
          }

          if (newStudentInputs.length > 0) {
            await tx.student.createMany({ data: newStudentInputs });
          }
          if (newGuardianInputs.length > 0) {
            await tx.guardian.createMany({ data: newGuardianInputs });
          }
          if (newHistoryInputs.length > 0) {
            await tx.levelHistory.createMany({ data: newHistoryInputs });
          }
          for (const ru of rowUpdates) {
            await tx.importRow.update({
              where: { id: ru.id },
              data: {
                status: ru.status,
                ...(ru.targetRecordId ? { targetRecordId: ru.targetRecordId } : {}),
                ...(ru.messages ? { messages: ru.messages } : {}),
              },
            });
          }

          return eventsToEmit;
        }

        for (const row of params.rows) {
          const norm = (row.normalized ?? {}) as Record<string, unknown>;
          const existingMessages = Array.isArray(row.messages)
            ? row.messages.map((m) => (typeof m === 'string' ? m : JSON.stringify(m)))
            : [];

          if (params.importType === ImportType.STAFF) {
            // STAFF
            const computerNumber =
              typeof norm.computerNumber === 'string' ? norm.computerNumber : '';
            const existing = await tx.staff.findUnique({ where: { computerNumber } });
            const qualificationsRaw = Array.isArray(norm.qualificationsRaw)
              ? (norm.qualificationsRaw as string[])
              : [];

            if (!existing) {
              const staff = await tx.staff.create({
                data: {
                  computerNumber,
                  firstName: (norm.firstName as string) ?? null,
                  otherNames: (norm.otherNames as string | null) ?? null,
                  surname: (norm.surname as string) ?? null,
                  phone: (norm.phone as string | null) ?? null,
                  email: (norm.email as string | null) ?? null,
                  sex: (norm.sex as Sex | null) ?? null,
                  bloodGroup: (norm.bloodGroup as BloodGroup | null) ?? null,
                  dateOfBirth: toIsoDateOrNull(norm.dateOfBirth),
                  staffType: (norm.staffType as StaffType | null) ?? null,
                  categoryId: (norm.categoryId as string | null) ?? null,
                  campusId: (norm.campusId as string | null) ?? null,
                  orgUnitId: (norm.orgUnitId as string | null) ?? null,
                  rankId: (norm.rankId as string | null) ?? null,
                  salaryStructure: (norm.salaryStructure as string | null) ?? null,
                  gradeLevel: (norm.gradeLevel as string | null) ?? null,
                  firstAppointmentDate: toIsoDateOrNull(norm.firstAppointmentDate),
                  confirmationDate: toIsoDateOrNull(norm.confirmationDate),
                  presentRankDate: toIsoDateOrNull(norm.presentRankDate),
                  areaOfSpecialization: (norm.areaOfSpecialization as string | null) ?? null,
                  stateId: (norm.stateId as string | null) ?? null,
                  lgaId: (norm.lgaId as string | null) ?? null,
                  status: RecordStatus.APPROVED,
                  approvedAt: now,
                  approvedById: params.adminId,
                  importSource: true,
                },
              });

              if (qualificationsRaw.length > 0) {
                await tx.staffQualification.createMany({
                  data: qualificationsRaw.map((rawText) => ({
                    staffId: staff.id,
                    rawText,
                  })),
                });
              }

              await tx.importRow.update({
                where: { id: row.id },
                data: { status: ImportRowStatus.CREATED, targetRecordId: staff.id },
              });

              eventsToEmit.push({
                holderType: HolderType.STAFF,
                recordId: staff.id,
                approvedById: params.adminId,
              });
            } else if (params.duplicatePolicy === DuplicatePolicy.SKIP) {
              await tx.importRow.update({
                where: { id: row.id },
                data: {
                  status: ImportRowStatus.SKIPPED,
                  targetRecordId: existing.id,
                  messages: [...existingMessages, 'Existing staff skipped (SKIP policy)'],
                },
              });
            } else {
              const updateData: Prisma.StaffUncheckedUpdateInput = {};
              const nonEmptyFields: Array<[string, keyof Prisma.StaffUncheckedUpdateInput]> = [
                ['firstName', 'firstName'],
                ['otherNames', 'otherNames'],
                ['surname', 'surname'],
                ['phone', 'phone'],
                ['email', 'email'],
                ['sex', 'sex'],
                ['bloodGroup', 'bloodGroup'],
                ['staffType', 'staffType'],
                ['categoryId', 'categoryId'],
                ['campusId', 'campusId'],
                ['orgUnitId', 'orgUnitId'],
                ['rankId', 'rankId'],
                ['salaryStructure', 'salaryStructure'],
                ['gradeLevel', 'gradeLevel'],
                ['areaOfSpecialization', 'areaOfSpecialization'],
                ['stateId', 'stateId'],
                ['lgaId', 'lgaId'],
              ];
              for (const [src, dest] of nonEmptyFields) {
                const v = norm[src];
                if (v !== null && v !== undefined && v !== '') {
                  (updateData as Record<string, unknown>)[dest] = v;
                }
              }

              const dob = toIsoDateOrNull(norm.dateOfBirth);
              if (dob) updateData.dateOfBirth = dob;
              const fa = toIsoDateOrNull(norm.firstAppointmentDate);
              if (fa) updateData.firstAppointmentDate = fa;
              const conf = toIsoDateOrNull(norm.confirmationDate);
              if (conf) updateData.confirmationDate = conf;
              const pr = toIsoDateOrNull(norm.presentRankDate);
              if (pr) updateData.presentRankDate = pr;

              await tx.staff.update({ where: { id: existing.id }, data: updateData });

              if (qualificationsRaw.length > 0) {
                await tx.staffQualification.deleteMany({ where: { staffId: existing.id } });
                await tx.staffQualification.createMany({
                  data: qualificationsRaw.map((rawText) => ({
                    staffId: existing.id,
                    rawText,
                  })),
                });
              }

              await tx.importRow.update({
                where: { id: row.id },
                data: { status: ImportRowStatus.UPDATED, targetRecordId: existing.id },
              });
            }
          }
        }

        return eventsToEmit;
      },
      { maxWait: 10000, timeout: 30000 },
    );
  }

  private async generateCommitReport(importJobId: string): Promise<string> {
    const tmpFile = path.join(
      os.tmpdir(),
      `unicross-import-report-${importJobId}-${nanoid(6)}.xlsx`,
    );
    const reportKey = `imports/reports/${importJobId}.xlsx`;

    try {
      const workbook = new ExcelJS.stream.xlsx.WorkbookWriter({
        filename: tmpFile,
        useSharedStrings: false,
      });

      const sheet = workbook.addWorksheet('Import Report');
      sheet.columns = [
        { header: 'Sheet', key: 'sheet', width: 20 },
        { header: 'Row Number', key: 'rowNumber', width: 14 },
        { header: 'Status', key: 'status', width: 14 },
        { header: 'Target Record ID', key: 'targetRecordId', width: 38 },
        { header: 'Messages', key: 'messages', width: 60 },
      ];

      let cursorId: string | undefined;
      while (true) {
        const chunk = await this.prisma.importRow.findMany({
          where: { importJobId },
          orderBy: { id: 'asc' },
          take: REPORT_CHUNK_SIZE,
          ...(cursorId ? { cursor: { id: cursorId }, skip: 1 } : {}),
          select: {
            id: true,
            sheet: true,
            rowNumber: true,
            status: true,
            targetRecordId: true,
            messages: true,
          },
        });
        if (chunk.length === 0) break;

        for (const r of chunk) {
          const msgList = Array.isArray(r.messages)
            ? r.messages.map((m) => (typeof m === 'string' ? m : JSON.stringify(m)))
            : [];
          sheet
            .addRow({
              sheet: r.sheet,
              rowNumber: r.rowNumber,
              status: r.status,
              targetRecordId: r.targetRecordId ?? '',
              messages: msgList.join(' | '),
            })
            .commit();
        }
        cursorId = chunk[chunk.length - 1].id;
        if (chunk.length < REPORT_CHUNK_SIZE) break;
      }

      sheet.commit();
      await workbook.commit();

      const stream = fs.createReadStream(tmpFile);
      await this.storage.putObject(
        reportKey,
        stream,
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      );
      return reportKey;
    } finally {
      await fs.promises.unlink(tmpFile).catch(() => undefined);
    }
  }
}
