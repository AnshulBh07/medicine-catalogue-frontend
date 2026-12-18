import type { MedicineForm, MedicinePackUnit } from '../types/models';

export const STRIP_BASED_FORMS: ReadonlySet<string> = new Set(['TABLET', 'CAPSULE']);

export const isStripBasedForm = (form: MedicineForm | string | null | undefined): boolean =>
  Boolean(form && STRIP_BASED_FORMS.has(String(form).toUpperCase()));

export const parsePositiveInteger = (raw: string | number | null | undefined): number | null => {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === 'number') {
    return Number.isInteger(raw) && raw > 0 ? raw : null;
  }
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const parsed = Number(trimmed);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
};

export const calculateTotalUnits = (
  stripsPerPack: number | null | undefined,
  unitsPerStrip: number | null | undefined,
): number | null => {
  if (
    typeof stripsPerPack === 'number' &&
    Number.isInteger(stripsPerPack) &&
    stripsPerPack > 0 &&
    typeof unitsPerStrip === 'number' &&
    Number.isInteger(unitsPerStrip) &&
    unitsPerStrip > 0
  ) {
    return stripsPerPack * unitsPerStrip;
  }
  return null;
};

export const formatPackagingNotation = (
  stripsPerPack: number | null | undefined,
  unitsPerStrip: number | null | undefined,
): string | null => {
  const total = calculateTotalUnits(stripsPerPack, unitsPerStrip);
  if (total === null) return null;
  return `${stripsPerPack} × ${unitsPerStrip}`;
};

export const getStripUnitPluralLabel = (
  form: MedicineForm | string | null | undefined,
  packUnit: MedicinePackUnit | string | null | undefined,
  count: number,
): string => {
  const normalizedUnit = String(packUnit || form || 'TABLET').toUpperCase();
  if (normalizedUnit === 'CAPSULE') {
    return count === 1 ? 'capsule' : 'capsules';
  }
  if (normalizedUnit === 'TABLET') {
    return count === 1 ? 'tablet' : 'tablets';
  }
  return normalizedUnit.toLowerCase();
};

export interface MedicinePackagingLike {
  form?: MedicineForm | string | null;
  packQuantity?: number | null;
  packUnit?: MedicinePackUnit | string | null;
  stripsPerPack?: number | null;
  unitsPerStrip?: number | null;
  totalUnits?: number | null;
}

/**
 * Formats medicine packaging consistently across cards, details, and search results.
 * - Strip-based with stripsPerPack & unitsPerStrip: "10 × 10 (100 tablets)"
 * - Non-strip or legacy records: "100 ml" or "10 tablet"
 */
export const formatMedicinePackaging = (medicine: MedicinePackagingLike): string => {
  const totalUnits =
    calculateTotalUnits(medicine.stripsPerPack, medicine.unitsPerStrip);
  const notation = formatPackagingNotation(medicine.stripsPerPack, medicine.unitsPerStrip);

  if (notation && totalUnits !== null) {
    const unitLabel = getStripUnitPluralLabel(medicine.form, medicine.packUnit, totalUnits);
    return `${notation} (${totalUnits} ${unitLabel})`;
  }

  if (medicine.packQuantity && medicine.packUnit) {
    return `${medicine.packQuantity} ${String(medicine.packUnit).toLowerCase()}`;
  }

  return '';
};
