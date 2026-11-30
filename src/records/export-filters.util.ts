import { Prisma } from '../generated/prisma/client';
import { StaffListQueryDto, StudentListQueryDto } from './dto/records-actions.dto';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function buildStudentWhere(
  query: Partial<StudentListQueryDto>,
  maxExtraYears = 2,
): Prisma.StudentWhereInput {
  const andConditions: Prisma.StudentWhereInput[] = [];

  if (query.q?.trim()) {
    const q = query.q.trim();
    andConditions.push({
      OR: [
        { firstName: { contains: q, mode: 'insensitive' } },
        { middleName: { contains: q, mode: 'insensitive' } },
        { lastName: { contains: q, mode: 'insensitive' } },
        { matricNumber: { contains: q, mode: 'insensitive' } },
        { phone: { contains: q, mode: 'insensitive' } },
        { email: { contains: q, mode: 'insensitive' } },
      ],
    });
  }

  if (query.campusId) {
    andConditions.push({ campusId: query.campusId });
  }
  if (query.programmeId) {
    andConditions.push({ programmeId: query.programmeId });
  }
  if (query.departmentId) {
    andConditions.push({ programme: { departmentId: query.departmentId } });
  }
  if (query.facultyId) {
    andConditions.push({ programme: { department: { parentId: query.facultyId } } });
  }
  if (query.level !== undefined) {
    andConditions.push({ level: query.level });
  }
  if (query.entrySessionId) {
    andConditions.push({ entrySessionId: query.entrySessionId });
  }
  if (query.entryMode?.trim()) {
    const val = query.entryMode.trim();
    if (UUID_REGEX.test(val)) {
      andConditions.push({ entryModeId: val });
    } else {
      andConditions.push({
        entryMode: {
          OR: [
            { code: { equals: val, mode: 'insensitive' } },
            { name: { equals: val, mode: 'insensitive' } },
          ],
        },
      });
    }
  }
  if (query.sex) {
    andConditions.push({ sex: query.sex });
  }
  if (query.state?.trim()) {
    const val = query.state.trim();
    if (UUID_REGEX.test(val)) {
      andConditions.push({ stateId: val });
    } else {
      andConditions.push({
        state: {
          OR: [
            { code: { equals: val, mode: 'insensitive' } },
            { name: { equals: val, mode: 'insensitive' } },
          ],
        },
      });
    }
  }
  if (query.status) {
    andConditions.push({ status: query.status });
  }
  if (query.extraYear !== undefined) {
    andConditions.push({ extraYears: query.extraYear ? { gt: 0 } : 0 });
  }
  if (query.exceedsMax !== undefined) {
    andConditions.push({
      extraYears: query.exceedsMax ? { gt: maxExtraYears } : { lte: maxExtraYears },
    });
  }

  return andConditions.length > 0 ? { AND: andConditions } : {};
}

export function buildStaffWhere(query: Partial<StaffListQueryDto>): Prisma.StaffWhereInput {
  const andConditions: Prisma.StaffWhereInput[] = [];

  if (query.q?.trim()) {
    const q = query.q.trim();
    andConditions.push({
      OR: [
        { firstName: { contains: q, mode: 'insensitive' } },
        { otherNames: { contains: q, mode: 'insensitive' } },
        { surname: { contains: q, mode: 'insensitive' } },
        { computerNumber: { contains: q, mode: 'insensitive' } },
        { phone: { contains: q, mode: 'insensitive' } },
        { email: { contains: q, mode: 'insensitive' } },
      ],
    });
  }

  if (query.campusId) {
    andConditions.push({ campusId: query.campusId });
  }
  if (query.departmentId) {
    andConditions.push({ orgUnitId: query.departmentId });
  }
  if (query.facultyId) {
    andConditions.push({
      OR: [{ orgUnitId: query.facultyId }, { orgUnit: { parentId: query.facultyId } }],
    });
  }
  if (query.staffType) {
    andConditions.push({ staffType: query.staffType });
  }
  if (query.rankId) {
    andConditions.push({ rankId: query.rankId });
  }
  if (query.category?.trim()) {
    const val = query.category.trim();
    if (UUID_REGEX.test(val)) {
      andConditions.push({ categoryId: val });
    } else {
      andConditions.push({
        category: {
          OR: [
            { code: { equals: val, mode: 'insensitive' } },
            { name: { equals: val, mode: 'insensitive' } },
          ],
        },
      });
    }
  }
  if (query.sex) {
    andConditions.push({ sex: query.sex });
  }
  if (query.state?.trim()) {
    const val = query.state.trim();
    if (UUID_REGEX.test(val)) {
      andConditions.push({ stateId: val });
    } else {
      andConditions.push({
        state: {
          OR: [
            { code: { equals: val, mode: 'insensitive' } },
            { name: { equals: val, mode: 'insensitive' } },
          ],
        },
      });
    }
  }
  if (query.status) {
    andConditions.push({ status: query.status });
  }

  return andConditions.length > 0 ? { AND: andConditions } : {};
}
