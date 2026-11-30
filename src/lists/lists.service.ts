import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ClockService } from '../common/clock/clock.service';
import { buildPaginatedResult, PaginatedResult } from '../common/pagination/pagination.dto';
import { OrgUnitType, Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import {
  CreateRankAliasDto,
  LIST_TYPES,
  ListItemDto,
  ListQueryDto,
  ListType,
  ProgrammeEntryRuleDto,
  RankAliasDto,
  UpsertEntryRuleDto,
  UpsertListItemDto,
} from './dto/lists.dto';

@Injectable()
export class ListsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: ClockService,
  ) {}

  assertValidListType(rawType: string): ListType {
    if (!(LIST_TYPES as readonly string[]).includes(rawType)) {
      throw new BadRequestException(
        `Invalid list type '${rawType}'. Allowed: ${LIST_TYPES.join(', ')}`,
      );
    }
    return rawType as ListType;
  }

  async findAll(rawType: string, query: ListQueryDto): Promise<PaginatedResult<ListItemDto>> {
    const type = this.assertValidListType(rawType);
    const skip = (query.page - 1) * query.limit;
    const onlyActive = !query.includeRetired;
    const q = query.q?.trim();

    switch (type) {
      case 'campuses': {
        const where: Prisma.CampusWhereInput = {
          ...(onlyActive ? { isActive: true } : {}),
          ...(q
            ? {
                OR: [
                  { name: { contains: q, mode: 'insensitive' } },
                  { code: { contains: q, mode: 'insensitive' } },
                ],
              }
            : {}),
        };
        const [data, total] = await Promise.all([
          this.prisma.campus.findMany({ where, orderBy: { name: 'asc' }, skip, take: query.limit }),
          this.prisma.campus.count({ where }),
        ]);
        return buildPaginatedResult(data, total, query.page, query.limit);
      }

      case 'faculties': {
        const where: Prisma.OrgUnitWhereInput = {
          type: OrgUnitType.FACULTY,
          ...(onlyActive ? { isActive: true } : {}),
          ...(query.campusId ? { campusId: query.campusId } : {}),
          ...(q ? { name: { contains: q, mode: 'insensitive' } } : {}),
        };
        const [data, total] = await Promise.all([
          this.prisma.orgUnit.findMany({
            where,
            orderBy: { name: 'asc' },
            skip,
            take: query.limit,
          }),
          this.prisma.orgUnit.count({ where }),
        ]);
        return buildPaginatedResult(data, total, query.page, query.limit);
      }

      case 'departments': {
        const where: Prisma.OrgUnitWhereInput = {
          type: OrgUnitType.DEPARTMENT,
          ...(onlyActive ? { isActive: true } : {}),
          ...(query.parentId ? { parentId: query.parentId } : {}),
          ...(query.campusId ? { campusId: query.campusId } : {}),
          ...(q ? { name: { contains: q, mode: 'insensitive' } } : {}),
        };
        const [data, total] = await Promise.all([
          this.prisma.orgUnit.findMany({
            where,
            orderBy: { name: 'asc' },
            skip,
            take: query.limit,
          }),
          this.prisma.orgUnit.count({ where }),
        ]);
        return buildPaginatedResult(data, total, query.page, query.limit);
      }

      case 'programmes': {
        const where: Prisma.ProgrammeWhereInput = {
          ...(onlyActive ? { isActive: true } : {}),
          ...(query.departmentId ? { departmentId: query.departmentId } : {}),
          ...(q ? { name: { contains: q, mode: 'insensitive' } } : {}),
        };
        const [data, total] = await Promise.all([
          this.prisma.programme.findMany({
            where,
            orderBy: { name: 'asc' },
            skip,
            take: query.limit,
          }),
          this.prisma.programme.count({ where }),
        ]);
        return buildPaginatedResult(data, total, query.page, query.limit);
      }

      case 'ranks': {
        const where: Prisma.RankWhereInput = {
          ...(onlyActive ? { isActive: true } : {}),
          ...(query.track ? { track: query.track } : {}),
          ...(q ? { name: { contains: q, mode: 'insensitive' } } : {}),
        };
        const [data, total] = await Promise.all([
          this.prisma.rank.findMany({ where, orderBy: { name: 'asc' }, skip, take: query.limit }),
          this.prisma.rank.count({ where }),
        ]);
        return buildPaginatedResult(data, total, query.page, query.limit);
      }

      case 'staff-categories': {
        const where: Prisma.StaffCategoryWhereInput = {
          ...(onlyActive ? { isActive: true } : {}),
          ...(q ? { name: { contains: q, mode: 'insensitive' } } : {}),
        };
        const [data, total] = await Promise.all([
          this.prisma.staffCategory.findMany({
            where,
            orderBy: { name: 'asc' },
            skip,
            take: query.limit,
          }),
          this.prisma.staffCategory.count({ where }),
        ]);
        return buildPaginatedResult(data, total, query.page, query.limit);
      }

      case 'entry-modes': {
        const where: Prisma.EntryModeWhereInput = {
          ...(onlyActive ? { isActive: true } : {}),
          ...(q
            ? {
                OR: [
                  { name: { contains: q, mode: 'insensitive' } },
                  { code: { contains: q, mode: 'insensitive' } },
                ],
              }
            : {}),
        };
        const [data, total] = await Promise.all([
          this.prisma.entryMode.findMany({
            where,
            orderBy: { name: 'asc' },
            skip,
            take: query.limit,
          }),
          this.prisma.entryMode.count({ where }),
        ]);
        return buildPaginatedResult(data, total, query.page, query.limit);
      }

      case 'sessions': {
        const where: Prisma.AcademicSessionWhereInput = {
          ...(onlyActive ? { isActive: true } : {}),
          ...(q ? { label: { contains: q, mode: 'insensitive' } } : {}),
        };
        const [data, total] = await Promise.all([
          this.prisma.academicSession.findMany({
            where,
            orderBy: { startYear: 'desc' },
            skip,
            take: query.limit,
          }),
          this.prisma.academicSession.count({ where }),
        ]);
        return buildPaginatedResult(data, total, query.page, query.limit);
      }
    }
  }

  async create(rawType: string, dto: UpsertListItemDto): Promise<ListItemDto> {
    const type = this.assertValidListType(rawType);
    const now = this.clock.now();
    const isActive = dto.isActive ?? true;
    const retiredAt = isActive ? null : now;

    switch (type) {
      case 'campuses': {
        this.requireFields(dto, ['name'], type);
        this.rejectFields(
          dto,
          [
            'parentId',
            'departmentId',
            'track',
            'salaryStructure',
            'gradeLevel',
            'label',
            'startYear',
            'startDate',
            'campusId',
          ],
          type,
        );
        return this.prisma.campus.create({
          data: {
            name: dto.name!,
            code: dto.code ?? null,
            isActive,
            retiredAt,
          },
        });
      }

      case 'faculties': {
        this.requireFields(dto, ['name'], type);
        this.rejectFields(
          dto,
          [
            'parentId',
            'departmentId',
            'track',
            'salaryStructure',
            'gradeLevel',
            'label',
            'startYear',
            'startDate',
          ],
          type,
        );
        if (dto.campusId) await this.assertActiveCampus(dto.campusId);
        return this.prisma.orgUnit.create({
          data: {
            name: dto.name!,
            code: dto.code ?? null,
            type: OrgUnitType.FACULTY,
            parentId: null,
            campusId: dto.campusId ?? null,
            isActive,
            retiredAt,
          },
        });
      }

      case 'departments': {
        this.requireFields(dto, ['name', 'parentId'], type);
        this.rejectFields(
          dto,
          [
            'departmentId',
            'track',
            'salaryStructure',
            'gradeLevel',
            'label',
            'startYear',
            'startDate',
          ],
          type,
        );
        await this.assertActiveOrgUnit(dto.parentId!, OrgUnitType.FACULTY, 'parentId');
        if (dto.campusId) await this.assertActiveCampus(dto.campusId);
        return this.prisma.orgUnit.create({
          data: {
            name: dto.name!,
            code: dto.code ?? null,
            type: OrgUnitType.DEPARTMENT,
            parentId: dto.parentId!,
            campusId: dto.campusId ?? null,
            isActive,
            retiredAt,
          },
        });
      }

      case 'programmes': {
        this.requireFields(dto, ['name', 'departmentId'], type);
        this.rejectFields(
          dto,
          [
            'parentId',
            'campusId',
            'track',
            'salaryStructure',
            'gradeLevel',
            'label',
            'startYear',
            'startDate',
          ],
          type,
        );
        await this.assertActiveOrgUnit(dto.departmentId!, OrgUnitType.DEPARTMENT, 'departmentId');
        return this.prisma.programme.create({
          data: {
            name: dto.name!,
            code: dto.code ?? null,
            departmentId: dto.departmentId!,
            isActive,
            retiredAt,
          },
        });
      }

      case 'ranks': {
        this.requireFields(dto, ['name', 'track', 'salaryStructure', 'gradeLevel'], type);
        this.rejectFields(
          dto,
          ['code', 'parentId', 'campusId', 'departmentId', 'label', 'startYear', 'startDate'],
          type,
        );
        return this.prisma.rank.create({
          data: {
            name: dto.name!,
            track: dto.track!,
            salaryStructure: dto.salaryStructure!,
            gradeLevel: dto.gradeLevel!,
            isActive,
            retiredAt,
          },
        });
      }

      case 'staff-categories': {
        this.requireFields(dto, ['name'], type);
        this.rejectFields(
          dto,
          [
            'parentId',
            'campusId',
            'departmentId',
            'track',
            'salaryStructure',
            'gradeLevel',
            'label',
            'startYear',
            'startDate',
          ],
          type,
        );
        return this.prisma.staffCategory.create({
          data: {
            name: dto.name!,
            code: dto.code ?? null,
            isActive,
            retiredAt,
          },
        });
      }

      case 'entry-modes': {
        this.requireFields(dto, ['code', 'name'], type);
        this.rejectFields(
          dto,
          [
            'parentId',
            'campusId',
            'departmentId',
            'track',
            'salaryStructure',
            'gradeLevel',
            'label',
            'startYear',
            'startDate',
          ],
          type,
        );
        return this.prisma.entryMode.create({
          data: {
            code: dto.code!.toUpperCase(),
            name: dto.name!,
            isActive,
            retiredAt,
          },
        });
      }

      case 'sessions': {
        this.requireFields(dto, ['label', 'startYear', 'startDate'], type);
        this.rejectFields(
          dto,
          [
            'name',
            'code',
            'parentId',
            'campusId',
            'departmentId',
            'track',
            'salaryStructure',
            'gradeLevel',
          ],
          type,
        );
        return this.prisma.academicSession.create({
          data: {
            label: dto.label!,
            startYear: dto.startYear!,
            startDate: new Date(dto.startDate!),
            isCurrent: false,
            isActive,
            retiredAt,
          },
        });
      }
    }
  }

  async update(rawType: string, id: string, dto: UpsertListItemDto): Promise<ListItemDto> {
    const type = this.assertValidListType(rawType);
    const now = this.clock.now();
    const retirementUpdate =
      dto.isActive === undefined
        ? {}
        : { isActive: dto.isActive, retiredAt: dto.isActive ? null : now };

    switch (type) {
      case 'campuses': {
        await this.ensureExists(this.prisma.campus.findUnique({ where: { id } }), 'Campus');
        return this.prisma.campus.update({
          where: { id },
          data: {
            ...(dto.name !== undefined ? { name: dto.name } : {}),
            ...(dto.code !== undefined ? { code: dto.code } : {}),
            ...retirementUpdate,
          },
        });
      }

      case 'faculties': {
        const existing = await this.prisma.orgUnit.findUnique({ where: { id } });
        if (!existing || existing.type !== OrgUnitType.FACULTY) {
          throw new NotFoundException('Faculty not found');
        }
        if (dto.campusId) await this.assertActiveCampus(dto.campusId);
        return this.prisma.orgUnit.update({
          where: { id },
          data: {
            ...(dto.name !== undefined ? { name: dto.name } : {}),
            ...(dto.code !== undefined ? { code: dto.code } : {}),
            ...(dto.campusId !== undefined ? { campusId: dto.campusId } : {}),
            ...retirementUpdate,
          },
        });
      }

      case 'departments': {
        const existing = await this.prisma.orgUnit.findUnique({ where: { id } });
        if (!existing || existing.type !== OrgUnitType.DEPARTMENT) {
          throw new NotFoundException('Department not found');
        }
        if (dto.parentId) {
          await this.assertActiveOrgUnit(dto.parentId, OrgUnitType.FACULTY, 'parentId');
        }
        if (dto.campusId) await this.assertActiveCampus(dto.campusId);
        return this.prisma.orgUnit.update({
          where: { id },
          data: {
            ...(dto.name !== undefined ? { name: dto.name } : {}),
            ...(dto.code !== undefined ? { code: dto.code } : {}),
            ...(dto.parentId !== undefined ? { parentId: dto.parentId } : {}),
            ...(dto.campusId !== undefined ? { campusId: dto.campusId } : {}),
            ...retirementUpdate,
          },
        });
      }

      case 'programmes': {
        await this.ensureExists(this.prisma.programme.findUnique({ where: { id } }), 'Programme');
        if (dto.departmentId) {
          await this.assertActiveOrgUnit(dto.departmentId, OrgUnitType.DEPARTMENT, 'departmentId');
        }
        return this.prisma.programme.update({
          where: { id },
          data: {
            ...(dto.name !== undefined ? { name: dto.name } : {}),
            ...(dto.code !== undefined ? { code: dto.code } : {}),
            ...(dto.departmentId !== undefined ? { departmentId: dto.departmentId } : {}),
            ...retirementUpdate,
          },
        });
      }

      case 'ranks': {
        await this.ensureExists(this.prisma.rank.findUnique({ where: { id } }), 'Rank');
        return this.prisma.rank.update({
          where: { id },
          data: {
            ...(dto.name !== undefined ? { name: dto.name } : {}),
            ...(dto.track !== undefined ? { track: dto.track } : {}),
            ...(dto.salaryStructure !== undefined ? { salaryStructure: dto.salaryStructure } : {}),
            ...(dto.gradeLevel !== undefined ? { gradeLevel: dto.gradeLevel } : {}),
            ...retirementUpdate,
          },
        });
      }

      case 'staff-categories': {
        await this.ensureExists(
          this.prisma.staffCategory.findUnique({ where: { id } }),
          'Staff category',
        );
        return this.prisma.staffCategory.update({
          where: { id },
          data: {
            ...(dto.name !== undefined ? { name: dto.name } : {}),
            ...(dto.code !== undefined ? { code: dto.code } : {}),
            ...retirementUpdate,
          },
        });
      }

      case 'entry-modes': {
        await this.ensureExists(this.prisma.entryMode.findUnique({ where: { id } }), 'Entry mode');
        return this.prisma.entryMode.update({
          where: { id },
          data: {
            ...(dto.code !== undefined ? { code: dto.code.toUpperCase() } : {}),
            ...(dto.name !== undefined ? { name: dto.name } : {}),
            ...retirementUpdate,
          },
        });
      }

      case 'sessions': {
        await this.ensureExists(
          this.prisma.academicSession.findUnique({ where: { id } }),
          'Academic session',
        );
        return this.prisma.academicSession.update({
          where: { id },
          data: {
            ...(dto.label !== undefined ? { label: dto.label } : {}),
            ...(dto.startYear !== undefined ? { startYear: dto.startYear } : {}),
            ...(dto.startDate !== undefined ? { startDate: new Date(dto.startDate) } : {}),
            ...retirementUpdate,
          },
        });
      }
    }
  }

  async getProgrammeEntryRules(programmeId: string): Promise<ProgrammeEntryRuleDto[]> {
    const programme = await this.prisma.programme.findUnique({
      where: { id: programmeId },
      select: { id: true },
    });
    if (!programme) {
      throw new NotFoundException('Programme not found');
    }

    const rules = await this.prisma.programmeEntryRule.findMany({
      where: { programmeId },
      include: {
        entryMode: {
          select: { id: true, code: true, name: true },
        },
      },
      orderBy: { startLevel: 'asc' },
    });

    return rules.map((r) => ({
      ...r,
      finalLevel: r.startLevel + 100 * (r.durationYears - 1),
    }));
  }

  async upsertProgrammeEntryRule(
    programmeId: string,
    entryModeId: string,
    dto: UpsertEntryRuleDto,
  ): Promise<ProgrammeEntryRuleDto> {
    const [programme, entryMode] = await Promise.all([
      this.prisma.programme.findUnique({ where: { id: programmeId } }),
      this.prisma.entryMode.findUnique({ where: { id: entryModeId } }),
    ]);

    if (!programme) throw new NotFoundException('Programme not found');
    if (!entryMode) throw new NotFoundException('Entry mode not found');
    if (!programme.isActive)
      throw new BadRequestException('Cannot configure rule for a retired programme');
    if (!entryMode.isActive)
      throw new BadRequestException('Cannot configure rule for a retired entry mode');

    const rule = await this.prisma.programmeEntryRule.upsert({
      where: {
        programmeId_entryModeId: { programmeId, entryModeId },
      },
      create: {
        programmeId,
        entryModeId,
        startLevel: dto.startLevel,
        durationYears: dto.durationYears,
        isActive: dto.isActive ?? true,
      },
      update: {
        startLevel: dto.startLevel,
        durationYears: dto.durationYears,
        ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}),
      },
      include: {
        entryMode: { select: { id: true, code: true, name: true } },
      },
    });

    return {
      ...rule,
      finalLevel: rule.startLevel + 100 * (rule.durationYears - 1),
    };
  }

  async setCurrentSession(sessionId: string): Promise<ListItemDto> {
    const maxRetries = 5;
    for (let attempt = 1; attempt <= maxRetries; attempt++) {
      try {
        return await this.prisma.$transaction(
          async (tx) => {
            const target = await tx.academicSession.findUnique({ where: { id: sessionId } });
            if (!target) {
              throw new NotFoundException('Academic session not found');
            }
            if (!target.isActive) {
              throw new BadRequestException('Cannot set a retired academic session as current');
            }

            await tx.academicSession.updateMany({
              where: { isCurrent: true, id: { not: sessionId } },
              data: { isCurrent: false },
            });

            return tx.academicSession.update({
              where: { id: sessionId },
              data: { isCurrent: true },
            });
          },
          { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
        );
      } catch (err) {
        const code = (err as { code?: string })?.code;
        if ((code === 'P2034' || code === 'P2002') && attempt < maxRetries) {
          continue;
        }
        throw err;
      }
    }

    throw new ConflictException('Could not set current session due to concurrent updates');
  }

  async getRankAliases(rankId: string): Promise<RankAliasDto[]> {
    const rank = await this.prisma.rank.findUnique({ where: { id: rankId }, select: { id: true } });
    if (!rank) {
      throw new NotFoundException('Rank not found');
    }

    return this.prisma.rankAlias.findMany({
      where: { rankId },
      orderBy: { alias: 'asc' },
    });
  }

  async createRankAlias(rankId: string, dto: CreateRankAliasDto): Promise<RankAliasDto> {
    const rank = await this.prisma.rank.findUnique({
      where: { id: rankId },
      select: { id: true, isActive: true },
    });
    if (!rank) {
      throw new NotFoundException('Rank not found');
    }
    if (!rank.isActive) {
      throw new BadRequestException('Cannot add alias to a retired rank');
    }

    const trimmed = dto.alias.trim();
    const normalizedAlias = trimmed.toLowerCase();

    const duplicate = await this.prisma.rankAlias.findUnique({
      where: { normalizedAlias },
      select: { id: true },
    });
    if (duplicate) {
      throw new ConflictException('Rank alias already exists');
    }

    return this.prisma.rankAlias.create({
      data: {
        rankId,
        alias: trimmed,
        normalizedAlias,
      },
    });
  }

  private async assertActiveCampus(campusId: string): Promise<void> {
    const campus = await this.prisma.campus.findUnique({
      where: { id: campusId },
      select: { id: true, isActive: true },
    });
    if (!campus || !campus.isActive) {
      throw new BadRequestException('Referenced campus does not exist or is retired');
    }
  }

  private async assertActiveOrgUnit(
    id: string,
    expectedType: OrgUnitType,
    field: string,
  ): Promise<void> {
    const unit = await this.prisma.orgUnit.findUnique({
      where: { id },
      select: { id: true, type: true, isActive: true },
    });
    if (!unit || unit.type !== expectedType || !unit.isActive) {
      throw new BadRequestException(
        `${field} must reference an active ${expectedType.toLowerCase()}`,
      );
    }
  }

  private async ensureExists<T>(promise: Promise<T | null>, label: string): Promise<T> {
    const row = await promise;
    if (!row) {
      throw new NotFoundException(`${label} not found`);
    }
    return row;
  }

  private requireFields(
    dto: UpsertListItemDto,
    fields: Array<keyof UpsertListItemDto>,
    listType: ListType,
  ): void {
    const missing = fields.filter((f) => dto[f] === undefined || dto[f] === null || dto[f] === '');
    if (missing.length > 0) {
      throw new BadRequestException({
        message: 'Validation failed',
        details: missing.map((f) => `${String(f)} is required for ${listType}`),
      });
    }
  }

  private rejectFields(
    dto: UpsertListItemDto,
    fields: Array<keyof UpsertListItemDto>,
    listType: ListType,
  ): void {
    const present = fields.filter((f) => dto[f] !== undefined);
    if (present.length > 0) {
      throw new BadRequestException({
        message: 'Validation failed',
        details: present.map((f) => `${String(f)} is not allowed for ${listType}`),
      });
    }
  }
}
