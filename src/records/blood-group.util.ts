import { BloodGroup } from '../generated/prisma/client';

export const BLOOD_GROUP_LABELS = ['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'] as const;
export type BloodGroupLabel = (typeof BLOOD_GROUP_LABELS)[number];

const LABEL_TO_ENUM: Record<BloodGroupLabel, BloodGroup> = {
  'A+': BloodGroup.A_POS,
  'A-': BloodGroup.A_NEG,
  'B+': BloodGroup.B_POS,
  'B-': BloodGroup.B_NEG,
  'AB+': BloodGroup.AB_POS,
  'AB-': BloodGroup.AB_NEG,
  'O+': BloodGroup.O_POS,
  'O-': BloodGroup.O_NEG,
};

const ENUM_TO_LABEL: Record<BloodGroup, BloodGroupLabel> = {
  [BloodGroup.A_POS]: 'A+',
  [BloodGroup.A_NEG]: 'A-',
  [BloodGroup.B_POS]: 'B+',
  [BloodGroup.B_NEG]: 'B-',
  [BloodGroup.AB_POS]: 'AB+',
  [BloodGroup.AB_NEG]: 'AB-',
  [BloodGroup.O_POS]: 'O+',
  [BloodGroup.O_NEG]: 'O-',
};

export function toBloodGroupEnum(value: string | null | undefined): BloodGroup | undefined {
  if (!value) return undefined;
  const trimmed = value.trim().toUpperCase();
  if (trimmed in LABEL_TO_ENUM) {
    return LABEL_TO_ENUM[trimmed as BloodGroupLabel];
  }
  if (trimmed in BloodGroup) {
    return BloodGroup[trimmed as keyof typeof BloodGroup];
  }
  return undefined;
}

export function fromBloodGroupEnum(value: BloodGroup | null | undefined): BloodGroupLabel | null {
  if (!value) return null;
  return ENUM_TO_LABEL[value] ?? null;
}
