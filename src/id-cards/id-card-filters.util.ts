import { Prisma } from '../generated/prisma/client';
import { IdCardBatchFilterDto, IdCardListQueryDto } from './dto/id-cards.dto';

export function buildIdCardWhere(
  filter: Partial<IdCardListQueryDto> | Partial<IdCardBatchFilterDto>,
  explicitIds?: string[] | null,
): Prisma.IdCardWhereInput {
  const andConditions: Prisma.IdCardWhereInput[] = [];

  if (explicitIds && explicitIds.length > 0) {
    andConditions.push({ id: { in: explicitIds } });
  }

  if (filter.holderType) {
    andConditions.push({ holderType: filter.holderType });
  }

  if (filter.status) {
    andConditions.push({ status: filter.status });
  }

  if (filter.campusId) {
    andConditions.push({
      OR: [{ student: { campusId: filter.campusId } }, { staff: { campusId: filter.campusId } }],
    });
  }

  if (filter.q?.trim()) {
    const q = filter.q.trim();
    andConditions.push({
      OR: [
        { cardNumber: { contains: q, mode: 'insensitive' } },
        { student: { matricNumber: { contains: q, mode: 'insensitive' } } },
        { student: { firstName: { contains: q, mode: 'insensitive' } } },
        { student: { lastName: { contains: q, mode: 'insensitive' } } },
        { staff: { computerNumber: { contains: q, mode: 'insensitive' } } },
        { staff: { firstName: { contains: q, mode: 'insensitive' } } },
        { staff: { surname: { contains: q, mode: 'insensitive' } } },
      ],
    });
  }

  return andConditions.length > 0 ? { AND: andConditions } : {};
}
