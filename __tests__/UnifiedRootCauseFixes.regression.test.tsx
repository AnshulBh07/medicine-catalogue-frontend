import React from 'react';
import { render, fireEvent, waitFor } from '@testing-library/react-native';
import { apiClient, ApiError } from '../src/services/api-client';
import {
  MEDICINE_RESEARCH_TIMEOUT_MS,
  medicineResearchService,
} from '../src/services/medicineResearchService';
import {
  buildInitialInvoiceReviewDraft,
  buildMatchedOnlyDraftForConfirmation,
  PURCHASE_INVOICE_EXTRACT_TIMEOUT_MS,
  purchaseInvoiceService,
  summarizeInvoiceLineSelection,
} from '../src/services/purchaseInvoiceService';
import {
  ASSISTED_OCR_CLIENT_TIMEOUT_MS,
  executeAssistedOcrWithFallback,
} from '../src/services/ocrAssistedClient';
import {
  consumePendingInvoiceCreatedMedicines,
  createInvoiceFormPrefillSession,
  parseInvoicePackHint,
  recordInvoicePrefillMedicineCreated,
} from '../src/services/invoiceToFormSessionStore';
import { MedicineResearchModal } from '../src/screens/medicines/MedicineResearchModal';
import { MedicineForm } from '../src/screens/medicines/MedicineForm';
import { storage } from '../src/lib/storage';
import type { MedicineResearchApiResponse } from '../src/types/medicineResearch';
import type { PurchaseInvoiceExtractionResponse } from '../src/types/purchaseInvoice';
import type { LocalOcrParseResult, OcrRecognitionResult } from '../src/types/ocr';

const mockNavigate = jest.fn();
const mockGoBack = jest.fn();

jest.mock('@react-navigation/native', () => ({
  ...jest.requireActual('@react-navigation/native'),
  useNavigation: () => ({
    navigate: mockNavigate,
    goBack: mockGoBack,
    addListener: jest.fn(() => jest.fn()),
  }),
  useRoute: () => ({ params: {} }),
}));

jest.mock('../src/features/auth', () => ({
  useAuth: () => ({
    isAdmin: true,
    isLoading: false,
    user: { id: 'u-admin', name: 'Admin', role: 'ADMIN' },
  }),
}));

describe('Unified Root-Cause Fixes — Mobile Regression Suite', () => {
  beforeEach(async () => {
    jest.restoreAllMocks();
    mockNavigate.mockReset();
    mockGoBack.mockReset();
    await storage.clearMedicineDraft();
  });

  it('configures 60s timeout for research & invoice extraction, 45s for assisted OCR, and skips duplicate 503 retry when server alreadyRetried', async () => {
    expect(MEDICINE_RESEARCH_TIMEOUT_MS).toBe(60_000);
    expect(PURCHASE_INVOICE_EXTRACT_TIMEOUT_MS).toBe(60_000);
    expect(ASSISTED_OCR_CLIENT_TIMEOUT_MS).toBe(45_000);

    const postSpy = jest.spyOn(apiClient, 'post').mockResolvedValue({ ok: true } as never);

    await medicineResearchService.lookupMedicineInfo({
      dosageForm: 'TABLET',
      salts: [{ name: 'Amoxicillin', amount: 500, unit: 'MG' }],
    });
    expect(postSpy).toHaveBeenCalledWith(
      '/medicine-research/lookup',
      expect.any(Object),
      expect.objectContaining({ timeoutMs: 60_000 }),
    );

    postSpy.mockClear();
    await purchaseInvoiceService.extractInvoice(
      [{ uri: 'file:///inv.jpg', base64: 'AAAA', mimeType: 'image/jpeg' }],
      true,
    );
    expect(postSpy).toHaveBeenCalledWith(
      '/purchase-invoices/extract',
      expect.any(Object),
      expect.objectContaining({ timeoutMs: 60_000 }),
    );

    // Server alreadyRetried: true on 503 must NOT trigger a second duplicate POST
    postSpy.mockReset();
    postSpy.mockRejectedValue(
      new ApiError(503, 'AI_MODEL_UNAVAILABLE', 'Busy', { alreadyRetried: true } as unknown as never),
    );

    const result = await executeAssistedOcrWithFallback(
      [{ uri: 'file:///pack.jpg', base64: 'AAAA', mimeType: 'image/jpeg' }],
      { text: '', images: [], photosProcessed: 1, totalBlocks: 0, totalLines: 0 } as unknown as OcrRecognitionResult,
      {
        medicineName: null,
        compositionText: null,
        strength: null,
        dosageForm: null,
        packSize: null,
        batchNumber: null,
        manufacturingDate: null,
        expiryDate: null,
        mrp: null,
        manufacturer: null,
        missingFields: [],
        ambiguousFields: [],
        conflictingFields: [],
        validationErrors: [],
        status: 'EMPTY',
      } as unknown as LocalOcrParseResult,
      { aiEnabled: true, consentGranted: true, isOnline: true, retryDelayMs: 0 },
    );

    expect(postSpy).toHaveBeenCalledTimes(1);
    expect(result.fallbackUsed).toBe(true);
    expect(result.fallbackReason).toBe('SERVICE_UNAVAILABLE');
  });

  it('recovers purchaseRate from PTR/effectivePurchaseRate, supports matched-only multi-line confirm, and tracks created medicine handoff', () => {
    const f = <T,>(value: T | null) => ({
      value,
      status: (value !== null ? 'FOUND' : 'NOT_FOUND') as 'FOUND' | 'NOT_FOUND',
      evidenceText: value !== null ? String(value) : null,
      sourceImageIndex: value !== null ? 0 : null,
      uncertaintyReason: null,
    });

    const response = {
      extraction: {
        header: {
          supplierName: f('Sanyog'),
          supplierGstin: f('07AAECS8168D1ZW'),
          invoiceNumber: f('A001'),
          invoiceDate: f({ year: 2026, month: 12, day: 10, precision: 'FULL_DATE', normalized: '2026-12-10', rawText: '10/12/2026' }),
          invoiceTotal: f(1000),
        },
        lineItems: [
          {
            lineIndex: 0,
            printed: {
              productDescription: f('MED A TAB'),
              brandName: f('MED A'),
              packSizeText: f('1*10'),
              hsnCode: f('30049099'),
              batchNumber: f('BA1'),
              expiryDate: f({ year: 2028, month: 5, day: null, precision: 'MONTH_YEAR', normalized: '2028-05', rawText: '05/28' }),
              quantity: f(10),
              freeQuantity: f(1),
              schemeText: f('10+1'),
              mrp: f(120),
              purchaseRate: f(null),
              ptr: f(82.5),
              rateAfterDiscount: f(null),
              discountPercent: f(null),
              discountAmount: f(null),
              gstPercent: f(null),
              netLineAmount: f(825),
            },
            calculated: {
              effectivePurchaseRate: 82.5,
              effectivePurchaseRateSource: 'PRINTED_PTR',
              effectiveGstPercent: 12,
              effectiveGstSource: 'CALCULATED_FROM_GST_AMOUNT',
              effectiveDiscountPercent: 5,
              effectiveDiscountSource: 'CALCULATED_FROM_LINE_DISCOUNT_AMOUNT',
              derivedScheme: '10+1',
              derivedSchemeSource: 'PRINTED',
              expectedGrossAmount: 825,
              commercialMetrics: null,
            },
            validationIssues: [],
          },
          {
            lineIndex: 1,
            printed: {
              productDescription: f('NEW UNMATCHED SYP'),
              brandName: f('NEW UNMATCHED'),
              packSizeText: f('100 ml'),
              hsnCode: f('30049099'),
              batchNumber: f('BB2'),
              expiryDate: f({ year: 2028, month: 8, day: null, precision: 'MONTH_YEAR', normalized: '2028-08', rawText: '08/28' }),
              quantity: f(20),
              freeQuantity: f(null),
              schemeText: f(null),
              mrp: f(100),
              purchaseRate: f(70),
              ptr: f(null),
              rateAfterDiscount: f(null),
              discountPercent: f(0),
              discountAmount: f(null),
              gstPercent: f(5),
              netLineAmount: f(1400),
            },
            calculated: {
              effectivePurchaseRate: 70,
              effectiveGstPercent: 5,
              effectiveGstSource: 'PRINTED_GST',
              derivedScheme: null,
              derivedSchemeSource: 'NONE',
              expectedGrossAmount: 1400,
              commercialMetrics: null,
            },
            validationIssues: [],
          },
        ],
      },
      catalogueMatch: {
        distributorMatch: { recommendedDistributorId: null, candidates: [] },
        lineMatches: [
          {
            lineIndex: 0,
            recommendedMedicineId: 'med-a-id',
            candidates: [{ medicineId: 'med-a-id', name: 'MED A', existingBatch: null }],
          },
          {
            lineIndex: 1,
            recommendedMedicineId: null,
            candidates: [],
          },
        ],
      },
    } as unknown as PurchaseInvoiceExtractionResponse;

    const draft = buildInitialInvoiceReviewDraft(response);
    expect(draft.lines[0]!.purchaseRate).toBe('82.5');
    expect(draft.lines[0]!.discountPercent).toBe('5');
    expect(draft.lines[0]!.gstPercent).toBe('12');

    const summary = summarizeInvoiceLineSelection(draft);
    expect(summary.includedMatchedCount).toBe(1);
    expect(summary.includedUnmatchedCount).toBe(1);

    const matchedOnly = buildMatchedOnlyDraftForConfirmation(draft);
    expect(matchedOnly.lines[0]!.includeInSave).toBe(true);
    expect(matchedOnly.lines[1]!.includeInSave).toBe(false);

    // Ambiguous pack hint must not assume TABLET when dosage form is unknown
    expect(parseInvoicePackHint('1*10', 'UNKNOWN PRODUCT')).toEqual({});
    expect(parseInvoicePackHint('100 ml', 'COUGH SYRUP')).toEqual({
      form: 'SYRUP',
      packQuantity: '100',
      packUnit: 'ML',
    });

    // Created medicine handoff returns medicineId & batchNumber to PurchaseInvoiceScreen
    const sessionId = createInvoiceFormPrefillSession({
      draft,
      line: draft.lines[1]!,
      printedName: 'NEW UNMATCHED SYP',
      packSizeText: '100 ml',
    });
    recordInvoicePrefillMedicineCreated({
      sessionId,
      medicineId: 'med-new-id',
      medicineName: 'NEW UNMATCHED SYP',
      batchNumber: 'BB2',
    });
    const consumed = consumePendingInvoiceCreatedMedicines();
    expect(consumed).toHaveLength(1);
    expect(consumed[0]).toMatchObject({
      lineIndex: 1,
      medicineId: 'med-new-id',
      batchNumber: 'BB2',
    });
  });

  it('does not auto-select salts[0] / 500 MG / manufacturers[0] in pristine create mode and exposes Import from Purchase Invoice', async () => {
    jest.spyOn(apiClient, 'get').mockImplementation(async (endpoint: string) => {
      if (endpoint.startsWith('/manufacturers')) {
        return { manufacturers: [{ id: 'mfg-1', name: 'First Mfg' }] } as never;
      }
      if (endpoint.startsWith('/salts')) {
        return { salts: [{ id: 'salt-1', name: 'First Salt' }] } as never;
      }
      if (endpoint.startsWith('/mrs')) {
        return { mrs: [] } as never;
      }
      return {} as never;
    });

    const view = await render(<MedicineForm mode="create" />);

    await waitFor(() => {
      expect(view.getByTestId('btn-import-from-purchase-invoice')).toBeTruthy();
    });

    expect(view.queryByDisplayValue('First Salt')).toBeNull();
    expect(view.queryByDisplayValue('500')).toBeNull();
    expect(view.queryByDisplayValue('First Mfg')).toBeNull();

    fireEvent.press(view.getByTestId('btn-import-from-purchase-invoice'));
    expect(mockNavigate).toHaveBeenCalledWith('PurchaseInvoice', {
      importForMedicineForm: { mode: 'create' },
    });
  });

  it('surfaces non-404 commercial load errors in Edit mode with Retry and passes commercialDetailsBatchId + structured scheme on PATCH', async () => {
    let failCommercialOnce = true;
    jest.spyOn(apiClient, 'get').mockImplementation(async (endpoint: string) => {
      if (endpoint.startsWith('/manufacturers')) {
        return { manufacturers: [{ id: 'mfg-1', name: 'Mfg One' }] } as never;
      }
      if (endpoint.startsWith('/salts')) {
        return { salts: [{ id: 'salt-1', name: 'Amoxicillin' }] } as never;
      }
      if (endpoint.startsWith('/mrs')) {
        return { mrs: [] } as never;
      }
      if (endpoint === '/medicines/med-1') {
        return {
          medicine: {
            id: 'med-1',
            name: 'Primeclav-625',
            form: 'TABLET',
            packQuantity: 10,
            packUnit: 'TABLET',
            prescriptionRequired: true,
            manufacturer: { id: 'mfg-1', name: 'Mfg One' },
            composition: { id: 'comp-1', displayText: 'Amoxicillin 500 MG' },
          },
        } as never;
      }
      if (endpoint === '/compositions/comp-1') {
        return {
          composition: {
            id: 'comp-1',
            displayText: 'Amoxicillin 500 MG',
            compositionSalts: [
              {
                saltId: 'salt-1',
                amount: 500,
                unit: 'MG',
                salt: { id: 'salt-1', name: 'Amoxicillin' },
              },
            ],
          },
        } as never;
      }
      if (endpoint === '/medicines/med-1/commercial-details') {
        if (failCommercialOnce) {
          failCommercialOnce = false;
          throw new ApiError(500, 'INTERNAL_ERROR', 'Database timeout');
        }
        return {
          commercialDetails: {
            id: 'cd-1',
            batchId: 'batch-a-uuid',
            batch: { id: 'batch-a-uuid', batchNumber: 'BATCH-A' },
            purchaseRate: 80,
            mrp: 120,
            discountPercent: 5,
            gstPercent: 12,
            scheme: { description: '10 + 1 Free', buy: 10, free: 1 },
            privateNotes: 'Invoice A001',
          },
        } as never;
      }
      return {} as never;
    });

    const patchSpy = jest.spyOn(apiClient, 'patch').mockResolvedValue({
      medicine: { id: 'med-1', name: 'Primeclav-625' },
    } as never);

    const view = await render(<MedicineForm mode="edit" medicineId="med-1" />);

    await waitFor(() => {
      expect(view.getByTestId('commercial-load-error-banner')).toBeTruthy();
    });

    // Retry commercial load
    await fireEvent.press(view.getByTestId('btn-retry-commercial-load'));

    await waitFor(() => {
      expect(view.getByTestId('active-commercial-batch-banner')).toBeTruthy();
      expect(view.getByText(/BATCH-A/)).toBeTruthy();
    });

    await fireEvent.press(view.getByTestId('submit-edit-medicine-button'));

    await waitFor(() => {
      expect(patchSpy).toHaveBeenCalledWith(
        '/medicines/med-1',
        expect.objectContaining({
          commercialDetailsBatchId: 'batch-a-uuid',
          commercialDetails: expect.objectContaining({
            scheme: { description: '10 + 1 Free', buy: 10, free: 1 },
          }),
        }),
      );
    });
  });

  it('auto-starts MedicineResearchModal on confirmed composition and supports Accept All Populated + valid age group chips', async () => {
    const mockResponse: MedicineResearchApiResponse = {
      provider: 'gemini',
      model: 'gemini-3.5-flash-lite',
      promptVersion: '1.2.0',
      durationMs: 12,
      attempts: 1,
      privacyNotice: 'Identity only.',
      research: {
        retrievedAt: '2026-12-11T05:00:00.000Z',
        groundedWithWebSearch: true,
        searchQueries: ['amoxicillin'],
        identityVerification: {
          matchedProductSummary: 'Amoxicillin 500 mg Tablet',
          formulationMatchStatus: 'COMPOSITION_ONLY_MATCH',
          verificationNote: 'Matched canonical salts.',
        },
        sources: [
          {
            id: 's1',
            title: 'DailyMed Amoxicillin',
            url: 'https://dailymed.nlm.nih.gov/dailymed/drugInfo.cfm?setid=1',
            domain: 'dailymed.nlm.nih.gov',
            publisher: 'dailymed.nlm.nih.gov',
            authorityTier: 'REGULATORY',
            isAuthoritative: true,
            retrievedAt: '2026-12-11T05:00:00.000Z',
          },
        ],
        authoritativeSourceCount: 1,
        unverifiedSourceCount: 0,
        fields: Object.fromEntries(
          [
            'shortDescription',
            'uses',
            'recommendedAgeGroup',
            'routeOfAdministration',
            'dosageInformation',
            'precautions',
            'warnings',
            'contraindications',
            'commonAdverseEffects',
            'dosAndDonts',
            'storageInstructions',
            'prescriptionStatus',
          ].map((k) => [
            k,
            {
              value: k === 'prescriptionStatus' ? 'RX_REQUIRED' : 'Value',
              status: 'FOUND',
              sourceCategory: 'REGULATORY',
              citations: [],
              hasAuthoritativeSource: true,
              conflictNote: null,
              safetyNote: null,
            },
          ]),
        ) as unknown as MedicineResearchApiResponse['research']['fields'],
        formProposals: {
          shortDescription: 'Beta-lactam antibiotic.',
          uses: 'Bacterial infections.',
          recommendedAgeGroup: 'Adults and children over 12',
          directions: 'Route: Oral',
          warnings: 'Allergy warning.',
          storageInstructions: 'Store below 25°C.',
          prescriptionRequired: true,
        },
        sourceDisagreements: [],
        safetyWarnings: [],
        overallDisclaimer: 'Reference only.',
      },
    };

    const lookupSpy = jest
      .spyOn(medicineResearchService, 'lookupMedicineInfo')
      .mockResolvedValue(mockResponse);
    const onApplyAccepted = jest.fn();

    const view = await render(
      <MedicineResearchModal
        visible={true}
        identityPayload={{
          dosageForm: 'TABLET',
          salts: [{ name: 'Amoxicillin', amount: 500, unit: 'MG' }],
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
        onApplyAccepted={onApplyAccepted}
        onClose={jest.fn()}
      />,
    );

    // Auto-started without clicking Start button
    await waitFor(() => {
      expect(lookupSpy).toHaveBeenCalledTimes(1);
      expect(view.getByTestId('btn-accept-all-research')).toBeTruthy();
    });

    await fireEvent.press(view.getByTestId('btn-accept-all-research'));
    await fireEvent.press(view.getByTestId('btn-apply-accepted-research'));

    expect(onApplyAccepted).toHaveBeenCalledWith(
      expect.objectContaining({
        uses: 'Bacterial infections.',
        recommendedAgeGroup: 'Adults and children over 12',
        prescriptionRequired: true,
      }),
    );
  });
});
