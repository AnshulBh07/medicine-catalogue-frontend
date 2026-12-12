import type { PublicBatch, PublicMedicine } from './models';

export type InvoiceFieldStatus =
  | 'FOUND'
  | 'NOT_FOUND'
  | 'UNREADABLE'
  | 'AMBIGUOUS'
  | 'CONFLICT';

export interface InvoiceExtractedField<T> {
  value: T | null;
  status: InvoiceFieldStatus;
  evidenceText: string | null;
  sourceImageIndex: number | null;
  uncertaintyReason: string | null;
}

export interface InvoiceDateValue {
  year: number;
  month: number;
  day: number | null;
  precision: 'MONTH_YEAR' | 'FULL_DATE';
  normalized: string;
  rawText: string;
}

export interface InvoiceHeaderData {
  supplierName: InvoiceExtractedField<string>;
  supplierAddress: InvoiceExtractedField<string>;
  supplierGstin: InvoiceExtractedField<string>;
  supplierPhone: InvoiceExtractedField<string>;
  supplierDrugLicense: InvoiceExtractedField<string>;
  invoiceNumber: InvoiceExtractedField<string>;
  invoiceDate: InvoiceExtractedField<InvoiceDateValue>;
  purchaseOrderNumber: InvoiceExtractedField<string>;
  taxableAmount: InvoiceExtractedField<number>;
  cgstAmount: InvoiceExtractedField<number>;
  sgstAmount: InvoiceExtractedField<number>;
  igstAmount: InvoiceExtractedField<number>;
  totalGstAmount: InvoiceExtractedField<number>;
  totalDiscountAmount: InvoiceExtractedField<number>;
  otherCharges: InvoiceExtractedField<number>;
  invoiceTotal: InvoiceExtractedField<number>;
}

export interface InvoicePrintedLineItem {
  productDescription: InvoiceExtractedField<string>;
  brandName: InvoiceExtractedField<string>;
  manufacturer: InvoiceExtractedField<string>;
  packSizeText: InvoiceExtractedField<string>;
  hsnCode: InvoiceExtractedField<string>;
  batchNumber: InvoiceExtractedField<string>;
  expiryDate: InvoiceExtractedField<InvoiceDateValue>;
  quantity: InvoiceExtractedField<number>;
  freeQuantity: InvoiceExtractedField<number>;
  schemeText: InvoiceExtractedField<string>;
  mrp: InvoiceExtractedField<number>;
  purchaseRate: InvoiceExtractedField<number>;
  ptr: InvoiceExtractedField<number>;
  rateAfterDiscount: InvoiceExtractedField<number>;
  discountPercent: InvoiceExtractedField<number>;
  discountAmount: InvoiceExtractedField<number>;
  sgstPercent: InvoiceExtractedField<number>;
  cgstPercent: InvoiceExtractedField<number>;
  igstPercent: InvoiceExtractedField<number>;
  gstPercent: InvoiceExtractedField<number>;
  gstAmount: InvoiceExtractedField<number>;
  netLineAmount: InvoiceExtractedField<number>;
}

export type InvoiceDocumentType =
  | 'PURCHASE_INVOICE'
  | 'MEDICINE_PACKAGING'
  | 'MEDICINE_LABEL'
  | 'UNRECOGNIZED';

export interface InvoiceDocumentClassification {
  documentType: InvoiceDocumentType;
  confidence: 'HIGH' | 'MEDIUM' | 'LOW';
  reason: string;
  detectedIndicators: string[];
  requiresDocumentReview: boolean;
}

export interface InvoiceValidationIssue {
  scope: 'HEADER' | 'LINE_ITEM' | 'DOCUMENT';
  lineIndex?: number;
  field: string;
  code: string;
  severity: 'ERROR' | 'WARNING';
  message: string;
}

export interface ValidatedInvoiceLineItem {
  lineIndex: number;
  printed: InvoicePrintedLineItem;
  calculated: {
    effectivePurchaseRate?: number | null;
    effectivePurchaseRateSource?:
      | 'PRINTED_PURCHASE_RATE'
      | 'PRINTED_PTR'
      | 'PRINTED_RATE_AFTER_DISCOUNT'
      | 'NONE';
    effectiveGstPercent: number | null;
    effectiveGstSource:
      | 'PRINTED_GST'
      | 'CALCULATED_SGST_PLUS_CGST'
      | 'PRINTED_IGST'
      | 'CALCULATED_FROM_GST_AMOUNT'
      | 'NONE';
    effectiveDiscountPercent?: number | null;
    effectiveDiscountSource?:
      | 'PRINTED_LINE_DISCOUNT'
      | 'CALCULATED_FROM_LINE_DISCOUNT_AMOUNT'
      | 'CALCULATED_FROM_HEADER_DISCOUNT'
      | 'NONE';
    derivedScheme: string | null;
    derivedSchemeSource: 'PRINTED' | 'CALCULATED_FROM_QTY_FREE' | 'NONE';
    expectedGrossAmount: number | null;
    commercialMetrics: {
      marginPercent: number;
      effectivePurchaseRate: number;
      formattedMargin: string;
      formattedEffectivePurchaseRate?: string;
    } | null;
  };
  validationIssues: InvoiceValidationIssue[];
}

export interface DistributorMatchCandidate {
  distributorId: string;
  name: string;
  gstin: string | null;
  phone: string | null;
  address: string | null;
  matchType: 'EXACT_GSTIN' | 'EXACT_NAME' | 'FUZZY_NAME';
  similarityScore: number;
  reasons: string[];
}

export interface DistributorMatchResult {
  outcome: 'EXACT_MATCH' | 'CANDIDATES' | 'AMBIGUOUS' | 'NO_MATCH';
  recommendedDistributorId: string | null;
  candidates: DistributorMatchCandidate[];
  requiresManualSelection: boolean;
  notes: string[];
}

export interface ExistingBatchSnapshot {
  batchId: string;
  batchNumber: string;
  expiryDate: string;
  manufacturingDate: string | null;
  commercialDetails: {
    purchaseRate: number;
    mrp: number;
    discountPercent: number;
    gstPercent: number;
    scheme: unknown;
  } | null;
}

export interface InvoiceMedicineCandidate {
  medicineId: string;
  name: string;
  form: string;
  packQuantity: number;
  packUnit: string;
  manufacturerName: string;
  compositionDisplayText: string;
  confidenceLabel: 'HIGH' | 'MEDIUM' | 'LOW';
  rankScore: number;
  matchReasons: string[];
  warnings: string[];
  existingBatch: ExistingBatchSnapshot | null;
}

export interface InvoiceLineMedicineMatch {
  lineIndex: number;
  outcome: 'EXACT_MATCH' | 'STRONG_CANDIDATE' | 'AMBIGUOUS' | 'NO_MATCH';
  recommendedMedicineId: string | null;
  requiresManualSelection: boolean;
  candidates: InvoiceMedicineCandidate[];
  notes: string[];
}

export interface PurchaseInvoiceExtractionResponse {
  extractionMethod: 'AI_ASSISTED';
  provider: 'gemini';
  model: string;
  promptVersion: string;
  pagesProcessed: number;
  durationMs: number;
  attempts: number;
  documentClassification?: InvoiceDocumentClassification;
  extraction: {
    documentClassification?: InvoiceDocumentClassification;
    header: InvoiceHeaderData;
    calculatedTotals: {
      calculatedGstSum: number | null;
      calculatedGstSource: 'PRINTED_TOTAL_GST' | 'CALCULATED_CGST_SGST_IGST' | 'NONE';
      calculatedLineAmountSum: number | null;
      impliedHeaderDiscountPercent?: number | null;
      expectedNetTotal?: number | null;
      roundingDifference?: number | null;
      roundingExplanation?: string | null;
    };
    lineItems: ValidatedInvoiceLineItem[];
    validationIssues: InvoiceValidationIssue[];
    warnings: string[];
    unresolvedFieldCount: number;
  };
  catalogueMatch: {
    distributorMatch: DistributorMatchResult;
    lineMatches: InvoiceLineMedicineMatch[];
    duplicateCheck: {
      isDuplicate: boolean;
      fingerprint: string | null;
      matchingBatchCount: number;
      message: string | null;
    };
    catalogueLookupPerformed: boolean;
  };
  privacyNotice: string;
}

export interface PublicDistributor {
  id: string;
  name: string;
  contactPerson: string | null;
  phone: string | null;
  email: string | null;
  address: string | null;
  gstin: string | null;
  drugLicenseNumber: string | null;
  notes: string | null;
  active: boolean;
}

export interface EditableInvoiceLineDraft {
  lineIndex: number;
  selectedMedicineId: string | null;
  selectedMedicineName: string;
  batchNumber: string;
  expiryDate: string;
  quantity: string;
  freeQuantity: string;
  scheme: string;
  mrp: string;
  purchaseRate: string;
  discountPercent: string;
  gstPercent: string;
  hsnCode: string;
  netLineAmount: string;
  privateNotes: string;
  existingBatch: ExistingBatchSnapshot | null;
  existingBatchAction: 'CREATE_ONLY' | 'UPDATE_EXISTING' | 'SKIP';
  includeInSave: boolean;
}

export interface EditableInvoiceReviewDraft {
  invoiceNumber: string;
  invoiceDate: string;
  distributorId: string | null;
  distributorName: string;
  distributorGstin: string;
  invoiceTotal: string;
  allowDuplicateInvoice: boolean;
  lines: EditableInvoiceLineDraft[];
}

export interface ConfirmPurchaseInvoicePayload {
  idempotencyKey?: string;
  invoiceNumber: string;
  invoiceDate: string;
  distributorId: string | null;
  distributorName: string;
  distributorGstin: string | null;
  invoiceTotal: number | null;
  allowDuplicateInvoice: boolean;
  lineItems: Array<{
    medicineId: string;
    batchNumber: string;
    manufacturingDate?: string | null;
    expiryDate: string;
    quantity: number | null;
    freeQuantity: number | null;
    purchaseRate: number;
    mrp: number;
    discountPercent: number;
    gstPercent: number;
    scheme: string | null;
    hsnCode: string | null;
    netLineAmount: number | null;
    privateNotes: string | null;
    existingBatchAction: 'CREATE_ONLY' | 'UPDATE_EXISTING' | 'SKIP';
  }>;
}

export interface ConfirmPurchaseInvoiceResponse {
  confirmed: true;
  invoiceNumber: string;
  invoiceDate: string;
  distributorId: string | null;
  distributorName: string;
  invoiceFingerprint: string | null;
  summary: {
    createdCount: number;
    updatedCount: number;
    skippedCount: number;
  };
  results: Array<{
    medicineId: string;
    medicineName: string;
    batchId: string | null;
    batchNumber: string;
    action: 'CREATED' | 'UPDATED' | 'SKIPPED';
  }>;
}

export type InvoicePickedMedicine = Pick<PublicMedicine, 'id' | 'name'> & {
  existingBatch?: PublicBatch | null;
};
