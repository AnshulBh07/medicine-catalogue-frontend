import type { MedicineForm, MedicinePackUnit } from '../types/models';
import type { EditableInvoiceLineDraft, EditableInvoiceReviewDraft } from '../types/purchaseInvoice';

export interface InvoiceCreatedMedicineHandoff {
  sessionId: string;
  lineIndex: number;
  medicineId: string;
  medicineName: string;
  batchNumber: string;
  createdAt: string;
}

export interface InvoiceFormPrefillSession {
  sessionId: string;
  createdAt: string;
  sourceLabel: string;
  originatingLineIndex?: number;
  invoiceNumber: string;
  invoiceDate: string;
  distributorName: string;
  distributorGstin: string;
  medicineName: string;
  form?: MedicineForm;
  packQuantity?: string;
  packUnit?: MedicinePackUnit;
  packSizeEvidenceText?: string;
  batchNumber: string;
  expiryDate: string;
  mrp: string;
  purchaseRate: string;
  discountPercent: string;
  gstPercent: string;
  scheme: string;
  privateNotes: string;
  lastAppliedAt: string | null;
  createdMedicineHandoff?: InvoiceCreatedMedicineHandoff | null;
}

const MAX_SESSIONS = 15;
const sessions = new Map<string, InvoiceFormPrefillSession>();
const pendingCreatedMedicineHandoffs = new Map<string, InvoiceCreatedMedicineHandoff>();

function pruneOldSessions(): void {
  if (sessions.size <= MAX_SESSIONS) return;
  const oldestKey = sessions.keys().next().value;
  if (oldestKey) sessions.delete(oldestKey);
}

/**
 * Safely parses common Indian invoice pack notations such as "1*10", "1*100",
 * "10x10", "100 ml", or "60 ml" into conservative MedicineForm pack hints.
 */
export function parseInvoicePackHint(
  packSizeText: string | null | undefined,
  productName: string | null | undefined,
): { form?: MedicineForm; packQuantity?: string; packUnit?: MedicinePackUnit } {
  const nameLower = (productName ?? '').toLowerCase();
  let form: MedicineForm | undefined;
  if (/\b(?:tab|tabs|tablet|tablets)\b/.test(nameLower)) form = 'TABLET';
  else if (/\b(?:cap|caps|capsule|capsules)\b/.test(nameLower)) form = 'CAPSULE';
  else if (/\b(?:syp|syrup)\b/.test(nameLower)) form = 'SYRUP';
  else if (/\b(?:susp|suspension)\b/.test(nameLower)) form = 'SUSPENSION';
  else if (/\b(?:inj|injection)\b/.test(nameLower)) form = 'INJECTION';
  else if (/\b(?:drop|drops)\b/.test(nameLower)) form = 'DROPS';
  else if (/\b(?:cream)\b/.test(nameLower)) form = 'CREAM';
  else if (/\b(?:oint|ointment)\b/.test(nameLower)) form = 'OINTMENT';
  else if (/\b(?:gel)\b/.test(nameLower)) form = 'GEL';

  const rawPack = (packSizeText ?? '').trim();
  if (!rawPack) {
    return { ...(form ? { form } : {}) };
  }

  // Explicit liquid volume e.g. "100 ml", "60ml"
  const volMatch = rawPack.match(/(\d+(?:\.\d+)?)\s*ml\b/i);
  if (volMatch?.[1]) {
    return {
      ...(form ? { form } : {}),
      packQuantity: volMatch[1],
      packUnit: 'ML',
    };
  }

  // Multi-tier notation e.g. "1*100" (liquid bottle when liquid form known) or "1*10" (strip when tablet/capsule known)
  // Never assume TABLET or ML when the dosage form is completely unknown.
  const multMatch = rawPack.match(/(\d+)\s*[*x×X]\s*(\d+)(?:\s*[*x×X]\s*(\d+))?/);
  if (multMatch) {
    const inner = multMatch[3] ?? multMatch[2];
    if (inner) {
      const innerNum = Number(inner);
      if (
        form === 'SYRUP' ||
        form === 'SUSPENSION' ||
        form === 'LIQUID' ||
        form === 'SOLUTION' ||
        form === 'DROPS' ||
        innerNum >= 50
      ) {
        return {
          ...(form ? { form } : {}),
          packQuantity: inner,
          packUnit: 'ML',
        };
      }
      if (form === 'TABLET' || form === 'CAPSULE') {
        return {
          form,
          packQuantity: inner,
          packUnit: form,
        };
      }
      // Ambiguous small pack without dosage form: do not assume TABLET
      return { ...(form ? { form } : {}) };
    }
  }

  return { ...(form ? { form } : {}) };
}

export function createInvoiceFormPrefillSession(params: {
  draft: EditableInvoiceReviewDraft;
  line: EditableInvoiceLineDraft;
  printedName: string;
  packSizeText?: string | null;
}): string {
  pruneOldSessions();
  const sessionId = `inv-form-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const packHint = parseInvoicePackHint(params.packSizeText, params.printedName);

  const noteParts: string[] = [];
  if (params.draft.invoiceNumber.trim()) noteParts.push(`Invoice: ${params.draft.invoiceNumber.trim()}`);
  if (params.draft.invoiceDate.trim()) noteParts.push(`Date: ${params.draft.invoiceDate.trim()}`);
  if (params.draft.distributorName.trim()) noteParts.push(`Distributor: ${params.draft.distributorName.trim()}`);
  if (params.draft.distributorGstin.trim()) noteParts.push(`GSTIN: ${params.draft.distributorGstin.trim()}`);
  if (params.line.hsnCode.trim()) noteParts.push(`HSN: ${params.line.hsnCode.trim()}`);
  if (params.line.quantity.trim()) {
    const qtyStr = params.line.freeQuantity.trim() && Number(params.line.freeQuantity) > 0
      ? `${params.line.quantity.trim()}+${params.line.freeQuantity.trim()}`
      : params.line.quantity.trim();
    noteParts.push(`Qty: ${qtyStr}`);
  }
  const invoiceAuditNote = noteParts.length > 0 ? `[${noteParts.join(' | ')}]` : '';
  const combinedNotes = [invoiceAuditNote, params.line.privateNotes.trim()]
    .filter(Boolean)
    .join('\n');

  sessions.set(sessionId, {
    sessionId,
    createdAt: new Date().toISOString(),
    sourceLabel: `Invoice ${params.draft.invoiceNumber.trim() || 'Draft'} (${params.draft.distributorName.trim() || 'Distributor'})`,
    originatingLineIndex: params.line.lineIndex,
    invoiceNumber: params.draft.invoiceNumber.trim(),
    invoiceDate: params.draft.invoiceDate.trim(),
    distributorName: params.draft.distributorName.trim(),
    distributorGstin: params.draft.distributorGstin.trim(),
    medicineName: params.printedName.trim(),
    ...packHint,
    ...(params.packSizeText?.trim() ? { packSizeEvidenceText: params.packSizeText.trim() } : {}),
    batchNumber: params.line.batchNumber.trim(),
    expiryDate: params.line.expiryDate.trim(),
    mrp: params.line.mrp.trim(),
    purchaseRate: params.line.purchaseRate.trim(),
    discountPercent: params.line.discountPercent.trim(),
    gstPercent: params.line.gstPercent.trim(),
    scheme: params.line.scheme.trim(),
    privateNotes: combinedNotes,
    lastAppliedAt: null,
    createdMedicineHandoff: null,
  });

  return sessionId;
}

export function recordInvoicePrefillMedicineCreated(params: {
  sessionId: string;
  medicineId: string;
  medicineName: string;
  batchNumber: string;
}): void {
  const s = sessions.get(params.sessionId);
  if (!s || s.originatingLineIndex === undefined) return;
  const handoff: InvoiceCreatedMedicineHandoff = {
    sessionId: params.sessionId,
    lineIndex: s.originatingLineIndex,
    medicineId: params.medicineId,
    medicineName: params.medicineName,
    batchNumber: params.batchNumber,
    createdAt: new Date().toISOString(),
  };
  s.createdMedicineHandoff = handoff;
  pendingCreatedMedicineHandoffs.set(params.sessionId, handoff);
}

export function consumePendingInvoiceCreatedMedicines(): InvoiceCreatedMedicineHandoff[] {
  const items = Array.from(pendingCreatedMedicineHandoffs.values());
  pendingCreatedMedicineHandoffs.clear();
  return items;
}

export function getInvoiceFormPrefillSession(sessionId: string): InvoiceFormPrefillSession | null {
  return sessions.get(sessionId) ?? null;
}

export function markInvoiceFormPrefillSessionApplied(sessionId: string): void {
  const s = sessions.get(sessionId);
  if (s) {
    s.lastAppliedAt = new Date().toISOString();
  }
}

export function deleteInvoiceFormPrefillSession(sessionId: string): void {
  sessions.delete(sessionId);
}
