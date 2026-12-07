import React from 'react';
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react-native';
import { AddMedicineScreen } from '../src/screens/medicines/AddMedicineScreen';
import { OcrReviewScreen } from '../src/screens/medicines/OcrReviewScreen';
import { storage } from '../src/lib/storage';
import { apiClient } from '../src/services/api-client';
import { validateAssistedOcrApiResponse } from '../src/services/ocrAssistedClient';
import { reconcileOcrResults } from '../src/services/ocrReconciler';
import {
  clearAllOcrReviewSessions,
  createOcrReviewSession,
} from '../src/services/ocrReviewSessionStore';
import type {
  AssistedOcrApiResponse,
  AssistedOcrExecutionResult,
  LocalOcrParseResult,
  OcrRecognitionResult,
} from '../src/types/ocr';

// Load ACTUAL archived live Gemini 3.5 Flash Lite response from Phase G real-world run (PKG-001)
// eslint-disable-next-line @typescript-eslint/no-require-imports
const pkg001Archive = require('../../docs/ocr-test-results/gemini-responses/PKG-001.json') as {
  groupId: string;
  httpStatus: number;
  responseBody: AssistedOcrApiResponse;
};

const mockNavigate = jest.fn();
const mockGoBack = jest.fn();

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
    useRoute: () => ({ params: {} }),
  };
});

jest.mock('../src/features/auth', () => ({
  useAuth: () => ({
    user: { id: 'admin-g', name: 'Admin Pharmacist', role: 'ADMIN' },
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

function buildEmptyLocalParsedWhenMlKitBlocked(): LocalOcrParseResult {
  return {
    originalText: '',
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
    status: 'EMPTY',
    missingFields: [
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
    ],
    ambiguousFields: [],
    conflictingFields: [],
    validationErrors: [],
    photosAnalyzed: 3,
    parserEngine: 'local-deterministic-ts',
  };
}

function buildEmptyRecognition(): OcrRecognitionResult {
  return {
    text: '',
    blocks: [],
    images: [],
    photosProcessed: 3,
    totalBlocks: 0,
    totalLines: 0,
    durationMs: 0,
    engine: 'mlkit-on-device',
    script: 'Latin',
  };
}

describe('Phase G: Real-World Live Gemini Output -> Reconciliation -> Review -> MedicineForm Pipeline', () => {
  beforeEach(async () => {
    jest.clearAllMocks();
    clearAllOcrReviewSessions();
    await storage.clearMedicineDraft();
  });

  afterEach(async () => {
    await cleanup();
    jest.restoreAllMocks();
  });

  it('validates actual archived PKG-001 live Gemini response, enforces AI_ONLY pharmacist verification & correction, and prevents fabricated batch/expiry defaults on OCR-originated MedicineForm save', async () => {
    // 1. Real archived Gemini response passes strict mobile Phase B runtime contract validation
    expect(pkg001Archive.httpStatus).toBe(200);
    const validatedAi = validateAssistedOcrApiResponse(pkg001Archive.responseBody);
    expect(validatedAi).not.toBeNull();
    expect(validatedAi!.model).toBe('gemini-3.5-flash-lite');

    // 2. Feed real Gemini response into Phase C.1 reconciler (with empty local OCR representing ML Kit blocked)
    const emptyLocal = buildEmptyLocalParsedWhenMlKitBlocked();
    const reconciled = reconcileOcrResults(emptyLocal, validatedAi!, {
      aiStatus: 'AVAILABLE',
    });

    expect(reconciled.clinicallyVerified).toBe(false);
    expect(reconciled.requiresPharmacistReview).toBe(true);
    expect(reconciled.fields.medicineName.status).toBe('AI_ONLY');
    expect(reconciled.fields.medicineName.value).toBe('Primeclav-625 LB');
    expect(reconciled.fields.batchNumber.value).toBe('TB260451F');
    expect(reconciled.fields.manufacturer.value).toBe('Polestar Power Industries');
    expect(reconciled.fields.marketer.value).toBe('Curiton Life Sciences Private Limited');
    expect(reconciled.ingredients).toHaveLength(3);

    const execution: AssistedOcrExecutionResult = {
      source: 'AI_ASSISTED',
      fallbackUsed: false,
      fallbackReason: null,
      fallbackMessage: null,
      photos: [
        { uri: 'file:///docs/test-images/front.jpg', label: 'Front Packaging', mimeType: 'image/jpeg' },
        { uri: 'file:///docs/test-images/back.jpg', label: 'Back / Composition', mimeType: 'image/jpeg' },
        { uri: 'file:///docs/test-images/side.jpg', label: 'Side Flap / MRP & Batch', mimeType: 'image/jpeg' },
      ],
      recognition: buildEmptyRecognition(),
      localParsed: emptyLocal,
      aiResponse: validatedAi,
      effectiveParsed: emptyLocal,
      reconciled,
      aiAttempts: 2,
    };

    const sessionId = createOcrReviewSession(execution);

    // 3. Render real Phase E OCR Review Screen with real Gemini output
    const reviewView = await render(<OcrReviewScreen sessionId={sessionId} />);

    // Displays formatted record including structured 3-ingredient table & 10 x 1 x 10 hierarchy
    expect(reviewView.getByTestId('review-medicine-name-heading').props.children).toBe(
      'Primeclav-625 LB',
    );
    expect(reviewView.getByTestId('review-ingredients-table')).toBeTruthy();
    expect(reviewView.getByTestId('review-packaging-hierarchy-value').props.children).toBe(
      '10 × 1 × 10 Tablets',
    );
    expect(reviewView.getByTestId('review-value-mrp').props.children).toBe('₹237.00');
    expect(reviewView.getByTestId('review-value-manufacturingDate').props.children).toBe('Jul 2024');
    expect(reviewView.getByTestId('review-value-expiryDate').props.children).toBe('Jun 2026');

    // Confirm & Continue MUST be blocked because all 12 fields are AI_ONLY and unverified!
    expect(reviewView.getByTestId('btn-confirm-continue').props.accessibilityState?.disabled).toBe(
      true,
    );

    // 4. Pharmacist inspects Photo 3 and corrects Gemini's 3 dot-matrix errors:
    //    - Expiry Date: clears hallucinated Jun 2026 to empty (UNREADABLE) first so Mfg Date validation succeeds
    //    - Manufacturing Date: Jul 2024 -> Jul 2026
    //    - MRP: ₹237.00 -> ₹257.00
    await act(async () => {
      fireEvent.press(reviewView.getByTestId('btn-edit-expiryDate'));
    });
    await act(async () => {
      fireEvent.changeText(reviewView.getByTestId('edit-input-expiryDate'), '');
      fireEvent.press(reviewView.getByTestId('btn-save-edit-expiryDate'));
    });

    await act(async () => {
      fireEvent.press(reviewView.getByTestId('btn-edit-manufacturingDate'));
    });
    await act(async () => {
      fireEvent.changeText(reviewView.getByTestId('edit-input-manufacturingDate'), '07/2026');
      fireEvent.press(reviewView.getByTestId('btn-save-edit-manufacturingDate'));
    });
    expect(reviewView.getByTestId('review-value-manufacturingDate').props.children).toBe('Jul 2026');

    await act(async () => {
      fireEvent.press(reviewView.getByTestId('btn-edit-mrp'));
    });
    await act(async () => {
      fireEvent.changeText(reviewView.getByTestId('edit-input-mrp'), '257.00');
      fireEvent.press(reviewView.getByTestId('btn-save-edit-mrp'));
    });
    expect(reviewView.getByTestId('review-value-mrp').props.children).toBe('₹257.00');

    // Explicitly verify the remaining 9 AI_ONLY fields
    const fieldsToVerify = [
      'medicineName',
      'compositionText',
      'strength',
      'dosageForm',
      'packQuantity',
      'packUnit',
      'batchNumber',
      'manufacturer',
      'marketer',
    ] as const;

    for (const f of fieldsToVerify) {
      await act(async () => {
        fireEvent.press(reviewView.getByTestId(`btn-verify-${f}`));
      });
    }

    // Now Ready for confirmation
    expect(reviewView.getByTestId('btn-confirm-continue').props.accessibilityState?.disabled).toBe(
      false,
    );
    await act(async () => {
      fireEvent.press(reviewView.getByTestId('btn-confirm-continue'));
    });
    await reviewView.unmount();

    // 5. Render MedicineForm receiving confirmed session (with empty unreadable expiryDate)
    jest.spyOn(apiClient, 'get').mockImplementation((path: string) => {
      if (path === '/manufacturers') return Promise.resolve({ manufacturers: [] });
      if (path === '/salts') return Promise.resolve({ salts: [] });
      if (path === '/mrs') return Promise.resolve({ mrs: [] });
      return Promise.resolve({});
    });
    const postSpy = jest.spyOn(apiClient, 'post');

    const formView = await render(
      <AddMedicineScreen
        route={{ key: 'add-g', name: 'AddMedicine', params: { ocrReviewSessionId: sessionId } }}
      />,
    );

    await waitFor(() => {
      expect(formView.getByTestId('input-medicine-name').props.value).toBe('Primeclav-625 LB');
    });
    expect(formView.getByTestId('input-batch-number').props.value).toBe('TB260451F');
    expect(formView.getByTestId('input-mrp').props.value).toBe('257');
    expect(formView.getByTestId('salt-row-0')).toBeTruthy();
    expect(formView.getByTestId('salt-row-1')).toBeTruthy();
    expect(formView.getByTestId('salt-row-2')).toBeTruthy();

    // Attempting Save with empty unreadable expiryDate MUST BE BLOCKED (NEVER fabricates '2028-12-31'!)
    await act(async () => {
      fireEvent.press(formView.getByTestId('submit-add-medicine-button'));
    });
    expect(postSpy).not.toHaveBeenCalled();
    expect(
      formView.getByText(/Expiry date is required for scanned medicines/i),
    ).toBeTruthy();
  });
});
