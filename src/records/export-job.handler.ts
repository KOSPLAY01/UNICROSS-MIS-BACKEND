import { Injectable } from '@nestjs/common';
import ExcelJS from 'exceljs';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as readline from 'readline';
import { Job, JobType } from '../generated/prisma/client';
import { JobChunkContext, JobChunkResult, JobHandler } from '../jobs/job-handler.interface';
import { PrismaService } from '../prisma/prisma.service';
import { SettingsService } from '../settings/settings.service';
import { StorageService } from '../storage/storage.service';
import { fromBloodGroupEnum } from './blood-group.util';
import { StaffListQueryDto, StudentListQueryDto } from './dto/records-actions.dto';
import { buildStaffWhere, buildStudentWhere } from './export-filters.util';

const EXPORT_CHUNK_SIZE = 250;

interface ExportJobPayload {
  target: 'STUDENTS' | 'STAFF';
  filters?: Partial<StudentListQueryDto> & Partial<StaffListQueryDto>;
  partKeys?: string[];
}

@Injectable()
export class ExportJobHandler implements JobHandler {
  readonly type = JobType.EXPORT;

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly settingsService: SettingsService,
  ) {}

  async processChunk(job: Job, _context: JobChunkContext): Promise<JobChunkResult> {
    const payload = (job.payload as unknown as ExportJobPayload) ?? { target: 'STUDENTS' };
    const partKeys = [...(payload.partKeys ?? [])];
    const filters = payload.filters ?? {};

    if (payload.target === 'STAFF') {
      const where = buildStaffWhere(filters);
      const totalCount =
        job.totalCount > 0 ? job.totalCount : await this.prisma.staff.count({ where });

      const rows = await this.prisma.staff.findMany({
        where,
        orderBy: { id: 'asc' },
        take: EXPORT_CHUNK_SIZE,
        ...(job.cursor ? { cursor: { id: job.cursor }, skip: 1 } : {}),
        include: {
          campus: { select: { name: true } },
          category: { select: { name: true } },
          orgUnit: { select: { name: true, parent: { select: { name: true } } } },
          rank: { select: { name: true } },
          state: { select: { name: true } },
          lga: { select: { name: true } },
        },
      });

      const processedCount = job.processedCount + rows.length;
      const lastId = rows.length > 0 ? rows[rows.length - 1].id : job.cursor;

      if (rows.length > 0) {
        const partKey = `tmp/exports/${job.id}/part-${partKeys.length}.ndjson`;
        const lines = rows
          .map((row) =>
            JSON.stringify({
              computerNumber: row.computerNumber ?? '',
              firstName: row.firstName ?? '',
              otherNames: row.otherNames ?? '',
              surname: row.surname ?? '',
              email: row.email ?? '',
              phone: row.phone ?? '',
              sex: row.sex ?? '',
              bloodGroup: fromBloodGroupEnum(row.bloodGroup) ?? '',
              staffType: row.staffType ?? '',
              category: row.category?.name ?? '',
              campus: row.campus?.name ?? '',
              faculty: row.orgUnit?.parent?.name ?? row.orgUnit?.name ?? '',
              department: row.orgUnit?.parent ? row.orgUnit.name : '',
              rank: row.rank?.name ?? '',
              salaryStructure: row.salaryStructure ?? '',
              gradeLevel: row.gradeLevel ?? '',
              state: row.state?.name ?? '',
              lga: row.lga?.name ?? '',
              status: row.status,
            }),
          )
          .join('\n');
        await this.storage.putObject(
          partKey,
          Buffer.from(lines + '\n', 'utf8'),
          'application/x-ndjson',
        );
        partKeys.push(partKey);
      }

      if (rows.length === EXPORT_CHUNK_SIZE && processedCount < totalCount) {
        return {
          done: false,
          cursor: lastId,
          totalCount,
          processedCount,
          payloadPatch: { partKeys },
        };
      }

      const resultFileKey = await this.finalizeWorkbook({
        jobId: job.id,
        target: 'STAFF',
        partKeys,
        columns: [
          { header: 'Computer Number', key: 'computerNumber', width: 20 },
          { header: 'First Name', key: 'firstName', width: 18 },
          { header: 'Other Names', key: 'otherNames', width: 18 },
          { header: 'Surname', key: 'surname', width: 18 },
          { header: 'Email', key: 'email', width: 26 },
          { header: 'Phone', key: 'phone', width: 18 },
          { header: 'Sex', key: 'sex', width: 10 },
          { header: 'Blood Group', key: 'bloodGroup', width: 12 },
          { header: 'Staff Type', key: 'staffType', width: 16 },
          { header: 'Category', key: 'category', width: 16 },
          { header: 'Campus', key: 'campus', width: 18 },
          { header: 'Faculty', key: 'faculty', width: 22 },
          { header: 'Department', key: 'department', width: 22 },
          { header: 'Rank', key: 'rank', width: 20 },
          { header: 'Salary Structure', key: 'salaryStructure', width: 18 },
          { header: 'Grade Level', key: 'gradeLevel', width: 14 },
          { header: 'State', key: 'state', width: 16 },
          { header: 'LGA', key: 'lga', width: 18 },
          { header: 'Status', key: 'status', width: 14 },
        ],
      });

      return {
        done: true,
        cursor: lastId,
        totalCount,
        processedCount,
        resultFileKey,
        payloadPatch: { partKeys: [] },
      };
    }

    // STUDENTS export
    const maxExtraYears =
      filters.exceedsMax !== undefined
        ? (await this.settingsService.getProgressionSettings()).maxExtraYears
        : 2;
    const where = buildStudentWhere(filters, maxExtraYears);
    const totalCount =
      job.totalCount > 0 ? job.totalCount : await this.prisma.student.count({ where });

    const rows = await this.prisma.student.findMany({
      where,
      orderBy: { id: 'asc' },
      take: EXPORT_CHUNK_SIZE,
      ...(job.cursor ? { cursor: { id: job.cursor }, skip: 1 } : {}),
      include: {
        campus: { select: { name: true } },
        programme: {
          select: {
            name: true,
            department: { select: { name: true, parent: { select: { name: true } } } },
          },
        },
        entryMode: { select: { name: true } },
        entrySession: { select: { label: true } },
        state: { select: { name: true } },
        lga: { select: { name: true } },
      },
    });

    const processedCount = job.processedCount + rows.length;
    const lastId = rows.length > 0 ? rows[rows.length - 1].id : job.cursor;

    if (rows.length > 0) {
      const partKey = `tmp/exports/${job.id}/part-${partKeys.length}.ndjson`;
      const lines = rows
        .map((row) =>
          JSON.stringify({
            matricNumber: row.matricNumber ?? '',
            jambRegNo: row.jambRegNo ?? '',
            firstName: row.firstName ?? '',
            middleName: row.middleName ?? '',
            lastName: row.lastName ?? '',
            email: row.email ?? '',
            phone: row.phone ?? '',
            sex: row.sex ?? '',
            maritalStatus: row.maritalStatus ?? '',
            bloodGroup: fromBloodGroupEnum(row.bloodGroup) ?? '',
            campus: row.campus?.name ?? '',
            faculty: row.programme?.department?.parent?.name ?? '',
            department: row.programme?.department?.name ?? '',
            programme: row.programme?.name ?? '',
            entryMode: row.entryMode?.name ?? '',
            entrySession: row.entrySession?.label ?? '',
            level: row.level ?? '',
            extraYears: row.extraYears,
            state: row.state?.name ?? '',
            lga: row.lga?.name ?? '',
            status: row.status,
          }),
        )
        .join('\n');
      await this.storage.putObject(
        partKey,
        Buffer.from(lines + '\n', 'utf8'),
        'application/x-ndjson',
      );
      partKeys.push(partKey);
    }

    if (rows.length === EXPORT_CHUNK_SIZE && processedCount < totalCount) {
      return {
        done: false,
        cursor: lastId,
        totalCount,
        processedCount,
        payloadPatch: { partKeys },
      };
    }

    const resultFileKey = await this.finalizeWorkbook({
      jobId: job.id,
      target: 'STUDENTS',
      partKeys,
      columns: [
        { header: 'Matric Number', key: 'matricNumber', width: 20 },
        { header: 'JAMB Reg No', key: 'jambRegNo', width: 18 },
        { header: 'First Name', key: 'firstName', width: 18 },
        { header: 'Middle Name', key: 'middleName', width: 18 },
        { header: 'Last Name', key: 'lastName', width: 18 },
        { header: 'Email', key: 'email', width: 26 },
        { header: 'Phone', key: 'phone', width: 18 },
        { header: 'Sex', key: 'sex', width: 10 },
        { header: 'Marital Status', key: 'maritalStatus', width: 14 },
        { header: 'Blood Group', key: 'bloodGroup', width: 12 },
        { header: 'Campus', key: 'campus', width: 18 },
        { header: 'Faculty', key: 'faculty', width: 22 },
        { header: 'Department', key: 'department', width: 22 },
        { header: 'Programme', key: 'programme', width: 24 },
        { header: 'Entry Mode', key: 'entryMode', width: 14 },
        { header: 'Entry Session', key: 'entrySession', width: 14 },
        { header: 'Level', key: 'level', width: 10 },
        { header: 'Extra Years', key: 'extraYears', width: 12 },
        { header: 'State', key: 'state', width: 16 },
        { header: 'LGA', key: 'lga', width: 18 },
        { header: 'Status', key: 'status', width: 14 },
      ],
    });

    return {
      done: true,
      cursor: lastId,
      totalCount,
      processedCount,
      resultFileKey,
      payloadPatch: { partKeys: [] },
    };
  }

  private async finalizeWorkbook(params: {
    jobId: string;
    target: 'STUDENTS' | 'STAFF';
    partKeys: string[];
    columns: Array<{ header: string; key: string; width: number }>;
  }): Promise<string> {
    const tmpPath = path.join(os.tmpdir(), `unicross-export-${params.jobId}.xlsx`);
    const resultKey = `exports/${params.target.toLowerCase()}/${params.jobId}.xlsx`;

    try {
      const workbook = new ExcelJS.stream.xlsx.WorkbookWriter({
        filename: tmpPath,
        useStyles: false,
        useSharedStrings: false,
      });
      const sheet = workbook.addWorksheet(params.target === 'STUDENTS' ? 'Students' : 'Staff');
      sheet.columns = params.columns;

      for (const partKey of params.partKeys) {
        const stream = await this.storage.getObjectStream(partKey);
        const rl = readline.createInterface({ input: stream, crlfDelay: Infinity });
        for await (const line of rl) {
          const trimmed = line.trim();
          if (!trimmed) continue;
          const rowData = JSON.parse(trimmed) as Record<string, unknown>;
          sheet.addRow(rowData).commit();
        }
      }

      sheet.commit();
      await workbook.commit();

      const fileStream = fs.createReadStream(tmpPath);
      await this.storage.putObject(
        resultKey,
        fileStream,
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      );
      return resultKey;
    } finally {
      if (fs.existsSync(tmpPath)) {
        fs.unlinkSync(tmpPath);
      }
      for (const partKey of params.partKeys) {
        await this.storage.deleteObject(partKey).catch(() => undefined);
      }
    }
  }
}
