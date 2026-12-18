import React from 'react';
import { render, fireEvent, waitFor } from '@testing-library/react-native';
import { parseLocalOcrResult } from '../src/services/localOcrParser';
import {
  createInitialOcrReviewDraft,
  mapConfirmedReviewToMedicineFormValues,
} from '../src/services/ocrReviewHelper';
import { createInvoiceFormPrefillSession, parseInvoicePackHint } from '../src/services/invoiceToFormSessionStore';
import { createOcrReviewSession, confirmOcrReviewSession } from '../src/services/ocrReviewSessionStore';
import { reconcileOcrResults } from '../src/services/ocrReconciler';
import { buildInitialInvoiceReviewDraft } from '../src/services/purchaseInvoiceService';
import { MedicineForm } from '../src/screens/medicines/MedicineForm';
import { MedicineResearchModal } from '../src/screens/medicines/MedicineResearchModal';
import { medicineResearchService } from '../src/services/medicineResearchService';
import { apiClient } from '../src/services/api-client';
import { storage } from '../src/lib/storage';
import type {
  OcrImageRecognitionResult,
  OcrRecognitionResult,
  ConfirmedOcrReviewResult,
  AssistedOcrExecutionResult,
} from '../src/types/ocr';
import type { MedicineResearchApiResponse } from '../src/types/medicineResearch';

jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({
    navigate: jest.fn(),
    goBack: jest.fn(),
    addListener: jest.fn(() => jest.fn()),
    setOptions: jest.fn(),
  }),
  useRoute: () => ({ params: {} }),
}));

jest.mock('../src/features/auth', () => ({
  useAuth: () => ({
    isAdmin: true,
    isLoading: false,
    user: { id: 'admin-1', role: 'ADMIN', name: 'Test Pharmacist' },
  }),
}));

function makeImageFixture(
  uri: string,
  label: string,
  rawLines: string[],
): OcrImageRecognitionResult {
  const blocks = rawLines.map((text, idx) => ({
    text,
    frame: { left: 10, top: idx * 36, width: 320, height: 28 },
    recognizedLanguages: ['en'],
    lines: [
      {
        text,
        frame: { left: 10, top: idx * 36, width: 320, height: 28 },
        recognizedLanguages: ['en'],
        elements: [],
      },
    ],
  }));
  return {
    imageUri: uri,
    label,
    text: rawLines.join('\n'),
    blocks,
    lineCount: rawLines.length,
    durationMs: 12,
  };
}

function makeRecognitionFixture(images: OcrImageRecognitionResult[]): OcrRecognitionResult {
  return {
    text: images.map((i) => i.text).join('\n'),
    blocks: images.flatMap((i) => i.blocks),
    images,
    photosProcessed: images.length,
    totalBlocks: images.reduce((acc, i) => acc + i.blocks.length, 0),
    totalLines: images.reduce((acc, i) => acc + i.lineCount, 0),
    durationMs: 25,
    engine: 'mlkit-on-device',
    script: 'Latin',
  };
}

describe('Mobile Regression Suite: Syrup/Bottle OCR, Invoice Prefill, Research Cache UI & Manual Edit Preservation', () => {
  beforeEach(() => {
    jest.restoreAllMocks();
    jest.spyOn(storage, 'getMedicineDraft').mockResolvedValue(null);
    jest.spyOn(storage, 'saveMedicineDraft').mockResolvedValue(undefined);
    jest.spyOn(storage, 'clearMedicineDraft').mockResolvedValue(undefined);
  });

  it('parses real GEKOX-AX curved syrup bottle bilingual OCR text accurately without confusing measuring cap graduations or Each 5ml basis with 100 ml volume', () => {
    const gekoxRecognition = makeRecognitionFixture([
      makeImageFixture('file:///gekox-front.jpg', 'Bottle Front', [
        '2.5 ml',
        '7.5 ml',
        'PRESS AND TO OPEN',
        'Rx',
        '100 ml.',
        'Ambroxol Hydrochloride, Terbutaline Sulphate, Guaiphenesin & Menthol Syrup',
        'GEKOX-AX',
        'Syrup',
      ]),
      makeImageFixture('file:///gekox-right.jpg', 'Bottle Right Side', [
        'SHAKE WELL BEFORE EACH USE',
        'Mfg. Lic. No. : निर्माण लाईसेंस संख्या N-MNB/16/175 & N-MB/16/176',
        'Batch No. : घान संख्या LG26-0243A',
        'Mfg. Date : निर्माण तिथि 03/2026',
        'Exp. Date : अवसान तिथि 02/2028',
        'M.R.P. ₹ : (inclusive of all taxes) अधिकतम खुदरा मूल्य (सभी कर सहित) 100.00',
        'Marketed by : gbls Genuie Bio Life Sciences Pvt. Ltd.',
      ]),
      makeImageFixture('file:///gekox-left.jpg', 'Bottle Left Side', [
        'Composition :',
        'Each 5ml contains :',
        'Ambroxol Hydrochloride IP 15 mg.',
        'Terbutaline Sulphate IP 1.25 mg.',
        'Guaiphenesin IP 50 mg.',
        'Menthol IP 2.5 mg.',
        'In a flavoured syrupy base q.s.',
        'Dosage : As directed by the Physician.',
        'Storage : Store at a temperature below 25°C. Protect from direct light.',
        'Keep the medicine out of reach of children.',
        'SCHEDULE H PRESCRIPTION DRUG-CAUTION',
        'Mfd. in India by : Athens Life Sciences',
      ]),
    ]);

    const parsed = parseLocalOcrResult(gekoxRecognition);

    expect(parsed.medicineName?.value).toBe('GEKOX-AX');
    expect(parsed.dosageForm?.value.form).toBe('SYRUP');
    expect(parsed.packSize?.value.quantity).toBe(100);
    expect(parsed.packSize?.value.unit).toBe('ML');
    expect(parsed.concentrationBasis?.value.perAmount).toBe(5);
    expect(parsed.concentrationBasis?.value.perUnit).toBe('ML');
    expect(parsed.strength?.value.components.length).toBeGreaterThanOrEqual(4);
    expect(parsed.strength?.value.components[0]?.perAmount).toBe(5);
    expect(parsed.batchNumber?.value).toBe('LG26-0243A');
    expect(parsed.manufacturingDate?.value.normalized).toBe('2026-03');
    expect(parsed.expiryDate?.value.normalized).toBe('2028-02');
    expect(parsed.mrp?.value.amount).toBe(100);
    expect(parsed.prescriptionRequired?.value).toBe(true);
    expect(parsed.storageInstructions?.value).toContain('25°C');
    expect(parsed.mfgLicenseNumber?.value).toContain('N-MNB/16/175');
    expect(parsed.dosageDirectionsPrinted?.value).toMatch(/SHAKE WELL|Physician/i);
    expect(parsed.safetyCautionsPrinted?.value).toMatch(/children/i);
  });

  it('parses real GEXCE-O tablet carton OCR text with brand name, Schedule H1, storage, stacked side panel, and manufacturer/marketer separation', () => {
    const gexceRecognition = makeRecognitionFixture([
      makeImageFixture('file:///gexce-front.jpg', 'Carton Front', [
        'Rx',
        '10 x 10 Tablets',
        'Cefpodoxime & Ofloxacin Tablets',
        'GEXCE-O',
      ]),
      makeImageFixture('file:///gexce-side.jpg', 'Carton Side Panel', [
        'Batch No.: BLCT-26088',
        'Mfg. Date: 07/2026',
        'Exp. Date: 06/2028',
        'M.R.P. ₹ 250.00',
        'Per 10 Tablets',
        'Manufactured by: Brit Lifescience',
        'Manufactured for: Genuine Bio Life Sciences Pvt. Ltd.',
      ]),
      makeImageFixture('file:///gexce-back.jpg', 'Carton Back', [
        'Each film coated tablet contains:',
        'Cefpodoxime Proxetil IP eq. to Cefpodoxime 200 mg',
        'Ofloxacin IP 200 mg',
        'Storage: Store in a cool, dark & dry place, below 25°C Protect from direct light.',
        'Keep the medicine out of reach of children.',
        'SCHEDULE H1 PRESCRIPTION DRUG CAUTION',
        'Mfg. Lic No.: N-MNB/18/202 & N-MB/18/203',
      ]),
    ]);

    const parsed = parseLocalOcrResult(gexceRecognition);

    expect(parsed.medicineName?.value).toBe('GEXCE-O');
    expect(parsed.dosageForm?.value.form).toBe('TABLET');
    expect(parsed.packSize?.value.quantity).toBe(10);
    expect(parsed.packSize?.value.unit).toBe('TABLET');
    expect(parsed.batchNumber?.value).toBe('BLCT-26088');
    expect(parsed.manufacturingDate?.value.normalized).toBe('2026-07');
    expect(parsed.expiryDate?.value.normalized).toBe('2028-06');
    expect(parsed.mrp?.value.amount).toBe(250);
    expect(parsed.manufacturer?.value.name).toContain('Brit Lifescience');
    expect(parsed.manufacturer?.value.marketerName).toContain('Genuine Bio Life Sciences');
    expect(parsed.scheduleWarning?.value).toMatch(/H1/i);
    expect(parsed.prescriptionRequired?.value).toBe(true);
    expect(parsed.storageInstructions?.value).toContain('25°C');
  });

  it('parses invoice pack hints cleanly and maps extended packaging OCR fields into MedicineForm values', () => {
    expect(parseInvoicePackHint('1*100', 'GEKOX-AX')).toEqual({ packQuantity: '100', packUnit: 'ML' });
    expect(parseInvoicePackHint('1*10', 'GEXCE-O TAB')).toEqual({
      form: 'TABLET',
      packQuantity: '10',
      packUnit: 'TABLET',
    });

    const bottleRec = makeRecognitionFixture([
      makeImageFixture('file:///bottle.jpg', 'Bottle', [
        'GEKOX-AX',
        '100 ml.',
        'Syrup',
        'Each 5ml contains: Ambroxol Hydrochloride IP 15 mg.',
        'Storage: Store below 25°C.',
        'SHAKE WELL BEFORE EACH USE',
        'SCHEDULE H PRESCRIPTION DRUG-CAUTION',
        'Mfg. Lic. No.: N-MNB/16/175',
      ]),
    ]);
    const parsedLocal = parseLocalOcrResult(bottleRec);

    const reconciled = reconcileOcrResults(parsedLocal, null, {
      aiStatus: 'SKIPPED',
      aiUnavailableReason: 'CONSENT_NOT_GRANTED',
    });

    const execution: AssistedOcrExecutionResult = {
      source: 'ON_DEVICE_OCR',
      fallbackUsed: false,
      fallbackReason: 'CONSENT_NOT_GRANTED',
      fallbackMessage: null,
      photos: [],
      recognition: bottleRec,
      localParsed: parsedLocal,
      aiResponse: null,
      effectiveParsed: parsedLocal,
      reconciled,
      aiAttempts: 0,
    };

    const confirmed: ConfirmedOcrReviewResult = {
      sessionId: 'sess-gekox',
      confirmedAt: new Date().toISOString(),
      reviewStatus: 'REVIEW_COMPLETED',
      clinicallyVerified: false,
      extractionSource: 'ON_DEVICE_OCR',
      fallbackUsed: false,
      fallbackReason: null,
      originalExecution: execution,
      fields: Object.fromEntries(
        Object.entries(reconciled.fields).map(([k, f]) => [
          k,
          {
            ...f,
            originalValue: f.value,
            originalStatus: f.status,
            resolution: 'ACCEPTED',
            isManuallyEdited: false,
            verifiedByPharmacist: true,
          },
        ]),
      ) as ConfirmedOcrReviewResult['fields'],
      ingredients: reconciled.ingredients,
      resolvedComposition: null,
      manuallyEditedFields: [],
      resolvedConflictFields: [],
      selectedCatalogueCandidate: null,
      catalogueMatchResult: null,
    };

    const mapped = mapConfirmedReviewToMedicineFormValues(confirmed, {
      existingSalts: [],
      existingManufacturers: [],
      isAdmin: true,
    });

    expect(mapped.name).toBe('GEKOX-AX');
    expect(mapped.form).toBe('SYRUP');
    expect(mapped.packQuantity).toBe('100');
    expect(mapped.packUnit).toBe('ML');
    expect(mapped.storageInstructions).toContain('25°C');
    expect(mapped.prescriptionRequired).toBe(true);
    expect(mapped.directions).toMatch(/SHAKE WELL/i);
    expect(mapped.warnings).toMatch(/SCHEDULE H/i);
    expect(mapped.privateNotes).toContain('N-MNB/16/175');
    expect(mapped.concentrationBasis).toMatch(/5\s*ml/i);
  });

  it('prefills MedicineForm commercial & batch fields from Invoice A000761, preserves manual edits across subsequent OCR/research updates, and enables composition-only research', async () => {
    jest.spyOn(apiClient, 'get').mockImplementation(async (url: string) => {
      if (url.startsWith('/manufacturers')) return { manufacturers: [] };
      if (url.startsWith('/mrs')) return { mrs: [] };
      if (url.startsWith('/salts')) return { salts: [] };
      return {};
    });

    const draft = buildInitialInvoiceReviewDraft({
      extractionMethod: 'AI_ASSISTED',
      provider: 'gemini',
      model: 'gemini-3.5-flash-lite',
      promptVersion: '1.2.0',
      pagesProcessed: 1,
      durationMs: 120,
      attempts: 1,
      privacyNotice: 'In memory only.',
      extraction: {
        header: {
          supplierName: { value: 'GENUINE BIO LIFE SCIENCE PRIVATE LIMITED', status: 'FOUND', evidenceText: 'GENUINE', sourceImageIndex: 0, uncertaintyReason: null },
          supplierAddress: { value: 'NEW DELHI', status: 'FOUND', evidenceText: 'NEW DELHI', sourceImageIndex: 0, uncertaintyReason: null },
          supplierGstin: { value: '07AAECG0761F1ZW', status: 'FOUND', evidenceText: '07AAECG0761F1ZW', sourceImageIndex: 0, uncertaintyReason: null },
          supplierPhone: { value: '9999721320', status: 'FOUND', evidenceText: '9999721320', sourceImageIndex: 0, uncertaintyReason: null },
          supplierDrugLicense: { value: null, status: 'NOT_FOUND', evidenceText: null, sourceImageIndex: null, uncertaintyReason: null },
          invoiceNumber: { value: 'A000761', status: 'FOUND', evidenceText: 'A000761', sourceImageIndex: 0, uncertaintyReason: null },
          invoiceDate: {
            value: { year: 2026, month: 12, day: 8, precision: 'FULL_DATE', normalized: '2026-12-08', rawText: '08-12-2026' },
            status: 'FOUND',
            evidenceText: '08-12-2026',
            sourceImageIndex: 0,
            uncertaintyReason: null,
          },
          purchaseOrderNumber: { value: null, status: 'NOT_FOUND', evidenceText: null, sourceImageIndex: null, uncertaintyReason: null },
          taxableAmount: { value: 8477.25, status: 'FOUND', evidenceText: '8477.25', sourceImageIndex: 0, uncertaintyReason: null },
          cgstAmount: { value: 211.93, status: 'FOUND', evidenceText: '211.93', sourceImageIndex: 0, uncertaintyReason: null },
          sgstAmount: { value: 211.93, status: 'FOUND', evidenceText: '211.93', sourceImageIndex: 0, uncertaintyReason: null },
          igstAmount: { value: null, status: 'NOT_FOUND', evidenceText: null, sourceImageIndex: null, uncertaintyReason: null },
          totalGstAmount: { value: 423.86, status: 'FOUND', evidenceText: '423.86', sourceImageIndex: 0, uncertaintyReason: null },
          totalDiscountAmount: { value: 422.75, status: 'FOUND', evidenceText: '422.75', sourceImageIndex: 0, uncertaintyReason: null },
          otherCharges: { value: null, status: 'NOT_FOUND', evidenceText: null, sourceImageIndex: null, uncertaintyReason: null },
          invoiceTotal: { value: 8901, status: 'FOUND', evidenceText: '8901', sourceImageIndex: 0, uncertaintyReason: null },
        },
        calculatedTotals: {
          calculatedGstSum: 423.86,
          calculatedGstSource: 'PRINTED_TOTAL_GST',
          calculatedLineAmountSum: 8900,
          impliedHeaderDiscountPercent: 4.75,
          expectedNetTotal: 8901.11,
          roundingDifference: -0.11,
          roundingExplanation: 'Printed Party Total reflects ₹-0.11 rounding.',
        },
        lineItems: [
          {
            lineIndex: 0,
            printed: {
              productDescription: { value: 'GEKOX-AX', status: 'FOUND', evidenceText: 'GEKOX-AX', sourceImageIndex: 0, uncertaintyReason: null },
              brandName: { value: 'GEKOX-AX', status: 'FOUND', evidenceText: 'GEKOX-AX', sourceImageIndex: 0, uncertaintyReason: null },
              manufacturer: { value: null, status: 'NOT_FOUND', evidenceText: null, sourceImageIndex: null, uncertaintyReason: null },
              packSizeText: { value: '1*100', status: 'FOUND', evidenceText: '1*100', sourceImageIndex: 0, uncertaintyReason: null },
              hsnCode: { value: '30049099', status: 'FOUND', evidenceText: '30049099', sourceImageIndex: 0, uncertaintyReason: null },
              batchNumber: { value: 'LG26-0243A', status: 'FOUND', evidenceText: 'LG26-0243A', sourceImageIndex: 0, uncertaintyReason: null },
              expiryDate: {
                value: { year: 2028, month: 2, day: null, precision: 'MONTH_YEAR', normalized: '2028-02', rawText: '2/28' },
                status: 'FOUND',
                evidenceText: '2/28',
                sourceImageIndex: 0,
                uncertaintyReason: null,
              },
              quantity: { value: 40, status: 'FOUND', evidenceText: '40', sourceImageIndex: 0, uncertaintyReason: null },
              freeQuantity: { value: 4, status: 'FOUND', evidenceText: '4', sourceImageIndex: 0, uncertaintyReason: null },
              schemeText: { value: '40+4', status: 'FOUND', evidenceText: '40+4', sourceImageIndex: 0, uncertaintyReason: null },
              mrp: { value: 100, status: 'FOUND', evidenceText: '100.00', sourceImageIndex: 0, uncertaintyReason: null },
              purchaseRate: { value: 80, status: 'FOUND', evidenceText: '80.00', sourceImageIndex: 0, uncertaintyReason: null },
              ptr: { value: null, status: 'NOT_FOUND', evidenceText: null, sourceImageIndex: null, uncertaintyReason: null },
              rateAfterDiscount: { value: null, status: 'NOT_FOUND', evidenceText: null, sourceImageIndex: null, uncertaintyReason: null },
              discountPercent: { value: null, status: 'NOT_FOUND', evidenceText: null, sourceImageIndex: null, uncertaintyReason: null },
              discountAmount: { value: null, status: 'NOT_FOUND', evidenceText: null, sourceImageIndex: null, uncertaintyReason: null },
              sgstPercent: { value: 2.5, status: 'FOUND', evidenceText: '2.5', sourceImageIndex: 0, uncertaintyReason: null },
              cgstPercent: { value: 2.5, status: 'FOUND', evidenceText: '2.5', sourceImageIndex: 0, uncertaintyReason: null },
              igstPercent: { value: null, status: 'NOT_FOUND', evidenceText: null, sourceImageIndex: null, uncertaintyReason: null },
              gstPercent: { value: 5, status: 'FOUND', evidenceText: '5.00', sourceImageIndex: 0, uncertaintyReason: null },
              gstAmount: { value: null, status: 'NOT_FOUND', evidenceText: null, sourceImageIndex: null, uncertaintyReason: null },
              netLineAmount: { value: 3200, status: 'FOUND', evidenceText: '3200.00', sourceImageIndex: 0, uncertaintyReason: null },
            },
            calculated: {
              effectiveGstPercent: 5,
              effectiveGstSource: 'PRINTED_GST',
              effectiveDiscountPercent: 4.75,
              effectiveDiscountSource: 'CALCULATED_FROM_HEADER_DISCOUNT',
              derivedScheme: '40+4',
              derivedSchemeSource: 'PRINTED',
              expectedGrossAmount: 3200,
              commercialMetrics: null,
            },
            validationIssues: [],
          },
        ],
        validationIssues: [],
        warnings: [],
        unresolvedFieldCount: 0,
      },
      catalogueMatch: {
        distributorMatch: {
          outcome: 'NO_MATCH',
          recommendedDistributorId: null,
          requiresManualSelection: false,
          candidates: [],
          notes: [],
        },
        lineMatches: [
          {
            lineIndex: 0,
            outcome: 'NO_MATCH',
            recommendedMedicineId: null,
            requiresManualSelection: true,
            candidates: [],
            notes: ['No existing catalogue match'],
          },
        ],
        duplicateCheck: {
          isDuplicate: false,
          fingerprint: '07AAECG0761F1ZW|A000761|2026-12-08',
          matchingBatchCount: 0,
          message: null,
        },
        catalogueLookupPerformed: true,
      },
    });

    // Derived invoice-level 4.75% discount automatically populates line discountPercent!
    expect(draft.lines[0]?.discountPercent).toBe('4.75');

    const prefillId = createInvoiceFormPrefillSession({
      draft,
      line: draft.lines[0]!,
      printedName: 'GEKOX-AX',
      packSizeText: '1*100',
    });

    const { getByTestId, rerender } = await render(
      <MedicineForm mode="create" invoicePrefillSessionId={prefillId} />,
    );

    await waitFor(() => {
      expect(getByTestId('input-medicine-name').props.value).toBe('GEKOX-AX');
      expect(getByTestId('input-purchase-rate').props.value).toBe('80');
      expect(getByTestId('input-discount-percent').props.value).toBe('4.75');
      expect(getByTestId('input-gst-percent').props.value).toBe('5');
      expect(getByTestId('input-mrp').props.value).toBe('100');
      expect(getByTestId('input-scheme').props.value).toBe('40+4');
      expect(getByTestId('input-batch-number').props.value).toBe('LG26-0243A');
      expect(getByTestId('input-strips-per-pack').props.value).toBe('1');
      expect(getByTestId('input-units-per-strip').props.value).toBe('100');
    });

    // User manually edits Medicine Name and Storage Instructions
    await fireEvent.changeText(getByTestId('input-medicine-name'), 'GEKOX-AX Pharmacist Verified');
    await fireEvent.changeText(getByTestId('input-storage'), 'Pharmacist custom storage note');

    // Now apply a confirmed OCR review session — MUST NOT overwrite manually edited fields!
    const ocrRec = makeRecognitionFixture([
      makeImageFixture('file:///bottle.jpg', 'Bottle', [
        'GEKOX-AX',
        'Syrup',
        'Storage: Store below 25°C.',
      ]),
    ]);
    const parsedOcr = parseLocalOcrResult(ocrRec);
    const reconciled = reconcileOcrResults(parsedOcr, null, { aiStatus: 'SKIPPED' });
    const ocrExecution: AssistedOcrExecutionResult = {
      source: 'ON_DEVICE_OCR',
      fallbackUsed: false,
      fallbackReason: null,
      fallbackMessage: null,
      photos: [],
      recognition: ocrRec,
      localParsed: parsedOcr,
      aiResponse: null,
      effectiveParsed: parsedOcr,
      reconciled,
      aiAttempts: 0,
    };
    const ocrSessId = createOcrReviewSession(ocrExecution);
    confirmOcrReviewSession(
      ocrSessId,
      {
        sessionId: ocrSessId,
        confirmedAt: new Date().toISOString(),
        reviewStatus: 'REVIEW_COMPLETED',
        clinicallyVerified: false,
        extractionSource: 'ON_DEVICE_OCR',
        fallbackUsed: false,
        fallbackReason: null,
        originalExecution: ocrExecution,
        fields: Object.fromEntries(
          Object.entries(reconciled.fields).map(([k, f]) => [
            k,
            {
              ...f,
              originalValue: f.value,
              originalStatus: f.status,
              resolution: 'ACCEPTED',
              isManuallyEdited: false,
              verifiedByPharmacist: true,
            },
          ]),
        ) as ConfirmedOcrReviewResult['fields'],
        ingredients: reconciled.ingredients,
        resolvedComposition: null,
        manuallyEditedFields: [],
        resolvedConflictFields: [],
        selectedCatalogueCandidate: null,
        catalogueMatchResult: null,
      },
      createInitialOcrReviewDraft(),
    );

    await rerender(
      <MedicineForm
        mode="create"
        invoicePrefillSessionId={prefillId}
        ocrReviewSessionId={ocrSessId}
      />,
    );

    await waitFor(() => {
      // Manually edited values SURVIVE subsequent OCR application!
      expect(getByTestId('input-medicine-name').props.value).toBe('GEKOX-AX Pharmacist Verified');
      expect(getByTestId('input-storage').props.value).toBe('Pharmacist custom storage note');
      // Invoice commercial values also SURVIVE subsequent OCR application!
      expect(getByTestId('input-purchase-rate').props.value).toBe('80');
      expect(getByTestId('input-discount-percent').props.value).toBe('4.75');
    });
  });

  it('hydrates edit-mode commercial details including { buy, free } scheme JSON and shows cached ingredient-level badges in MedicineResearchModal without brand name', async () => {
    jest.spyOn(apiClient, 'get').mockImplementation(async (url: string) => {
      if (url.startsWith('/manufacturers')) return { manufacturers: [] };
      if (url.startsWith('/mrs')) return { mrs: [] };
      if (url.startsWith('/salts')) return { salts: [] };
      if (url === '/medicines/med-gekox') {
        return {
          medicine: {
            id: 'med-gekox',
            name: 'GEKOX-AX',
            form: 'SYRUP',
            packQuantity: 100,
            packUnit: 'ML',
            mrp: 100,
            prescriptionRequired: true,
            manufacturer: { id: 'mfg-1', name: 'Athens Life Sciences' },
            composition: null,
          },
        };
      }
      if (url === '/medicines/med-gekox/commercial-details') {
        return {
          commercialDetails: {
            id: 'cd-1',
            mrp: 100,
            purchaseRate: 80,
            discountPercent: 4.75,
            gstPercent: 5,
            scheme: { buy: 40, free: 4 },
            privateNotes: 'Invoice A000761',
          },
        };
      }
      return {};
    });

    const { getByTestId } = await render(<MedicineForm mode="edit" medicineId="med-gekox" />);

    await waitFor(() => {
      expect(getByTestId('input-purchase-rate').props.value).toBe('80');
      expect(getByTestId('input-discount-percent').props.value).toBe('4.75');
      expect(getByTestId('input-gst-percent').props.value).toBe('5');
      expect(getByTestId('input-scheme').props.value).toBe('40 + 4 Free');
    });

    // Composition-only MedicineResearchModal (brandName: null) displays Cached + Ingredient-Level badges
    const mockCachedResponse: MedicineResearchApiResponse = {
      provider: 'gemini',
      model: 'gemini-3.5-flash-lite',
      promptVersion: '1.2.0',
      durationMs: 3,
      attempts: 0,
      cache: {
        hit: true,
        key: 'v2:abcdef123456',
        keyType: 'CANONICAL_SALT_COMBINATION',
        canonicalIdentitySummary: 'Amoxicillin 500 MG + Clavulanic Acid 125 MG | TABLET | ORAL',
        status: 'COMPLETE',
        scope: 'INGREDIENT_LEVEL',
        cachedAt: '2026-12-10T10:00:00.000Z',
        expiresAt: '2027-01-09T10:00:00.000Z',
      },
      research: {
        retrievedAt: '2026-12-10T10:00:00.000Z',
        groundedWithWebSearch: true,
        searchQueries: ['OpenFDA canonical composition'],
        researchScope: 'INGREDIENT_LEVEL',
        canonicalIdentitySummary: 'Amoxicillin 500 MG + Clavulanic Acid 125 MG | TABLET | ORAL',
        partialCombinationCoverage: false,
        missingFields: [],
        identityVerification: {
          matchedProductSummary: 'Amoxicillin 500 mg + Clavulanate 125 mg Oral Tablets',
          formulationMatchStatus: 'COMPOSITION_ONLY_MATCH',
          verificationNote: 'Matched canonical oral tablet monograph.',
        },
        sources: [
          {
            id: 'src-1',
            title: 'FDA / DailyMed Label',
            url: 'https://dailymed.nlm.nih.gov/dailymed/drugInfo.cfm?setid=1',
            domain: 'dailymed.nlm.nih.gov',
            publisher: 'dailymed.nlm.nih.gov',
            authorityTier: 'REGULATORY',
            isAuthoritative: true,
            retrievedAt: '2026-12-10T10:00:00.000Z',
          },
        ],
        authoritativeSourceCount: 1,
        unverifiedSourceCount: 0,
        fields: {
          shortDescription: { value: 'Beta-lactam antibiotic.', status: 'FOUND', sourceCategory: 'REGULATORY', citations: [], hasAuthoritativeSource: true, conflictNote: null, safetyNote: null },
          uses: { value: 'Bacterial infections.', status: 'FOUND', sourceCategory: 'REGULATORY', citations: [], hasAuthoritativeSource: true, conflictNote: null, safetyNote: null },
          recommendedAgeGroup: { value: 'Adults', status: 'FOUND', sourceCategory: 'REGULATORY', citations: [], hasAuthoritativeSource: true, conflictNote: null, safetyNote: null },
          routeOfAdministration: { value: 'Oral', status: 'FOUND', sourceCategory: 'REGULATORY', citations: [], hasAuthoritativeSource: true, conflictNote: null, safetyNote: null },
          dosageInformation: { value: null, status: 'UNAVAILABLE', sourceCategory: 'REGULATORY', citations: [], hasAuthoritativeSource: true, conflictNote: null, safetyNote: null },
          precautions: { value: null, status: 'UNAVAILABLE', sourceCategory: 'REGULATORY', citations: [], hasAuthoritativeSource: true, conflictNote: null, safetyNote: null },
          warnings: { value: null, status: 'UNAVAILABLE', sourceCategory: 'REGULATORY', citations: [], hasAuthoritativeSource: true, conflictNote: null, safetyNote: null },
          contraindications: { value: null, status: 'UNAVAILABLE', sourceCategory: 'REGULATORY', citations: [], hasAuthoritativeSource: true, conflictNote: null, safetyNote: null },
          commonAdverseEffects: { value: null, status: 'UNAVAILABLE', sourceCategory: 'REGULATORY', citations: [], hasAuthoritativeSource: true, conflictNote: null, safetyNote: null },
          dosAndDonts: { value: null, status: 'UNAVAILABLE', sourceCategory: 'REGULATORY', citations: [], hasAuthoritativeSource: true, conflictNote: null, safetyNote: null },
          storageInstructions: { value: 'Store below 25°C.', status: 'FOUND', sourceCategory: 'REGULATORY', citations: [], hasAuthoritativeSource: true, conflictNote: null, safetyNote: null },
          prescriptionStatus: { value: 'RX_REQUIRED', status: 'FOUND', sourceCategory: 'REGULATORY', citations: [], hasAuthoritativeSource: true, conflictNote: null, safetyNote: null },
        },
        formProposals: {
          shortDescription: 'Beta-lactam antibiotic.',
          uses: 'Bacterial infections.',
          recommendedAgeGroup: 'Adults',
          directions: 'Route: Oral',
          warnings: null,
          storageInstructions: 'Store below 25°C.',
          prescriptionRequired: true,
        },
        sourceDisagreements: [],
        safetyWarnings: [],
        overallDisclaimer: 'Reference only.',
      },
      privacyNotice: 'Identity only.',
    };

    jest.spyOn(medicineResearchService, 'lookupMedicineInfo').mockResolvedValue(mockCachedResponse);

    const modalView = await render(
      <MedicineResearchModal
        visible={true}
        identityPayload={{
          brandName: null,
          dosageForm: 'TABLET',
          salts: [
            { name: 'Amoxicillin', amount: 500, unit: 'MG' },
            { name: 'Clavulanic Acid', amount: 125, unit: 'MG' },
          ],
        }}
        existingFormValues={{
          shortDescription: '',
          uses: '',
          recommendedAgeGroup: 'Adults',
          directions: '',
          warnings: '',
          storageInstructions: '',
          prescriptionRequired: false,
        }}
        onApplyAccepted={jest.fn()}
        onClose={jest.fn()}
      />,
    );

    // Auto-starts lookup on open when confirmed salts are present
    await waitFor(() => {
      expect(modalView.getByText(/Ingredient-Level \(Salt Match\)/i)).toBeTruthy();
      expect(modalView.getByText(/Cached Result/i)).toBeTruthy();
      expect(modalView.getByTestId('btn-refresh-research-live')).toBeTruthy();
    });
  });
});
