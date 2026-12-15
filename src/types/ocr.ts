import type {
  CompositionSaltUnit,
  MedicineForm,
  MedicinePackUnit,
} from './models';

/**
 * Typed interfaces for on-device Google ML Kit Text Recognition (Phase 1)
 * and deterministic local pharmacy text parsing (Phase 2).
 *
 * Preserves structured blocks, lines, elements, and bounding-box coordinates
 * for deterministic field parsing in Phase 2 (`localOcrParser.ts`).
 */

export interface OcrBoundingBox {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface OcrPoint {
  x: number;
  y: number;
}

export interface OcrTextElement {
  text: string;
  frame?: OcrBoundingBox;
  cornerPoints?: readonly OcrPoint[];
}

export interface OcrTextLine {
  text: string;
  frame?: OcrBoundingBox;
  cornerPoints?: readonly OcrPoint[];
  elements: OcrTextElement[];
  recognizedLanguages: string[];
}

export interface OcrTextBlock {
  text: string;
  frame?: OcrBoundingBox;
  cornerPoints?: readonly OcrPoint[];
  lines: OcrTextLine[];
  recognizedLanguages: string[];
}

export interface OcrImageInput {
  uri: string;
  base64?: string | null;
  label?: string;
  mimeType?: string | null;
  fileName?: string | null;
  /**
   * True when the image file was created temporarily by the scanner camera
   * capture flow and may be deleted from app cache when the scan finishes.
   * Gallery assets must leave this false/undefined so user photos are never deleted.
   */
  isTemporary?: boolean;
}

export interface OcrImageRecognitionResult {
  imageUri: string;
  label?: string;
  text: string;
  blocks: OcrTextBlock[];
  lineCount: number;
  durationMs: number;
}

export interface OcrRecognitionResult {
  /** Full recognized text across all processed images. */
  text: string;
  /** Structured text blocks with lines and bounding boxes preserved for Phase 2 parsing. */
  blocks: OcrTextBlock[];
  /** Individual per-image recognition outputs preserving photo context. */
  images: OcrImageRecognitionResult[];
  photosProcessed: number;
  totalBlocks: number;
  totalLines: number;
  durationMs: number;
  engine: 'mlkit-on-device';
  script: 'Latin';
}

export type OcrErrorCode =
  | 'INVALID_IMAGE_URI'
  | 'UNSUPPORTED_IMAGE_FORMAT'
  | 'IMAGE_DECODE_FAILED'
  | 'NATIVE_MODULE_UNAVAILABLE'
  | 'NO_TEXT_DETECTED'
  | 'OCR_PROCESSING_FAILED'
  | 'SCAN_CANCELLED'
  | 'SCAN_IN_PROGRESS';

export class OcrServiceError extends Error {
  public readonly code: OcrErrorCode;
  public readonly userMessage: string;

  constructor(
    code: OcrErrorCode,
    userMessage: string,
    options?: { cause?: unknown },
  ) {
    super(userMessage, options);
    this.name = 'OcrServiceError';
    this.code = code;
    this.userMessage = userMessage;
  }
}

/* -------------------------------------------------------------------------- */
/* Phase 2: Local Deterministic Pharmacy Text Parser Interfaces                */
/* -------------------------------------------------------------------------- */

export type OcrParseFieldName =
  | 'medicineName'
  | 'compositionText'
  | 'strength'
  | 'dosageForm'
  | 'packSize'
  | 'batchNumber'
  | 'manufacturingDate'
  | 'expiryDate'
  | 'mrp'
  | 'manufacturer';

export interface OcrExtractedField<T> {
  value: T;
  sourceImageIndex: number;
  matchedText: string;
  /** Extensible placeholder for Phase 3/4 confidence scoring; null in Phase 2. */
  confidence?: number | null;
}

export interface OcrStrengthComponent {
  amount: number;
  unit: CompositionSaltUnit;
  rawUnit: string;
  perAmount?: number;
  perUnit?: CompositionSaltUnit;
  rawPerUnit?: string;
  formatted: string;
}

export interface OcrExtractedStrength {
  displayText: string;
  components: OcrStrengthComponent[];
}

export interface OcrExtractedDosageForm {
  form: MedicineForm;
  rawText: string;
}

export interface OcrExtractedPackSize {
  quantity: number;
  unit: MedicinePackUnit;
  rawUnit: string;
  displayText: string;
  /** Optional outer-carton multiplier when multi-tier notation is printed (e.g. 10 in "10 x 1 x 10 Tablets"). */
  outerQuantity?: number | null;
  /** Optional inner retail pack count when multi-tier notation is printed (e.g. 10 in "10 x 1 x 10 Tablets"). */
  innerQuantity?: number | null;
  /** Full multi-tier printed pack hierarchy preserved verbatim (e.g. "10 x 1 x 10 Tablets"). */
  packHierarchy?: string | null;
}

export interface OcrExtractedDate {
  year: number;
  month: number;
  /** Null when only month and year are printed; never invented. */
  day: number | null;
  precision: 'MONTH_YEAR' | 'FULL_DATE';
  /** YYYY-MM for MONTH_YEAR precision, or YYYY-MM-DD for FULL_DATE precision. */
  normalized: string;
  rawText: string;
}

export interface OcrExtractedMrp {
  amount: number;
  currency: 'INR' | null;
  currencySymbol: string | null;
  priceBasis: 'PER_PACK' | 'PER_UNIT' | 'UNKNOWN';
  formatted: string;
}

export interface OcrExtractedManufacturer {
  name: string;
  role: 'MANUFACTURER' | 'MARKETER' | 'UNKNOWN';
  marketerName?: string | null;
  /** Provenance when marketer was extracted from a different photograph than manufacturer. */
  marketerSourceImageIndex?: number | null;
  marketerMatchedText?: string | null;
}

export interface OcrFieldCandidate {
  value: string;
  sourceImageIndex: number;
  matchedText: string;
}

export interface OcrFieldConflict {
  field: OcrParseFieldName;
  values: OcrFieldCandidate[];
  reason: string;
}

export interface OcrAmbiguousField {
  field: OcrParseFieldName;
  candidates: OcrFieldCandidate[];
  reason: string;
}

export interface OcrValidationError {
  field: OcrParseFieldName;
  code: string;
  message: string;
  sourceImageIndex?: number;
  matchedText?: string;
}

export type OcrExtractionStatus = 'EXTRACTED' | 'PARTIAL' | 'AMBIGUOUS' | 'EMPTY';

export interface LocalOcrParseResult {
  originalText: string;
  medicineName: OcrExtractedField<string> | null;
  compositionText: OcrExtractedField<string> | null;
  strength: OcrExtractedField<OcrExtractedStrength> | null;
  dosageForm: OcrExtractedField<OcrExtractedDosageForm> | null;
  packSize: OcrExtractedField<OcrExtractedPackSize> | null;
  batchNumber: OcrExtractedField<string> | null;
  manufacturingDate: OcrExtractedField<OcrExtractedDate> | null;
  expiryDate: OcrExtractedField<OcrExtractedDate> | null;
  mrp: OcrExtractedField<OcrExtractedMrp> | null;
  manufacturer: OcrExtractedField<OcrExtractedManufacturer> | null;
  /** Optional extended packaging fields detected locally when clearly printed. */
  genericName?: OcrExtractedField<string> | null;
  containerType?: OcrExtractedField<string> | null;
  routeOfAdministration?: OcrExtractedField<string> | null;
  storageInstructions?: OcrExtractedField<string> | null;
  scheduleWarning?: OcrExtractedField<string> | null;
  prescriptionRequired?: OcrExtractedField<boolean> | null;
  mfgLicenseNumber?: OcrExtractedField<string> | null;
  dosageDirectionsPrinted?: OcrExtractedField<string> | null;
  safetyCautionsPrinted?: OcrExtractedField<string> | null;
  concentrationBasis?: OcrExtractedField<{
    rawText: string;
    perAmount: number;
    perUnit: CompositionSaltUnit;
    rawPerUnit: string;
  }> | null;
  status: OcrExtractionStatus;
  missingFields: OcrParseFieldName[];
  ambiguousFields: OcrAmbiguousField[];
  conflictingFields: OcrFieldConflict[];
  validationErrors: OcrValidationError[];
  photosAnalyzed: number;
  parserEngine: 'local-deterministic-ts';
}

/* -------------------------------------------------------------------------- */
/* Phase 3: Medicine Catalogue Matching & Salt Resolution Interfaces           */
/* -------------------------------------------------------------------------- */

export type CatalogueMatchOutcome =
  | 'EXACT_MATCH'
  | 'STRONG_CANDIDATE'
  | 'POSSIBLE_MATCH'
  | 'AMBIGUOUS'
  | 'NO_MATCH'
  | 'INCOMPATIBLE';

export type CandidateClassification =
  | 'EXACT_MATCH'
  | 'STRONG_CANDIDATE'
  | 'POSSIBLE_MATCH'
  | 'INCOMPATIBLE';

export interface CatalogueCriticalMismatch {
  field: 'composition' | 'strength' | 'dosageForm' | 'releaseProfile';
  code:
    | 'COMPOSITION_MISMATCH'
    | 'COMBINATION_MISMATCH'
    | 'STRENGTH_MISMATCH'
    | 'UNIT_MISMATCH'
    | 'DOSAGE_FORM_MISMATCH'
    | 'RELEASE_PROFILE_MISMATCH';
  message: string;
}

export interface CatalogueMatchRequest {
  medicineName?: string | null;
  compositionText?: string | null;
  strength?: {
    displayText?: string;
    components: Array<{
      amount: number;
      unit: CompositionSaltUnit;
      perAmount?: number;
      perUnit?: CompositionSaltUnit;
      formatted?: string;
    }>;
  } | null;
  dosageForm?: MedicineForm | null;
  packSize?: {
    quantity: number;
    unit: MedicinePackUnit;
  } | null;
  manufacturer?: {
    name: string;
    role?: 'MANUFACTURER' | 'MARKETER' | 'UNKNOWN';
    marketerName?: string | null;
  } | null;
  maxCandidates?: number;
}

export interface CatalogueMatchCandidate {
  medicineId: string;
  name: string;
  form: MedicineForm;
  packQuantity: number;
  packUnit: MedicinePackUnit;
  prescriptionRequired: boolean;
  composition: {
    id: string;
    displayText: string;
    salts: Array<{
      saltId: string;
      saltName: string;
      amount: number;
      unit: CompositionSaltUnit;
    }>;
  };
  manufacturer: {
    id: string;
    name: string;
  };
  classification: CandidateClassification;
  rankScore: number;
  evidence: {
    medicineName: {
      status: 'EXACT' | 'STRONG' | 'PARTIAL' | 'WEAK' | 'MISSING';
      extractedName: string | null;
      catalogueName: string;
      trigramSimilarity: number;
      tokenOverlap: number;
      editSimilarity: number;
      releaseProfileMismatch: boolean;
      notes: string[];
    };
    composition: {
      status: 'EXACT' | 'PARTIAL' | 'MISMATCH' | 'UNRESOLVED' | 'MISSING';
      extractedText: string | null;
      catalogueDisplayText: string;
      matchedSalts: Array<{
        extractedSalt: string;
        catalogueSaltId: string;
        catalogueSaltName: string;
        catalogueAmount: number;
        catalogueUnit: CompositionSaltUnit;
        matchType: 'EXACT' | 'SYNONYM' | 'FUZZY';
      }>;
      unmatchedExtractedSalts: string[];
      unmatchedCatalogueSalts: string[];
      combinationMismatch: boolean;
      notes: string[];
    };
    strength: {
      status: 'EXACT' | 'UNIT_CONVERTED_MATCH' | 'MISMATCH' | 'MISSING';
      extractedDisplayText: string | null;
      catalogueStrengths: string[];
      mismatchType?: 'VALUE_DIFFERENCE' | 'UNIT_DIFFERENCE' | 'RATIO_DIFFERENCE' | 'COUNT_DIFFERENCE';
      notes: string[];
    };
    dosageForm: {
      status: 'EXACT' | 'MISMATCH' | 'MISSING';
      extractedForm: MedicineForm | null;
      catalogueForm: MedicineForm;
      notes: string[];
    };
    manufacturer: {
      status: 'EXACT' | 'PARTIAL' | 'MARKETER_ONLY' | 'MISMATCH' | 'MISSING';
      extractedName: string | null;
      extractedRole: 'MANUFACTURER' | 'MARKETER' | 'UNKNOWN' | null;
      catalogueName: string;
      notes: string[];
    };
    packSize: {
      status: 'EXACT' | 'MISMATCH' | 'MISSING';
      extractedDisplayText: string | null;
      catalogueQuantity: number;
      catalogueUnit: MedicinePackUnit;
      notes: string[];
    };
  };
  criticalMismatches: CatalogueCriticalMismatch[];
  lasaWarnings: string[];
}

export interface CatalogueMatchResult {
  outcome: CatalogueMatchOutcome;
  candidates: CatalogueMatchCandidate[];
  ambiguityReasons: string[];
  missingEvidenceFields: string[];
  totalCandidatesEvaluated: number;
  scoringDisclaimer: string;
}

export interface CatalogueMatchEnvelope {
  /** True when backend catalogue matching succeeded; false when offline/unavailable. */
  available: boolean;
  unavailableReason: string | null;
  /** Phase 2 local extraction is always preserved independently of network/catalogue matching. */
  parsed: LocalOcrParseResult;
  matchResult: CatalogueMatchResult | null;
}

/* -------------------------------------------------------------------------- */
/* Phase B: Opt-In Gemini-Assisted Packaging Extraction & Fallback Interfaces  */
/* -------------------------------------------------------------------------- */

export type AiFieldCertainty = 'CLEAR' | 'UNCERTAIN' | 'UNREADABLE' | 'NOT_VISIBLE';

export type AiFieldStatus = 'FOUND' | 'NOT_FOUND' | 'UNREADABLE' | 'AMBIGUOUS' | 'CONFLICT';

export type AiExtractionFieldName =
  | 'medicineName'
  | 'compositionText'
  | 'strength'
  | 'dosageForm'
  | 'packQuantity'
  | 'packUnit'
  | 'batchNumber'
  | 'manufacturingDate'
  | 'expiryDate'
  | 'mrp'
  | 'manufacturer'
  | 'marketer';

export interface AiExtractedField<T> {
  value: T | null;
  status?: AiFieldStatus;
  supportingText: string | null;
  sourceImageIndex: number | null;
  certainty: AiFieldCertainty;
  ambiguityNote: string | null;
  unavailableReason?: string | null;
}

export interface AiStrengthComponent {
  amount: number;
  unit: CompositionSaltUnit;
  rawUnit: string;
  perAmount: number | null;
  perUnit: CompositionSaltUnit | null;
  rawPerUnit: string | null;
  formatted: string;
}

export interface AiStrengthValue {
  displayText: string;
  components: AiStrengthComponent[];
}

export interface AiPackUnitValue {
  unit: MedicinePackUnit;
  rawUnit: string;
}

export interface AiMrpValue {
  amount: number;
  currency: 'INR' | null;
  currencySymbol: string | null;
  priceBasis: 'PER_PACK' | 'PER_UNIT' | 'UNKNOWN';
  priceBasisText: string | null;
  formatted: string;
}

export interface AiIngredientItem {
  rawText: string;
  name: string;
  strengthText: string | null;
  amount: number | null;
  unit: string | null;
  perAmount?: number | null;
  perUnit?: string | null;
  isEquivalentExpression: boolean;
  sourceImageIndex: number | null;
}

export type IngredientResolutionStatus =
  | 'RESOLVED_EXACT'
  | 'RESOLVED_SYNONYM'
  | 'AMBIGUOUS'
  | 'UNRESOLVED'
  | 'MISSING_STRENGTH';

export interface ResolvedSaltCandidate {
  saltId: string;
  saltName: string;
  matchType: 'EXACT' | 'VERIFIED_SPELLING' | 'EXPLICIT_EQUIVALENT';
}

export interface ResolvedCompositionIngredient {
  printedName: string;
  rawText: string;
  activeExpressionName: string;
  amount: number | null;
  unit: CompositionSaltUnit | null;
  rawUnit: string | null;
  strengthText: string | null;
  perAmount: number | null;
  perUnit: string | null;
  isEquivalentExpression: boolean;
  sourceImageIndex: number | null;
  evidence: string;
  resolutionStatus: IngredientResolutionStatus;
  resolvedSaltId: string | null;
  resolvedSaltName: string | null;
  candidates: ResolvedSaltCandidate[];
  reason: string | null;
}

export interface ResolvedCompositionProposal {
  ingredients: ResolvedCompositionIngredient[];
  matchedComposition: {
    id: string;
    displayText: string;
  } | null;
  canonicalDisplayText: string | null;
  canonicalKey: string | null;
  allSaltsResolved: boolean;
  allStrengthsPresent: boolean;
  unresolvedCount: number;
  ambiguousCount: number;
  missingStrengthCount: number;
  requiresManualResolution: boolean;
  catalogueLookupPerformed: boolean;
}

export interface AiDeterministicValidationIssue {
  field: AiExtractionFieldName | 'ingredients';
  code: string;
  message: string;
  sourceImageIndex?: number | null;
  supportingText?: string | null;
}

export interface AiAmbiguity {
  field: AiExtractionFieldName;
  reason: string;
  candidates: string[];
}

export interface AiConflict {
  field: AiExtractionFieldName;
  reason: string;
  values: Array<{
    value: string;
    sourceImageIndex: number | null;
    supportingText: string | null;
  }>;
}

export type PackagingDocumentType =
  | 'MEDICINE_PACKAGING'
  | 'MEDICINE_LABEL'
  | 'PURCHASE_INVOICE'
  | 'UNRECOGNIZED';

export type PackagingContainerType =
  | 'BOTTLE'
  | 'STRIP'
  | 'BLISTER'
  | 'VIAL'
  | 'AMPOULE'
  | 'TUBE'
  | 'SACHET'
  | 'CARTON'
  | 'JAR'
  | 'DROPPER'
  | 'INHALER'
  | 'SPRAY_BOTTLE'
  | 'OTHER';

export interface AiDocumentClassification {
  documentType: PackagingDocumentType;
  confidence: 'HIGH' | 'MEDIUM' | 'LOW';
  reason: string;
  detectedIndicators: string[];
}

export interface AiContainerTypeValue {
  container: PackagingContainerType;
  rawText: string;
}

export interface AiConcentrationBasisValue {
  rawText: string;
  perAmount: number;
  perUnit: CompositionSaltUnit;
  rawPerUnit: string;
}

export interface AiExtractedMedicineData {
  documentClassification?: AiDocumentClassification;
  medicineName: AiExtractedField<string>;
  genericName?: AiExtractedField<string>;
  compositionText: AiExtractedField<string>;
  ingredients: AiIngredientItem[];
  ingredientCount: number;
  strength: AiExtractedField<AiStrengthValue>;
  dosageForm: AiExtractedField<OcrExtractedDosageForm>;
  containerType?: AiExtractedField<AiContainerTypeValue>;
  routeOfAdministration?: AiExtractedField<string>;
  concentrationBasis?: AiExtractedField<AiConcentrationBasisValue>;
  packQuantity: AiExtractedField<number>;
  packUnit: AiExtractedField<AiPackUnitValue>;
  batchNumber: AiExtractedField<string>;
  manufacturingDate: AiExtractedField<OcrExtractedDate>;
  expiryDate: AiExtractedField<OcrExtractedDate>;
  mrp: AiExtractedField<AiMrpValue>;
  manufacturer: AiExtractedField<string>;
  marketer: AiExtractedField<string>;
  storageInstructions?: AiExtractedField<string>;
  scheduleWarning?: AiExtractedField<string>;
  prescriptionRequired?: AiExtractedField<boolean>;
  mfgLicenseNumber?: AiExtractedField<string>;
  dosageDirectionsPrinted?: AiExtractedField<string>;
  safetyCautionsPrinted?: AiExtractedField<string>;
}

export interface AssistedOcrApiResponse {
  extractionMethod: 'AI_ASSISTED';
  provider: 'gemini';
  model: string;
  promptVersion: string;
  photosProcessed: number;
  durationMs: number;
  attempts: number;
  documentClassification?: AiDocumentClassification;
  extracted: AiExtractedMedicineData;
  resolvedComposition?: ResolvedCompositionProposal | null;
  validationErrors: AiDeterministicValidationIssue[];
  ambiguities: AiAmbiguity[];
  conflicts: AiConflict[];
  missingFields: AiExtractionFieldName[];
  fieldsExtractedCount: number;
  status: OcrExtractionStatus;
  privacyNotice: string;
}

export type OcrExtractionSource =
  | 'ON_DEVICE_OCR'
  | 'AI_ASSISTED'
  | 'LOCAL_OCR_FALLBACK';

export type AssistedOcrFallbackReason =
  | 'AI_DISABLED'
  | 'CONSENT_NOT_GRANTED'
  | 'DEVICE_OFFLINE'
  | 'RATE_LIMITED'
  | 'QUOTA_EXCEEDED'
  | 'SERVICE_UNAVAILABLE'
  | 'TIMEOUT'
  | 'NETWORK_ERROR'
  | 'AUTH_OR_CONFIG_ERROR'
  | 'INVALID_RESPONSE'
  | 'SCHEMA_VALIDATION_FAILED'
  | 'IMAGE_READ_FAILED'
  | 'PAYLOAD_TOO_LARGE'
  | 'PROVIDER_ERROR';

export interface AssistedOcrOptions {
  /** Must be explicitly true to attempt backend AI extraction. Defaults to ENV.AI_OCR_ENABLED (false). */
  aiEnabled?: boolean;
  /** Must be explicitly true per extraction operation; images are never sent silently. */
  consentGranted?: boolean;
  /** Optional connectivity override or predicate; if false, skips Gemini immediately. */
  isOnline?: boolean | (() => boolean);
  signal?: AbortSignal;
  timeoutMs?: number;
  retryDelayMs?: number;
  /** Optional callback invoked immediately once local ML Kit + TS parser finishes, before AI request begins. */
  onLocalResultReady?: (
    recognition: OcrRecognitionResult,
    localParsed: LocalOcrParseResult,
  ) => void;
}

export interface AssistedOcrExecutionResult {
  source: OcrExtractionSource;
  fallbackUsed: boolean;
  fallbackReason: AssistedOcrFallbackReason | null;
  fallbackMessage: string | null;
  /** Whether retrying AI extraction is appropriate for this fallback reason. */
  fallbackRetryable?: boolean;
  /** Original captured photographs preserved intact regardless of AI outcome. */
  photos: readonly OcrImageInput[];
  /** Original on-device ML Kit output, always preserved. */
  recognition: OcrRecognitionResult;
  /** Original local deterministic TypeScript parser output, always preserved. */
  localParsed: LocalOcrParseResult;
  /** Validated Gemini extraction response when available; null on fallback or AI disabled. */
  aiResponse: AssistedOcrApiResponse | null;
  /**
   * Effective extraction result ready for downstream use:
   * - Derived conservatively from `reconciled` (unresolved conflicts are nulled out and listed in `conflictingFields`;
   *   valid non-conflicting AI fields never overwrite non-null local values with null).
   * - On fallback/disabled: exact localParsed result.
   */
  effectiveParsed: LocalOcrParseResult;
  /** Phase C deterministic provenance-aware reconciliation of local ML Kit and optional Gemini results. */
  reconciled: ReconciledOcrResult;
  aiAttempts: number;
}

/* -------------------------------------------------------------------------- */
/* Phase C: Deterministic Local vs AI Reconciliation & Provenance Interfaces   */
/* -------------------------------------------------------------------------- */

export type ReconciledFieldName = AiExtractionFieldName;

export type ReconciliationFieldStatus =
  | 'AGREEMENT'
  | 'LOCAL_ONLY'
  | 'AI_ONLY'
  | 'CONFLICT'
  | 'NOT_EXTRACTED';

export type ReconciliationOverallStatus =
  | 'RECONCILED'
  | 'PARTIAL'
  | 'NEEDS_REVIEW'
  | 'NO_DATA';

export type ReconciliationAiAvailability = 'AVAILABLE' | 'UNAVAILABLE' | 'SKIPPED';

export interface ReconciledSourceEvidence<T> {
  value: T | null;
  supportingText: string | null;
  sourceImageIndex: number | null;
  certainty?: AiFieldCertainty | null;
  ambiguityNote?: string | null;
}

export interface ReconciledField<T> {
  field: ReconciledFieldName;
  isCritical: boolean;
  status: ReconciliationFieldStatus;
  /**
   * Deterministically reconciled display value when safely available.
   * Always null for CONFLICT and NOT_EXTRACTED.
   */
  value: T | null;
  local: ReconciledSourceEvidence<T>;
  ai: ReconciledSourceEvidence<T>;
  /** True for AI_ONLY, CONFLICT, or uncertain/ambiguous extractions. */
  requiresVerification: boolean;
  /** Agreement between OCR engines never proves clinical correctness or pharmacist approval. */
  clinicallyApproved: false;
  sourceImageIndex: number | null;
  conflictReason: string | null;
  ambiguityReason: string | null;
}

export interface ReconciledConflictRecord {
  field: ReconciledFieldName;
  isCritical: boolean;
  reason: string;
  localDisplayValue: string | null;
  localSupportingText: string | null;
  localSourceImageIndex: number | null;
  aiDisplayValue: string | null;
  aiSupportingText: string | null;
  aiSourceImageIndex: number | null;
}

export interface ReconciledValidationWarning {
  field: ReconciledFieldName | 'ingredients';
  source: 'LOCAL' | 'AI' | 'RECONCILER';
  code: string;
  message: string;
  sourceImageIndex?: number | null;
  supportingText?: string | null;
}

export interface ReconciledOcrFields {
  medicineName: ReconciledField<string>;
  compositionText: ReconciledField<string>;
  strength: ReconciledField<OcrExtractedStrength>;
  dosageForm: ReconciledField<OcrExtractedDosageForm>;
  packQuantity: ReconciledField<number>;
  packUnit: ReconciledField<AiPackUnitValue>;
  batchNumber: ReconciledField<string>;
  manufacturingDate: ReconciledField<OcrExtractedDate>;
  expiryDate: ReconciledField<OcrExtractedDate>;
  mrp: ReconciledField<OcrExtractedMrp>;
  manufacturer: ReconciledField<string>;
  marketer: ReconciledField<string>;
}

export interface ReconciledOcrResult {
  reconcilerEngine: 'deterministic-ts-reconciler';
  /** Original unmodified local ML Kit + Phase 2 TypeScript parser result. */
  originalLocal: LocalOcrParseResult;
  /** Original unmodified validated Gemini extraction response (or null when unavailable/skipped). */
  originalAi: AssistedOcrApiResponse | null;
  aiStatus: ReconciliationAiAvailability;
  aiUnavailableReason: AssistedOcrFallbackReason | null;
  fields: ReconciledOcrFields;
  /** Structured active ingredients preserved without silently discarding missing entries. */
  ingredients: readonly AiIngredientItem[];
  /** Backend read-only canonical salt & composition resolution proposal, when available. */
  resolvedComposition?: ResolvedCompositionProposal | null;
  conflicts: ReconciledConflictRecord[];
  criticalConflictFields: ReconciledFieldName[];
  ambiguityReasons: string[];
  validationWarnings: ReconciledValidationWarning[];
  overallStatus: ReconciliationOverallStatus;
  /** True whenever any extracted data exists; pharmacist confirmation is always required. */
  requiresPharmacistReview: boolean;
  /** Always false: reconciled output is an intermediate review artifact, never an approved medicine record. */
  clinicallyVerified: false;
  disclaimer: string;
}

export interface ReconcileOcrOptions {
  aiStatus?: ReconciliationAiAvailability;
  aiUnavailableReason?: AssistedOcrFallbackReason | null;
}

/* -------------------------------------------------------------------------- */
/* Phase E: Pharmacist OCR Review Interface & Medicine Form Integration Types  */
/* -------------------------------------------------------------------------- */

export type OcrReviewStatus =
  | 'AWAITING_REVIEW'
  | 'NEEDS_VERIFICATION'
  | 'CONFLICT_REQUIRES_RESOLUTION'
  | 'READY_FOR_CONFIRMATION'
  | 'REVIEW_COMPLETED';

export type OcrReviewFieldResolution =
  | 'EXTRACTED'
  | 'RESOLVED_LOCAL'
  | 'RESOLVED_AI'
  | 'MANUALLY_EDITED';

export interface OcrReviewFieldEdit<T = unknown> {
  value: T | null;
  displayText: string;
  resolution: OcrReviewFieldResolution;
  editedAt: string;
}

export interface OcrReviewFieldValueMap {
  medicineName: string | null;
  compositionText: string | null;
  strength: OcrExtractedStrength | null;
  dosageForm: OcrExtractedDosageForm | null;
  packQuantity: number | null;
  packUnit: AiPackUnitValue | null;
  batchNumber: string | null;
  manufacturingDate: OcrExtractedDate | null;
  expiryDate: OcrExtractedDate | null;
  mrp: OcrExtractedMrp | null;
  manufacturer: string | null;
  marketer: string | null;
}

export interface OcrReviewDraftState {
  edits: Partial<{
    [K in ReconciledFieldName]: OcrReviewFieldEdit<OcrReviewFieldValueMap[K]>;
  }>;
  verifiedFields: Partial<Record<ReconciledFieldName, boolean>>;
  validationErrors: Partial<Record<ReconciledFieldName, string>>;
  hasInteracted: boolean;
  isConfirmed: boolean;
  catalogueMatchResult: CatalogueMatchResult | null;
  catalogueMatchUnavailableReason: string | null;
  selectedCatalogueCandidate: CatalogueMatchCandidate | null;
}

export interface OcrReviewedField<T> {
  field: ReconciledFieldName;
  isCritical: boolean;
  value: T | null;
  originalValue: T | null;
  originalStatus: ReconciliationFieldStatus;
  resolution: OcrReviewFieldResolution;
  isManuallyEdited: boolean;
  verifiedByPharmacist: boolean;
  local: ReconciledSourceEvidence<T>;
  ai: ReconciledSourceEvidence<T>;
  conflictReason: string | null;
  ambiguityReason: string | null;
}

export type OcrReviewedFields = {
  [K in ReconciledFieldName]: OcrReviewedField<OcrReviewFieldValueMap[K]>;
};

export interface ConfirmedOcrReviewResult {
  sessionId: string;
  confirmedAt: string;
  reviewStatus: 'REVIEW_COMPLETED';
  /** Always false: OCR review confirms packaging transcription, not clinical approval. */
  clinicallyVerified: false;
  extractionSource: OcrExtractionSource;
  fallbackUsed: boolean;
  fallbackReason: AssistedOcrFallbackReason | null;
  /** Unmodified execution artifact preserving original Gemini, ML Kit, reconciled output & photos. */
  originalExecution: AssistedOcrExecutionResult;
  fields: OcrReviewedFields;
  ingredients: readonly AiIngredientItem[];
  resolvedComposition?: ResolvedCompositionProposal | null;
  manuallyEditedFields: ReconciledFieldName[];
  resolvedConflictFields: ReconciledFieldName[];
  selectedCatalogueCandidate: CatalogueMatchCandidate | null;
  catalogueMatchResult: CatalogueMatchResult | null;
}

export interface OcrReviewSession {
  sessionId: string;
  createdAt: string;
  execution: AssistedOcrExecutionResult;
  draft: OcrReviewDraftState;
  confirmedResult: ConfirmedOcrReviewResult | null;
  lastAppliedConfirmedAt: string | null;
}
