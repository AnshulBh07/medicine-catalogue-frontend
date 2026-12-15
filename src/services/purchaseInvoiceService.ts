import { File } from 'expo-file-system';
import type {
  ConfirmPurchaseInvoicePayload,
  ConfirmPurchaseInvoiceResponse,
  EditableInvoiceLineDraft,
  EditableInvoiceReviewDraft,
  InvoiceDateValue,
  PublicDistributor,
  PurchaseInvoiceExtractionResponse,
} from '../types/purchaseInvoice';
import { isValidIsoCalendarDate, parseStrictDecimal } from '../utils/validation.utils';
import { apiClient } from './api-client';

export const PURCHASE_INVOICE_EXTRACT_TIMEOUT_MS = 60_000;
export const PURCHASE_INVOICE_CONFIRM_TIMEOUT_MS = 25_000;

export interface InvoiceImageSelection {
  uri: string;
  base64?: string | null;
  mimeType?: string | null;
  fileName?: string | null;
  label?: string;
}

function inferMimeType(img: InvoiceImageSelection): string {
  const supplied = img.mimeType?.trim().toLowerCase();
  if (supplied && supplied.startsWith('image/')) {
    return supplied === 'image/jpg' ? 'image/jpeg' : supplied;
  }
  const path = (img.fileName ?? img.uri ?? '').toLowerCase();
  if (path.endsWith('.png')) return 'image/png';
  if (path.endsWith('.webp')) return 'image/webp';
  return 'image/jpeg';
}

async function readImageBase64InMemory(
  img: InvoiceImageSelection,
): Promise<{ base64: string; mimeType: string; label?: string }> {
  const mimeType = inferMimeType(img);
  if (img.base64 && img.base64.trim().length > 0) {
    return {
      base64: img.base64.trim(),
      mimeType,
      ...(img.label ? { label: img.label } : {}),
    };
  }

  try {
    const file = new File(img.uri);
    const base64Fn = (file as unknown as { base64?: () => Promise<string> }).base64;
    if (typeof base64Fn === 'function') {
      const encoded = await base64Fn.call(file);
      if (encoded && encoded.trim().length > 0) {
        return {
          base64: encoded.trim(),
          mimeType,
          ...(img.label ? { label: img.label } : {}),
        };
      }
    }
  } catch {
    // Fall through to fetch fallback
  }

  const res = await fetch(img.uri);
  const buffer = await res.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]!);
  }
  const base64 = typeof Buffer !== 'undefined'
    ? Buffer.from(buffer).toString('base64')
    : btoa(binary);
  return {
    base64,
    mimeType,
    ...(img.label ? { label: img.label } : {}),
  };
}

export function formatInvoiceDateToIso(
  date: InvoiceDateValue | null | undefined,
  kind: 'invoice' | 'expiry',
): string {
  if (!date) return '';
  const m = String(date.month).padStart(2, '0');
  if (date.precision === 'FULL_DATE' && typeof date.day === 'number') {
    return `${date.year}-${m}-${String(date.day).padStart(2, '0')}`;
  }
  if (kind === 'expiry') {
    const lastDay = new Date(Date.UTC(date.year, date.month, 0)).getUTCDate();
    return `${date.year}-${m}-${String(lastDay).padStart(2, '0')}`;
  }
  return `${date.year}-${m}-01`;
}

/**
 * Builds the initial editable pharmacist review draft from a backend extraction response.
 * Strictly conservative:
 * - Only pre-selects a distributor if backend returned an unambiguous recommendedDistributorId.
 * - Only pre-selects a medicine if backend returned an unambiguous recommendedMedicineId.
 * - Never auto-confirms duplicate batches.
 */
export function buildInitialInvoiceReviewDraft(
  response: PurchaseInvoiceExtractionResponse,
): EditableInvoiceReviewDraft {
  const { header, lineItems } = response.extraction;
  const { distributorMatch, lineMatches } = response.catalogueMatch;

  const recommendedDist = distributorMatch.recommendedDistributorId
    ? distributorMatch.candidates.find(
        (c) => c.distributorId === distributorMatch.recommendedDistributorId,
      )
    : null;

  const lines: EditableInvoiceLineDraft[] = lineItems.map((item) => {
    const match = lineMatches.find((m) => m.lineIndex === item.lineIndex);
    const recommendedMed = match?.recommendedMedicineId
      ? match.candidates.find((c) => c.medicineId === match.recommendedMedicineId)
      : null;

    return {
      lineIndex: item.lineIndex,
      selectedMedicineId: recommendedMed?.medicineId ?? null,
      selectedMedicineName: recommendedMed?.name ?? '',
      batchNumber: item.printed.batchNumber.value ?? '',
      expiryDate: formatInvoiceDateToIso(item.printed.expiryDate.value, 'expiry'),
      quantity: item.printed.quantity.value !== null ? String(item.printed.quantity.value) : '',
      freeQuantity:
        item.printed.freeQuantity.value !== null ? String(item.printed.freeQuantity.value) : '',
      scheme: item.calculated.derivedScheme ?? '',
      mrp: item.printed.mrp.value !== null ? String(item.printed.mrp.value) : '',
      purchaseRate:
        item.printed.purchaseRate.value !== null
          ? String(item.printed.purchaseRate.value)
          : item.calculated.effectivePurchaseRate !== null &&
              item.calculated.effectivePurchaseRate !== undefined
            ? String(item.calculated.effectivePurchaseRate)
            : item.printed.ptr.value !== null
              ? String(item.printed.ptr.value)
              : '',
      discountPercent:
        item.printed.discountPercent.value !== null
          ? String(item.printed.discountPercent.value)
          : item.calculated.effectiveDiscountPercent !== null &&
              item.calculated.effectiveDiscountPercent !== undefined
            ? String(item.calculated.effectiveDiscountPercent)
            : '0',
      gstPercent:
        item.calculated.effectiveGstPercent !== null
          ? String(item.calculated.effectiveGstPercent)
          : '0',
      hsnCode: item.printed.hsnCode.value ?? '',
      netLineAmount:
        item.printed.netLineAmount.value !== null ? String(item.printed.netLineAmount.value) : '',
      privateNotes: '',
      existingBatch: recommendedMed?.existingBatch ?? null,
      existingBatchAction: recommendedMed?.existingBatch ? 'CREATE_ONLY' : 'CREATE_ONLY',
      includeInSave: true,
    };
  });

  return {
    invoiceNumber: header.invoiceNumber.value ?? '',
    invoiceDate: formatInvoiceDateToIso(header.invoiceDate.value, 'invoice'),
    distributorId: recommendedDist?.distributorId ?? null,
    distributorName: recommendedDist?.name ?? header.supplierName.value ?? '',
    distributorGstin: recommendedDist?.gstin ?? header.supplierGstin.value ?? '',
    invoiceTotal: header.invoiceTotal.value !== null ? String(header.invoiceTotal.value) : '',
    allowDuplicateInvoice: false,
    lines,
  };
}

export interface InvoiceDraftValidationResult {
  valid: boolean;
  errors: string[];
  lineErrors: Record<number, string[]>;
}

export function validateInvoiceReviewDraft(
  draft: EditableInvoiceReviewDraft,
  isDuplicateInvoice: boolean,
): InvoiceDraftValidationResult {
  const errors: string[] = [];
  const lineErrors: Record<number, string[]> = {};

  if (!draft.invoiceNumber.trim()) {
    errors.push('Invoice number is required.');
  }
  if (!draft.invoiceDate.trim() || !isValidIsoCalendarDate(draft.invoiceDate.trim())) {
    errors.push('Invoice date must be a valid YYYY-MM-DD date.');
  }
  if (!draft.distributorName.trim()) {
    errors.push('Distributor name is required.');
  }
  if (isDuplicateInvoice && !draft.allowDuplicateInvoice) {
    errors.push(
      'This invoice appears to have already been recorded. Acknowledge duplicate submission or cancel.',
    );
  }

  const activeLines = draft.lines.filter((l) => l.includeInSave);
  if (activeLines.length === 0) {
    errors.push('Select at least one medicine line item to save.');
  }

  for (const line of activeLines) {
    const errs: string[] = [];
    if (!line.selectedMedicineId) {
      errs.push('Select an existing catalogue medicine before confirming.');
    }
    if (!line.batchNumber.trim()) {
      errs.push('Batch number is required.');
    }
    if (!line.expiryDate.trim() || !isValidIsoCalendarDate(line.expiryDate.trim())) {
      errs.push('Expiry date must be a valid YYYY-MM-DD date.');
    }
    const mrpParsed = parseStrictDecimal(line.mrp.trim(), { min: 0, maxDecimals: 2 });
    if (!line.mrp.trim() || !mrpParsed.valid) {
      errs.push('Valid MRP (>= 0, max 2 decimals) is required.');
    }
    const rateParsed = parseStrictDecimal(line.purchaseRate.trim(), { min: 0, maxDecimals: 2 });
    if (!line.purchaseRate.trim() || !rateParsed.valid) {
      errs.push('Valid purchase rate (>= 0, max 2 decimals) is required.');
    }
    const discParsed = parseStrictDecimal(line.discountPercent.trim() || '0', {
      min: 0,
      max: 100,
      maxDecimals: 2,
    });
    if (!discParsed.valid) {
      errs.push('Discount % must be between 0 and 100.');
    }
    const gstParsed = parseStrictDecimal(line.gstPercent.trim() || '0', {
      min: 0,
      max: 100,
      maxDecimals: 2,
    });
    if (!gstParsed.valid) {
      errs.push('GST % must be between 0 and 100.');
    }
    if (line.existingBatch && line.existingBatchAction === 'CREATE_ONLY') {
      errs.push(
        `Batch ${line.existingBatch.batchNumber} already exists — explicitly select Update Existing or Skip.`,
      );
    }

    if (errs.length > 0) {
      lineErrors[line.lineIndex] = errs;
    }
  }

  const hasLineErrors = Object.keys(lineErrors).length > 0;
  return {
    valid: errors.length === 0 && !hasLineErrors,
    errors,
    lineErrors,
  };
}

export function buildConfirmPurchaseInvoicePayload(
  draft: EditableInvoiceReviewDraft,
  idempotencyKey?: string,
): ConfirmPurchaseInvoicePayload {
  const activeLines = draft.lines.filter((l) => l.includeInSave && l.selectedMedicineId);
  return {
    ...(idempotencyKey ? { idempotencyKey } : {}),
    invoiceNumber: draft.invoiceNumber.trim(),
    invoiceDate: draft.invoiceDate.trim(),
    distributorId: draft.distributorId || null,
    distributorName: draft.distributorName.trim(),
    distributorGstin: draft.distributorGstin.trim()
      ? draft.distributorGstin.trim().toUpperCase()
      : null,
    invoiceTotal: draft.invoiceTotal.trim() ? Number(draft.invoiceTotal.trim()) : null,
    allowDuplicateInvoice: draft.allowDuplicateInvoice,
    lineItems: activeLines.map((line) => ({
      medicineId: line.selectedMedicineId!,
      batchNumber: line.batchNumber.trim(),
      expiryDate: line.expiryDate.trim(),
      quantity: line.quantity.trim() ? Number(line.quantity.trim()) : null,
      freeQuantity: line.freeQuantity.trim() ? Number(line.freeQuantity.trim()) : null,
      purchaseRate: Number(line.purchaseRate.trim()),
      mrp: Number(line.mrp.trim()),
      discountPercent: Number(line.discountPercent.trim() || '0'),
      gstPercent: Number(line.gstPercent.trim() || '0'),
      scheme: line.scheme.trim() || null,
      hsnCode: line.hsnCode.trim() || null,
      netLineAmount: line.netLineAmount.trim() ? Number(line.netLineAmount.trim()) : null,
      privateNotes: line.privateNotes.trim() || null,
      existingBatchAction: line.existingBatchAction,
    })),
  };
}

export interface InvoiceLineSelectionSummary {
  totalLines: number;
  includedMatchedCount: number;
  includedUnmatchedCount: number;
  excludedCount: number;
}

export function summarizeInvoiceLineSelection(
  draft: EditableInvoiceReviewDraft,
): InvoiceLineSelectionSummary {
  let includedMatchedCount = 0;
  let includedUnmatchedCount = 0;
  let excludedCount = 0;
  for (const line of draft.lines) {
    if (!line.includeInSave) {
      excludedCount += 1;
    } else if (line.selectedMedicineId) {
      includedMatchedCount += 1;
    } else {
      includedUnmatchedCount += 1;
    }
  }
  return {
    totalLines: draft.lines.length,
    includedMatchedCount,
    includedUnmatchedCount,
    excludedCount,
  };
}

/**
 * Returns a new draft where unmatched lines are marked excluded (`includeInSave: false`)
 * so the pharmacist can confirm valid matched lines without silently discarding unmatched lines
 * from the review UI (they remain visible and pending).
 */
export function buildMatchedOnlyDraftForConfirmation(
  draft: EditableInvoiceReviewDraft,
): EditableInvoiceReviewDraft {
  return {
    ...draft,
    lines: draft.lines.map((line) =>
      line.selectedMedicineId ? line : { ...line, includeInSave: false },
    ),
  };
}

export const purchaseInvoiceService = {
  async extractInvoice(
    images: readonly InvoiceImageSelection[],
    consentGranted: boolean,
    options?: { signal?: AbortSignal; timeoutMs?: number },
  ): Promise<PurchaseInvoiceExtractionResponse> {
    if (!consentGranted) {
      throw new Error(
        'Explicit consent is required before sending purchase invoice images to Gemini AI.',
      );
    }
    const encodedImages = await Promise.all(images.map(readImageBase64InMemory));
    return apiClient.post<PurchaseInvoiceExtractionResponse>(
      '/purchase-invoices/extract',
      {
        consentGranted: true,
        images: encodedImages,
      },
      {
        signal: options?.signal,
        timeoutMs: options?.timeoutMs ?? PURCHASE_INVOICE_EXTRACT_TIMEOUT_MS,
      },
    );
  },

  async confirmInvoice(
    payload: ConfirmPurchaseInvoicePayload,
  ): Promise<ConfirmPurchaseInvoiceResponse> {
    return apiClient.post<ConfirmPurchaseInvoiceResponse>(
      '/purchase-invoices/confirm',
      payload,
      { timeoutMs: PURCHASE_INVOICE_CONFIRM_TIMEOUT_MS },
    );
  },

  async listDistributors(search?: string): Promise<PublicDistributor[]> {
    const query = search?.trim() ? `?search=${encodeURIComponent(search.trim())}` : '';
    const res = await apiClient.get<{ distributors: PublicDistributor[] }>(
      `/distributors${query}`,
    );
    return Array.isArray(res?.distributors) ? res.distributors : [];
  },

  async createDistributor(input: {
    name: string;
    gstin?: string | null;
    phone?: string | null;
    address?: string | null;
    drugLicenseNumber?: string | null;
  }): Promise<PublicDistributor> {
    const res = await apiClient.post<{ distributor: PublicDistributor }>('/distributors', input);
    return res.distributor;
  },
};
