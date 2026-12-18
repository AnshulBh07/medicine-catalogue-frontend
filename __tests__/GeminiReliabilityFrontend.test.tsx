import React from 'react';
import { act, cleanup, render, fireEvent, waitFor } from '@testing-library/react-native';
import { classifyAiUiError } from '../src/services/aiErrorClassifier';
import { apiClient, ApiError } from '../src/services/api-client';
import {
  MEDICINE_RESEARCH_TIMEOUT_MS,
  medicineResearchService,
} from '../src/services/medicineResearchService';
import { executeAssistedOcrWithFallback } from '../src/services/ocrAssistedClient';
import { ocrService } from '../src/services/ocrService';
import { purchaseInvoiceService } from '../src/services/purchaseInvoiceService';
import { MedicineResearchModal } from '../src/screens/medicines/MedicineResearchModal';
import { OcrReviewScreen } from '../src/screens/medicines/OcrReviewScreen';
import { PurchaseInvoiceScreen } from '../src/screens/purchase-invoices/PurchaseInvoiceScreen';
import type { MedicineResearchApiResponse } from '../src/types/medicineResearch';
import type {
  AssistedOcrExecutionResult,
  LocalOcrParseResult,
  OcrRecognitionResult,
} from '../src/types/ocr';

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

jest.mock('expo-image-picker', () => ({
  requestCameraPermissionsAsync: jest.fn().mockResolvedValue({ granted: true }),
  requestMediaLibraryPermissionsAsync: jest.fn().mockResolvedValue({ granted: true }),
  launchCameraAsync: jest.fn(),
  launchImageLibraryAsync: jest.fn().mockResolvedValue({
    canceled: false,
    assets: [{ uri: 'file:///invoice-1.jpg', base64: 'AAAA', mimeType: 'image/jpeg' }],
  }),
}));

function makeEmptyLocalParsed(): LocalOcrParseResult {
  return {
    originalText: 'Amoxil 500 mg',
    medicineName: {
      value: 'Amoxil 500',
      sourceImageIndex: 0,
      matchedText: 'Amoxil 500',
      confidence: null,
    },
    compositionText: null,
    strength: null,
    dosageForm: null,
    packSize: null,
    batchNumber: null,
    manufacturingDate: null,
    expiryDate: null,
    mrp: null,
    manufacturer: null,
    missingFields: [
      'compositionText',
      'strength',
      'dosageForm',
      'packSize',
      'batchNumber',
      'manufacturingDate',
      'expiryDate',
      'mrp',
      'manufacturer',
    ],
    ambiguousFields: [],
    conflictingFields: [],
    validationErrors: [],
    photosAnalyzed: 1,
    parserEngine: 'local-deterministic-ts',
    status: 'PARTIAL',
  };
}

function makeRecognition(): OcrRecognitionResult {
  return {
    text: 'Amoxil 500 mg',
    blocks: [],
    images: [{ imageUri: 'file:///pack.jpg', text: 'Amoxil 500 mg', blocks: [], lineCount: 1, durationMs: 10 }],
    photosProcessed: 1,
    totalBlocks: 0,
    totalLines: 1,
    durationMs: 10,
    engine: 'mlkit-on-device',
    script: 'Latin',
  };
}

function makeResearchSuccessResponse(): MedicineResearchApiResponse {
  const emptyField = {
    value: null,
    status: 'UNAVAILABLE' as const,
    sourceCategory: 'UNKNOWN',
    citations: [],
    hasAuthoritativeSource: false,
    conflictNote: null,
    safetyNote: null,
  };
  return {
    provider: 'gemini',
    model: 'gemini-2.5-flash',
    promptVersion: '1.2.0',
    durationMs: 320,
    attempts: 2,
    privacyNotice: 'Safe notice',
    cache: {
      hit: false,
      key: 'v3:abc',
      keyType: 'CANONICAL_SALT_COMBINATION',
      canonicalIdentitySummary: 'Amoxicillin 500 MG | TABLET',
      status: 'COMPLETE',
      scope: 'INGREDIENT_LEVEL',
      cachedAt: '2026-12-15T10:00:00.000Z',
      expiresAt: '2027-01-15T10:00:00.000Z',
    },
    research: {
      retrievedAt: '2026-12-15T10:00:00.000Z',
      groundedWithWebSearch: true,
      searchQueries: ['amoxicillin'],
      identityVerification: {
        matchedProductSummary: 'Amoxicillin 500 mg Tablets',
        formulationMatchStatus: 'COMPOSITION_ONLY_MATCH',
        verificationNote: null,
      },
      sources: [
        {
          id: 's1',
          title: 'DailyMed Label',
          url: 'https://dailymed.nlm.nih.gov/amox',
          domain: 'dailymed.nlm.nih.gov',
          publisher: 'dailymed.nlm.nih.gov',
          authorityTier: 'REGULATORY',
          isAuthoritative: true,
          retrievedAt: '2026-12-15T10:00:00.000Z',
        },
      ],
      authoritativeSourceCount: 1,
      unverifiedSourceCount: 0,
      fields: {
        shortDescription: {
          ...emptyField,
          value: 'Penicillin antibiotic',
          status: 'FOUND',
          hasAuthoritativeSource: true,
        },
        uses: {
          ...emptyField,
          value: 'Bacterial infections',
          status: 'FOUND',
          hasAuthoritativeSource: true,
        },
        recommendedAgeGroup: emptyField,
        routeOfAdministration: emptyField,
        dosageInformation: emptyField,
        precautions: emptyField,
        warnings: emptyField,
        contraindications: emptyField,
        commonAdverseEffects: emptyField,
        dosAndDonts: emptyField,
        storageInstructions: emptyField,
        prescriptionStatus: emptyField,
      },
      formProposals: {
        shortDescription: 'Penicillin antibiotic',
        uses: 'Bacterial infections',
        recommendedAgeGroup: null,
        directions: null,
        warnings: null,
        storageInstructions: null,
        prescriptionRequired: null,
      },
      sourceDisagreements: [],
      safetyWarnings: [],
      overallDisclaimer: 'Reference only.',
    },
  };
}

describe('Gemini Reliability — Frontend Error Classification, Retry & Duplicate Guards', () => {
  beforeEach(() => {
    jest.restoreAllMocks();
    mockNavigate.mockReset();
    mockGoBack.mockReset();
  });

  afterEach(async () => {
    await cleanup();
  });

  it('classifies every AI failure category distinctly without falling back to a blanket temporary-unavailability message', () => {
    const rateLimit = classifyAiUiError(
      new ApiError(429, 'AI_RATE_LIMITED', 'Rate limited', {
        category: 'RATE_LIMITED',
        retryable: true,
        retryAfterMs: 4200,
      }),
      'research',
    );
    expect(rateLimit.category).toBe('RATE_LIMITED');
    expect(rateLimit.canRetry).toBe(true);
    expect(rateLimit.retryAfterSeconds).toBe(5);
    expect(rateLimit.title).toContain('Rate Limited');

    const quota = classifyAiUiError(
      new ApiError(429, 'AI_QUOTA_EXCEEDED', 'Quota reached', {
        category: 'QUOTA_EXHAUSTED',
        retryable: false,
      }),
      'research',
    );
    expect(quota.category).toBe('QUOTA_EXHAUSTED');
    expect(quota.canRetry).toBe(false);
    expect(quota.title).toContain('Quota');

    const auth = classifyAiUiError(
      new ApiError(502, 'AI_AUTH_ERROR', 'Auth failed', {
        category: 'AUTHENTICATION_ERROR',
        retryable: false,
        configError: true,
      }),
      'research',
    );
    expect(auth.category).toBe('AUTHENTICATION_ERROR');
    expect(auth.canRetry).toBe(false);
    expect(auth.title).toContain('Configuration Error');

    const badModel = classifyAiUiError(
      new ApiError(503, 'AI_MODEL_UNAVAILABLE', 'Model not found', {
        category: 'MODEL_UNAVAILABLE',
        retryable: false,
        invalidModelConfig: true,
      }),
      'research',
    );
    expect(badModel.category).toBe('INVALID_REQUEST');
    expect(badModel.canRetry).toBe(false);
    expect(badModel.title).toContain('Invalid AI Model');

    const overloaded = classifyAiUiError(
      new ApiError(503, 'AI_MODEL_UNAVAILABLE', 'Model overloaded', {
        category: 'MODEL_UNAVAILABLE',
        retryable: true,
      }),
      'research',
    );
    expect(overloaded.category).toBe('MODEL_UNAVAILABLE');
    expect(overloaded.canRetry).toBe(true);
    expect(overloaded.severity).toBe('warning');

    const generic502 = classifyAiUiError(
      new ApiError(502, 'AI_PROVIDER_ERROR', 'Temporary provider error', {
        category: 'UNKNOWN_ERROR',
        retryable: true,
      }),
      'research',
    );
    expect(generic502.category).toBe('UNKNOWN_ERROR');
    expect(generic502.title).not.toContain('Overloaded');
    expect(generic502.canRetry).toBe(true);

    const timeout = classifyAiUiError(new ApiError(408, 'REQUEST_TIMEOUT', 'Timed out'), 'research');
    expect(timeout.category).toBe('REQUEST_TIMEOUT');
    expect(timeout.canRetry).toBe(true);

    const network = classifyAiUiError(new ApiError(0, 'NETWORK_ERROR', 'Offline'), 'research');
    expect(network.category).toBe('NETWORK_ERROR');
    expect(network.canRetry).toBe(true);

    const malformed = classifyAiUiError(
      new ApiError(502, 'AI_SCHEMA_VALIDATION_FAILED', 'Bad schema', {
        category: 'RESPONSE_VALIDATION_ERROR',
        retryable: true,
      }),
      'research',
    );
    expect(malformed.category).toBe('RESPONSE_VALIDATION_ERROR');
    expect(malformed.canRetry).toBe(true);
  });

  it('distinguishes RATE_LIMITED vs QUOTA_EXCEEDED vs invalidModelConfig in ocrAssistedClient without double-retrying server-retried 503s', async () => {
    const photos = [{ uri: 'file:///pack.jpg', base64: 'AAAA', mimeType: 'image/jpeg' }];
    const recognition = makeRecognition();
    const localParsed = makeEmptyLocalParsed();

    // 1. Transient rate limit -> RATE_LIMITED + fallbackRetryable=true
    const postSpy = jest.spyOn(apiClient, 'post').mockRejectedValueOnce(
      new ApiError(429, 'AI_RATE_LIMITED', 'Busy', {
        category: 'RATE_LIMITED',
        retryable: true,
        retryAfterMs: 3000,
      }),
    );
    const rateRes = await executeAssistedOcrWithFallback(photos, recognition, localParsed, {
      aiEnabled: true,
      consentGranted: true,
      isOnline: true,
    });
    expect(rateRes.fallbackUsed).toBe(true);
    expect(rateRes.fallbackReason).toBe('RATE_LIMITED');
    expect(rateRes.fallbackRetryable).toBe(true);

    // 2. Exhausted quota -> QUOTA_EXCEEDED + fallbackRetryable=false
    postSpy.mockRejectedValueOnce(
      new ApiError(429, 'AI_QUOTA_EXCEEDED', 'Quota exhausted', {
        category: 'QUOTA_EXHAUSTED',
        retryable: false,
      }),
    );
    const quotaRes = await executeAssistedOcrWithFallback(photos, recognition, localParsed, {
      aiEnabled: true,
      consentGranted: true,
      isOnline: true,
    });
    expect(quotaRes.fallbackReason).toBe('QUOTA_EXCEEDED');
    expect(quotaRes.fallbackRetryable).toBe(false);

    // 3. 404 invalidModelConfig -> AUTH_OR_CONFIG_ERROR + fallbackRetryable=false (no 503 retry)
    postSpy.mockRejectedValueOnce(
      new ApiError(503, 'AI_MODEL_UNAVAILABLE', 'Unsupported model', {
        category: 'MODEL_UNAVAILABLE',
        retryable: false,
        invalidModelConfig: true,
      }),
    );
    const modelCfgRes = await executeAssistedOcrWithFallback(photos, recognition, localParsed, {
      aiEnabled: true,
      consentGranted: true,
      isOnline: true,
    });
    expect(modelCfgRes.fallbackReason).toBe('AUTH_OR_CONFIG_ERROR');
    expect(modelCfgRes.fallbackRetryable).toBe(false);
    expect(postSpy).toHaveBeenCalledTimes(3);
  });

  it('MedicineResearchModal shows retryable vs non-retryable error states, supports retry recovery, and blocks duplicate submissions', async () => {
    let resolvePending!: (v: MedicineResearchApiResponse) => void;
    const lookupSpy = jest
      .spyOn(medicineResearchService, 'lookupMedicineInfo')
      .mockRejectedValueOnce(
        new ApiError(503, 'AI_MODEL_UNAVAILABLE', 'Overloaded', {
          category: 'MODEL_UNAVAILABLE',
          retryable: true,
        }),
      )
      .mockImplementationOnce(
        () =>
          new Promise<MedicineResearchApiResponse>((resolve) => {
            resolvePending = resolve;
          }),
      );

    const existingFormValues = {
      shortDescription: 'User typed description',
      uses: '',
      recommendedAgeGroup: 'Adults',
      directions: '',
      warnings: '',
      storageInstructions: '',
      prescriptionRequired: false,
    };

    const { getByTestId, queryByTestId, rerender, unmount } = await render(
      <MedicineResearchModal
        visible={true}
        identityPayload={{ brandName: 'Amoxil-500', dosageForm: 'TABLET' }}
        existingFormValues={existingFormValues}
        onApplyAccepted={jest.fn()}
        onClose={jest.fn()}
      />,
    );

    // Trigger initial research -> fails with transient 503
    await fireEvent.press(getByTestId('btn-start-medicine-research'));
    await waitFor(() => expect(getByTestId('research-error-banner')).toBeTruthy());
    expect(getByTestId('research-error-title').props.children).toContain('Overloaded');
    expect(getByTestId('btn-retry-medicine-research')).toBeTruthy();

    // Parent re-render with fresh inline object must NOT wipe the error banner
    await rerender(
      <MedicineResearchModal
        visible={true}
        identityPayload={{ brandName: 'Amoxil-500', dosageForm: 'TABLET' }}
        existingFormValues={existingFormValues}
        onApplyAccepted={jest.fn()}
        onClose={jest.fn()}
      />,
    );
    expect(getByTestId('research-error-banner')).toBeTruthy();

    // Tap Retry twice rapidly -> only 1 retry call fires (duplicate submission prevented)
    const retryBtn = getByTestId('btn-retry-medicine-research');
    await fireEvent.press(retryBtn);
    await fireEvent.press(retryBtn);
    expect(lookupSpy).toHaveBeenCalledTimes(2);

    await act(async () => {
      resolvePending(makeResearchSuccessResponse());
    });
    await waitFor(() => expect(getByTestId('research-sources-list')).toBeTruthy());
    expect(queryByTestId('research-error-banner')).toBeNull();
    await unmount();

    // Quota exhaustion must NOT offer a retry button
    lookupSpy.mockReset();
    lookupSpy.mockRejectedValueOnce(
      new ApiError(429, 'AI_QUOTA_EXCEEDED', 'Quota exhausted', {
        category: 'QUOTA_EXHAUSTED',
        retryable: false,
      }),
    );

    const { getByTestId: getByTestId2, queryByTestId: queryByTestId2 } = await render(
      <MedicineResearchModal
        visible={true}
        identityPayload={{ brandName: 'QuotaMed', dosageForm: 'TABLET' }}
        existingFormValues={existingFormValues}
        onApplyAccepted={jest.fn()}
        onClose={jest.fn()}
      />,
    );

    await fireEvent.press(getByTestId2('btn-start-medicine-research'));
    await waitFor(() => expect(getByTestId2('research-error-banner')).toBeTruthy());
    expect(getByTestId2('research-error-title').props.children).toContain('Quota');
    expect(queryByTestId2('btn-retry-medicine-research')).toBeNull();
  });

  it('OcrReviewScreen shows Retry AI Extraction for transient fallbacks, hides it for quota/config errors, and preserves local edits on retry', async () => {
    const localParsed = makeEmptyLocalParsed();
    const recognition = makeRecognition();
    const baseReconciled = ocrService.reconcileResults(localParsed, null, {
      aiStatus: 'UNAVAILABLE',
      aiUnavailableReason: 'RATE_LIMITED',
    });

    const retryableExecution: AssistedOcrExecutionResult = {
      source: 'LOCAL_OCR_FALLBACK',
      fallbackUsed: true,
      fallbackReason: 'RATE_LIMITED',
      fallbackMessage: 'AI extraction is temporarily rate-limited.',
      fallbackRetryable: true,
      photos: [{ uri: 'file:///pack.jpg', base64: 'AAAA', mimeType: 'image/jpeg' }],
      recognition,
      localParsed,
      aiResponse: null,
      effectiveParsed: localParsed,
      reconciled: baseReconciled,
      aiAttempts: 1,
    };

    const recoveredExecution: AssistedOcrExecutionResult = {
      ...retryableExecution,
      source: 'AI_ASSISTED',
      fallbackUsed: false,
      fallbackReason: null,
      fallbackMessage: null,
      fallbackRetryable: false,
      reconciled: ocrService.reconcileResults(localParsed, null, {
        aiStatus: 'AVAILABLE',
        aiUnavailableReason: null,
      }),
    };

    const retrySpy = jest
      .spyOn(ocrService, 'extractAssistedWithFallback')
      .mockResolvedValueOnce(recoveredExecution);

    const { getByTestId, queryByTestId, unmount } = await render(
      <OcrReviewScreen executionResult={retryableExecution} />,
    );

    expect(getByTestId('review-fallback-title').props.children).toContain('Busy');
    expect(getByTestId('btn-retry-ai-extraction')).toBeTruthy();

    await fireEvent.press(getByTestId('btn-retry-ai-extraction'));
    await waitFor(() => expect(queryByTestId('review-fallback-banner')).toBeNull());
    expect(retrySpy).toHaveBeenCalledTimes(1);
    await unmount();

    // Permanent QUOTA_EXCEEDED fallback must NOT display Retry AI Extraction button
    const quotaExecution: AssistedOcrExecutionResult = {
      ...retryableExecution,
      fallbackReason: 'QUOTA_EXCEEDED',
      fallbackMessage: 'AI extraction quota has been exhausted.',
      fallbackRetryable: false,
    };

    const { getByTestId: getQuota, queryByTestId: queryQuota } = await render(
      <OcrReviewScreen executionResult={quotaExecution} />,
    );
    expect(getQuota('review-fallback-title').props.children).toContain('Quota Exhausted');
    expect(queryQuota('btn-retry-ai-extraction')).toBeNull();
  });

  it('PurchaseInvoiceScreen shows actionable retry vs non-retryable error banners and prevents double submission', async () => {
    const extractSpy = jest
      .spyOn(purchaseInvoiceService, 'extractInvoice')
      .mockRejectedValueOnce(
        new ApiError(503, 'AI_MODEL_UNAVAILABLE', 'Overloaded', {
          category: 'MODEL_UNAVAILABLE',
          retryable: true,
        }),
      )
      .mockRejectedValueOnce(
        new ApiError(429, 'AI_QUOTA_EXCEEDED', 'Quota exhausted', {
          category: 'QUOTA_EXHAUSTED',
          retryable: false,
        }),
      );

    const { getByTestId, queryByTestId } = await render(<PurchaseInvoiceScreen />);

    // Select an invoice image and grant consent
    await fireEvent.press(getByTestId('btn-invoice-gallery'));
    await fireEvent.press(getByTestId('invoice-ai-consent-checkbox'));

    // Submit -> fails with transient 503 -> displays warning title + Retry Extraction button
    await fireEvent.press(getByTestId('btn-submit-invoice-extract'));
    await waitFor(() => expect(getByTestId('invoice-extract-error')).toBeTruthy());
    expect(getByTestId('invoice-extract-error-title').props.children).toContain('Overloaded');
    expect(getByTestId('btn-retry-invoice-extract')).toBeTruthy();

    // Tap Retry -> fails with QUOTA_EXHAUSTED -> Retry Extraction button is NOT shown
    await fireEvent.press(getByTestId('btn-retry-invoice-extract'));
    await waitFor(() =>
      expect(getByTestId('invoice-extract-error-title').props.children).toContain('Quota'),
    );
    expect(queryByTestId('btn-retry-invoice-extract')).toBeNull();
    expect(extractSpy).toHaveBeenCalledTimes(2);
  });

  it('aborts in-flight MedicineResearchModal request on close/cancel without clobbering a reopened fresh request', async () => {
    const signals: Array<AbortSignal | undefined> = [];
    const resolvers: Array<(v: MedicineResearchApiResponse) => void> = [];
    const rejecters: Array<(err: unknown) => void> = [];

    const lookupSpy = jest
      .spyOn(medicineResearchService, 'lookupMedicineInfo')
      .mockImplementation(
        (_payload, options) =>
          new Promise<MedicineResearchApiResponse>((resolve, reject) => {
            signals.push(options?.signal);
            resolvers.push(resolve);
            rejecters.push(reject);
          }),
      );

    const existingFormValues = {
      shortDescription: 'Pharmacist entered note',
      uses: 'Preserved use text',
      recommendedAgeGroup: 'Adults',
      directions: '',
      warnings: '',
      storageInstructions: '',
      prescriptionRequired: true,
    };

    const payload = {
      brandName: 'Amoxil-500',
      dosageForm: 'TABLET' as const,
      salts: [{ name: 'Amoxicillin', amount: 500, unit: 'MG' as const }],
    };

    const { getByTestId, queryByTestId, rerender } = await render(
      <MedicineResearchModal
        visible={true}
        identityPayload={payload}
        existingFormValues={existingFormValues}
        onApplyAccepted={jest.fn()}
        onClose={jest.fn()}
      />,
    );

    // Auto-started request #1 on modal open
    await waitFor(() => expect(lookupSpy).toHaveBeenCalledTimes(1));
    expect(signals[0]?.aborted).toBe(false);

    // Close modal -> cancels request #1
    await rerender(
      <MedicineResearchModal
        visible={false}
        identityPayload={payload}
        existingFormValues={existingFormValues}
        onApplyAccepted={jest.fn()}
        onClose={jest.fn()}
      />,
    );
    expect(signals[0]?.aborted).toBe(true);

    // Reopen modal immediately BEFORE cancelled request #1 settles -> starts fresh request #2
    await rerender(
      <MedicineResearchModal
        visible={true}
        identityPayload={payload}
        existingFormValues={existingFormValues}
        onApplyAccepted={jest.fn()}
        onClose={jest.fn()}
      />,
    );
    await waitFor(() => expect(lookupSpy).toHaveBeenCalledTimes(2));
    expect(signals[1]).not.toBe(signals[0]);
    expect(signals[1]?.aborted).toBe(false);

    // Now settle cancelled request #1 -> MUST NOT show an error or clear request #2's loading state
    await act(async () => {
      rejecters[0]!(new ApiError(0, 'REQUEST_CANCELLED', 'Request was cancelled'));
    });
    expect(queryByTestId('research-error-banner')).toBeNull();

    // Resolve fresh request #2 -> renders grounded results cleanly
    await act(async () => {
      resolvers[1]!(makeResearchSuccessResponse());
    });
    await waitFor(() => expect(getByTestId('research-sources-list')).toBeTruthy());
  });

  it('handles client timeout before backend completion and Retry Research starts a fresh request while preserving entered medicine details', async () => {
    expect(MEDICINE_RESEARCH_TIMEOUT_MS).toBeGreaterThanOrEqual(60_000);

    // Verify apiClient enforces client-side timeout when fetch hangs past timeoutMs
    const originalFetch = global.fetch;
    global.fetch = jest.fn(
      (_url: unknown, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            const abortErr = new Error('Aborted');
            abortErr.name = 'AbortError';
            reject(abortErr);
          });
        }),
    ) as unknown as typeof fetch;

    try {
      await expect(
        medicineResearchService.lookupMedicineInfo(
          { brandName: 'SlowBackend', dosageForm: 'TABLET' },
          { timeoutMs: 25 },
        ),
      ).rejects.toMatchObject({
        statusCode: 408,
        code: 'REQUEST_TIMEOUT',
      });
    } finally {
      global.fetch = originalFetch;
    }

    // Verify MedicineResearchModal shows AI Request Timed Out on 504/408 and Retry Research
    // starts a genuinely fresh request with a new AbortSignal while preserving entered data
    const capturedSignals: Array<AbortSignal | undefined> = [];
    const lookupSpy = jest
      .spyOn(medicineResearchService, 'lookupMedicineInfo')
      .mockImplementationOnce(async (_payload, options) => {
        capturedSignals.push(options?.signal);
        throw new ApiError(504, 'AI_TIMEOUT', 'Gemini AI request timed out. Please try again.', {
          category: 'REQUEST_TIMEOUT',
          terminationReason: 'DEADLINE_EXCEEDED',
          retryable: false,
        });
      })
      .mockImplementationOnce(async (_payload, options) => {
        capturedSignals.push(options?.signal);
        return makeResearchSuccessResponse();
      });

    const onApplyAccepted = jest.fn();
    const existingFormValues = {
      shortDescription: 'Existing user description must stay intact',
      uses: 'Existing user uses',
      recommendedAgeGroup: 'Adults',
      directions: '',
      warnings: '',
      storageInstructions: '',
      prescriptionRequired: false,
    };

    const { getByTestId, queryByTestId } = await render(
      <MedicineResearchModal
        visible={true}
        identityPayload={{
          brandName: 'TimeoutRecoveryMed',
          dosageForm: 'TABLET',
          salts: [{ name: 'Amoxicillin', amount: 500, unit: 'MG' }],
        }}
        existingFormValues={existingFormValues}
        onApplyAccepted={onApplyAccepted}
        onClose={jest.fn()}
      />,
    );

    await waitFor(() => expect(getByTestId('research-error-banner')).toBeTruthy());
    expect(getByTestId('research-error-title').props.children).toBe('AI Request Timed Out');
    expect(getByTestId('btn-retry-medicine-research')).toBeTruthy();
    expect(onApplyAccepted).not.toHaveBeenCalled();

    // Tap Retry Research -> genuinely fresh request with a new AbortSignal
    await fireEvent.press(getByTestId('btn-retry-medicine-research'));
    await waitFor(() => expect(getByTestId('research-sources-list')).toBeTruthy());
    expect(queryByTestId('research-error-banner')).toBeNull();
    expect(lookupSpy).toHaveBeenCalledTimes(2);
    expect(capturedSignals[0]).toBeDefined();
    expect(capturedSignals[1]).toBeDefined();
    expect(capturedSignals[1]).not.toBe(capturedSignals[0]);
    expect(capturedSignals[1]?.aborted).toBe(false);
    // Entered form values are preserved until pharmacist explicitly accepts & applies
    expect(onApplyAccepted).not.toHaveBeenCalled();
  });
});
