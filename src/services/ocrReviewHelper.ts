import type {
  CompositionSaltUnit,
  MedicineForm,
  MedicinePackUnit,
  PublicManufacturer,
  PublicSalt,
} from '../types/models';
import type {
  AiIngredientItem,
  AiMrpValue,
  AiPackUnitValue,
  AssistedOcrExecutionResult,
  CatalogueMatchRequest,
  ConfirmedOcrReviewResult,
  OcrExtractedDate,
  OcrExtractedDosageForm,
  OcrExtractedMrp,
  OcrExtractedStrength,
  OcrReviewDraftState,
  OcrReviewedField,
  OcrReviewedFields,
  OcrReviewFieldEdit,
  OcrReviewFieldResolution,
  OcrReviewFieldValueMap,
  OcrReviewStatus,
  ReconciledField,
  ReconciledFieldName,
  ReconciledOcrResult,
  ReconciliationFieldStatus,
} from '../types/ocr';
import {
  ALL_RECONCILED_FIELDS,
  CRITICAL_RECONCILED_FIELDS,
} from './ocrReconciler';

const SHORT_MONTHS = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
] as const;

const MONTH_NAME_TO_NUMBER: Record<string, number> = {
  jan: 1,
  january: 1,
  feb: 2,
  february: 2,
  mar: 3,
  march: 3,
  apr: 4,
  april: 4,
  may: 5,
  jun: 6,
  june: 6,
  jul: 7,
  july: 7,
  aug: 8,
  august: 8,
  sep: 9,
  sept: 9,
  september: 9,
  oct: 10,
  october: 10,
  nov: 11,
  november: 11,
  dec: 12,
  december: 12,
};

export const RECONCILIATION_STATUS_LABELS: Record<ReconciliationFieldStatus, string> = {
  AGREEMENT: 'Sources agree',
  LOCAL_ONLY: 'Local OCR only',
  AI_ONLY: 'AI extracted — verify',
  CONFLICT: 'Conflicting information',
  NOT_EXTRACTED: 'Not detected',
};

export const REVIEW_STATUS_LABELS: Record<OcrReviewStatus, string> = {
  AWAITING_REVIEW: 'Awaiting review',
  NEEDS_VERIFICATION: 'Needs verification',
  CONFLICT_REQUIRES_RESOLUTION: 'Conflict requires resolution',
  READY_FOR_CONFIRMATION: 'Ready for confirmation',
  REVIEW_COMPLETED: 'Review completed',
};

export const FIELD_DISPLAY_LABELS: Record<ReconciledFieldName, string> = {
  medicineName: 'Medicine / Brand Name',
  compositionText: 'Composition',
  strength: 'Strength',
  dosageForm: 'Dosage Form',
  packQuantity: 'Pack Quantity',
  packUnit: 'Pack Unit',
  batchNumber: 'Batch Number',
  manufacturingDate: 'Manufacturing Date',
  expiryDate: 'Expiry Date',
  mrp: 'MRP',
  manufacturer: 'Manufacturer',
  marketer: 'Marketer',
};

export const DOSAGE_FORM_LABELS: Record<MedicineForm, string> = {
  TABLET: 'Tablet',
  CAPSULE: 'Capsule',
  SYRUP: 'Syrup',
  LIQUID: 'Liquid',
  SUSPENSION: 'Suspension',
  OINTMENT: 'Ointment',
  CREAM: 'Cream',
  GEL: 'Gel',
  POWDER: 'Powder',
  INJECTION: 'Injection',
  DROPS: 'Drops',
  SPRAY: 'Spray',
  INHALER: 'Inhaler',
  LOTION: 'Lotion',
  SOLUTION: 'Solution',
  OTHER: 'Other',
};

export const PACK_UNIT_LABELS: Record<MedicinePackUnit, string> = {
  TABLET: 'Tablet',
  CAPSULE: 'Capsule',
  BOTTLE: 'Bottle',
  TUBE: 'Tube',
  SACHET: 'Sachet',
  VIAL: 'Vial',
  AMPULE: 'Ampoule',
  ML: 'ml',
  MG: 'mg',
  G: 'g',
  PIECE: 'Piece',
  OTHER: 'Other',
};

const NON_MRP_COMMERCIAL_REGEX =
  /\b(?:ptr|pts|purchase\s+rate|net\s+rate|discount|disc\.?|gst|cgst|sgst|igst)\b/i;

/* -------------------------------------------------------------------------- */
/* Formatting Helpers                                                          */
/* -------------------------------------------------------------------------- */

export function getReconciliationStatusLabel(status: ReconciliationFieldStatus): string {
  return RECONCILIATION_STATUS_LABELS[status];
}

export function getReviewStatusLabel(status: OcrReviewStatus): string {
  return REVIEW_STATUS_LABELS[status];
}

export function formatDosageFormDisplay(
  value: OcrExtractedDosageForm | null | undefined,
): string {
  if (!value) return '';
  return DOSAGE_FORM_LABELS[value.form] ?? value.rawText;
}

export function formatPackUnitDisplay(
  value: AiPackUnitValue | null | undefined,
): string {
  if (!value) return '';
  if (value.rawUnit && value.rawUnit.trim()) {
    const trimmed = value.rawUnit.trim();
    return trimmed.charAt(0).toUpperCase() + trimmed.slice(1);
  }
  return PACK_UNIT_LABELS[value.unit] ?? value.unit;
}

/**
 * Formats extracted dates without ever inventing a day for MONTH_YEAR precision.
 * - MONTH_YEAR -> "Jul 2026"
 * - FULL_DATE  -> "15 Jul 2026"
 * - null       -> ""
 */
export function formatOcrDateDisplay(
  value: OcrExtractedDate | null | undefined,
): string {
  if (!value) return '';
  const monthLabel = SHORT_MONTHS[value.month - 1];
  if (!monthLabel || !Number.isInteger(value.year)) return '';
  if (value.precision === 'FULL_DATE' && typeof value.day === 'number') {
    const paddedDay = String(value.day).padStart(2, '0');
    return `${paddedDay} ${monthLabel} ${value.year}`;
  }
  return `${monthLabel} ${value.year}`;
}

/**
 * Formats MRP currency cleanly (e.g. "₹257.00", "₹34.15") without truncating
 * non-zero fractional digits beyond 2 decimal places (e.g. "₹34.155").
 */
export function formatOcrMrpDisplay(
  value: OcrExtractedMrp | null | undefined,
): string {
  if (!value || !Number.isFinite(value.amount) || value.amount < 0) return '';
  const symbol =
    value.currency === 'INR' || !value.currencySymbol
      ? '₹'
      : value.currencySymbol.trim().toLowerCase() === 'rs' ||
          value.currencySymbol.trim().toLowerCase() === 'rs.' ||
          value.currencySymbol.trim().toUpperCase() === 'INR'
        ? '₹'
        : value.currencySymbol.trim();

  const rawNum = String(value.amount);
  const dotIdx = rawNum.indexOf('.');
  let formattedAmount: string;
  if (dotIdx === -1) {
    formattedAmount = `${rawNum}.00`;
  } else {
    const frac = rawNum.slice(dotIdx + 1);
    formattedAmount = frac.length >= 2 ? rawNum : `${rawNum}${'0'.repeat(2 - frac.length)}`;
  }

  return `${symbol}${formattedAmount}`;
}

export function getMrpPriceBasisDisplay(
  mrp: OcrExtractedMrp | null | undefined,
  aiMrp?: AiMrpValue | null,
): string | null {
  const explicitBasis = aiMrp?.priceBasisText?.trim();
  if (explicitBasis) {
    return explicitBasis;
  }
  if (!mrp) return null;
  if (mrp.priceBasis === 'PER_PACK') return 'Per pack';
  if (mrp.priceBasis === 'PER_UNIT') return 'Per unit';
  return null;
}

export interface PackagingHierarchyPresentation {
  hasMultiTierHierarchy: boolean;
  hierarchyDisplay: string | null;
  outerCartonLabel: string | null;
  innerPackLabel: string | null;
  mrpPriceBasisLabel: string | null;
}

/**
 * Extracts and preserves multi-tier packaging hierarchy (e.g. "10 × 1 × 10 Tablets")
 * distinctly from inner strip count and MRP price basis.
 */
export function getPackagingHierarchyPresentation(
  reconciled: ReconciledOcrResult,
): PackagingHierarchyPresentation {
  const localPack = reconciled.originalLocal.packSize?.value ?? null;
  const aiPackQtySupport = reconciled.originalAi?.extracted.packQuantity.supportingText ?? null;
  const aiMrp = reconciled.originalAi?.extracted.mrp.value ?? null;
  const mrpPriceBasisLabel = getMrpPriceBasisDisplay(reconciled.fields.mrp.value, aiMrp);

  const rawHierarchy =
    localPack?.packHierarchy?.trim() ||
    (aiPackQtySupport && /\d+\s*[x×X]\s*\d+/.test(aiPackQtySupport)
      ? aiPackQtySupport.trim()
      : null);

  if (rawHierarchy) {
    const prettyHierarchy = rawHierarchy.replace(/\s*[xX×]\s*/g, ' × ').replace(/\s+/g, ' ').trim();
    const unitText = localPack?.rawUnit?.trim() || reconciled.fields.packUnit.value?.rawUnit || '';
    const outerQty = localPack?.outerQuantity ?? null;
    const innerQty = localPack?.innerQuantity ?? null;

    return {
      hasMultiTierHierarchy: true,
      hierarchyDisplay: prettyHierarchy,
      outerCartonLabel:
        outerQty !== null ? `Outer pack: ${outerQty} × inner unit${outerQty === 1 ? '' : 's'}` : null,
      innerPackLabel:
        innerQty !== null
          ? `Inner retail unit: ${innerQty}${unitText ? ` ${unitText}` : ''}`
          : null,
      mrpPriceBasisLabel,
    };
  }

  return {
    hasMultiTierHierarchy: false,
    hierarchyDisplay: null,
    outerCartonLabel: null,
    innerPackLabel: null,
    mrpPriceBasisLabel,
  };
}

export interface FormattedIngredientRow {
  key: string;
  ingredientLabel: string;
  strengthLabel: string;
  rawText: string;
  isEquivalentExpression: boolean;
  hasMissingStrength: boolean;
}

/**
 * Formats structured AI ingredients for tabular presentation while strictly preserving
 * original printed names, "Eq. to" relationships, biological units, and missing strengths.
 * Never invents missing strengths or infers equivalences.
 */
export function formatStructuredIngredients(
  ingredients: readonly AiIngredientItem[],
): FormattedIngredientRow[] {
  return ingredients.map((item, idx) => {
    const raw = item.rawText.trim();
    const strengthLabel = item.strengthText?.trim()
      ? item.strengthText.trim()
      : item.amount !== null && item.unit
        ? `${item.amount} ${item.unit}`
        : '';

    let ingredientLabel = item.name.trim() || raw;

    // Preserve printed "Eq. to" / "Equivalent to" relationship verbatim when present in rawText
    const eqMatch = raw.match(/^(.*?)\b(eq\.?\s*to|equivalent\s+to)\s+(.+)$/i);
    if (eqMatch && eqMatch[1] && eqMatch[3]) {
      const precursor = eqMatch[1].replace(/\.{2,}/g, ' ').replace(/\s+/g, ' ').trim();
      let activePart = eqMatch[3].replace(/\.{2,}/g, ' ').replace(/\s+/g, ' ').trim();
      if (strengthLabel) {
        const escaped = strengthLabel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        activePart = activePart.replace(new RegExp(`\\s*${escaped}\\s*$`, 'i'), '').trim();
      }
      activePart = activePart.replace(/[-:,]+$/, '').trim();
      if (precursor && activePart) {
        ingredientLabel = `${precursor} — Eq. to ${activePart}`;
      }
    }

    return {
      key: `ingredient-${idx}-${ingredientLabel}`,
      ingredientLabel,
      strengthLabel,
      rawText: raw,
      isEquivalentExpression: item.isEquivalentExpression || Boolean(eqMatch),
      hasMissingStrength: strengthLabel.length === 0,
    };
  });
}

export function formatFieldValueForDisplay<K extends ReconciledFieldName>(
  field: K,
  value: OcrReviewFieldValueMap[K],
): string {
  if (value === null || value === undefined) return '';
  switch (field) {
    case 'medicineName':
    case 'compositionText':
    case 'batchNumber':
    case 'manufacturer':
    case 'marketer':
      return String(value).trim();
    case 'strength':
      return (value as OcrExtractedStrength).displayText;
    case 'dosageForm':
      return formatDosageFormDisplay(value as OcrExtractedDosageForm);
    case 'packQuantity':
      return String(value);
    case 'packUnit':
      return formatPackUnitDisplay(value as AiPackUnitValue);
    case 'manufacturingDate':
    case 'expiryDate':
      return formatOcrDateDisplay(value as OcrExtractedDate);
    case 'mrp':
      return formatOcrMrpDisplay(value as OcrExtractedMrp);
    default:
      return '';
  }
}

export function formatFieldValueForEditInput<K extends ReconciledFieldName>(
  field: K,
  value: OcrReviewFieldValueMap[K],
): string {
  if (value === null || value === undefined) return '';
  switch (field) {
    case 'medicineName':
    case 'compositionText':
    case 'batchNumber':
    case 'manufacturer':
    case 'marketer':
      return String(value).trim();
    case 'strength':
      return (value as OcrExtractedStrength).displayText;
    case 'dosageForm':
      return (value as OcrExtractedDosageForm).form;
    case 'packQuantity':
      return String(value);
    case 'packUnit':
      return (value as AiPackUnitValue).unit;
    case 'manufacturingDate':
    case 'expiryDate': {
      const d = value as OcrExtractedDate;
      return d.precision === 'FULL_DATE' ? d.normalized : formatOcrDateDisplay(d);
    }
    case 'mrp':
      return String((value as OcrExtractedMrp).amount);
    default:
      return '';
  }
}

/* -------------------------------------------------------------------------- */
/* Parsing & Validation for Individual Field Edits                             */
/* -------------------------------------------------------------------------- */

export function parseManualDateInput(raw: string): OcrExtractedDate | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  // 1. YYYY-MM-DD (full date)
  const fullIso = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (fullIso) {
    const year = Number(fullIso[1]);
    const month = Number(fullIso[2]);
    const day = Number(fullIso[3]);
    if (year < 1990 || year > 2100 || month < 1 || month > 12) return null;
    const maxDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
    if (day < 1 || day > maxDay) return null;
    return {
      year,
      month,
      day,
      precision: 'FULL_DATE',
      normalized: `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`,
      rawText: trimmed,
    };
  }

  // 2. YYYY-MM (month/year)
  const ymIso = trimmed.match(/^(\d{4})-(\d{1,2})$/);
  if (ymIso) {
    const year = Number(ymIso[1]);
    const month = Number(ymIso[2]);
    if (year < 1990 || year > 2100 || month < 1 || month > 12) return null;
    return {
      year,
      month,
      day: null,
      precision: 'MONTH_YEAR',
      normalized: `${year}-${String(month).padStart(2, '0')}`,
      rawText: trimmed,
    };
  }

  // 3. MM/YYYY or MM-YYYY
  const mySlash = trimmed.match(/^(\d{1,2})[/-](\d{4})$/);
  if (mySlash) {
    const month = Number(mySlash[1]);
    const year = Number(mySlash[2]);
    if (year < 1990 || year > 2100 || month < 1 || month > 12) return null;
    return {
      year,
      month,
      day: null,
      precision: 'MONTH_YEAR',
      normalized: `${year}-${String(month).padStart(2, '0')}`,
      rawText: trimmed,
    };
  }

  // 4. "Jul 2026" or "July 2026"
  const monYear = trimmed.match(/^([A-Za-z]{3,9})\s+(\d{4})$/);
  if (monYear) {
    const month = MONTH_NAME_TO_NUMBER[monYear[1].toLowerCase()];
    const year = Number(monYear[2]);
    if (!month || year < 1990 || year > 2100) return null;
    return {
      year,
      month,
      day: null,
      precision: 'MONTH_YEAR',
      normalized: `${year}-${String(month).padStart(2, '0')}`,
      rawText: trimmed,
    };
  }

  // 5. "15 Jul 2026"
  const dayMonYear = trimmed.match(/^(\d{1,2})\s+([A-Za-z]{3,9})\s+(\d{4})$/);
  if (dayMonYear) {
    const day = Number(dayMonYear[1]);
    const month = MONTH_NAME_TO_NUMBER[dayMonYear[2].toLowerCase()];
    const year = Number(dayMonYear[3]);
    if (!month || year < 1990 || year > 2100) return null;
    const maxDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
    if (day < 1 || day > maxDay) return null;
    return {
      year,
      month,
      day,
      precision: 'FULL_DATE',
      normalized: `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`,
      rawText: trimmed,
    };
  }

  return null;
}

function compareExtractedDates(a: OcrExtractedDate, b: OcrExtractedDate): number {
  if (a.year !== b.year) return a.year - b.year;
  if (a.month !== b.month) return a.month - b.month;
  if (a.day !== null && b.day !== null && a.day !== b.day) {
    return a.day - b.day;
  }
  return 0;
}

function parseStrengthComponentsFromText(displayText: string): OcrExtractedStrength {
  const regex =
    /(\d+(?:\.\d+)?)\s*(million\s+spores|billion\s+spores|million\s+cfu|billion\s+cfu|cfu|mg|mcg|µg|μg|ug|gms?|grams?|g|ml|iu|i\.u\.?|%)(?:\s*\/\s*(\d+(?:\.\d+)?)\s*(ml|g|gm|mg))?/gi;

  const components: OcrExtractedStrength['components'] = [];
  let match: RegExpExecArray | null = regex.exec(displayText);
  while (match !== null) {
    const amount = Number(match[1]);
    const rawUnit = match[2].trim();
    const lowerUnit = rawUnit.toLowerCase().replace(/\.$/, '');
    const unit: CompositionSaltUnit =
      lowerUnit === 'mg'
        ? 'MG'
        : lowerUnit === 'mcg' || lowerUnit === 'µg' || lowerUnit === 'μg' || lowerUnit === 'ug'
          ? 'MCG'
          : lowerUnit === 'g' || lowerUnit === 'gm' || lowerUnit === 'gms' || lowerUnit === 'gram' || lowerUnit === 'grams'
            ? 'G'
            : lowerUnit === 'ml'
              ? 'ML'
              : lowerUnit === 'iu' || lowerUnit === 'i.u'
                ? 'IU'
                : lowerUnit.startsWith('%')
                  ? 'PERCENT'
                  : 'OTHER';

    if (Number.isFinite(amount) && amount > 0) {
      const comp: OcrExtractedStrength['components'][number] = {
        amount,
        unit,
        rawUnit,
        formatted: match[0].replace(/\s+/g, ' ').trim(),
      };
      if (match[3] && match[4]) {
        const perAmount = Number(match[3]);
        const rawPerUnit = match[4].trim();
        const lowerPer = rawPerUnit.toLowerCase();
        if (Number.isFinite(perAmount) && perAmount > 0) {
          comp.perAmount = perAmount;
          comp.rawPerUnit = rawPerUnit;
          comp.perUnit =
            lowerPer === 'ml'
              ? 'ML'
              : lowerPer === 'mg'
                ? 'MG'
                : lowerPer === 'g' || lowerPer === 'gm'
                  ? 'G'
                  : 'OTHER';
        }
      }
      components.push(comp);
    }
    match = regex.exec(displayText);
  }

  return {
    displayText: displayText.trim(),
    components,
  };
}

export interface FieldValidationResult<K extends ReconciledFieldName> {
  valid: boolean;
  error: string | null;
  value: OcrReviewFieldValueMap[K] | null;
  displayText: string;
}

export function validateAndParseFieldEdit<K extends ReconciledFieldName>(
  field: K,
  rawInput: string,
  context?: {
    manufacturingDate?: OcrExtractedDate | null;
    expiryDate?: OcrExtractedDate | null;
    existingMrp?: OcrExtractedMrp | null;
  },
): FieldValidationResult<K> {
  const trimmed = rawInput.trim();

  // Allowing clearing optional/non-conflicting field back to empty if desired
  if (!trimmed) {
    return {
      valid: true,
      error: null,
      value: null,
      displayText: '',
    };
  }

  switch (field) {
    case 'medicineName':
    case 'manufacturer':
    case 'marketer': {
      if (trimmed.length > 255) {
        return {
          valid: false,
          error: `${FIELD_DISPLAY_LABELS[field]} must be 255 characters or less.`,
          value: null,
          displayText: '',
        };
      }
      return {
        valid: true,
        error: null,
        value: trimmed as OcrReviewFieldValueMap[K],
        displayText: trimmed,
      };
    }

    case 'compositionText': {
      if (trimmed.length > 1000) {
        return {
          valid: false,
          error: 'Composition must be 1000 characters or less.',
          value: null,
          displayText: '',
        };
      }
      return {
        valid: true,
        error: null,
        value: trimmed as OcrReviewFieldValueMap[K],
        displayText: trimmed,
      };
    }

    case 'strength': {
      if (trimmed.length > 200) {
        return {
          valid: false,
          error: 'Strength must be 200 characters or less.',
          value: null,
          displayText: '',
        };
      }
      const parsedStrength = parseStrengthComponentsFromText(trimmed);
      return {
        valid: true,
        error: null,
        value: parsedStrength as OcrReviewFieldValueMap[K],
        displayText: parsedStrength.displayText,
      };
    }

    case 'dosageForm': {
      const upper = trimmed.toUpperCase() as MedicineForm;
      if (!(upper in DOSAGE_FORM_LABELS)) {
        return {
          valid: false,
          error: 'Please select a valid dosage form.',
          value: null,
          displayText: '',
        };
      }
      const dosageVal: OcrExtractedDosageForm = {
        form: upper,
        rawText: DOSAGE_FORM_LABELS[upper],
      };
      return {
        valid: true,
        error: null,
        value: dosageVal as OcrReviewFieldValueMap[K],
        displayText: DOSAGE_FORM_LABELS[upper],
      };
    }

    case 'packQuantity': {
      const num = Number(trimmed);
      if (!Number.isFinite(num) || num <= 0) {
        return {
          valid: false,
          error: 'Pack quantity must be a positive number.',
          value: null,
          displayText: '',
        };
      }
      return {
        valid: true,
        error: null,
        value: num as OcrReviewFieldValueMap[K],
        displayText: String(num),
      };
    }

    case 'packUnit': {
      const upper = trimmed.toUpperCase() as MedicinePackUnit;
      if (!(upper in PACK_UNIT_LABELS)) {
        return {
          valid: false,
          error: 'Please select a valid pack unit.',
          value: null,
          displayText: '',
        };
      }
      const unitVal: AiPackUnitValue = {
        unit: upper,
        rawUnit: PACK_UNIT_LABELS[upper],
      };
      return {
        valid: true,
        error: null,
        value: unitVal as OcrReviewFieldValueMap[K],
        displayText: PACK_UNIT_LABELS[upper],
      };
    }

    case 'batchNumber': {
      if (trimmed.length > 100) {
        return {
          valid: false,
          error: 'Batch number must be 100 characters or less.',
          value: null,
          displayText: '',
        };
      }
      if (!/^[A-Za-z0-9\-/._\s]+$/.test(trimmed)) {
        return {
          valid: false,
          error: 'Batch number contains invalid characters.',
          value: null,
          displayText: '',
        };
      }
      return {
        valid: true,
        error: null,
        value: trimmed as OcrReviewFieldValueMap[K],
        displayText: trimmed,
      };
    }

    case 'manufacturingDate':
    case 'expiryDate': {
      const parsedDate = parseManualDateInput(trimmed);
      if (!parsedDate) {
        return {
          valid: false,
          error: 'Enter a valid date (e.g. Jul 2026, 07/2026, or 2026-07-15).',
          value: null,
          displayText: '',
        };
      }
      if (field === 'expiryDate' && context?.manufacturingDate) {
        if (compareExtractedDates(parsedDate, context.manufacturingDate) <= 0) {
          return {
            valid: false,
            error: 'Expiry date must be after manufacturing date.',
            value: null,
            displayText: '',
          };
        }
      }
      if (field === 'manufacturingDate' && context?.expiryDate) {
        if (compareExtractedDates(context.expiryDate, parsedDate) <= 0) {
          return {
            valid: false,
            error: 'Manufacturing date must be before expiry date.',
            value: null,
            displayText: '',
          };
        }
      }
      return {
        valid: true,
        error: null,
        value: parsedDate as OcrReviewFieldValueMap[K],
        displayText: formatOcrDateDisplay(parsedDate),
      };
    }

    case 'mrp': {
      if (NON_MRP_COMMERCIAL_REGEX.test(trimmed)) {
        return {
          valid: false,
          error: 'Enter MRP only — do not enter PTR, PTS, purchase rate, discount, or GST.',
          value: null,
          displayText: '',
        };
      }
      const cleaned = trimmed.replace(/^(?:₹|rs\.?|inr)\s*/i, '').replace(/,/g, '').trim();
      const amount = Number(cleaned);
      if (!cleaned || !Number.isFinite(amount) || amount < 0) {
        return {
          valid: false,
          error: 'MRP must be a valid non-negative amount (e.g. 257.00).',
          value: null,
          displayText: '',
        };
      }
      const mrpVal: OcrExtractedMrp = {
        amount,
        currency: context?.existingMrp?.currency ?? 'INR',
        currencySymbol: context?.existingMrp?.currencySymbol ?? '₹',
        priceBasis: context?.existingMrp?.priceBasis ?? 'PER_PACK',
        formatted: formatOcrMrpDisplay({
          amount,
          currency: 'INR',
          currencySymbol: '₹',
          priceBasis: 'PER_PACK',
          formatted: '',
        }),
      };
      return {
        valid: true,
        error: null,
        value: mrpVal as OcrReviewFieldValueMap[K],
        displayText: formatOcrMrpDisplay(mrpVal),
      };
    }

    default:
      return {
        valid: false,
        error: 'Unsupported field.',
        value: null,
        displayText: '',
      };
  }
}

/* -------------------------------------------------------------------------- */
/* Review State Computation & Confirmation                                     */
/* -------------------------------------------------------------------------- */

export function createInitialOcrReviewDraft(): OcrReviewDraftState {
  return {
    edits: {},
    verifiedFields: {},
    validationErrors: {},
    hasInteracted: false,
    isConfirmed: false,
    catalogueMatchResult: null,
    catalogueMatchUnavailableReason: null,
    selectedCatalogueCandidate: null,
  };
}

export function getEffectiveFieldValue<K extends ReconciledFieldName>(
  reconciled: ReconciledOcrResult,
  draft: OcrReviewDraftState,
  field: K,
): OcrReviewFieldValueMap[K] {
  const edit = draft.edits[field] as OcrReviewFieldEdit<OcrReviewFieldValueMap[K]> | undefined;
  if (edit !== undefined) {
    return edit.value;
  }
  return reconciled.fields[field].value as OcrReviewFieldValueMap[K];
}

export function isFieldConflictResolved(
  reconciled: ReconciledOcrResult,
  draft: OcrReviewDraftState,
  field: ReconciledFieldName,
): boolean {
  const f = reconciled.fields[field];
  if (f.status !== 'CONFLICT') return true;
  const edit = draft.edits[field];
  if (!edit) return false;
  return (
    edit.resolution === 'RESOLVED_LOCAL' ||
    edit.resolution === 'RESOLVED_AI' ||
    edit.resolution === 'MANUALLY_EDITED'
  );
}

export function isDateFieldRejectedDueToUncertainty(
  reconciled: ReconciledOcrResult,
  field: ReconciledFieldName,
): boolean {
  if (field !== 'manufacturingDate' && field !== 'expiryDate') {
    return false;
  }
  const recField = reconciled.fields[field];
  const rejectedCode =
    field === 'manufacturingDate'
      ? 'MANUFACTURING_DATE_REJECTED_UNCERTAIN'
      : 'EXPIRY_DATE_REJECTED_UNCERTAIN';
  const invalidCode =
    field === 'manufacturingDate'
      ? 'MANUFACTURING_DATE_INVALID'
      : 'EXPIRY_DATE_INVALID';

  const hasRejectionWarning = reconciled.validationWarnings.some(
    (w) =>
      w.field === field &&
      (w.code === rejectedCode ||
        w.code === invalidCode ||
        w.code === 'VALUE_REJECTED_BY_CERTAINTY'),
  );
  if (hasRejectionWarning) {
    return true;
  }
  return (
    recField.ai.value === null &&
    (recField.ai.certainty === 'UNCERTAIN' || recField.ai.certainty === 'UNREADABLE')
  );
}

export function isFieldVerificationComplete(
  reconciled: ReconciledOcrResult,
  draft: OcrReviewDraftState,
  field: ReconciledFieldName,
): boolean {
  const f = reconciled.fields[field];
  if (f.status === 'CONFLICT') {
    return isFieldConflictResolved(reconciled, draft, field);
  }
  if (isDateFieldRejectedDueToUncertainty(reconciled, field)) {
    return Boolean(draft.verifiedFields[field] || draft.edits[field]);
  }
  if (f.status === 'AI_ONLY' && f.value !== null) {
    return Boolean(draft.verifiedFields[field] || draft.edits[field]);
  }
  if (f.requiresVerification && f.value !== null) {
    return Boolean(draft.verifiedFields[field] || draft.edits[field]);
  }
  return true;
}

export interface OcrReviewSummary {
  status: OcrReviewStatus;
  statusLabel: string;
  unresolvedCriticalConflicts: ReconciledFieldName[];
  unresolvedConflicts: ReconciledFieldName[];
  unverifiedAiFields: ReconciledFieldName[];
  unverifiedRejectedDateFields: ReconciledFieldName[];
  validationErrorFields: ReconciledFieldName[];
  manuallyEditedFields: ReconciledFieldName[];
  canConfirm: boolean;
  blockReason: string | null;
}

export function computeOcrReviewSummary(
  reconciled: ReconciledOcrResult,
  draft: OcrReviewDraftState,
): OcrReviewSummary {
  const unresolvedCriticalConflicts: ReconciledFieldName[] = [];
  const unresolvedConflicts: ReconciledFieldName[] = [];
  const unverifiedAiFields: ReconciledFieldName[] = [];
  const unverifiedRejectedDateFields: ReconciledFieldName[] = [];
  const validationErrorFields: ReconciledFieldName[] = [];
  const manuallyEditedFields: ReconciledFieldName[] = [];

  for (const field of ALL_RECONCILED_FIELDS) {
    const recField = reconciled.fields[field];
    const edit = draft.edits[field];
    if (edit) {
      manuallyEditedFields.push(field);
    }
    if (draft.validationErrors[field]) {
      validationErrorFields.push(field);
    }
    if (recField.status === 'CONFLICT' && !isFieldConflictResolved(reconciled, draft, field)) {
      unresolvedConflicts.push(field);
      if (recField.isCritical) {
        unresolvedCriticalConflicts.push(field);
      }
    } else if (
      isDateFieldRejectedDueToUncertainty(reconciled, field) &&
      !draft.verifiedFields[field] &&
      !edit
    ) {
      unverifiedRejectedDateFields.push(field);
    } else if (
      recField.status === 'AI_ONLY' &&
      recField.value !== null &&
      !draft.verifiedFields[field] &&
      !edit
    ) {
      unverifiedAiFields.push(field);
    }
  }

  // Block confirmation if effective expiryDate is not strictly after manufacturingDate (AUD-022)
  const effectiveMfg = getEffectiveFieldValue(reconciled, draft, 'manufacturingDate');
  const effectiveExp = getEffectiveFieldValue(reconciled, draft, 'expiryDate');
  if (effectiveMfg && effectiveExp) {
    const mfgIso = formatDateForMedicineFormInput(effectiveMfg, 'manufacturing');
    const expIso = formatDateForMedicineFormInput(effectiveExp, 'expiry');
    const sameOrEarlierMonth =
      effectiveMfg.precision === 'MONTH_YEAR' &&
      effectiveExp.precision === 'MONTH_YEAR' &&
      effectiveMfg.year != null &&
      effectiveMfg.month != null &&
      effectiveExp.year != null &&
      effectiveExp.month != null &&
      effectiveExp.year * 12 + effectiveExp.month <= effectiveMfg.year * 12 + effectiveMfg.month;
    if ((sameOrEarlierMonth || expIso <= mfgIso) && !validationErrorFields.includes('expiryDate')) {
      validationErrorFields.push('expiryDate');
    }
  }

  let status: OcrReviewStatus;
  let canConfirm = true;
  let blockReason: string | null = null;

  if (
    draft.isConfirmed &&
    unresolvedConflicts.length === 0 &&
    validationErrorFields.length === 0 &&
    unverifiedAiFields.length === 0 &&
    unverifiedRejectedDateFields.length === 0
  ) {
    status = 'REVIEW_COMPLETED';
  } else if (unresolvedConflicts.length > 0) {
    status = 'CONFLICT_REQUIRES_RESOLUTION';
    canConfirm = false;
    if (unresolvedCriticalConflicts.length > 0) {
      blockReason = `Resolve ${unresolvedCriticalConflicts.length} critical ${
        unresolvedCriticalConflicts.length === 1 ? 'conflict' : 'conflicts'
      } before continuing.`;
    } else {
      blockReason = `Resolve ${unresolvedConflicts.length} conflicting ${
        unresolvedConflicts.length === 1 ? 'field' : 'fields'
      } before continuing.`;
    }
  } else if (validationErrorFields.length > 0) {
    status = 'NEEDS_VERIFICATION';
    canConfirm = false;
    blockReason = `Fix ${validationErrorFields.length} validation ${
      validationErrorFields.length === 1 ? 'error' : 'errors'
    } before continuing.`;
  } else if (unverifiedAiFields.length > 0 || unverifiedRejectedDateFields.length > 0) {
    status = 'NEEDS_VERIFICATION';
    canConfirm = false;
    if (unverifiedAiFields.length > 0 && unverifiedRejectedDateFields.length > 0) {
      blockReason = `Verify ${unverifiedAiFields.length} AI-extracted ${
        unverifiedAiFields.length === 1 ? 'field' : 'fields'
      } and ${unverifiedRejectedDateFields.length} rejected date ${
        unverifiedRejectedDateFields.length === 1 ? 'field' : 'fields'
      } before continuing.`;
    } else if (unverifiedRejectedDateFields.length > 0) {
      blockReason = `Verify or enter ${unverifiedRejectedDateFields.length} rejected date ${
        unverifiedRejectedDateFields.length === 1 ? 'field' : 'fields'
      } before continuing.`;
    } else {
      blockReason = `Verify ${unverifiedAiFields.length} AI-extracted ${
        unverifiedAiFields.length === 1 ? 'field' : 'fields'
      } before continuing.`;
    }
  } else if (!draft.hasInteracted && reconciled.overallStatus !== 'NO_DATA') {
    status = 'AWAITING_REVIEW';
    canConfirm = true;
  } else {
    status = 'READY_FOR_CONFIRMATION';
    canConfirm = true;
  }

  return {
    status,
    statusLabel: REVIEW_STATUS_LABELS[status],
    unresolvedCriticalConflicts,
    unresolvedConflicts,
    unverifiedAiFields,
    unverifiedRejectedDateFields,
    validationErrorFields,
    manuallyEditedFields,
    canConfirm,
    blockReason,
  };
}

export function buildConfirmedOcrReviewResult(
  sessionId: string,
  execution: AssistedOcrExecutionResult,
  draft: OcrReviewDraftState,
): ConfirmedOcrReviewResult {
  const reconciled = execution.reconciled;
  const summary = computeOcrReviewSummary(reconciled, draft);

  if (!summary.canConfirm) {
    throw new Error(summary.blockReason || 'OCR review cannot be confirmed yet.');
  }

  const reviewedFields = {} as Record<ReconciledFieldName, OcrReviewedField<unknown>>;
  const manuallyEditedFields: ReconciledFieldName[] = [];
  const resolvedConflictFields: ReconciledFieldName[] = [];

  for (const field of ALL_RECONCILED_FIELDS) {
    const recField = reconciled.fields[field] as ReconciledField<unknown>;
    const edit = draft.edits[field];
    const resolution: OcrReviewFieldResolution = edit ? edit.resolution : 'EXTRACTED';
    const isManuallyEdited = Boolean(edit && edit.resolution === 'MANUALLY_EDITED');
    const resolvedConflict = recField.status === 'CONFLICT' && Boolean(edit);

    if (isManuallyEdited) {
      manuallyEditedFields.push(field);
    }
    if (resolvedConflict) {
      resolvedConflictFields.push(field);
    }

    const isUnsafeUneditedAiDate =
      (field === 'manufacturingDate' || field === 'expiryDate') &&
      !edit &&
      recField.status === 'AI_ONLY' &&
      recField.ai.certainty !== 'CLEAR';

    reviewedFields[field] = {
      field,
      isCritical: recField.isCritical,
      value: edit ? edit.value : isUnsafeUneditedAiDate ? null : recField.value,
      originalValue: isUnsafeUneditedAiDate ? null : recField.value,
      originalStatus: recField.status,
      resolution,
      isManuallyEdited,
      verifiedByPharmacist: isDateFieldRejectedDueToUncertainty(reconciled, field)
        ? Boolean(draft.verifiedFields[field] || edit)
        : Boolean(draft.verifiedFields[field] || edit || recField.value !== null),
      local: { ...recField.local },
      ai: { ...recField.ai },
      conflictReason: recField.conflictReason,
      ambiguityReason: recField.ambiguityReason,
    };
  }

  return {
    sessionId,
    confirmedAt: new Date().toISOString(),
    reviewStatus: 'REVIEW_COMPLETED',
    clinicallyVerified: false,
    extractionSource: execution.source,
    fallbackUsed: execution.fallbackUsed,
    fallbackReason: execution.fallbackReason,
    originalExecution: execution,
    fields: reviewedFields as OcrReviewedFields,
    ingredients: reconciled.ingredients,
    resolvedComposition: reconciled.resolvedComposition ?? null,
    manuallyEditedFields,
    resolvedConflictFields,
    selectedCatalogueCandidate: draft.selectedCatalogueCandidate,
    catalogueMatchResult: draft.catalogueMatchResult,
  };
}

/* -------------------------------------------------------------------------- */
/* Safe Phase 3.1 Catalogue Match Request from Reviewed State                  */
/* -------------------------------------------------------------------------- */

/**
 * Builds a Phase 3.1 CatalogueMatchRequest from the current review state while
 * strictly preserving Phase C safety rules:
 * - Unresolved conflicted fields are NEVER passed as authoritative matching inputs.
 * - Unverified AI-only uncertain composition/strength are excluded.
 * - Preserves manufacturer vs marketer distinction.
 */
export function buildSafeCatalogueMatchRequestFromReview(
  reconciled: ReconciledOcrResult,
  draft: OcrReviewDraftState,
  maxCandidates?: number,
): CatalogueMatchRequest | null {
  const isSafe = (field: ReconciledFieldName, requireVerifiedIfUncertainAi: boolean): boolean => {
    const recField = reconciled.fields[field];
    const edit = draft.edits[field];
    if (draft.validationErrors[field]) return false;

    if (recField.status === 'CONFLICT' && !isFieldConflictResolved(reconciled, draft, field)) {
      return false;
    }

    const effective = getEffectiveFieldValue(reconciled, draft, field);
    if (effective === null || effective === undefined) return false;

    if (
      requireVerifiedIfUncertainAi &&
      !edit &&
      !draft.verifiedFields[field] &&
      recField.status === 'AI_ONLY' &&
      (recField.ai.certainty !== 'CLEAR' || recField.ambiguityReason !== null)
    ) {
      return false;
    }

    return true;
  };

  const medicineName = isSafe('medicineName', true)
    ? (getEffectiveFieldValue(reconciled, draft, 'medicineName') ?? '').trim() || null
    : null;

  const compositionText = isSafe('compositionText', true)
    ? (getEffectiveFieldValue(reconciled, draft, 'compositionText') ?? '').trim() || null
    : null;

  const strengthVal = isSafe('strength', true)
    ? getEffectiveFieldValue(reconciled, draft, 'strength')
    : null;
  const strength = strengthVal
    ? {
        displayText: strengthVal.displayText,
        components: strengthVal.components.map((c) => ({
          amount: c.amount,
          unit: c.unit,
          perAmount: c.perAmount,
          perUnit: c.perUnit,
          formatted: c.formatted,
        })),
      }
    : null;

  const dosageFormVal = isSafe('dosageForm', true)
    ? getEffectiveFieldValue(reconciled, draft, 'dosageForm')
    : null;
  const dosageForm = dosageFormVal?.form ?? null;

  const packQtyVal = isSafe('packQuantity', false)
    ? getEffectiveFieldValue(reconciled, draft, 'packQuantity')
    : null;
  const packUnitVal = isSafe('packUnit', false)
    ? getEffectiveFieldValue(reconciled, draft, 'packUnit')
    : null;
  const packSize =
    packQtyVal !== null && packUnitVal !== null
      ? { quantity: packQtyVal, unit: packUnitVal.unit }
      : null;

  const mfgVal = isSafe('manufacturer', false)
    ? getEffectiveFieldValue(reconciled, draft, 'manufacturer')
    : null;
  const mktVal = isSafe('marketer', false)
    ? getEffectiveFieldValue(reconciled, draft, 'marketer')
    : null;

  let manufacturer: CatalogueMatchRequest['manufacturer'] = null;
  if (mfgVal) {
    manufacturer = {
      name: mfgVal,
      role: 'MANUFACTURER',
      marketerName: mktVal ?? null,
    };
  } else if (
    reconciled.fields.manufacturer.status !== 'CONFLICT' &&
    mktVal
  ) {
    manufacturer = {
      name: mktVal,
      role: 'MARKETER',
      marketerName: mktVal,
    };
  }

  if (
    !medicineName &&
    !compositionText &&
    (!strength || strength.components.length === 0) &&
    !manufacturer?.name
  ) {
    return null;
  }

  return {
    medicineName,
    compositionText,
    strength,
    dosageForm,
    packSize,
    manufacturer,
    ...(typeof maxCandidates === 'number' ? { maxCandidates } : {}),
  };
}

/* -------------------------------------------------------------------------- */
/* Confirmed Review -> Existing MedicineForm Field Mapping                     */
/* -------------------------------------------------------------------------- */

export interface MappedMedicineFormSaltRow {
  id: string;
  saltId: string;
  name: string;
  amount: string;
  unit: CompositionSaltUnit;
  perAmount?: number | null;
  perUnit?: string | null;
}

export interface MappedMedicineFormValues {
  name?: string;
  form?: MedicineForm;
  shortDescription?: string;
  packQuantity?: string;
  packUnit?: MedicinePackUnit;
  directions?: string;
  warnings?: string;
  storageInstructions?: string;
  prescriptionRequired?: boolean;
  manufacturerName?: string;
  manufacturerId?: string | null;
  batchNumber?: string;
  manufacturingDate?: string;
  expiryDate?: string;
  mrp?: string;
  privateNotes?: string;
  routeOfAdministration?: string;
  concentrationBasis?: string;
  containerType?: string;
  saltRows?: MappedMedicineFormSaltRow[];
  populatedFieldLabels: string[];
}

function mapRawUnitStringToSaltUnit(rawUnit: string | null | undefined): CompositionSaltUnit {
  if (!rawUnit) return 'MG';
  const cleaned = rawUnit.trim().toLowerCase().replace(/\.$/, '');
  if (cleaned === 'mg') return 'MG';
  if (cleaned === 'mcg' || cleaned === 'µg' || cleaned === 'μg' || cleaned === 'ug') return 'MCG';
  if (cleaned === 'g' || cleaned === 'gm' || cleaned === 'gms' || cleaned === 'gram' || cleaned === 'grams') {
    return 'G';
  }
  if (cleaned === 'ml') return 'ML';
  if (cleaned === 'iu' || cleaned === 'i.u') return 'IU';
  if (cleaned.startsWith('%')) return 'PERCENT';
  return 'OTHER';
}

function getDaysInCalendarMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function formatDateForMedicineFormInput(
  date: OcrExtractedDate,
  kind: 'manufacturing' | 'expiry' = 'manufacturing',
): string {
  const m = String(date.month).padStart(2, '0');
  if (date.precision === 'FULL_DATE' && typeof date.day === 'number') {
    return `${date.year}-${m}-${String(date.day).padStart(2, '0')}`;
  }
  // Pharmaceutical convention: a month-only expiry (e.g. 07/2026) is valid through
  // the last calendar day of that month (2026-07-31), never day 01 (AUD-023).
  if (kind === 'expiry') {
    const lastDay = String(getDaysInCalendarMonth(date.year, date.month)).padStart(2, '0');
    return `${date.year}-${m}-${lastDay}`;
  }
  return `${date.year}-${m}-01`;
}

function findMatchingSalt(
  saltName: string,
  existingSalts: readonly PublicSalt[],
): PublicSalt | undefined {
  const target = saltName.trim().toLowerCase();
  if (!target) return undefined;
  return existingSalts.find((s) => s.name.trim().toLowerCase() === target);
}

function buildSaltRowsFromConfirmedReview(
  confirmed: ConfirmedOcrReviewResult,
  existingSalts: readonly PublicSalt[],
): MappedMedicineFormSaltRow[] | undefined {
  const isPharmacistOverride = (field: OcrReviewedField<unknown>): boolean =>
    field.isManuallyEdited ||
    field.resolution === 'RESOLVED_LOCAL' ||
    field.resolution === 'RESOLVED_AI';

  const compOverridden = isPharmacistOverride(confirmed.fields.compositionText);
  const strengthEdited = confirmed.fields.strength.isManuallyEdited;
  const strengthOverridden = isPharmacistOverride(confirmed.fields.strength);

  // 1. If pharmacist explicitly selected an existing catalogue candidate AND did NOT manually
  //    override composition or strength, use the candidate's canonical salts.
  //    Never allow a selected candidate to silently overwrite pharmacist manual edits or conflict resolutions.
  if (
    !compOverridden &&
    !strengthOverridden &&
    confirmed.selectedCatalogueCandidate &&
    confirmed.selectedCatalogueCandidate.composition.salts.length > 0
  ) {
    return confirmed.selectedCatalogueCandidate.composition.salts.map((s, idx) => ({
      id: `ocr-salt-row-${idx + 1}`,
      saltId: s.saltId,
      name: s.saltName,
      amount: String(s.amount),
      unit: s.unit,
    }));
  }

  const applyManualStrengthToRows = (
    rows: MappedMedicineFormSaltRow[],
  ): MappedMedicineFormSaltRow[] => {
    const editedComponents = confirmed.fields.strength.value?.components;
    if (!strengthEdited || !editedComponents || editedComponents.length === 0) {
      return rows;
    }
    return rows.map((row, idx) => {
      const comp = editedComponents[idx];
      if (!comp || !Number.isFinite(comp.amount)) {
        return row;
      }
      return {
        ...row,
        amount: String(comp.amount),
        unit: mapRawUnitStringToSaltUnit(comp.rawUnit || comp.unit),
      };
    });
  };

  // 2. If backend-resolved canonical composition proposal exists and composition was not manually replaced,
  //    prefer canonical Salt IDs and canonical names while preserving exact strengths & units without inventing missing values.
  const resolvedIngredients = confirmed.resolvedComposition?.ingredients;
  if (!compOverridden && resolvedIngredients && resolvedIngredients.length > 0) {
    const rows: MappedMedicineFormSaltRow[] = resolvedIngredients
      .filter((ing) => (ing.resolvedSaltName || ing.activeExpressionName || ing.printedName).trim().length > 0)
      .map((ing, idx) => {
        const matched =
          (ing.resolvedSaltId
            ? existingSalts.find((s) => s.id === ing.resolvedSaltId)
            : undefined) ??
          findMatchingSalt(ing.resolvedSaltName ?? ing.activeExpressionName, existingSalts);
        return {
          id: `ocr-salt-row-${idx + 1}`,
          saltId: ing.resolvedSaltId ?? matched?.id ?? '',
          name: ing.resolvedSaltName ?? matched?.name ?? ing.activeExpressionName.trim(),
          amount: ing.amount !== null && Number.isFinite(ing.amount) ? String(ing.amount) : '',
          unit: ing.unit ?? mapRawUnitStringToSaltUnit(ing.rawUnit),
          ...(ing.perAmount !== null && ing.perAmount !== undefined
            ? { perAmount: ing.perAmount }
            : {}),
          ...(ing.perUnit ? { perUnit: ing.perUnit } : {}),
        };
      });

    if (rows.length > 0) {
      return applyManualStrengthToRows(rows);
    }
  }

  // 2b. Fallback: structured AI ingredients when resolvedComposition is absent
  if (!compOverridden && confirmed.ingredients.length > 0) {
    const rows: MappedMedicineFormSaltRow[] = confirmed.ingredients
      .filter((ing) => ing.name.trim().length > 0)
      .map((ing, idx) => {
        const matched = findMatchingSalt(ing.name, existingSalts);
        return {
          id: `ocr-salt-row-${idx + 1}`,
          saltId: matched?.id ?? '',
          name: matched?.name ?? ing.name.trim(),
          amount: ing.amount !== null && Number.isFinite(ing.amount) ? String(ing.amount) : '',
          unit: mapRawUnitStringToSaltUnit(ing.unit),
          ...(ing.perAmount !== null && ing.perAmount !== undefined
            ? { perAmount: ing.perAmount }
            : {}),
          ...(ing.perUnit ? { perUnit: ing.perUnit } : {}),
        };
      });

    if (rows.length > 0) {
      return applyManualStrengthToRows(rows);
    }
  }

  // 3. Parse confirmed compositionText deterministically without inventing strengths
  const compText = confirmed.fields.compositionText.value?.trim();
  if (!compText) return undefined;

  const segments = compText
    .replace(/^(?:composition\s*[:.-]?\s*)?(?:each\s+[^:]{0,60}contains\s*[:.-]?\s*)/i, '')
    .split(/\s*(?:\+|;|,(?!\s*\d{3}\b)|\r?\n)\s*/g)
    .map((s) => s.trim())
    .filter(Boolean);

  const strengthRegex =
    /(\d+(?:\.\d+)?)\s*(million\s+spores|billion\s+spores|million\s+cfu|billion\s+cfu|cfu|mg|mcg|µg|μg|ug|gms?|grams?|g|ml|iu|i\.u\.?|%)/i;

  const parsedRows: MappedMedicineFormSaltRow[] = [];
  segments.forEach((seg, idx) => {
    const match = seg.match(strengthRegex);
    let rawName = match
      ? (seg.slice(0, match.index).trim() || seg.replace(match[0], '').trim())
      : seg;
    rawName = rawName
      .replace(/\b(?:i\.?p\.?|b\.?p\.?|u\.?s\.?p\.?)\b/gi, '')
      .replace(/^.*?\b(?:eq\.?\s*to|equivalent\s+to)\s+/i, '')
      .replace(/[:;,.-]+$/g, '')
      .replace(/\s+/g, ' ')
      .trim();

    if (!rawName) return;

    const matched = findMatchingSalt(rawName, existingSalts);
    const amount = match?.[1] ? match[1] : '';
    const unit = match?.[2] ? mapRawUnitStringToSaltUnit(match[2]) : 'MG';

    parsedRows.push({
      id: `ocr-salt-row-${idx + 1}`,
      saltId: matched?.id ?? '',
      name: matched?.name ?? rawName,
      amount,
      unit,
    });
  });

  return parsedRows.length > 0 ? applyManualStrengthToRows(parsedRows) : undefined;
}

/**
 * Maps ONLY pharmacist-confirmed review values to existing MedicineForm fields.
 * Never invents missing values, never substitutes marketer for manufacturer,
 * and respects ADMIN-only commercial field visibility.
 */
export function mapConfirmedReviewToMedicineFormValues(
  confirmed: ConfirmedOcrReviewResult,
  options: {
    existingSalts: readonly PublicSalt[];
    existingManufacturers: readonly PublicManufacturer[];
    isAdmin: boolean;
  },
): MappedMedicineFormValues {
  const mapped: MappedMedicineFormValues = {
    populatedFieldLabels: [],
  };

  const candidate = confirmed.selectedCatalogueCandidate;
  const { fields } = confirmed;
  const isOverride = (f: OcrReviewedField<unknown>): boolean =>
    f.isManuallyEdited || f.resolution === 'RESOLVED_LOCAL' || f.resolution === 'RESOLVED_AI';

  // Medicine Name — pharmacist manual edits & conflict resolutions always take precedence over selected catalogue candidate
  const nameVal = isOverride(fields.medicineName)
    ? fields.medicineName.value?.trim()
    : candidate?.name?.trim() || fields.medicineName.value?.trim();
  if (nameVal) {
    mapped.name = nameVal;
    mapped.populatedFieldLabels.push('Medicine Name');
  }

  // Dosage Form — preserve pharmacist manual edit / conflict resolution over candidate
  const formVal = isOverride(fields.dosageForm)
    ? (fields.dosageForm.value?.form ?? null)
    : (candidate?.form ?? fields.dosageForm.value?.form ?? null);
  if (formVal) {
    mapped.form = formVal;
    mapped.populatedFieldLabels.push('Dosage Form');
  }

  // Composition / Salts
  const saltRows = buildSaltRowsFromConfirmedReview(confirmed, options.existingSalts);
  if (saltRows && saltRows.length > 0) {
    mapped.saltRows = saltRows;
    mapped.populatedFieldLabels.push('Composition');
  }

  // Packaging — preserve pharmacist manual edits / conflict resolutions over candidate
  const packQtyVal = isOverride(fields.packQuantity)
    ? fields.packQuantity.value
    : (candidate?.packQuantity ?? fields.packQuantity.value);
  if (typeof packQtyVal === 'number' && Number.isFinite(packQtyVal) && packQtyVal > 0) {
    mapped.packQuantity = String(packQtyVal);
    mapped.populatedFieldLabels.push('Pack Quantity');
  }

  const packUnitVal = isOverride(fields.packUnit)
    ? (fields.packUnit.value?.unit ?? null)
    : (candidate?.packUnit ?? fields.packUnit.value?.unit ?? null);
  if (packUnitVal) {
    mapped.packUnit = packUnitVal;
    mapped.populatedFieldLabels.push('Pack Unit');
  }

  // Manufacturer (strictly separate from Marketer — never substitute Marketer, and preserve manual edit / conflict resolution!)
  const useCandidateMfg =
    !isOverride(fields.manufacturer) && Boolean(candidate?.manufacturer?.name?.trim());
  const mfgVal = useCandidateMfg
    ? candidate!.manufacturer.name.trim()
    : fields.manufacturer.value?.trim();
  if (mfgVal) {
    const matchedMfg = options.existingManufacturers.find(
      (m) => m.name.trim().toLowerCase() === mfgVal.toLowerCase(),
    );
    mapped.manufacturerName = matchedMfg?.name ?? mfgVal;
    mapped.manufacturerId = useCandidateMfg
      ? (candidate?.manufacturer?.id ?? matchedMfg?.id ?? null)
      : (matchedMfg?.id ?? null);
    mapped.populatedFieldLabels.push('Manufacturer');
  }

  // Batch & Shelf-life
  const batchVal = fields.batchNumber.value?.trim();
  if (batchVal) {
    mapped.batchNumber = batchVal;
    mapped.populatedFieldLabels.push('Batch Number');
  }

  const isSafeConfirmedDate = (
    dateField: OcrReviewedField<OcrExtractedDate | null>,
  ): boolean => {
    if (!dateField.value) return false;
    if (dateField.isManuallyEdited) return true;
    if (dateField.originalStatus === 'AI_ONLY' && dateField.ai.certainty !== 'CLEAR') {
      return false;
    }
    return true;
  };

  if (isSafeConfirmedDate(fields.manufacturingDate) && fields.manufacturingDate.value) {
    mapped.manufacturingDate = formatDateForMedicineFormInput(
      fields.manufacturingDate.value,
      'manufacturing',
    );
    mapped.populatedFieldLabels.push('Manufacturing Date');
  }

  if (isSafeConfirmedDate(fields.expiryDate) && fields.expiryDate.value) {
    mapped.expiryDate = formatDateForMedicineFormInput(fields.expiryDate.value, 'expiry');
    mapped.populatedFieldLabels.push('Expiry Date');
  }

  // Commercial MRP (ADMIN only)
  if (options.isAdmin && fields.mrp.value && Number.isFinite(fields.mrp.value.amount)) {
    mapped.mrp = String(fields.mrp.value.amount);
    mapped.populatedFieldLabels.push('MRP');
  }

  // Extended printed packaging fields (storage, schedule/Rx, directions, cautions, mfg licence, concentration basis, route)
  const aiExt = confirmed.originalExecution?.aiResponse?.extracted;
  const localExt = confirmed.originalExecution?.localParsed;

  const pickExtText = (
    aiField?: { value: string | null } | null,
    localField?: { value: string } | null,
  ): string | null => {
    const aiVal = aiField?.value?.trim();
    if (aiVal) return aiVal;
    const localVal = localField?.value?.trim();
    return localVal || null;
  };

  const genericNameVal = pickExtText(aiExt?.genericName, localExt?.genericName);
  if (
    genericNameVal &&
    (!mapped.name || genericNameVal.toLowerCase() !== mapped.name.toLowerCase())
  ) {
    mapped.shortDescription = genericNameVal;
    mapped.populatedFieldLabels.push('Short Description');
  }

  const storageVal = pickExtText(aiExt?.storageInstructions, localExt?.storageInstructions);
  if (storageVal) {
    mapped.storageInstructions = storageVal;
    mapped.populatedFieldLabels.push('Storage Instructions');
  }

  const rxAi = aiExt?.prescriptionRequired?.value;
  const rxLocal = localExt?.prescriptionRequired?.value;
  const rxVal = typeof rxAi === 'boolean' ? rxAi : typeof rxLocal === 'boolean' ? rxLocal : null;
  if (rxVal !== null) {
    mapped.prescriptionRequired = rxVal;
    mapped.populatedFieldLabels.push('Prescription Status');
  }

  const directionsVal = pickExtText(
    aiExt?.dosageDirectionsPrinted,
    localExt?.dosageDirectionsPrinted,
  );
  if (directionsVal) {
    mapped.directions = directionsVal;
    mapped.populatedFieldLabels.push('Directions');
  }

  const scheduleVal = pickExtText(aiExt?.scheduleWarning, localExt?.scheduleWarning);
  const cautionsVal = pickExtText(aiExt?.safetyCautionsPrinted, localExt?.safetyCautionsPrinted);
  const printedWarnings = [scheduleVal, cautionsVal]
    .filter((v): v is string => Boolean(v && v.trim()))
    .join('\n');
  if (printedWarnings) {
    mapped.warnings = printedWarnings;
    mapped.populatedFieldLabels.push('Warnings');
  }

  const routeVal = pickExtText(aiExt?.routeOfAdministration, localExt?.routeOfAdministration);
  if (routeVal) {
    mapped.routeOfAdministration = routeVal;
  }

  const basisVal =
    aiExt?.concentrationBasis?.value?.rawText?.trim() ||
    localExt?.concentrationBasis?.value?.rawText?.trim() ||
    null;
  if (basisVal) {
    mapped.concentrationBasis = basisVal;
  }

  const containerVal =
    aiExt?.containerType?.value?.container?.trim() ||
    localExt?.containerType?.value?.trim() ||
    null;
  if (containerVal) {
    mapped.containerType = containerVal;
  }

  // Record printed Mfg. Lic. No. and Marketer cleanly into privateNotes (ADMIN only) without replacing Manufacturer
  if (options.isAdmin) {
    const mfgLicVal = pickExtText(aiExt?.mfgLicenseNumber, localExt?.mfgLicenseNumber);
    const marketerVal = fields.marketer.value?.trim() || null;
    const noteParts: string[] = [];
    if (mfgLicVal) {
      noteParts.push(`Mfg. Lic. No.: ${mfgLicVal}`);
    }
    if (marketerVal && (!mapped.manufacturerName || marketerVal.toLowerCase() !== mapped.manufacturerName.toLowerCase())) {
      noteParts.push(`Marketed by: ${marketerVal}`);
    }
    if (noteParts.length > 0) {
      mapped.privateNotes = noteParts.join(' | ');
      mapped.populatedFieldLabels.push('Packaging Metadata Notes');
    }
  }

  return mapped;
}

export function isCriticalReviewField(field: ReconciledFieldName): boolean {
  return CRITICAL_RECONCILED_FIELDS.has(field);
}
