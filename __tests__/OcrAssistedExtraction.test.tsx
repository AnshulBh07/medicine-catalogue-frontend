import React from 'react';
import { Platform } from 'react-native';
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react-native';
import TextRecognition, { type TextRecognitionResult } from '@react-native-ml-kit/text-recognition';
import * as ImagePicker from 'expo-image-picker';
import easConfig from '../eas.json';
import { isAiOcrEnabled } from '../src/config/env';
import { AddMedicineScreen } from '../src/screens/medicines/AddMedicineScreen';
import { storage } from '../src/lib/storage';
import { apiClient, ApiError } from '../src/services/api-client';
import { parseLocalOcrResult } from '../src/services/localOcrParser';
import {
  mergeAiWithLocalParseResult,
  validateAssistedOcrApiResponse,
} from '../src/services/ocrAssistedClient';
import { ocrService } from '../src/services/ocrService';
import {
  clearAllOcrReviewSessions,
  getOcrReviewSession,
} from '../src/services/ocrReviewSessionStore';
import type {
  AssistedOcrApiResponse,
  OcrImageInput,
  OcrRecognitionResult,
} from '../src/types/ocr';

const mockNavigate = jest.fn();

jest.mock('@react-navigation/native', () => {
  const actualNav = jest.requireActual('@react-navigation/native');
  return {
    ...actualNav,
    useNavigation: () => ({
      navigate: mockNavigate,
      goBack: jest.fn(),
      dispatch: jest.fn(),
      addListener: jest.fn(() => jest.fn()),
    }),
    useRoute: () => ({
      params: {},
    }),
  };
});

jest.mock('../src/features/auth', () => ({
  useAuth: () => ({
    user: { id: 'admin-1', name: 'Admin Master', role: 'ADMIN' },
    isAdmin: true,
    isEmployee: false,
    isAuthenticated: true,
    isLoading: false,
  }),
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

function buildSamplePhotos(): OcrImageInput[] {
  return [
    {
      uri: 'file:///app/cache/ImagePicker/dolo-front.jpg',
      base64: 'ZmFrZS1qcGVnLWJ5dGVz',
      label: 'Front Packaging',
      mimeType: 'image/jpeg',
      isTemporary: true,
    },
  ];
}

function buildSampleRecognition(): OcrRecognitionResult {
  const text =
    'DOLO-650\nComposition: Paracetamol IP 650 mg\nTablets\n15 Tablets\nB.No: G24019\nMFG: 01/2026\nEXP: 12/2027\nM.R.P. Rs. 34.15\nMfd. by: Micro Labs Limited';
  return {
    text,
    blocks: [
      {
        text,
        frame: { left: 10, top: 10, width: 300, height: 200 },
        lines: text.split('\n').map((line) => ({
          text: line,
          elements: [],
          recognizedLanguages: ['en'],
        })),
        recognizedLanguages: ['en'],
      },
    ],
    images: [
      {
        imageUri: 'file:///app/cache/ImagePicker/dolo-front.jpg',
        label: 'Front Packaging',
        text,
        blocks: [],
        lineCount: 8,
        durationMs: 110,
      },
    ],
    photosProcessed: 1,
    totalBlocks: 1,
    totalLines: 8,
    durationMs: 110,
    engine: 'mlkit-on-device',
    script: 'Latin',
  };
}

function buildValidAiResponse(
  overrides: Partial<AssistedOcrApiResponse['extracted']> = {},
): AssistedOcrApiResponse {
  return {
    extractionMethod: 'AI_ASSISTED',
    provider: 'gemini',
    model: 'gemini-3.5-flash-lite',
    promptVersion: '1.0.0',
    photosProcessed: 1,
    durationMs: 320,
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
        supportingText: 'Paracetamol Tablets IP 650 mg',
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

describe('Phase B: Mobile Gemini-Assisted Extraction & Local ML Kit Fallback', () => {
  const mockRecognize = TextRecognition.recognize as jest.MockedFunction<
    typeof TextRecognition.recognize
  >;
  const originalPlatformOs = Platform.OS;
  const originalAiFlag = process.env.EXPO_PUBLIC_AI_OCR_ENABLED;

  beforeEach(() => {
    jest.clearAllMocks();
    clearAllOcrReviewSessions();
    delete process.env.EXPO_PUBLIC_AI_OCR_ENABLED;
    Object.defineProperty(Platform, 'OS', {
      value: 'android',
      configurable: true,
    });
  });

  afterEach(() => {
    cleanup();
    jest.restoreAllMocks();
    if (originalAiFlag === undefined) {
      delete process.env.EXPO_PUBLIC_AI_OCR_ENABLED;
    } else {
      process.env.EXPO_PUBLIC_AI_OCR_ENABLED = originalAiFlag;
    }
  });

  afterAll(() => {
    Object.defineProperty(Platform, 'OS', {
      value: originalPlatformOs,
      configurable: true,
    });
  });

  it('uses local OCR directly when AI is disabled or consent is not granted, with zero API calls', async () => {
    const postSpy = jest.spyOn(apiClient, 'post');
    const photos = buildSamplePhotos();
    const recognition = buildSampleRecognition();
    const localParsed = parseLocalOcrResult(recognition);

    // 1. AI disabled (default)
    const disabledRes = await ocrService.extractAssistedWithFallback(
      photos,
      recognition,
      localParsed,
      { aiEnabled: false, consentGranted: true },
    );
    expect(disabledRes.source).toBe('ON_DEVICE_OCR');
    expect(disabledRes.fallbackUsed).toBe(false);
    expect(disabledRes.fallbackReason).toBe('AI_DISABLED');
    expect(disabledRes.effectiveParsed).toBe(localParsed);
    expect(disabledRes.photos).toBe(photos);
    expect(postSpy).not.toHaveBeenCalled();

    // 2. AI enabled, but user did NOT explicitly consent
    const noConsentRes = await ocrService.extractAssistedWithFallback(
      photos,
      recognition,
      localParsed,
      { aiEnabled: true, consentGranted: false },
    );
    expect(noConsentRes.source).toBe('ON_DEVICE_OCR');
    expect(noConsentRes.fallbackUsed).toBe(false);
    expect(noConsentRes.fallbackReason).toBe('CONSENT_NOT_GRANTED');
    expect(noConsentRes.effectiveParsed).toBe(localParsed);
    expect(postSpy).not.toHaveBeenCalled();
  });

  it('accepts a valid Gemini response, preserves original photos & local OCR, and makes zero DB writes', async () => {
    const aiResp = buildValidAiResponse();
    const postSpy = jest.spyOn(apiClient, 'post').mockResolvedValueOnce(aiResp);

    const photos = buildSamplePhotos();
    const recognition = buildSampleRecognition();
    const localParsed = parseLocalOcrResult(recognition);

    const result = await ocrService.extractAssistedWithFallback(
      photos,
      recognition,
      localParsed,
      { aiEnabled: true, consentGranted: true, isOnline: true },
    );

    expect(postSpy).toHaveBeenCalledTimes(1);
    expect(postSpy).toHaveBeenCalledWith(
      '/ocr/extract-assisted',
      expect.objectContaining({
        consentGranted: true,
        images: [
          expect.objectContaining({
            base64: 'ZmFrZS1qcGVnLWJ5dGVz',
            mimeType: 'image/jpeg',
          }),
        ],
      }),
      expect.any(Object),
    );
    expect(result.source).toBe('AI_ASSISTED');
    expect(result.fallbackUsed).toBe(false);
    expect(result.aiResponse).toEqual(aiResp);
    expect(result.effectiveParsed.medicineName?.value).toBe('Dolo-650 Tablets');
    expect(result.photos).toBe(photos);
    expect(result.localParsed).toBe(localParsed);

    // Verify no medicine/batch DB write endpoints were called
    const calledPaths = postSpy.mock.calls.map((c) => c[0]);
    expect(calledPaths).toEqual(['/ocr/extract-assisted']);
  });

  it('never overwrites non-null local values with null AI fields', () => {
    const recognition = buildSampleRecognition();
    const localParsed = parseLocalOcrResult(recognition);

    expect(localParsed.batchNumber?.value).toBe('G24019');
    expect(localParsed.expiryDate?.value.normalized).toBe('2027-12');
    expect(localParsed.mrp?.value.amount).toBe(34.15);

    // AI returns null for batchNumber, expiryDate, and mrp (e.g. glare/dot-matrix unreadable)
    const partialAiResp = buildValidAiResponse({
      batchNumber: {
        value: null,
        supportingText: null,
        sourceImageIndex: null,
        certainty: 'UNREADABLE',
        ambiguityNote: 'Blurred overprint',
      },
      expiryDate: {
        value: null,
        supportingText: null,
        sourceImageIndex: null,
        certainty: 'UNREADABLE',
        ambiguityNote: 'Obscured expiry digits',
      },
      mrp: {
        value: null,
        supportingText: null,
        sourceImageIndex: null,
        certainty: 'NOT_VISIBLE',
        ambiguityNote: null,
      },
    });

    const merged = mergeAiWithLocalParseResult(localParsed, partialAiResp);

    expect(merged.medicineName?.value).toBe('Dolo-650 Tablets'); // valid AI value applied
    expect(merged.batchNumber?.value).toBe('G24019'); // preserved from local!
    expect(merged.expiryDate?.value.normalized).toBe('2027-12'); // preserved from local!
    expect(merged.mrp?.value.amount).toBe(34.15); // preserved from local!
  });

  it('triggers immediate local fallback on HTTP 429 with zero retries', async () => {
    const postSpy = jest
      .spyOn(apiClient, 'post')
      .mockRejectedValue(new ApiError(429, 'AI_QUOTA_EXCEEDED', 'Quota exceeded'));

    const photos = buildSamplePhotos();
    const recognition = buildSampleRecognition();
    const localParsed = parseLocalOcrResult(recognition);

    const result = await ocrService.extractAssistedWithFallback(
      photos,
      recognition,
      localParsed,
      { aiEnabled: true, consentGranted: true, isOnline: true, retryDelayMs: 0 },
    );

    expect(postSpy).toHaveBeenCalledTimes(1);
    expect(result.source).toBe('LOCAL_OCR_FALLBACK');
    expect(result.fallbackUsed).toBe(true);
    expect(result.fallbackReason).toBe('QUOTA_EXCEEDED');
    expect(result.aiAttempts).toBe(1);
    expect(result.localParsed).toBe(localParsed);
    expect(result.effectiveParsed).toBe(localParsed);
    expect(result.photos).toBe(photos);
  });

  it('retries HTTP 503 at most once, then falls back cleanly to local OCR', async () => {
    const postSpy = jest
      .spyOn(apiClient, 'post')
      .mockRejectedValue(new ApiError(503, 'AI_MODEL_UNAVAILABLE', 'Service unavailable'));

    const photos = buildSamplePhotos();
    const recognition = buildSampleRecognition();
    const localParsed = parseLocalOcrResult(recognition);

    const failResult = await ocrService.extractAssistedWithFallback(
      photos,
      recognition,
      localParsed,
      { aiEnabled: true, consentGranted: true, isOnline: true, retryDelayMs: 0 },
    );

    expect(postSpy).toHaveBeenCalledTimes(2);
    expect(failResult.source).toBe('LOCAL_OCR_FALLBACK');
    expect(failResult.fallbackUsed).toBe(true);
    expect(failResult.fallbackReason).toBe('SERVICE_UNAVAILABLE');
    expect(failResult.aiAttempts).toBe(2);
    expect(failResult.effectiveParsed).toBe(localParsed);

    // Succeeds if the single 503 retry returns a valid AI payload
    postSpy.mockReset();
    const validAi = buildValidAiResponse();
    postSpy
      .mockRejectedValueOnce(new ApiError(503, 'AI_MODEL_UNAVAILABLE', 'Temporary overload'))
      .mockResolvedValueOnce(validAi);

    const recoveredResult = await ocrService.extractAssistedWithFallback(
      photos,
      recognition,
      localParsed,
      { aiEnabled: true, consentGranted: true, isOnline: true, retryDelayMs: 0 },
    );

    expect(postSpy).toHaveBeenCalledTimes(2);
    expect(recoveredResult.source).toBe('AI_ASSISTED');
    expect(recoveredResult.fallbackUsed).toBe(false);
    expect(recoveredResult.aiAttempts).toBe(2);
  });

  it('falls back cleanly on device offline, network failure, timeout, 401/403, and invalid response', async () => {
    const photos = buildSamplePhotos();
    const recognition = buildSampleRecognition();
    const localParsed = parseLocalOcrResult(recognition);

    // 1. Device offline -> skips API completely
    const postSpy = jest.spyOn(apiClient, 'post');
    const offlineRes = await ocrService.extractAssistedWithFallback(
      photos,
      recognition,
      localParsed,
      { aiEnabled: true, consentGranted: true, isOnline: false },
    );
    expect(postSpy).not.toHaveBeenCalled();
    expect(offlineRes.fallbackReason).toBe('DEVICE_OFFLINE');
    expect(offlineRes.effectiveParsed).toBe(localParsed);

    // 2. Network failure
    postSpy.mockRejectedValueOnce(new ApiError(0, 'NETWORK_ERROR', 'Unable to connect'));
    const netRes = await ocrService.extractAssistedWithFallback(
      photos,
      recognition,
      localParsed,
      { aiEnabled: true, consentGranted: true, isOnline: true },
    );
    expect(netRes.fallbackUsed).toBe(true);
    expect(netRes.fallbackReason).toBe('NETWORK_ERROR');
    expect(netRes.localParsed).toBe(localParsed);
    expect(netRes.photos).toBe(photos);

    // 3. Timeout
    postSpy.mockRejectedValueOnce(new ApiError(408, 'REQUEST_TIMEOUT', 'Timed out'));
    const timeoutRes = await ocrService.extractAssistedWithFallback(
      photos,
      recognition,
      localParsed,
      { aiEnabled: true, consentGranted: true, isOnline: true },
    );
    expect(timeoutRes.fallbackUsed).toBe(true);
    expect(timeoutRes.fallbackReason).toBe('TIMEOUT');
    expect(timeoutRes.effectiveParsed).toBe(localParsed);

    // 4. Auth/config error (401/403)
    postSpy.mockRejectedValueOnce(new ApiError(403, 'FORBIDDEN', 'Forbidden'));
    const authRes = await ocrService.extractAssistedWithFallback(
      photos,
      recognition,
      localParsed,
      { aiEnabled: true, consentGranted: true, isOnline: true },
    );
    expect(authRes.fallbackUsed).toBe(true);
    expect(authRes.fallbackReason).toBe('AUTH_OR_CONFIG_ERROR');
    expect(authRes.fallbackMessage).toMatch(/authentication|configuration/i);
    expect(authRes.effectiveParsed).toBe(localParsed);

    // 5. Invalid/malformed response payload rejected by mobile contract validator
    postSpy.mockResolvedValueOnce({ garbage: true, extracted: { medicineName: 'wrong shape' } });
    const invalidRes = await ocrService.extractAssistedWithFallback(
      photos,
      recognition,
      localParsed,
      { aiEnabled: true, consentGranted: true, isOnline: true },
    );
    expect(invalidRes.fallbackUsed).toBe(true);
    expect(invalidRes.fallbackReason).toBe('SCHEMA_VALIDATION_FAILED');
    expect(invalidRes.aiResponse).toBeNull();
    expect(invalidRes.effectiveParsed).toBe(localParsed);
    expect(validateAssistedOcrApiResponse({ bad: true })).toBeNull();
  });

  it('preserves local OCR output immediately via onLocalResultReady while AI request is pending', async () => {
    const nativeResponse: TextRecognitionResult = {
      text: 'DOLO-650\nParacetamol 650 mg\nMRP Rs. 34.15',
      blocks: [
        {
          text: 'DOLO-650\nParacetamol 650 mg\nMRP Rs. 34.15',
          frame: { left: 10, top: 10, width: 200, height: 80 },
          recognizedLanguages: [{ languageCode: 'en' }],
          lines: [
            { text: 'DOLO-650', elements: [], recognizedLanguages: [{ languageCode: 'en' }] },
            { text: 'Paracetamol 650 mg', elements: [], recognizedLanguages: [{ languageCode: 'en' }] },
            { text: 'MRP Rs. 34.15', elements: [], recognizedLanguages: [{ languageCode: 'en' }] },
          ],
        },
      ],
    };
    mockRecognize.mockResolvedValueOnce(nativeResponse);

    let resolveAi!: (val: unknown) => void;
    jest.spyOn(apiClient, 'post').mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveAi = resolve;
        }),
    );

    const onLocalResultReady = jest.fn();
    const pendingPromise = ocrService.scanAndExtractMedicine(buildSamplePhotos(), {
      aiEnabled: true,
      consentGranted: true,
      isOnline: true,
      onLocalResultReady,
    });

    // Wait for local ML Kit + TS parser to emit while AI is still unresolved
    await waitFor(() => {
      expect(onLocalResultReady).toHaveBeenCalledTimes(1);
    });
    expect(onLocalResultReady.mock.calls[0][1].mrp?.value.amount).toBe(34.15);

    resolveAi(buildValidAiResponse());
    const finalResult = await pendingPromise;
    expect(finalResult.source).toBe('AI_ASSISTED');
    expect(finalResult.localParsed.mrp?.value.amount).toBe(34.15);
  });

  it('integrates opt-in AI consent and fallback into MedicineScannerModal without auto-writing to DB', async () => {
    process.env.EXPO_PUBLIC_AI_OCR_ENABLED = 'true';
    await storage.clearMedicineDraft();

    jest.spyOn(apiClient, 'get').mockImplementation((path: string) => {
      if (path === '/manufacturers') return Promise.resolve({ manufacturers: [] });
      if (path === '/salts') return Promise.resolve({ salts: [] });
      if (path === '/mrs') return Promise.resolve({ mrs: [] });
      return Promise.resolve({});
    });

    const postSpy = jest
      .spyOn(apiClient, 'post')
      .mockRejectedValueOnce(new ApiError(429, 'AI_QUOTA_EXCEEDED', 'Quota exhausted'));

    (ImagePicker.launchCameraAsync as jest.Mock).mockResolvedValueOnce({
      canceled: false,
      assets: [
        {
          uri: 'file:///app/cache/ImagePicker/dolo.jpg',
          mimeType: 'image/jpeg',
          fileName: 'dolo.jpg',
        },
      ],
    });

    mockRecognize.mockResolvedValueOnce({
      text: 'DOLO-650\nParacetamol 650 mg\nMRP Rs. 34.15',
      blocks: [
        {
          text: 'DOLO-650\nParacetamol 650 mg\nMRP Rs. 34.15',
          frame: { left: 10, top: 10, width: 200, height: 80 },
          recognizedLanguages: [{ languageCode: 'en' }],
          lines: [
            { text: 'DOLO-650', elements: [], recognizedLanguages: [{ languageCode: 'en' }] },
          ],
        },
      ],
    });

    // Mock File.base64 for reading the captured photo in memory
    const fetchSpy = jest.spyOn(global, 'fetch').mockResolvedValueOnce({
      ok: true,
      arrayBuffer: async () => new Uint8Array([0xff, 0xd8, 0xff, 0xe0]).buffer,
    } as unknown as Response);

    const { getByTestId } = await render(<AddMedicineScreen />);

    await act(async () => {
      fireEvent.press(getByTestId('btn-scan-medicine'));
    });

    await act(async () => {
      fireEvent.press(getByTestId('btn-capture-camera'));
    });

    // Consent checkbox starts unchecked; user explicitly toggles consent on
    const consentToggle = getByTestId('toggle-ai-ocr-consent');
    expect(consentToggle.props.accessibilityState.checked).toBe(false);

    await act(async () => {
      fireEvent.press(consentToggle);
    });

    await act(async () => {
      fireEvent.press(getByTestId('btn-process-photos'));
    });

    await waitFor(() => {
      expect(mockNavigate).toHaveBeenCalledWith(
        'OcrReview',
        expect.objectContaining({
          sessionId: expect.any(String),
        }),
      );
    });

    const sessionId = mockNavigate.mock.calls.find((c) => c[0] === 'OcrReview')?.[1]?.sessionId as string;
    const session = getOcrReviewSession(sessionId);
    expect(session).not.toBeNull();
    expect(session?.execution.source).toBe('LOCAL_OCR_FALLBACK');
    expect(session?.execution.fallbackUsed).toBe(true);
    expect(session?.execution.fallbackReason).toBe('QUOTA_EXCEEDED');
    expect(session?.execution.recognition.text).toContain('DOLO-650');

    expect(postSpy).toHaveBeenCalledTimes(1);
    expect(postSpy).toHaveBeenCalledWith(
      '/ocr/extract-assisted',
      expect.objectContaining({ consentGranted: true }),
      expect.any(Object),
    );
    expect(fetchSpy).toHaveBeenCalled();
  });

  it('enables EXPO_PUBLIC_AI_OCR_ENABLED in EAS preview and production profiles while preserving existing env config', () => {
    const previewEnv = easConfig.build.preview.env as Record<string, string | undefined>;
    const productionEnv = easConfig.build.production.env as Record<string, string | undefined>;

    expect(previewEnv.NODE_ENV).toBe('production');
    expect(previewEnv.EXPO_PUBLIC_API_BASE_URL).toBe('http://80.225.240.51/api/v1');
    expect(previewEnv.EXPO_PUBLIC_AI_OCR_ENABLED).toBe('true');

    expect(productionEnv.NODE_ENV).toBe('production');
    expect(productionEnv.EXPO_PUBLIC_API_BASE_URL).toBe('http://80.225.240.51/api/v1');
    expect(productionEnv.EXPO_PUBLIC_AI_OCR_ENABLED).toBe('true');

    process.env.EXPO_PUBLIC_AI_OCR_ENABLED = previewEnv.EXPO_PUBLIC_AI_OCR_ENABLED;
    expect(isAiOcrEnabled()).toBe(true);

    process.env.EXPO_PUBLIC_AI_OCR_ENABLED = productionEnv.EXPO_PUBLIC_AI_OCR_ENABLED;
    expect(isAiOcrEnabled()).toBe(true);

    delete process.env.EXPO_PUBLIC_AI_OCR_ENABLED;
    expect(isAiOcrEnabled()).toBe(false);
  });

  it('hides consent toggle and stays local-only when EXPO_PUBLIC_AI_OCR_ENABLED is disabled', async () => {
    delete process.env.EXPO_PUBLIC_AI_OCR_ENABLED;
    await storage.clearMedicineDraft();

    jest.spyOn(apiClient, 'get').mockImplementation((path: string) => {
      if (path === '/manufacturers') return Promise.resolve({ manufacturers: [] });
      if (path === '/salts') return Promise.resolve({ salts: [] });
      if (path === '/mrs') return Promise.resolve({ mrs: [] });
      return Promise.resolve({});
    });

    (ImagePicker.launchCameraAsync as jest.Mock).mockResolvedValueOnce({
      canceled: false,
      assets: [
        {
          uri: 'file:///app/cache/ImagePicker/dolo.jpg',
          mimeType: 'image/jpeg',
          fileName: 'dolo.jpg',
        },
      ],
    });
    mockRecognize.mockResolvedValueOnce({
      text: 'DOLO-650\nParacetamol IP 650 mg\n15 Tablets\nB.No: G24019\nMFG: 01/2026\nExpiry Date: 12/2027\nMRP Rs. 34.15',
      blocks: [
        {
          text: 'DOLO-650\nParacetamol IP 650 mg\n15 Tablets\nB.No: G24019\nMFG: 01/2026\nExpiry Date: 12/2027\nMRP Rs. 34.15',
          frame: { left: 10, top: 10, width: 200, height: 120 },
          recognizedLanguages: [{ languageCode: 'en' }],
          lines: [
            { text: 'DOLO-650', elements: [], recognizedLanguages: [{ languageCode: 'en' }] },
            { text: 'Paracetamol IP 650 mg', elements: [], recognizedLanguages: [{ languageCode: 'en' }] },
            { text: '15 Tablets', elements: [], recognizedLanguages: [{ languageCode: 'en' }] },
            { text: 'Expiry Date: 12/2027', elements: [], recognizedLanguages: [{ languageCode: 'en' }] },
          ],
        },
      ],
    });

    const postSpy = jest.spyOn(apiClient, 'post');

    const { getByTestId, queryByTestId } = await render(<AddMedicineScreen />);
    await act(async () => {
      fireEvent.press(getByTestId('btn-scan-medicine'));
    });
    await act(async () => {
      fireEvent.press(getByTestId('btn-capture-camera'));
    });
    expect(queryByTestId('toggle-ai-ocr-consent')).toBeNull();
    await act(async () => {
      fireEvent.press(getByTestId('btn-process-photos'));
    });

    await waitFor(() => {
      expect(mockNavigate).toHaveBeenCalledWith(
        'OcrReview',
        expect.objectContaining({ sessionId: expect.any(String) }),
      );
    });

    const sessionId = mockNavigate.mock.calls.find((c) => c[0] === 'OcrReview')?.[1]?.sessionId as string;
    const session = getOcrReviewSession(sessionId);
    expect(session?.execution.source).toBe('ON_DEVICE_OCR');
    expect(session?.execution.fallbackReason).toBe('AI_DISABLED');
    expect(session?.execution.localParsed.expiryDate?.value.normalized).toBe('2027-12');
    expect(session?.execution.localParsed.validationErrors).toEqual([]);
    expect(postSpy).not.toHaveBeenCalled();
  });

  it('shows consent toggle in EAS preview profile and skips Gemini when user does not grant consent', async () => {
    process.env.EXPO_PUBLIC_AI_OCR_ENABLED = easConfig.build.preview.env.EXPO_PUBLIC_AI_OCR_ENABLED;
    await storage.clearMedicineDraft();

    jest.spyOn(apiClient, 'get').mockImplementation((path: string) => {
      if (path === '/manufacturers') return Promise.resolve({ manufacturers: [] });
      if (path === '/salts') return Promise.resolve({ salts: [] });
      if (path === '/mrs') return Promise.resolve({ mrs: [] });
      return Promise.resolve({});
    });

    (ImagePicker.launchCameraAsync as jest.Mock).mockResolvedValueOnce({
      canceled: false,
      assets: [
        {
          uri: 'file:///app/cache/ImagePicker/dolo.jpg',
          mimeType: 'image/jpeg',
          fileName: 'dolo.jpg',
        },
      ],
    });
    mockRecognize.mockResolvedValueOnce({
      text: 'DOLO-650\nParacetamol IP 650 mg\nExpiry Date: 12/2027',
      blocks: [
        {
          text: 'DOLO-650\nParacetamol IP 650 mg\nExpiry Date: 12/2027',
          frame: { left: 10, top: 10, width: 200, height: 120 },
          recognizedLanguages: [{ languageCode: 'en' }],
          lines: [
            { text: 'DOLO-650', elements: [], recognizedLanguages: [{ languageCode: 'en' }] },
            { text: 'Paracetamol IP 650 mg', elements: [], recognizedLanguages: [{ languageCode: 'en' }] },
            { text: '15 Tablets', elements: [], recognizedLanguages: [{ languageCode: 'en' }] },
            { text: 'Expiry Date: 12/2027', elements: [], recognizedLanguages: [{ languageCode: 'en' }] },
          ],
        },
      ],
    });

    const postSpy = jest.spyOn(apiClient, 'post');

    const { getByTestId } = await render(<AddMedicineScreen />);
    await act(async () => {
      fireEvent.press(getByTestId('btn-scan-medicine'));
    });
    await act(async () => {
      fireEvent.press(getByTestId('btn-capture-camera'));
    });

    const consentToggle = getByTestId('toggle-ai-ocr-consent');
    expect(consentToggle.props.accessibilityState.checked).toBe(false);

    await act(async () => {
      fireEvent.press(getByTestId('btn-process-photos'));
    });

    await waitFor(() => {
      expect(mockNavigate).toHaveBeenCalledWith(
        'OcrReview',
        expect.objectContaining({ sessionId: expect.any(String) }),
      );
    });

    const sessionId = mockNavigate.mock.calls.find((c) => c[0] === 'OcrReview')?.[1]?.sessionId as string;
    const session = getOcrReviewSession(sessionId);
    expect(session?.execution.source).toBe('ON_DEVICE_OCR');
    expect(session?.execution.fallbackReason).toBe('CONSENT_NOT_GRANTED');
    expect(postSpy).not.toHaveBeenCalled();
  });

  it('reaches ocrAssistedClient and sends an authenticated POST /ocr/extract-assisted request when enabled in EAS production profile and consented', async () => {
    process.env.EXPO_PUBLIC_AI_OCR_ENABLED = easConfig.build.production.env.EXPO_PUBLIC_AI_OCR_ENABLED;
    await storage.clearMedicineDraft();

    jest.spyOn(apiClient, 'get').mockImplementation((path: string) => {
      if (path === '/manufacturers') return Promise.resolve({ manufacturers: [] });
      if (path === '/salts') return Promise.resolve({ salts: [] });
      if (path === '/mrs') return Promise.resolve({ mrs: [] });
      return Promise.resolve({});
    });

    const validJwt = `header.${Buffer.from(JSON.stringify({ sub: 'admin-1', role: 'ADMIN', exp: Math.floor(Date.now() / 1000) + 3600 })).toString('base64')}.sig`;
    apiClient.setToken(validJwt);

    (ImagePicker.launchCameraAsync as jest.Mock).mockResolvedValueOnce({
      canceled: false,
      assets: [
        {
          uri: 'file:///app/cache/ImagePicker/dolo.jpg',
          mimeType: 'image/jpeg',
          fileName: 'dolo.jpg',
        },
      ],
    });
    mockRecognize.mockResolvedValueOnce({
      text: 'DOLO-650\nParacetamol IP 650 mg\n15 Tablets\nB.No: G24019\nMFG: 01/2026\nExpiry Date: 12/2027\nMRP Rs. 34.15',
      blocks: [
        {
          text: 'DOLO-650\nParacetamol IP 650 mg\n15 Tablets\nB.No: G24019\nMFG: 01/2026\nExpiry Date: 12/2027\nMRP Rs. 34.15',
          frame: { left: 10, top: 10, width: 200, height: 120 },
          recognizedLanguages: [{ languageCode: 'en' }],
          lines: [
            { text: 'DOLO-650', elements: [], recognizedLanguages: [{ languageCode: 'en' }] },
            { text: 'Paracetamol IP 650 mg', elements: [], recognizedLanguages: [{ languageCode: 'en' }] },
            { text: '15 Tablets', elements: [], recognizedLanguages: [{ languageCode: 'en' }] },
            { text: 'Expiry Date: 12/2027', elements: [], recognizedLanguages: [{ languageCode: 'en' }] },
          ],
        },
      ],
    });

    const validAiResponse = buildValidAiResponse();
    const fetchSpy = jest.spyOn(global, 'fetch').mockImplementation((input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.startsWith('file://')) {
        return Promise.resolve({
          ok: true,
          arrayBuffer: async () => new Uint8Array([0xff, 0xd8, 0xff, 0xe0]).buffer,
        } as unknown as Response);
      }
      return Promise.resolve({
        ok: true,
        status: 200,
        headers: { get: (name: string) => (name.toLowerCase() === 'content-type' ? 'application/json' : null) },
        json: async () => validAiResponse,
      } as unknown as Response);
    });

    try {
      const { getByTestId } = await render(<AddMedicineScreen />);
      await act(async () => {
        fireEvent.press(getByTestId('btn-scan-medicine'));
      });
      await act(async () => {
        fireEvent.press(getByTestId('btn-capture-camera'));
      });
      const consentedToggle = getByTestId('toggle-ai-ocr-consent');
      expect(consentedToggle.props.accessibilityState.checked).toBe(false);
      await act(async () => {
        fireEvent.press(consentedToggle);
      });
      await act(async () => {
        fireEvent.press(getByTestId('btn-process-photos'));
      });

      await waitFor(() => {
        expect(mockNavigate).toHaveBeenCalledWith(
          'OcrReview',
          expect.objectContaining({ sessionId: expect.any(String) }),
        );
      });

      const apiCalls = fetchSpy.mock.calls.filter(([url]) => String(url).endsWith('/ocr/extract-assisted'));
      expect(apiCalls).toHaveLength(1);
      const [, requestInit] = apiCalls[0];
      expect(requestInit?.method).toBe('POST');
      const headers = requestInit?.headers as Record<string, string>;
      expect(headers.Authorization).toBe(`Bearer ${validJwt}`);
      expect(headers['Content-Type']).toBe('application/json');
      const parsedBody = JSON.parse(String(requestInit?.body)) as {
        consentGranted: boolean;
        images: Array<{ base64: string; mimeType: string }>;
        localOcrText?: string;
      };
      expect(parsedBody.consentGranted).toBe(true);
      expect(parsedBody.images).toHaveLength(1);
      expect(parsedBody.images[0].mimeType).toBe('image/jpeg');
      expect(parsedBody.images[0].base64.length).toBeGreaterThan(0);
      expect(parsedBody.localOcrText).toContain('DOLO-650');

      const sessionId = mockNavigate.mock.calls.find((c) => c[0] === 'OcrReview')?.[1]?.sessionId as string;
      const session = getOcrReviewSession(sessionId);
      expect(session?.execution.source).toBe('AI_ASSISTED');
      expect(session?.execution.fallbackUsed).toBe(false);
      expect(session?.execution.reconciled.aiStatus).toBe('AVAILABLE');
      expect(session?.execution.reconciled.fields.medicineName.value).toBe('Dolo-650 Tablets');
    } finally {
      apiClient.setToken(null);
      fetchSpy.mockRestore();
    }
  });
});
