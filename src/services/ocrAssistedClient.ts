import { File } from 'expo-file-system';
import { isAiOcrEnabled } from '../config/env';
import type {
  CompositionSaltUnit,
  MedicineForm,
  MedicinePackUnit,
} from '../types/models';
import {
  OcrServiceError,
  type AiExtractedField,
  type AiExtractedMedicineData,
  type AiFieldCertainty,
  type AiIngredientItem,
  type AiMrpValue,
  type AiPackUnitValue,
  type AiStrengthComponent,
  type AiStrengthValue,
  type AssistedOcrApiResponse,
  type AssistedOcrExecutionResult,
  type AssistedOcrFallbackReason,
  type AssistedOcrOptions,
  type LocalOcrParseResult,
  type OcrExtractedDate,
  type OcrExtractedDosageForm,
  type OcrExtractedManufacturer,
  type OcrExtractedPackSize,
  type OcrImageInput,
  type OcrParseFieldName,
  type OcrRecognitionResult,
} from '../types/ocr';
import { apiClient, ApiError } from './api-client';
import {
  reconciledResultToSafeParseResult,
  reconcileOcrResults,
} from './ocrReconciler';

export const MAX_ASSISTED_OCR_IMAGES = 4;
export const ASSISTED_OCR_CLIENT_TIMEOUT_MS = 45_000;
export const DEFAULT_503_RETRY_DELAY_MS = 300;
const MAX_503_ATTEMPTS = 2; // 1 initial attempt + at most 1 retry for HTTP 503

const ALLOWED_ASSISTED_MIMES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'image/heic',
  'image/heif',
]);

const VALID_CERTAINTIES = new Set<AiFieldCertainty>([
  'CLEAR',
  'UNCERTAIN',
  'UNREADABLE',
  'NOT_VISIBLE',
]);

const VALID_MEDICINE_FORMS = new Set<MedicineForm>([
  'TABLET',
  'CAPSULE',
  'SYRUP',
  'LIQUID',
  'SUSPENSION',
  'OINTMENT',
  'CREAM',
  'GEL',
  'POWDER',
  'INJECTION',
  'DROPS',
  'SPRAY',
  'INHALER',
  'LOTION',
  'SOLUTION',
  'OTHER',
]);

const VALID_PACK_UNITS = new Set<MedicinePackUnit>([
  'TABLET',
  'CAPSULE',
  'ML',
  'MG',
  'G',
  'PIECE',
  'VIAL',
  'AMPULE',
  'BOTTLE',
  'TUBE',
  'SACHET',
  'OTHER',
]);

const VALID_SALT_UNITS = new Set<CompositionSaltUnit>([
  'MG',
  'MCG',
  'G',
  'ML',
  'IU',
  'PERCENT',
  'OTHER',
]);

const VALID_EXTRACTION_STATUSES = new Set([
  'EXTRACTED',
  'PARTIAL',
  'AMBIGUOUS',
  'EMPTY',
]);

const ALL_LOCAL_PARSE_FIELDS: readonly OcrParseFieldName[] = [
  'medicineName',
  'compositionText',
  'strength',
  'dosageForm',
  'packSize',
  'batchNumber',
  'manufacturingDate',
  'expiryDate',
  'mrp',
  'manufacturer',
];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function isNullableString(value: unknown): value is string | null {
  return value === null || typeof value === 'string';
}

function isPositiveFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0;
}

function isValidCalendarDateValue(value: unknown): value is OcrExtractedDate {
  if (!isRecord(value)) return false;
  const { year, month, day, precision, normalized, rawText } = value;
  if (
    typeof year !== 'number' ||
    !Number.isInteger(year) ||
    year < 1970 ||
    year > 2100
  ) {
    return false;
  }
  if (
    typeof month !== 'number' ||
    !Number.isInteger(month) ||
    month < 1 ||
    month > 12
  ) {
    return false;
  }
  if (precision !== 'MONTH_YEAR' && precision !== 'FULL_DATE') {
    return false;
  }
  if (precision === 'MONTH_YEAR') {
    if (day !== null) return false;
  } else {
    if (typeof day !== 'number' || !Number.isInteger(day) || day < 1) return false;
    const maxDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
    if (day > maxDay) return false;
  }
  if (!isNonEmptyString(normalized) || !isNonEmptyString(rawText)) {
    return false;
  }
  return true;
}

function isValidStrengthComponent(value: unknown): value is AiStrengthComponent {
  if (!isRecord(value)) return false;
  if (!isPositiveFiniteNumber(value.amount)) return false;
  if (typeof value.unit !== 'string' || !VALID_SALT_UNITS.has(value.unit as CompositionSaltUnit)) {
    return false;
  }
  if (!isNonEmptyString(value.rawUnit) || !isNonEmptyString(value.formatted)) {
    return false;
  }
  if (value.perAmount !== null && !isPositiveFiniteNumber(value.perAmount)) {
    return false;
  }
  if (
    value.perUnit !== null &&
    (typeof value.perUnit !== 'string' ||
      !VALID_SALT_UNITS.has(value.perUnit as CompositionSaltUnit))
  ) {
    return false;
  }
  if (!isNullableString(value.rawPerUnit)) return false;
  return true;
}

function isValidStrengthValue(value: unknown): value is AiStrengthValue {
  if (!isRecord(value)) return false;
  if (!isNonEmptyString(value.displayText)) return false;
  if (!Array.isArray(value.components)) return false;
  return value.components.every(isValidStrengthComponent);
}

function isValidDosageFormValue(value: unknown): value is OcrExtractedDosageForm {
  if (!isRecord(value)) return false;
  return (
    typeof value.form === 'string' &&
    VALID_MEDICINE_FORMS.has(value.form as MedicineForm) &&
    isNonEmptyString(value.rawText)
  );
}

function isValidPackUnitValue(value: unknown): value is AiPackUnitValue {
  if (!isRecord(value)) return false;
  return (
    typeof value.unit === 'string' &&
    VALID_PACK_UNITS.has(value.unit as MedicinePackUnit) &&
    isNonEmptyString(value.rawUnit)
  );
}

function isValidMrpValue(value: unknown): value is AiMrpValue {
  if (!isRecord(value)) return false;
  if (!isPositiveFiniteNumber(value.amount)) return false;
  if (value.currency !== null && value.currency !== 'INR') return false;
  if (!isNullableString(value.currencySymbol)) return false;
  if (
    value.priceBasis !== 'PER_PACK' &&
    value.priceBasis !== 'PER_UNIT' &&
    value.priceBasis !== 'UNKNOWN'
  ) {
    return false;
  }
  if (!isNullableString(value.priceBasisText)) return false;
  if (!isNonEmptyString(value.formatted)) return false;
  return true;
}

function isValidIngredientItem(value: unknown): value is AiIngredientItem {
  if (!isRecord(value)) return false;
  if (!isNonEmptyString(value.rawText) || !isNonEmptyString(value.name)) {
    return false;
  }
  if (!isNullableString(value.strengthText)) return false;
  if (value.amount !== null && !isPositiveFiniteNumber(value.amount)) return false;
  if (!isNullableString(value.unit)) return false;
  if (
    value.perAmount !== undefined &&
    value.perAmount !== null &&
    !isPositiveFiniteNumber(value.perAmount)
  ) {
    return false;
  }
  if (value.perUnit !== undefined && !isNullableString(value.perUnit)) {
    return false;
  }
  if (typeof value.isEquivalentExpression !== 'boolean') return false;
  if (
    value.sourceImageIndex !== null &&
    (typeof value.sourceImageIndex !== 'number' ||
      !Number.isInteger(value.sourceImageIndex) ||
      value.sourceImageIndex < 0)
  ) {
    return false;
  }
  return true;
}

function isValidAiField<T>(
  raw: unknown,
  valueValidator: (val: unknown) => val is T,
): raw is AiExtractedField<T> {
  if (!isRecord(raw)) return false;
  if (
    typeof raw.certainty !== 'string' ||
    !VALID_CERTAINTIES.has(raw.certainty as AiFieldCertainty)
  ) {
    return false;
  }
  if (!isNullableString(raw.supportingText)) return false;
  if (!isNullableString(raw.ambiguityNote)) return false;
  if (
    raw.sourceImageIndex !== null &&
    (typeof raw.sourceImageIndex !== 'number' ||
      !Number.isInteger(raw.sourceImageIndex) ||
      raw.sourceImageIndex < 0 ||
      raw.sourceImageIndex >= MAX_ASSISTED_OCR_IMAGES)
  ) {
    return false;
  }
  if (raw.value !== null && !valueValidator(raw.value)) {
    return false;
  }
  return true;
}

function enforceClientDateSafetyGate(
  response: AssistedOcrApiResponse,
): AssistedOcrApiResponse {
  const validationErrors = [...response.validationErrors];
  const missingFieldsSet = new Set(response.missingFields);
  let mutatedDate = false;

  const sanitizeDateField = (
    fieldName: 'manufacturingDate' | 'expiryDate',
    field: AiExtractedField<OcrExtractedDate>,
  ): AiExtractedField<OcrExtractedDate> => {
    if (field.value === null) {
      return field;
    }

    const rejectedCode =
      fieldName === 'manufacturingDate'
        ? 'MANUFACTURING_DATE_REJECTED_UNCERTAIN'
        : 'EXPIRY_DATE_REJECTED_UNCERTAIN';
    const invalidCode =
      fieldName === 'manufacturingDate'
        ? 'MANUFACTURING_DATE_INVALID'
        : 'EXPIRY_DATE_INVALID';

    if (!isValidCalendarDateValue(field.value)) {
      mutatedDate = true;
      missingFieldsSet.add(fieldName);
      if (!validationErrors.some((e) => e.field === fieldName && e.code === invalidCode)) {
        validationErrors.push({
          field: fieldName,
          code: invalidCode,
          message: `Rejected invalid ${fieldName} date value on mobile client safety gate.`,
          sourceImageIndex: field.sourceImageIndex,
          supportingText: field.supportingText,
        });
      }
      return {
        ...field,
        value: null,
        certainty: field.certainty === 'CLEAR' ? 'UNCERTAIN' : field.certainty,
        ambiguityNote: field.ambiguityNote ?? 'Rejected invalid calendar date.',
      };
    }

    if (field.certainty !== 'CLEAR') {
      mutatedDate = true;
      missingFieldsSet.add(fieldName);
      const hasRejection = validationErrors.some(
        (e) =>
          e.field === fieldName &&
          (e.code === rejectedCode || e.code === 'VALUE_REJECTED_BY_CERTAINTY'),
      );
      if (!hasRejection) {
        validationErrors.push({
          field: fieldName,
          code: rejectedCode,
          message: `Rejected ${fieldName} value because certainty was ${field.certainty} (only CLEAR dates are permitted as usable values).`,
          sourceImageIndex: field.sourceImageIndex,
          supportingText: field.supportingText,
        });
      }
      const rejectionReason = `Rejected as usable date because certainty was ${field.certainty}.`;
      const combinedNote = field.ambiguityNote
        ? field.ambiguityNote.includes('Rejected as usable date')
          ? field.ambiguityNote
          : `${field.ambiguityNote} (${rejectionReason})`
        : rejectionReason;

      return {
        ...field,
        value: null,
        ambiguityNote: combinedNote,
      };
    }

    return field;
  };

  const manufacturingDate = sanitizeDateField(
    'manufacturingDate',
    response.extracted.manufacturingDate,
  );
  const expiryDate = sanitizeDateField('expiryDate', response.extracted.expiryDate);

  if (!mutatedDate) {
    return response;
  }

  const missingFields = Array.from(missingFieldsSet);
  const fieldsExtractedCount = Math.max(0, 12 - missingFields.length);

  return {
    ...response,
    extracted: {
      ...response.extracted,
      manufacturingDate,
      expiryDate,
    },
    validationErrors,
    missingFields,
    fieldsExtractedCount,
    status: response.status === 'EXTRACTED' || response.status === 'PARTIAL' ? 'AMBIGUOUS' : response.status,
  };
}

/**
 * Strictly validates the backend POST /api/v1/ocr/extract-assisted response against
 * the expected mobile contract. Returns null if malformed or structurally invalid.
 * Also enforces the deterministic date safety gate as mobile-side defence in depth.
 */
export function validateAssistedOcrApiResponse(
  data: unknown,
): AssistedOcrApiResponse | null {
  if (!isRecord(data)) return null;

  if (data.extractionMethod !== 'AI_ASSISTED') return null;
  if (data.provider !== 'gemini') return null;
  if (!isNonEmptyString(data.model) || !isNonEmptyString(data.promptVersion)) {
    return null;
  }
  if (
    typeof data.photosProcessed !== 'number' ||
    !Number.isInteger(data.photosProcessed) ||
    data.photosProcessed < 1 ||
    data.photosProcessed > MAX_ASSISTED_OCR_IMAGES
  ) {
    return null;
  }
  if (typeof data.durationMs !== 'number' || !Number.isFinite(data.durationMs) || data.durationMs < 0) {
    return null;
  }
  if (
    typeof data.attempts !== 'number' ||
    !Number.isInteger(data.attempts) ||
    data.attempts < 1
  ) {
    return null;
  }
  if (
    typeof data.status !== 'string' ||
    !VALID_EXTRACTION_STATUSES.has(data.status)
  ) {
    return null;
  }
  if (
    !Array.isArray(data.validationErrors) ||
    !Array.isArray(data.ambiguities) ||
    !Array.isArray(data.conflicts) ||
    !Array.isArray(data.missingFields)
  ) {
    return null;
  }

  const validValidationErrors = data.validationErrors.every(
    (item) =>
      isRecord(item) &&
      typeof item.field === 'string' &&
      typeof item.code === 'string' &&
      typeof item.message === 'string',
  );
  const validAmbiguities = data.ambiguities.every(
    (item) =>
      isRecord(item) &&
      typeof item.field === 'string' &&
      typeof item.reason === 'string',
  );
  const validConflicts = data.conflicts.every(
    (item) =>
      isRecord(item) &&
      typeof item.field === 'string' &&
      Array.isArray(item.values),
  );
  const validMissingFields = data.missingFields.every(
    (item) => typeof item === 'string',
  );
  if (
    !validValidationErrors ||
    !validAmbiguities ||
    !validConflicts ||
    !validMissingFields
  ) {
    return null;
  }

  const extracted = data.extracted;
  if (!isRecord(extracted)) return null;

  if (!isValidAiField(extracted.medicineName, isNonEmptyString)) return null;
  if (!isValidAiField(extracted.compositionText, isNonEmptyString)) return null;
  if (!isValidAiField(extracted.strength, isValidStrengthValue)) return null;
  if (!isValidAiField(extracted.dosageForm, isValidDosageFormValue)) return null;
  if (!isValidAiField(extracted.packQuantity, isPositiveFiniteNumber)) return null;
  if (!isValidAiField(extracted.packUnit, isValidPackUnitValue)) return null;
  if (!isValidAiField(extracted.batchNumber, isNonEmptyString)) return null;
  if (!isValidAiField(extracted.manufacturingDate, isValidCalendarDateValue)) return null;
  if (!isValidAiField(extracted.expiryDate, isValidCalendarDateValue)) return null;
  if (!isValidAiField(extracted.mrp, isValidMrpValue)) return null;
  if (!isValidAiField(extracted.manufacturer, isNonEmptyString)) return null;
  if (!isValidAiField(extracted.marketer, isNonEmptyString)) return null;

  if (
    !Array.isArray(extracted.ingredients) ||
    !extracted.ingredients.every(isValidIngredientItem)
  ) {
    return null;
  }
  if (
    typeof extracted.ingredientCount !== 'number' ||
    !Number.isInteger(extracted.ingredientCount) ||
    extracted.ingredientCount !== extracted.ingredients.length
  ) {
    return null;
  }

  return enforceClientDateSafetyGate(data as unknown as AssistedOcrApiResponse);
}

/**
 * Merges validated AI extraction values into the Phase 2 LocalOcrParseResult while
 * strictly obeying the rule: AI null fields MUST NEVER overwrite non-null local values.
 */
export function mergeAiWithLocalParseResult(
  localParsed: LocalOcrParseResult,
  aiResponse: AssistedOcrApiResponse,
): LocalOcrParseResult {
  const ai: AiExtractedMedicineData = aiResponse.extracted;

  const medicineName =
    ai.medicineName.value !== null
      ? {
          value: ai.medicineName.value,
          sourceImageIndex: ai.medicineName.sourceImageIndex ?? 0,
          matchedText: ai.medicineName.supportingText ?? ai.medicineName.value,
          confidence: null,
        }
      : localParsed.medicineName;

  const compositionText =
    ai.compositionText.value !== null
      ? {
          value: ai.compositionText.value,
          sourceImageIndex: ai.compositionText.sourceImageIndex ?? 0,
          matchedText: ai.compositionText.supportingText ?? ai.compositionText.value,
          confidence: null,
        }
      : localParsed.compositionText;

  const strength =
    ai.strength.value !== null
      ? {
          value: {
            displayText: ai.strength.value.displayText,
            components: ai.strength.value.components.map((c) => ({
              amount: c.amount,
              unit: c.unit,
              rawUnit: c.rawUnit,
              ...(c.perAmount !== null ? { perAmount: c.perAmount } : {}),
              ...(c.perUnit !== null ? { perUnit: c.perUnit } : {}),
              ...(c.rawPerUnit !== null ? { rawPerUnit: c.rawPerUnit } : {}),
              formatted: c.formatted,
            })),
          },
          sourceImageIndex: ai.strength.sourceImageIndex ?? 0,
          matchedText: ai.strength.supportingText ?? ai.strength.value.displayText,
          confidence: null,
        }
      : localParsed.strength;

  const dosageForm =
    ai.dosageForm.value !== null
      ? {
          value: {
            form: ai.dosageForm.value.form,
            rawText: ai.dosageForm.value.rawText,
          },
          sourceImageIndex: ai.dosageForm.sourceImageIndex ?? 0,
          matchedText: ai.dosageForm.supportingText ?? ai.dosageForm.value.rawText,
          confidence: null,
        }
      : localParsed.dosageForm;

  let packSize = localParsed.packSize;
  if (ai.packQuantity.value !== null && ai.packUnit.value !== null) {
    const combinedPack: OcrExtractedPackSize = {
      quantity: ai.packQuantity.value,
      unit: ai.packUnit.value.unit,
      rawUnit: ai.packUnit.value.rawUnit,
      displayText: `${ai.packQuantity.value} ${ai.packUnit.value.rawUnit}`,
    };
    packSize = {
      value: combinedPack,
      sourceImageIndex:
        ai.packQuantity.sourceImageIndex ?? ai.packUnit.sourceImageIndex ?? 0,
      matchedText:
        ai.packQuantity.supportingText ??
        ai.packUnit.supportingText ??
        combinedPack.displayText,
      confidence: null,
    };
  }

  const batchNumber =
    ai.batchNumber.value !== null
      ? {
          value: ai.batchNumber.value,
          sourceImageIndex: ai.batchNumber.sourceImageIndex ?? 0,
          matchedText: ai.batchNumber.supportingText ?? ai.batchNumber.value,
          confidence: null,
        }
      : localParsed.batchNumber;

  const manufacturingDate =
    ai.manufacturingDate.value !== null &&
    ai.manufacturingDate.certainty === 'CLEAR' &&
    isValidCalendarDateValue(ai.manufacturingDate.value)
      ? {
          value: { ...ai.manufacturingDate.value },
          sourceImageIndex: ai.manufacturingDate.sourceImageIndex ?? 0,
          matchedText:
            ai.manufacturingDate.supportingText ?? ai.manufacturingDate.value.rawText,
          confidence: null,
        }
      : localParsed.manufacturingDate;

  const expiryDate =
    ai.expiryDate.value !== null &&
    ai.expiryDate.certainty === 'CLEAR' &&
    isValidCalendarDateValue(ai.expiryDate.value)
      ? {
          value: { ...ai.expiryDate.value },
          sourceImageIndex: ai.expiryDate.sourceImageIndex ?? 0,
          matchedText: ai.expiryDate.supportingText ?? ai.expiryDate.value.rawText,
          confidence: null,
        }
      : localParsed.expiryDate;

  const mrp =
    ai.mrp.value !== null
      ? {
          value: {
            amount: ai.mrp.value.amount,
            currency: ai.mrp.value.currency,
            currencySymbol: ai.mrp.value.currencySymbol,
            priceBasis: ai.mrp.value.priceBasis,
            formatted: ai.mrp.value.formatted,
          },
          sourceImageIndex: ai.mrp.sourceImageIndex ?? 0,
          matchedText: ai.mrp.supportingText ?? ai.mrp.value.formatted,
          confidence: null,
        }
      : localParsed.mrp;

  // Preserve manufacturer & marketer distinction cleanly without losing local values when AI returns null
  let manufacturer = localParsed.manufacturer;
  const aiMfgName = ai.manufacturer.value;
  const aiMktName = ai.marketer.value;
  const localMfg = localParsed.manufacturer?.value;

  if (aiMfgName !== null || aiMktName !== null) {
    const resolvedMfgName =
      aiMfgName ??
      (localMfg && localMfg.role !== 'MARKETER' ? localMfg.name : null);
    const resolvedMktName = aiMktName ?? localMfg?.marketerName ?? null;

    if (resolvedMfgName) {
      const mfgValue: OcrExtractedManufacturer = {
        name: resolvedMfgName,
        role: 'MANUFACTURER',
        marketerName: resolvedMktName,
        marketerSourceImageIndex:
          ai.marketer.sourceImageIndex ?? localMfg?.marketerSourceImageIndex ?? null,
        marketerMatchedText:
          ai.marketer.supportingText ?? localMfg?.marketerMatchedText ?? null,
      };
      manufacturer = {
        value: mfgValue,
        sourceImageIndex:
          ai.manufacturer.sourceImageIndex ??
          localParsed.manufacturer?.sourceImageIndex ??
          0,
        matchedText:
          ai.manufacturer.supportingText ??
          localParsed.manufacturer?.matchedText ??
          resolvedMfgName,
        confidence: null,
      };
    } else if (resolvedMktName) {
      const mktValue: OcrExtractedManufacturer = {
        name: resolvedMktName,
        role: 'MARKETER',
        marketerName: resolvedMktName,
        marketerSourceImageIndex:
          ai.marketer.sourceImageIndex ?? localMfg?.marketerSourceImageIndex ?? null,
        marketerMatchedText:
          ai.marketer.supportingText ?? localMfg?.marketerMatchedText ?? null,
      };
      manufacturer = {
        value: mktValue,
        sourceImageIndex: ai.marketer.sourceImageIndex ?? 0,
        matchedText: ai.marketer.supportingText ?? resolvedMktName,
        confidence: null,
      };
    }
  }

  const mergedFields: Record<OcrParseFieldName, unknown> = {
    medicineName,
    compositionText,
    strength,
    dosageForm,
    packSize,
    batchNumber,
    manufacturingDate,
    expiryDate,
    mrp,
    manufacturer,
  };

  const missingFields = ALL_LOCAL_PARSE_FIELDS.filter((f) => mergedFields[f] === null);
  const extractedCount = ALL_LOCAL_PARSE_FIELDS.length - missingFields.length;

  let status: LocalOcrParseResult['status'];
  if (extractedCount === 0) {
    status = 'EMPTY';
  } else if (
    aiResponse.conflicts.length > 0 ||
    aiResponse.ambiguities.length > 0 ||
    localParsed.conflictingFields.length > 0 ||
    localParsed.ambiguousFields.length > 0
  ) {
    status = 'AMBIGUOUS';
  } else if (missingFields.length === 0) {
    status = 'EXTRACTED';
  } else {
    status = 'PARTIAL';
  }

  const mergeTextField = (
    aiField: AiExtractedField<string> | undefined,
    localField: LocalOcrParseResult['storageInstructions'],
  ) =>
    aiField && aiField.value !== null
      ? {
          value: aiField.value,
          sourceImageIndex: aiField.sourceImageIndex ?? 0,
          matchedText: aiField.supportingText ?? aiField.value,
          confidence: null,
        }
      : localField;

  const storageInstructions = mergeTextField(
    ai.storageInstructions,
    localParsed.storageInstructions,
  );
  const scheduleWarning = mergeTextField(
    ai.scheduleWarning,
    localParsed.scheduleWarning,
  );
  const mfgLicenseNumber = mergeTextField(
    ai.mfgLicenseNumber,
    localParsed.mfgLicenseNumber,
  );
  const routeOfAdministration = mergeTextField(
    ai.routeOfAdministration,
    localParsed.routeOfAdministration,
  );
  const genericName = mergeTextField(ai.genericName, localParsed.genericName);
  const dosageDirectionsPrinted = mergeTextField(
    ai.dosageDirectionsPrinted,
    localParsed.dosageDirectionsPrinted,
  );
  const safetyCautionsPrinted = mergeTextField(
    ai.safetyCautionsPrinted,
    localParsed.safetyCautionsPrinted,
  );
  const prescriptionRequired =
    ai.prescriptionRequired && ai.prescriptionRequired.value !== null
      ? {
          value: ai.prescriptionRequired.value,
          sourceImageIndex: ai.prescriptionRequired.sourceImageIndex ?? 0,
          matchedText:
            ai.prescriptionRequired.supportingText ??
            (ai.prescriptionRequired.value ? 'Rx' : 'OTC'),
          confidence: null,
        }
      : localParsed.prescriptionRequired;
  const concentrationBasis =
    ai.concentrationBasis && ai.concentrationBasis.value !== null
      ? {
          value: {
            rawText: ai.concentrationBasis.value.rawText,
            perAmount: ai.concentrationBasis.value.perAmount ?? 5,
            perUnit: ai.concentrationBasis.value.perUnit ?? 'ML',
            rawPerUnit: ai.concentrationBasis.value.rawPerUnit ?? 'ml',
          },
          sourceImageIndex: ai.concentrationBasis.sourceImageIndex ?? 0,
          matchedText:
            ai.concentrationBasis.supportingText ??
            ai.concentrationBasis.value.rawText,
          confidence: null,
        }
      : localParsed.concentrationBasis;
  const containerType =
    ai.containerType && ai.containerType.value !== null
      ? {
          value: ai.containerType.value.container,
          sourceImageIndex: ai.containerType.sourceImageIndex ?? 0,
          matchedText:
            ai.containerType.supportingText ?? ai.containerType.value.rawText,
          confidence: null,
        }
      : localParsed.containerType;

  return {
    ...localParsed,
    medicineName,
    compositionText,
    strength,
    dosageForm,
    packSize,
    batchNumber,
    manufacturingDate,
    expiryDate,
    mrp,
    manufacturer,
    ...(storageInstructions !== undefined ? { storageInstructions } : {}),
    ...(scheduleWarning !== undefined ? { scheduleWarning } : {}),
    ...(prescriptionRequired !== undefined ? { prescriptionRequired } : {}),
    ...(mfgLicenseNumber !== undefined ? { mfgLicenseNumber } : {}),
    ...(routeOfAdministration !== undefined ? { routeOfAdministration } : {}),
    ...(concentrationBasis !== undefined ? { concentrationBasis } : {}),
    ...(containerType !== undefined ? { containerType } : {}),
    ...(genericName !== undefined ? { genericName } : {}),
    ...(dosageDirectionsPrinted !== undefined ? { dosageDirectionsPrinted } : {}),
    ...(safetyCautionsPrinted !== undefined ? { safetyCautionsPrinted } : {}),
    missingFields,
    status,
  };
}

function inferImageMimeType(input: OcrImageInput): string {
  const supplied = input.mimeType?.trim().toLowerCase();
  if (supplied && ALLOWED_ASSISTED_MIMES.has(supplied)) {
    return supplied === 'image/jpg' ? 'image/jpeg' : supplied;
  }

  const candidatePath = (input.fileName ?? input.uri ?? '').split(/[?#]/)[0].toLowerCase();
  if (candidatePath.endsWith('.png')) return 'image/png';
  if (candidatePath.endsWith('.webp')) return 'image/webp';
  if (candidatePath.endsWith('.heic')) return 'image/heic';
  if (candidatePath.endsWith('.heif')) return 'image/heif';
  return 'image/jpeg';
}

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(buffer).toString('base64');
  }
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;
  const chunks: string[] = [];
  for (let i = 0; i < bytes.byteLength; i += chunkSize) {
    chunks.push(String.fromCharCode(...bytes.subarray(i, i + chunkSize)));
  }
  return btoa(chunks.join(''));
}

async function readLocalImageAsBase64(
  input: OcrImageInput,
): Promise<{ base64: string; mimeType: string; label?: string }> {
  const mimeType = inferImageMimeType(input);

  if (typeof input.base64 === 'string' && input.base64.trim().length > 0) {
    return {
      base64: input.base64.trim(),
      mimeType,
      ...(input.label ? { label: input.label } : {}),
    };
  }

  // Primary: Expo SDK 57 File API
  try {
    const file = new File(input.uri);
    const base64Fn = (file as unknown as { base64?: () => Promise<string> }).base64;
    if (typeof base64Fn === 'function') {
      const encoded = await base64Fn.call(file);
      if (typeof encoded === 'string' && encoded.trim().length > 0) {
        return {
          base64: encoded.trim(),
          mimeType,
          ...(input.label ? { label: input.label } : {}),
        };
      }
    }
  } catch {
    // Fall through to fetch fallback
  }

  // Secondary: local URI fetch -> ArrayBuffer -> base64
  const response = await fetch(input.uri);
  if (response && typeof response.arrayBuffer === 'function') {
    const buffer = await response.arrayBuffer();
    if (buffer && buffer.byteLength > 0) {
      return {
        base64: arrayBufferToBase64(buffer),
        mimeType,
        ...(input.label ? { label: input.label } : {}),
      };
    }
  }

  throw new Error('Unable to read local packaging image for AI extraction');
}

function isDeviceOffline(option?: boolean | (() => boolean)): boolean {
  if (typeof option === 'boolean') {
    return !option;
  }
  if (typeof option === 'function') {
    try {
      return !option();
    } catch {
      return false;
    }
  }
  if (typeof navigator !== 'undefined' && typeof navigator.onLine === 'boolean') {
    return !navigator.onLine;
  }
  return false;
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise<void>((resolve, reject) => {
    if (signal?.aborted) {
      reject(new OcrServiceError('SCAN_CANCELLED', 'Scan was cancelled.'));
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new OcrServiceError('SCAN_CANCELLED', 'Scan was cancelled.'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

export function isFallbackReasonRetryable(reason: AssistedOcrFallbackReason | null): boolean {
  switch (reason) {
    case 'RATE_LIMITED':
    case 'SERVICE_UNAVAILABLE':
    case 'TIMEOUT':
    case 'NETWORK_ERROR':
    case 'INVALID_RESPONSE':
    case 'SCHEMA_VALIDATION_FAILED':
    case 'PROVIDER_ERROR':
      return true;
    default:
      return false;
  }
}

function classifyFailureForFallback(error: unknown): {
  reason: AssistedOcrFallbackReason;
  message: string;
  shouldRetry503: boolean;
  retryableByUser: boolean;
  retryAfterMs?: number;
} {
  if (error instanceof ApiError) {
    const details =
      error.details && typeof error.details === 'object' && !Array.isArray(error.details)
        ? (error.details as {
            category?: string;
            retryable?: boolean;
            alreadyRetried?: boolean;
            retryAfterMs?: number;
            invalidModelConfig?: boolean;
            configError?: boolean;
          })
        : undefined;

    if (error.code === 'AI_DISABLED' || error.code === 'AI_NOT_CONFIGURED') {
      return {
        reason: 'AI_DISABLED',
        message: 'AI extraction is disabled or not configured on the server. Using local on-device OCR result.',
        shouldRetry503: false,
        retryableByUser: false,
      };
    }

    if (details?.invalidModelConfig) {
      return {
        reason: 'AUTH_OR_CONFIG_ERROR',
        message:
          'The configured Gemini AI model is unavailable or unsupported on the server. Contact an administrator. Using local on-device OCR result.',
        shouldRetry503: false,
        retryableByUser: false,
      };
    }

    if (
      error.statusCode === 401 ||
      error.statusCode === 403 ||
      error.code === 'AI_AUTH_ERROR' ||
      error.code === 'UNAUTHENTICATED' ||
      error.code === 'FORBIDDEN' ||
      details?.category === 'AUTHENTICATION_ERROR'
    ) {
      return {
        reason: 'AUTH_OR_CONFIG_ERROR',
        message:
          'AI extraction requires valid authentication and server configuration. Using local on-device OCR result.',
        shouldRetry503: false,
        retryableByUser: false,
      };
    }

    if (
      error.code === 'AI_RATE_LIMITED' ||
      details?.category === 'RATE_LIMITED'
    ) {
      const waitSec =
        typeof details?.retryAfterMs === 'number' && details.retryAfterMs > 0
          ? Math.max(1, Math.ceil(details.retryAfterMs / 1000))
          : null;
      return {
        reason: 'RATE_LIMITED',
        message: waitSec
          ? `AI extraction is temporarily rate-limited (try again in ~${waitSec}s). Local on-device OCR result is ready below.`
          : 'AI extraction is temporarily busy (rate limited). Local on-device OCR result is ready below — you can retry AI extraction shortly.',
        shouldRetry503: false,
        retryableByUser: true,
      };
    }

    if (
      error.statusCode === 429 ||
      error.code === 'AI_QUOTA_EXCEEDED' ||
      details?.category === 'QUOTA_EXHAUSTED'
    ) {
      return {
        reason: 'QUOTA_EXCEEDED',
        message: 'AI extraction quota has been exhausted. Contact an administrator or continue with local on-device OCR result.',
        shouldRetry503: false,
        retryableByUser: false,
      };
    }

    if (
      error.statusCode === 408 ||
      error.statusCode === 504 ||
      error.code === 'REQUEST_TIMEOUT' ||
      error.code === 'AI_TIMEOUT' ||
      details?.category === 'REQUEST_TIMEOUT'
    ) {
      return {
        reason: 'TIMEOUT',
        message: 'AI extraction timed out. Local on-device OCR result is preserved — you can retry AI extraction.',
        shouldRetry503: false,
        retryableByUser: true,
      };
    }

    if (
      error.statusCode === 0 ||
      error.code === 'NETWORK_ERROR' ||
      error.code === 'AI_NETWORK_ERROR' ||
      details?.category === 'NETWORK_ERROR'
    ) {
      return {
        reason: 'NETWORK_ERROR',
        message: 'Network error while reaching AI extraction. Local on-device OCR result is preserved — check connection and retry.',
        shouldRetry503: false,
        retryableByUser: true,
      };
    }

    if (
      error.statusCode === 503 ||
      error.code === 'AI_MODEL_UNAVAILABLE' ||
      details?.category === 'MODEL_UNAVAILABLE'
    ) {
      const alreadyRetriedOnServer =
        Boolean(details?.alreadyRetried) || error.code === 'SERVICE_BUSY';
      const retryAfterMs =
        typeof details?.retryAfterMs === 'number' &&
        Number.isFinite(details.retryAfterMs) &&
        details.retryAfterMs > 0
          ? details.retryAfterMs
          : undefined;
      const waitSec = retryAfterMs ? Math.max(1, Math.ceil(retryAfterMs / 1000)) : null;
      return {
        reason: 'SERVICE_UNAVAILABLE',
        message: waitSec
          ? `AI extraction model is temporarily overloaded (try again in ~${waitSec}s). Local on-device OCR result is preserved.`
          : 'AI extraction model is temporarily overloaded. Local on-device OCR result is preserved — you can retry AI extraction in a moment.',
        shouldRetry503: error.statusCode === 503 && !alreadyRetriedOnServer,
        retryableByUser: details?.retryable !== false,
        retryAfterMs,
      };
    }

    if (error.code === 'AI_SCHEMA_VALIDATION_FAILED') {
      return {
        reason: 'SCHEMA_VALIDATION_FAILED',
        message: 'AI extraction response failed validation. Using local on-device OCR result — you can retry AI extraction.',
        shouldRetry503: false,
        retryableByUser: true,
      };
    }

    if (error.code === 'AI_INVALID_RESPONSE' || details?.category === 'RESPONSE_VALIDATION_ERROR') {
      return {
        reason: 'INVALID_RESPONSE',
        message: 'AI extraction returned an invalid response. Using local on-device OCR result — you can retry AI extraction.',
        shouldRetry503: false,
        retryableByUser: true,
      };
    }

    if (details?.category === 'INVALID_REQUEST' || error.statusCode === 400 || error.statusCode === 422) {
      return {
        reason: 'PROVIDER_ERROR',
        message:
          error.message ||
          'AI extraction could not process these photos. Using local on-device OCR result.',
        shouldRetry503: false,
        retryableByUser: false,
      };
    }

    return {
      reason: 'PROVIDER_ERROR',
      message: 'AI extraction could not complete. Using local on-device OCR result.',
      shouldRetry503: false,
      retryableByUser: details?.retryable !== false,
    };
  }

  return {
    reason: 'NETWORK_ERROR',
    message: 'Unable to reach AI extraction service. Using local on-device OCR result.',
    shouldRetry503: false,
    retryableByUser: true,
  };
}

/**
 * Executes opt-in Gemini-assisted extraction against POST /api/v1/ocr/extract-assisted
 * with mandatory, dependable fallback to the already-computed local ML Kit + TS parser output.
 *
 * Guarantees:
 * - Local OCR output and original captured photos are ALWAYS preserved intact.
 * - Disabled by default; never sends images without explicit aiEnabled + consentGranted.
 * - HTTP 429 triggers immediate local fallback (0 retries).
 * - HTTP 503 retries at most once, then falls back locally.
 * - Never overwrites non-null local fields with null AI values.
 * - Performs zero automatic medicine/batch database writes.
 */
export async function executeAssistedOcrWithFallback(
  photos: readonly OcrImageInput[],
  recognition: OcrRecognitionResult,
  localParsed: LocalOcrParseResult,
  options?: AssistedOcrOptions,
): Promise<AssistedOcrExecutionResult> {
  const aiEnabled = options?.aiEnabled ?? isAiOcrEnabled();
  const consentGranted = options?.consentGranted === true;

  if (!aiEnabled) {
    const reconciled = reconcileOcrResults(localParsed, null, {
      aiStatus: 'SKIPPED',
      aiUnavailableReason: 'AI_DISABLED',
    });
    return {
      source: 'ON_DEVICE_OCR',
      fallbackUsed: false,
      fallbackReason: 'AI_DISABLED',
      fallbackMessage: null,
      photos,
      recognition,
      localParsed,
      aiResponse: null,
      effectiveParsed: localParsed,
      reconciled,
      aiAttempts: 0,
    };
  }

  if (!consentGranted) {
    const reconciled = reconcileOcrResults(localParsed, null, {
      aiStatus: 'SKIPPED',
      aiUnavailableReason: 'CONSENT_NOT_GRANTED',
    });
    return {
      source: 'ON_DEVICE_OCR',
      fallbackUsed: false,
      fallbackReason: 'CONSENT_NOT_GRANTED',
      fallbackMessage: null,
      photos,
      recognition,
      localParsed,
      aiResponse: null,
      effectiveParsed: localParsed,
      reconciled,
      aiAttempts: 0,
    };
  }

  if (options?.signal?.aborted) {
    throw new OcrServiceError('SCAN_CANCELLED', 'Scan was cancelled.');
  }

  if (isDeviceOffline(options?.isOnline)) {
    const reconciled = reconcileOcrResults(localParsed, null, {
      aiStatus: 'UNAVAILABLE',
      aiUnavailableReason: 'DEVICE_OFFLINE',
    });
    return {
      source: 'LOCAL_OCR_FALLBACK',
      fallbackUsed: true,
      fallbackReason: 'DEVICE_OFFLINE',
      fallbackMessage: 'Device is offline. Skipped AI extraction and kept local on-device OCR result.',
      photos,
      recognition,
      localParsed,
      aiResponse: null,
      effectiveParsed: localParsed,
      reconciled,
      aiAttempts: 0,
    };
  }

  // Prepare up to 4 images in memory without mutating or deleting original photo references
  const selectedPhotos = photos.slice(0, MAX_ASSISTED_OCR_IMAGES);
  let encodedImages: Array<{ base64: string; mimeType: string; label?: string }>;
  try {
    encodedImages = await Promise.all(selectedPhotos.map(readLocalImageAsBase64));
  } catch {
    if (options?.signal?.aborted) {
      throw new OcrServiceError('SCAN_CANCELLED', 'Scan was cancelled.');
    }
    const reconciled = reconcileOcrResults(localParsed, null, {
      aiStatus: 'UNAVAILABLE',
      aiUnavailableReason: 'IMAGE_READ_FAILED',
    });
    return {
      source: 'LOCAL_OCR_FALLBACK',
      fallbackUsed: true,
      fallbackReason: 'IMAGE_READ_FAILED',
      fallbackMessage:
        'Could not prepare packaging photos for AI upload. Using local on-device OCR result.',
      photos,
      recognition,
      localParsed,
      aiResponse: null,
      effectiveParsed: localParsed,
      reconciled,
      aiAttempts: 0,
    };
  }

  const MAX_LOCAL_OCR_TEXT_CHARS = 32_000;
  const MAX_PER_IMAGE_OCR_CHARS = 12_000;
  const MAX_TOTAL_DECODED_BYTES = 10 * 1024 * 1024;

  const estimatedTotalBytes = encodedImages.reduce(
    (sum, img) => sum + Math.floor((img.base64.length * 3) / 4),
    0,
  );
  if (estimatedTotalBytes > MAX_TOTAL_DECODED_BYTES) {
    const reconciled = reconcileOcrResults(localParsed, null, {
      aiStatus: 'UNAVAILABLE',
      aiUnavailableReason: 'PAYLOAD_TOO_LARGE',
    });
    return {
      source: 'LOCAL_OCR_FALLBACK',
      fallbackUsed: true,
      fallbackReason: 'PAYLOAD_TOO_LARGE',
      fallbackMessage:
        'Packaging images exceed the 10 MB AI upload limit. Using local on-device OCR result.',
      photos,
      recognition,
      localParsed,
      aiResponse: null,
      effectiveParsed: localParsed,
      reconciled,
      aiAttempts: 0,
    };
  }

  const trimmedLocalText = recognition.text.trim();
  const boundedLocalText =
    trimmedLocalText.length > MAX_LOCAL_OCR_TEXT_CHARS
      ? trimmedLocalText.slice(0, MAX_LOCAL_OCR_TEXT_CHARS)
      : trimmedLocalText;

  const requestBody = {
    consentGranted: true,
    images: encodedImages,
    ...(boundedLocalText ? { localOcrText: boundedLocalText } : {}),
    ...(recognition.images.length > 0
      ? {
          localOcrByImage: recognition.images
            .slice(0, MAX_ASSISTED_OCR_IMAGES)
            .map((img) =>
              img.text.length > MAX_PER_IMAGE_OCR_CHARS
                ? img.text.slice(0, MAX_PER_IMAGE_OCR_CHARS)
                : img.text,
            ),
        }
      : {}),
  };

  const timeoutMs = options?.timeoutMs ?? ASSISTED_OCR_CLIENT_TIMEOUT_MS;
  const retryDelayMs = options?.retryDelayMs ?? DEFAULT_503_RETRY_DELAY_MS;

  let attempts = 0;

  for (let attempt = 1; attempt <= MAX_503_ATTEMPTS; attempt += 1) {
    attempts = attempt;
    if (options?.signal?.aborted) {
      throw new OcrServiceError('SCAN_CANCELLED', 'Scan was cancelled.');
    }

    try {
      const rawResponse = await apiClient.post<unknown>(
        '/ocr/extract-assisted',
        requestBody,
        {
          signal: options?.signal,
          timeoutMs,
        },
      );

      if (options?.signal?.aborted) {
        throw new OcrServiceError('SCAN_CANCELLED', 'Scan was cancelled.');
      }

      const validated = validateAssistedOcrApiResponse(rawResponse);
      if (!validated) {
        const reconciled = reconcileOcrResults(localParsed, null, {
          aiStatus: 'UNAVAILABLE',
          aiUnavailableReason: 'SCHEMA_VALIDATION_FAILED',
        });
        return {
          source: 'LOCAL_OCR_FALLBACK',
          fallbackUsed: true,
          fallbackReason: 'SCHEMA_VALIDATION_FAILED',
          fallbackMessage:
            'AI extraction response did not match the expected contract. Using local on-device OCR result.',
          photos,
          recognition,
          localParsed,
          aiResponse: null,
          effectiveParsed: localParsed,
          reconciled,
          aiAttempts: attempts,
        };
      }

      const reconciled = reconcileOcrResults(localParsed, validated, {
        aiStatus: 'AVAILABLE',
        aiUnavailableReason: null,
      });
      const effectiveParsed = reconciledResultToSafeParseResult(reconciled);

      return {
        source: 'AI_ASSISTED',
        fallbackUsed: false,
        fallbackReason: null,
        fallbackMessage: null,
        photos,
        recognition,
        localParsed,
        aiResponse: validated,
        effectiveParsed,
        reconciled,
        aiAttempts: attempts,
      };
    } catch (error: unknown) {
      if (
        options?.signal?.aborted ||
        (error instanceof OcrServiceError && error.code === 'SCAN_CANCELLED') ||
        (error instanceof ApiError && error.code === 'REQUEST_CANCELLED')
      ) {
        throw new OcrServiceError('SCAN_CANCELLED', 'Scan was cancelled.');
      }

      const classified = classifyFailureForFallback(error);
      if (classified.shouldRetry503 && attempt < MAX_503_ATTEMPTS) {
        const effectiveDelayMs =
          classified.retryAfterMs !== undefined
            ? Math.min(5_000, Math.max(retryDelayMs, classified.retryAfterMs))
            : retryDelayMs;
        await sleep(effectiveDelayMs, options?.signal);
        continue;
      }

      const reconciled = reconcileOcrResults(localParsed, null, {
        aiStatus: 'UNAVAILABLE',
        aiUnavailableReason: classified.reason,
      });

      return {
        source: 'LOCAL_OCR_FALLBACK',
        fallbackUsed: true,
        fallbackReason: classified.reason,
        fallbackMessage: classified.message,
        fallbackRetryable: classified.retryableByUser,
        photos,
        recognition,
        localParsed,
        aiResponse: null,
        effectiveParsed: localParsed,
        reconciled,
        aiAttempts: attempts,
      };
    }
  }

  const reconciled = reconcileOcrResults(localParsed, null, {
    aiStatus: 'UNAVAILABLE',
    aiUnavailableReason: 'SERVICE_UNAVAILABLE',
  });

  return {
    source: 'LOCAL_OCR_FALLBACK',
    fallbackUsed: true,
    fallbackReason: 'SERVICE_UNAVAILABLE',
    fallbackMessage:
      'AI extraction model is temporarily overloaded. Local on-device OCR result is preserved — you can retry AI extraction in a moment.',
    fallbackRetryable: true,
    photos,
    recognition,
    localParsed,
    aiResponse: null,
    effectiveParsed: localParsed,
    reconciled,
    aiAttempts: attempts,
  };
}
