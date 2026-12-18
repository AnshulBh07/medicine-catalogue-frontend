import React from 'react';
import { Platform } from 'react-native';
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react-native';
import TextRecognition from '@react-native-ml-kit/text-recognition';
import * as ImagePicker from 'expo-image-picker';
import { AddMedicineScreen } from '../src/screens/medicines/AddMedicineScreen';
import { OcrReviewScreen } from '../src/screens/medicines/OcrReviewScreen';
import { storage } from '../src/lib/storage';
import { apiClient, ApiError } from '../src/services/api-client';
import { ocrService } from '../src/services/ocrService';
import { parseLocalOcrResult } from '../src/services/localOcrParser';
import {
  clearAllOcrReviewSessions,
  createOcrReviewSession,
  getOcrReviewSession,
} from '../src/services/ocrReviewSessionStore';
import type {
  AssistedOcrApiResponse,
  CatalogueMatchResult,
  OcrImageInput,
  OcrRecognitionResult,
} from '../src/types/ocr';

const mockNavigate = jest.fn();
const mockGoBack = jest.fn();
let mockAuthState = {
  user: { id: 'admin-e2e', name: 'Admin Pharmacist', role: 'ADMIN' as 'ADMIN' | 'EMPLOYEE' },
  isAdmin: true,
  isEmployee: false,
  isAuthenticated: true,
  isLoading: false,
};

jest.mock('@react-navigation/native', () => {
  const actualNav = jest.requireActual('@react-navigation/native');
  return {
    ...actualNav,
    useNavigation: () => ({
      navigate: mockNavigate,
      goBack: mockGoBack,
      dispatch: jest.fn(),
      addListener: jest.fn(() => jest.fn()),
    }),
    useRoute: () => ({
      params: {},
    }),
  };
});

jest.mock('../src/features/auth', () => ({
  useAuth: () => mockAuthState,
}));

jest.mock('../src/services/image-upload.service', () => ({
  uploadMedicinePackagingImage: jest.fn(),
  cleanupMedicinePackagingImage: jest.fn(),
}));

jest.mock('expo-image-picker', () => ({
  requestCameraPermissionsAsync: jest.fn().mockResolvedValue({ granted: true }),
  requestMediaLibraryPermissionsAsync: jest.fn().mockResolvedValue({ granted: true }),
  launchCameraAsync: jest.fn(),
  launchImageLibraryAsync: jest.fn(),
}));

const DOLO_OCR_TEXT =
  'DOLO-650\nComposition: Paracetamol IP 650 mg\nTablets\n15 Tablets\nB.No: G24019\nMFG: 01/2026\nEXP: 12/2027\nM.R.P. Rs. 34.15\nMfd. by: Micro Labs Limited';

function buildDoloNativeResult() {
  return {
    text: DOLO_OCR_TEXT,
    blocks: [
      {
        text: DOLO_OCR_TEXT,
        frame: { left: 10, top: 10, width: 300, height: 220 },
        recognizedLanguages: [{ languageCode: 'en' }],
        lines: DOLO_OCR_TEXT.split('\n').map((line) => ({
          text: line,
          elements: [],
          recognizedLanguages: [{ languageCode: 'en' }],
        })),
      },
    ],
  };
}

function buildDoloAiResponse(
  overrides: Partial<AssistedOcrApiResponse['extracted']> = {},
): AssistedOcrApiResponse {
  return {
    extractionMethod: 'AI_ASSISTED',
    provider: 'gemini',
    model: 'gemini-3.5-flash-lite',
    promptVersion: '1.0.0',
    photosProcessed: 1,
    durationMs: 280,
    attempts: 1,
    extracted: {
      medicineName: {
        value: 'Dolo-650 Tablets',
        supportingText: 'DOLO-650',
        sourceImageIndex: 0,
        certainty: 'CLEAR',
        ambiguityNote: null,
      },
      compositionText: {
        value: 'Paracetamol IP 650 mg',
        supportingText: 'Composition: Paracetamol IP 650 mg',
        sourceImageIndex: 0,
        certainty: 'CLEAR',
        ambiguityNote: null,
      },
      ingredients: [
        {
          rawText: 'Paracetamol IP 650 mg',
          name: 'Paracetamol',
          strengthText: '650 mg',
          amount: 650,
          unit: 'mg',
          isEquivalentExpression: false,
          sourceImageIndex: 0,
        },
      ],
      ingredientCount: 1,
      strength: {
        value: {
          displayText: '650 mg',
          components: [
            {
              amount: 650,
              unit: 'MG',
              rawUnit: 'mg',
              perAmount: null,
              perUnit: null,
              rawPerUnit: null,
              formatted: '650 mg',
            },
          ],
        },
        supportingText: '650 mg',
        sourceImageIndex: 0,
        certainty: 'CLEAR',
        ambiguityNote: null,
      },
      dosageForm: {
        value: { form: 'TABLET', rawText: 'Tablets' },
        supportingText: 'Tablets',
        sourceImageIndex: 0,
        certainty: 'CLEAR',
        ambiguityNote: null,
      },
      packQuantity: {
        value: 15,
        supportingText: '15 Tablets',
        sourceImageIndex: 0,
        certainty: 'CLEAR',
        ambiguityNote: null,
      },
      packUnit: {
        value: { unit: 'TABLET', rawUnit: 'Tablets' },
        supportingText: '15 Tablets',
        sourceImageIndex: 0,
        certainty: 'CLEAR',
        ambiguityNote: null,
      },
      batchNumber: {
        value: 'G24019',
        supportingText: 'B.No: G24019',
        sourceImageIndex: 0,
        certainty: 'CLEAR',
        ambiguityNote: null,
      },
      manufacturingDate: {
        value: {
          year: 2026,
          month: 1,
          day: null,
          precision: 'MONTH_YEAR',
          normalized: '2026-01',
          rawText: '01/2026',
        },
        supportingText: 'MFG: 01/2026',
        sourceImageIndex: 0,
        certainty: 'CLEAR',
        ambiguityNote: null,
      },
      expiryDate: {
        value: {
          year: 2027,
          month: 12,
          day: null,
          precision: 'MONTH_YEAR',
          normalized: '2027-12',
          rawText: '12/2027',
        },
        supportingText: 'EXP: 12/2027',
        sourceImageIndex: 0,
        certainty: 'CLEAR',
        ambiguityNote: null,
      },
      mrp: {
        value: {
          amount: 34.15,
          currency: 'INR',
          currencySymbol: '₹',
          priceBasis: 'PER_PACK',
          priceBasisText: 'Per 15 Tablets',
          formatted: '₹ 34.15',
        },
        supportingText: 'M.R.P. Rs. 34.15',
        sourceImageIndex: 0,
        certainty: 'CLEAR',
        ambiguityNote: null,
      },
      manufacturer: {
        value: 'Micro Labs Limited',
        supportingText: 'Mfd. by: Micro Labs Limited',
        sourceImageIndex: 0,
        certainty: 'CLEAR',
        ambiguityNote: null,
      },
      marketer: {
        value: null,
        supportingText: null,
        sourceImageIndex: null,
        certainty: 'NOT_VISIBLE',
        ambiguityNote: null,
      },
      ...overrides,
    },
    validationErrors: [],
    ambiguities: [],
    conflicts: [],
    missingFields: ['marketer'],
    fieldsExtractedCount: 11,
    status: 'PARTIAL',
    privacyNotice: 'Images processed in memory only.',
  };
}

function mockReferenceDataGets() {
  jest.spyOn(apiClient, 'get').mockImplementation((path: string) => {
    if (path === '/manufacturers') {
      return Promise.resolve({
        manufacturers: [
          { id: '11111111-1111-4111-8111-111111111111', name: 'Micro Labs Limited', active: true },
        ],
      });
    }
    if (path === '/salts') {
      return Promise.resolve({
        salts: [
          { id: '22222222-2222-4222-8222-222222222222', name: 'Paracetamol', active: true },
        ],
      });
    }
    if (path === '/mrs') return Promise.resolve({ mrs: [] });
    return Promise.resolve({});
  });
}

describe('Phase F: End-to-End Mobile OCR Workflow Acceptance Tests', () => {
  const mockRecognize = TextRecognition.recognize as jest.MockedFunction<
    typeof TextRecognition.recognize
  >;
  const originalPlatformOs = Platform.OS;
  const originalAiFlag = process.env.EXPO_PUBLIC_AI_OCR_ENABLED;

  beforeEach(async () => {
    jest.clearAllMocks();
    clearAllOcrReviewSessions();
    await storage.clearMedicineDraft();
    process.env.EXPO_PUBLIC_AI_OCR_ENABLED = 'true';
    Object.defineProperty(Platform, 'OS', { value: 'android', configurable: true });
    mockAuthState = {
      user: { id: 'admin-e2e', name: 'Admin Pharmacist', role: 'ADMIN' },
      isAdmin: true,
      isEmployee: false,
      isAuthenticated: true,
      isLoading: false,
    };
  });

  afterEach(async () => {
    await cleanup();
    jest.restoreAllMocks();
    if (originalAiFlag === undefined) {
      delete process.env.EXPO_PUBLIC_AI_OCR_ENABLED;
    } else {
      process.env.EXPO_PUBLIC_AI_OCR_ENABLED = originalAiFlag;
    }
  });

  afterAll(() => {
    Object.defineProperty(Platform, 'OS', { value: originalPlatformOs, configurable: true });
  });

  it('Scenario 1 & 9 & 13: Scanner -> Gemini primary (agreement) -> Review Screen -> Confirm & Continue -> MedicineForm -> Explicit Save', async () => {
    mockReferenceDataGets();
    const postSpy = jest.spyOn(apiClient, 'post').mockImplementation((path: string) => {
      if (path === '/ocr/extract-assisted') {
        return Promise.resolve(buildDoloAiResponse());
      }
      if (path === '/medicines') {
        return Promise.resolve({
          medicine: { id: 'med-created-e2e-1', name: 'Dolo-650 Tablets' },
        });
      }
      return Promise.resolve({});
    });

    (ImagePicker.launchCameraAsync as jest.Mock).mockResolvedValueOnce({
      canceled: false,
      assets: [{ uri: 'file:///app/cache/ImagePicker/dolo.jpg', mimeType: 'image/jpeg', fileName: 'dolo.jpg' }],
    });
    mockRecognize.mockResolvedValueOnce(buildDoloNativeResult());
    jest.spyOn(global, 'fetch').mockResolvedValueOnce({
      ok: true,
      arrayBuffer: async () => new Uint8Array([0xff, 0xd8, 0xff, 0xe0]).buffer,
    } as unknown as Response);

    // 1. Capture & scan in MedicineForm scanner modal
    const scanScreen = await render(<AddMedicineScreen />);
    await act(async () => {
      fireEvent.press(scanScreen.getByTestId('btn-scan-medicine'));
    });
    await act(async () => {
      fireEvent.press(scanScreen.getByTestId('btn-capture-camera'));
    });
    await act(async () => {
      fireEvent.press(scanScreen.getByTestId('toggle-ai-ocr-consent'));
    });
    await act(async () => {
      fireEvent.press(scanScreen.getByTestId('btn-process-photos'));
    });

    // Must navigate directly to OcrReview (NEVER populate form before review)
    await waitFor(() => {
      expect(mockNavigate).toHaveBeenCalledWith(
        'OcrReview',
        expect.objectContaining({ sessionId: expect.any(String) }),
      );
    });
    expect(scanScreen.getByTestId('input-medicine-name').props.value).toBe('');
    const sessionId = mockNavigate.mock.calls.find((c) => c[0] === 'OcrReview')?.[1]?.sessionId as string;
    const session = getOcrReviewSession(sessionId);
    expect(session?.execution.source).toBe('AI_ASSISTED');
    expect(session?.execution.reconciled.overallStatus).toBe('RECONCILED');
    expect(session?.execution.reconciled.clinicallyVerified).toBe(false);
    await scanScreen.unmount();

    // 2. Review in OcrReviewScreen and tap Confirm & Continue (ZERO DB writes)
    const reviewScreen = await render(<OcrReviewScreen sessionId={sessionId} />);
    expect(reviewScreen.getByTestId('review-medicine-name-heading').props.children).toBe('Dolo-650 Tablets');
    expect(reviewScreen.getByTestId('review-value-mrp').props.children).toBe('₹34.15');
    expect(reviewScreen.getByTestId('review-value-manufacturingDate').props.children).toBe('Jan 2026');
    expect(reviewScreen.getByTestId('review-value-expiryDate').props.children).toBe('Dec 2027');

    await act(async () => {
      fireEvent.press(reviewScreen.getByTestId('btn-confirm-continue'));
    });
    expect(postSpy).toHaveBeenCalledTimes(1); // Only /ocr/extract-assisted so far!
    expect(mockNavigate).toHaveBeenCalledWith('AddMedicine', { ocrReviewSessionId: sessionId });
    await reviewScreen.unmount();

    // 3. Populate MedicineForm from confirmed session & explicitly Save
    const populatedForm = await render(
      <AddMedicineScreen
        route={{ key: 'add-e2e', name: 'AddMedicine', params: { ocrReviewSessionId: sessionId } }}
      />,
    );
    await waitFor(() => {
      expect(populatedForm.getByTestId('input-medicine-name').props.value).toBe('Dolo-650 Tablets');
    });
    expect(populatedForm.getByTestId('input-batch-number').props.value).toBe('G24019');
    expect(populatedForm.getByTestId('input-mrp').props.value).toBe('34.15');
    expect(populatedForm.getByTestId('input-strips-per-pack').props.value).toBe('1');
    expect(populatedForm.getByTestId('input-units-per-strip').props.value).toBe('15');
    expect(postSpy).toHaveBeenCalledTimes(1); // Still ZERO DB writes!

    await act(async () => {
      fireEvent.press(populatedForm.getByTestId('submit-add-medicine-button'));
    });
    await waitFor(() => {
      expect(postSpy).toHaveBeenCalledWith(
        '/medicines',
        expect.objectContaining({
          name: 'Dolo-650 Tablets',
          form: 'TABLET',
          packQuantity: 15,
          packUnit: 'TABLET',
          manufacturerName: 'Micro Labs Limited',
          firstBatch: expect.objectContaining({
            batchNumber: 'G24019',
            manufacturingDate: '2026-01-01',
            expiryDate: '2027-12-31',
          }),
          commercialDetails: expect.objectContaining({ mrp: 34.15 }),
        }),
      );
    });
  });

  it('Scenario 2, 4 & 5: Partial Gemini preserves local fields; HTTP 429 quota exhaustion and offline mode fall back cleanly without artificial conflicts', async () => {
    const photos: OcrImageInput[] = [
      { uri: 'file:///cache/dolo.jpg', base64: 'ZmFrZQ==', label: 'Front Packaging', mimeType: 'image/jpeg' },
    ];
    const recognition: OcrRecognitionResult = {
      text: DOLO_OCR_TEXT,
      blocks: [],
      images: [
        { imageUri: 'file:///cache/dolo.jpg', label: 'Front Packaging', text: DOLO_OCR_TEXT, blocks: [], lineCount: 9, durationMs: 80 },
      ],
      photosProcessed: 1,
      totalBlocks: 1,
      totalLines: 9,
      durationMs: 80,
      engine: 'mlkit-on-device',
      script: 'Latin',
    };
    const localParsed = parseLocalOcrResult(recognition);

    // Partial AI response (expiry UNREADABLE, batch null) -> local values survive!
    jest.spyOn(apiClient, 'post').mockResolvedValueOnce(
      buildDoloAiResponse({
        batchNumber: { value: null, supportingText: null, sourceImageIndex: null, certainty: 'NOT_VISIBLE', ambiguityNote: null },
        expiryDate: { value: null, supportingText: null, sourceImageIndex: 0, certainty: 'UNREADABLE', ambiguityNote: 'Blurred' },
      }),
    );
    const partialRes = await ocrService.extractAssistedWithFallback(photos, recognition, localParsed, {
      aiEnabled: true,
      consentGranted: true,
      isOnline: true,
    });
    expect(partialRes.source).toBe('AI_ASSISTED');
    expect(partialRes.reconciled.fields.batchNumber.status).toBe('LOCAL_ONLY');
    expect(partialRes.reconciled.fields.batchNumber.value).toBe('G24019');
    expect(partialRes.reconciled.fields.expiryDate.status).toBe('LOCAL_ONLY');

    // HTTP 429 quota exhausted -> 0 retries, local fallback, 0 artificial conflicts
    const postSpy = jest.spyOn(apiClient, 'post');
    postSpy.mockClear();
    postSpy.mockRejectedValueOnce(new ApiError(429, 'AI_QUOTA_EXCEEDED', 'Quota exceeded'));
    const quotaRes = await ocrService.extractAssistedWithFallback(photos, recognition, localParsed, {
      aiEnabled: true,
      consentGranted: true,
      isOnline: true,
      retryDelayMs: 0,
    });
    expect(postSpy).toHaveBeenCalledTimes(1);
    expect(quotaRes.source).toBe('LOCAL_OCR_FALLBACK');
    expect(quotaRes.fallbackReason).toBe('QUOTA_EXCEEDED');
    expect(quotaRes.reconciled.conflicts).toHaveLength(0);
    expect(quotaRes.reconciled.fields.medicineName.status).toBe('LOCAL_ONLY');

    // Device offline -> 0 API calls, 0 artificial conflicts
    postSpy.mockClear();
    const offlineRes = await ocrService.extractAssistedWithFallback(photos, recognition, localParsed, {
      aiEnabled: true,
      consentGranted: true,
      isOnline: false,
    });
    expect(postSpy).not.toHaveBeenCalled();
    expect(offlineRes.source).toBe('LOCAL_OCR_FALLBACK');
    expect(offlineRes.fallbackReason).toBe('DEVICE_OFFLINE');
    expect(offlineRes.reconciled.conflicts).toHaveLength(0);
  });

  it('Scenario 10 & 11 (Defect 1 Guard): Selected catalogue candidate NEVER silently overwrites pharmacist manual edits', async () => {
    mockReferenceDataGets();
    const photos: OcrImageInput[] = [
      { uri: 'file:///cache/dolo.jpg', base64: 'ZmFrZQ==', label: 'Front Packaging', mimeType: 'image/jpeg' },
    ];
    const recognition: OcrRecognitionResult = {
      text: DOLO_OCR_TEXT,
      blocks: [],
      images: [
        { imageUri: 'file:///cache/dolo.jpg', label: 'Front Packaging', text: DOLO_OCR_TEXT, blocks: [], lineCount: 9, durationMs: 80 },
      ],
      photosProcessed: 1,
      totalBlocks: 1,
      totalLines: 9,
      durationMs: 80,
      engine: 'mlkit-on-device',
      script: 'Latin',
    };
    const localParsed = parseLocalOcrResult(recognition);
    const aiResp = buildDoloAiResponse();
    const reconciled = ocrService.reconcileResults(localParsed, aiResp, { aiStatus: 'AVAILABLE' });
    const sessionId = createOcrReviewSession({
      source: 'AI_ASSISTED',
      fallbackUsed: false,
      fallbackReason: null,
      fallbackMessage: null,
      photos,
      recognition,
      localParsed,
      aiResponse: aiResp,
      effectiveParsed: localParsed,
      reconciled,
      aiAttempts: 1,
    });

    const mockCatalogueResult: CatalogueMatchResult = {
      outcome: 'AMBIGUOUS',
      candidates: [
        {
          medicineId: 'cat-1',
          name: 'Dolo-650 Standard Catalogue Name',
          form: 'TABLET',
          packQuantity: 15,
          packUnit: 'TABLET',
          prescriptionRequired: false,
          composition: {
            id: 'comp-cat-1',
            displayText: 'Paracetamol 650 mg',
            salts: [{ saltId: '22222222-2222-4222-8222-222222222222', saltName: 'Paracetamol', amount: 650, unit: 'MG' }],
          },
          manufacturer: { id: '11111111-1111-4111-8111-111111111111', name: 'Micro Labs Limited' },
          classification: 'STRONG_CANDIDATE',
          rankScore: 0.94,
          evidence: {
            medicineName: { status: 'STRONG', extractedName: 'Dolo-650 Tablets', catalogueName: 'Dolo-650 Standard Catalogue Name', trigramSimilarity: 0.9, tokenOverlap: 0.9, editSimilarity: 0.9, releaseProfileMismatch: false, notes: [] },
            composition: { status: 'EXACT', extractedText: 'Paracetamol IP 650 mg', catalogueDisplayText: 'Paracetamol 650 mg', matchedSalts: [], unmatchedExtractedSalts: [], unmatchedCatalogueSalts: [], combinationMismatch: false, notes: [] },
            strength: { status: 'EXACT', extractedDisplayText: '650 mg', catalogueStrengths: ['650 mg'], notes: [] },
            dosageForm: { status: 'EXACT', extractedForm: 'TABLET', catalogueForm: 'TABLET', notes: [] },
            manufacturer: { status: 'EXACT', extractedName: 'Micro Labs Limited', extractedRole: 'MANUFACTURER', catalogueName: 'Micro Labs Limited', notes: [] },
            packSize: { status: 'EXACT', extractedDisplayText: '15 Tablets', catalogueQuantity: 15, catalogueUnit: 'TABLET', notes: [] },
          },
          criticalMismatches: [],
          lasaWarnings: ['Check Dolo-650 vs Dolo-500 strength'],
        },
        {
          medicineId: 'cat-2',
          name: 'Dolo-500 Tablet',
          form: 'TABLET',
          packQuantity: 15,
          packUnit: 'TABLET',
          prescriptionRequired: false,
          composition: {
            id: 'comp-cat-2',
            displayText: 'Paracetamol 500 mg',
            salts: [{ saltId: '22222222-2222-4222-8222-222222222222', saltName: 'Paracetamol', amount: 500, unit: 'MG' }],
          },
          manufacturer: { id: '11111111-1111-4111-8111-111111111111', name: 'Micro Labs Limited' },
          classification: 'INCOMPATIBLE',
          rankScore: 0.4,
          evidence: {
            medicineName: { status: 'PARTIAL', extractedName: 'Dolo-650 Tablets', catalogueName: 'Dolo-500 Tablet', trigramSimilarity: 0.7, tokenOverlap: 0.5, editSimilarity: 0.8, releaseProfileMismatch: false, notes: [] },
            composition: { status: 'EXACT', extractedText: 'Paracetamol IP 650 mg', catalogueDisplayText: 'Paracetamol 500 mg', matchedSalts: [], unmatchedExtractedSalts: [], unmatchedCatalogueSalts: [], combinationMismatch: false, notes: [] },
            strength: { status: 'MISMATCH', extractedDisplayText: '650 mg', catalogueStrengths: ['500 mg'], mismatchType: 'VALUE_DIFFERENCE', notes: [] },
            dosageForm: { status: 'EXACT', extractedForm: 'TABLET', catalogueForm: 'TABLET', notes: [] },
            manufacturer: { status: 'EXACT', extractedName: 'Micro Labs Limited', extractedRole: 'MANUFACTURER', catalogueName: 'Micro Labs Limited', notes: [] },
            packSize: { status: 'EXACT', extractedDisplayText: '15 Tablets', catalogueQuantity: 15, catalogueUnit: 'TABLET', notes: [] },
          },
          criticalMismatches: [{ field: 'strength', code: 'STRENGTH_MISMATCH', message: '650 mg vs 500 mg' }],
          lasaWarnings: [],
        },
      ],
      ambiguityReasons: ['Multiple close candidates found'],
      missingEvidenceFields: [],
      totalCandidatesEvaluated: 2,
      scoringDisclaimer: 'Pharmacist review required.',
    };

    jest.spyOn(apiClient, 'post').mockResolvedValueOnce(mockCatalogueResult);

    const reviewView = await render(<OcrReviewScreen sessionId={sessionId} />);

    // Pharmacist manually edits Medicine Name BEFORE selecting candidate
    await act(async () => {
      fireEvent.press(reviewView.getByTestId('btn-edit-medicineName'));
    });
    await act(async () => {
      fireEvent.changeText(reviewView.getByTestId('edit-input-medicineName'), 'Dolo-650 Pharmacist Custom');
      fireEvent.press(reviewView.getByTestId('btn-save-edit-medicineName'));
    });

    // Check catalogue -> multiple candidates returned; INCOMPATIBLE candidate has no Select button
    await act(async () => {
      fireEvent.press(reviewView.getByTestId('btn-check-catalogue'));
    });
    await waitFor(() => {
      expect(reviewView.getByTestId('catalogue-candidate-0')).toBeTruthy();
      expect(reviewView.getByTestId('catalogue-candidate-1')).toBeTruthy();
    });
    expect(reviewView.queryByTestId('btn-select-candidate-1')).toBeNull();

    // Explicitly select candidate 0
    await act(async () => {
      fireEvent.press(reviewView.getByTestId('btn-select-candidate-0'));
    });
    await act(async () => {
      fireEvent.press(reviewView.getByTestId('btn-confirm-continue'));
    });
    await reviewView.unmount();

    // In MedicineForm, pharmacist's manual edit MUST NOT be overwritten by candidate name!
    const formView = await render(
      <AddMedicineScreen
        route={{ key: 'add-cand', name: 'AddMedicine', params: { ocrReviewSessionId: sessionId } }}
      />,
    );
    await waitFor(() => {
      expect(formView.getByTestId('input-medicine-name').props.value).toBe('Dolo-650 Pharmacist Custom');
    });
  });

  it('Scenario 9 (Defect 2 Guard) & Scenario 14: Stale draft never overwrites confirmed OCR values, and failed Save preserves form & review session safely', async () => {
    mockReferenceDataGets();
    // Seed a stale draft in storage BEFORE opening MedicineForm with confirmed OCR review
    await storage.saveMedicineDraft({
      name: 'STALE OLD DRAFT MEDICINE',
      form: 'CAPSULE',
      shortDescription: '',
      barcode: '',
      selectedImage: null,
      saltRows: [],
      packQuantity: '99',
      packUnit: 'CAPSULE',
      uses: '',
      recommendedAgeGroup: 'Adults',
      directions: '',
      warnings: '',
      storageInstructions: '',
      prescriptionRequired: false,
      manufacturerName: 'Stale Pharma',
      manufacturerId: null,
      mrId: null,
      batchNumber: 'STALE-BATCH',
      manufacturingDate: '',
      expiryDate: '',
      mrp: '999',
      purchaseRate: '',
      discountPercent: '',
      gstPercent: '',
      scheme: '',
      privateNotes: '',
      savedAt: new Date().toISOString(),
    });

    const photos: OcrImageInput[] = [
      { uri: 'file:///cache/dolo.jpg', base64: 'ZmFrZQ==', label: 'Front Packaging', mimeType: 'image/jpeg' },
    ];
    const recognition: OcrRecognitionResult = {
      text: DOLO_OCR_TEXT,
      blocks: [],
      images: [
        { imageUri: 'file:///cache/dolo.jpg', label: 'Front Packaging', text: DOLO_OCR_TEXT, blocks: [], lineCount: 9, durationMs: 80 },
      ],
      photosProcessed: 1,
      totalBlocks: 1,
      totalLines: 9,
      durationMs: 80,
      engine: 'mlkit-on-device',
      script: 'Latin',
    };
    const localParsed = parseLocalOcrResult(recognition);
    const aiResp = buildDoloAiResponse();
    const reconciled = ocrService.reconcileResults(localParsed, aiResp, { aiStatus: 'AVAILABLE' });
    const sessionId = createOcrReviewSession({
      source: 'AI_ASSISTED',
      fallbackUsed: false,
      fallbackReason: null,
      fallbackMessage: null,
      photos,
      recognition,
      localParsed,
      aiResponse: aiResp,
      effectiveParsed: localParsed,
      reconciled,
      aiAttempts: 1,
    });

    const reviewView = await render(<OcrReviewScreen sessionId={sessionId} />);
    await act(async () => {
      fireEvent.press(reviewView.getByTestId('btn-confirm-continue'));
    });
    await reviewView.unmount();

    // Mock failed Save (HTTP 500 server error)
    jest
      .spyOn(apiClient, 'post')
      .mockRejectedValueOnce(new ApiError(500, 'INTERNAL_ERROR', 'Database temporarily unavailable'));

    const formView = await render(
      <AddMedicineScreen
        route={{ key: 'add-fail', name: 'AddMedicine', params: { ocrReviewSessionId: sessionId } }}
      />,
    );

    // Confirmed OCR values MUST win over stale draft
    await waitFor(() => {
      expect(formView.getByTestId('input-medicine-name').props.value).toBe('Dolo-650 Tablets');
    });
    expect(formView.getByTestId('input-mrp').props.value).toBe('34.15');
    expect(formView.getByTestId('input-batch-number').props.value).toBe('G24019');

    // Attempt explicit Save -> fails gracefully
    await act(async () => {
      fireEvent.press(formView.getByTestId('submit-add-medicine-button'));
    });

    await waitFor(() => {
      expect(formView.getByTestId('form-error-banner')).toBeTruthy();
    });

    // Form values AND review session MUST remain intact after failed save!
    expect(formView.getByTestId('input-medicine-name').props.value).toBe('Dolo-650 Tablets');
    expect(formView.getByTestId('input-mrp').props.value).toBe('34.15');
    expect(formView.getByTestId('input-batch-number').props.value).toBe('G24019');
    expect(formView.getByTestId('btn-return-to-ocr-review')).toBeTruthy();
    expect(getOcrReviewSession(sessionId)?.confirmedResult).not.toBeNull();
  });

  it('Scenario 12: EMPLOYEE cannot access AddMedicineScreen even with a valid ocrReviewSessionId', async () => {
    mockAuthState = {
      user: { id: 'emp-e2e', name: 'Pharmacy Staff', role: 'EMPLOYEE' },
      isAdmin: false,
      isEmployee: true,
      isAuthenticated: true,
      isLoading: false,
    };

    const formView = await render(
      <AddMedicineScreen
        route={{ key: 'add-emp', name: 'AddMedicine', params: { ocrReviewSessionId: 'fake-session' } }}
      />,
    );

    await waitFor(() => {
      expect(formView.getByText('Access Restricted')).toBeTruthy();
      expect(formView.getByText(/restricted to ADMIN accounts only/i)).toBeTruthy();
    });
    expect(formView.queryByTestId('input-mrp')).toBeNull();
    expect(formView.queryByTestId('submit-add-medicine-button')).toBeNull();
  });
});
