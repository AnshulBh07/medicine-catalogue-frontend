import React from 'react';
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react-native';
import { AddMedicineScreen } from '../src/screens/medicines/AddMedicineScreen';
import { OcrReviewScreen } from '../src/screens/medicines/OcrReviewScreen';
import { storage } from '../src/lib/storage';
import { apiClient } from '../src/services/api-client';
import { reconcileOcrResults } from '../src/services/ocrReconciler';
import {
  clearAllOcrReviewSessions,
  createOcrReviewSession,
  getOcrReviewSession,
} from '../src/services/ocrReviewSessionStore';
import {
  formatOcrDateDisplay,
  formatOcrMrpDisplay,
  formatStructuredIngredients,
  getPackagingHierarchyPresentation,
  validateAndParseFieldEdit,
} from '../src/services/ocrReviewHelper';
import type {
  AssistedOcrApiResponse,
  AssistedOcrExecutionResult,
  CatalogueMatchResult,
  ConfirmedOcrReviewResult,
  LocalOcrParseResult,
  OcrImageInput,
  OcrRecognitionResult,
} from '../src/types/ocr';

const mockNavigate = jest.fn();
const mockGoBack = jest.fn();
let mockAuthState = {
  user: { id: 'admin-1', name: 'Dr. Anshu Admin', role: 'ADMIN' as 'ADMIN' | 'EMPLOYEE' },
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

function buildPhotos(): OcrImageInput[] {
  return [
    {
      uri: 'file:///app/cache/ImagePicker/primeclav-front.jpg',
      label: 'Front Packaging',
      mimeType: 'image/jpeg',
      isTemporary: true,
    },
    {
      uri: 'file:///app/cache/ImagePicker/primeclav-back.jpg',
      label: 'Back / Composition',
      mimeType: 'image/jpeg',
      isTemporary: true,
    },
    {
      uri: 'file:///app/cache/ImagePicker/primeclav-side.jpg',
      label: 'Side Flap / MRP & Batch',
      mimeType: 'image/jpeg',
      isTemporary: true,
    },
  ];
}

function buildRecognition(text = 'Primeclav-625 LB'): OcrRecognitionResult {
  return {
    text,
    blocks: [],
    images: [
      {
        imageUri: 'file:///app/cache/ImagePicker/primeclav-front.jpg',
        label: 'Front Packaging',
        text,
        blocks: [],
        lineCount: 3,
        durationMs: 120,
      },
    ],
    photosProcessed: 3,
    totalBlocks: 3,
    totalLines: 12,
    durationMs: 240,
    engine: 'mlkit-on-device',
    script: 'Latin',
  };
}

function buildLocalParsed(overrides: Partial<LocalOcrParseResult> = {}): LocalOcrParseResult {
  return {
    originalText: 'Primeclav-625 LB',
    medicineName: {
      value: 'Primeclav-625 LB Ultra Extended Relief Film-Coated Tablets',
      sourceImageIndex: 0,
      matchedText: 'Primeclav-625 LB Ultra Extended Relief Film-Coated Tablets',
    },
    compositionText: {
      value:
        'Amoxycillin Trihydrate IP Eq. to Amoxycillin 500 mg + Potassium Clavulanate Diluted IP Eq. to Clavulanic Acid 125 mg + Lactic Acid Bacillus 60 million spores',
      sourceImageIndex: 1,
      matchedText: 'Composition: Amoxycillin 500mg + Clavulanic Acid 125mg + Lactic Acid Bacillus',
    },
    strength: {
      value: {
        displayText: '500 mg + 125 mg + 60 million spores',
        components: [
          { amount: 500, unit: 'MG', rawUnit: 'mg', formatted: '500 mg' },
          { amount: 125, unit: 'MG', rawUnit: 'mg', formatted: '125 mg' },
          {
            amount: 60,
            unit: 'OTHER',
            rawUnit: 'million spores',
            formatted: '60 million spores',
          },
        ],
      },
      sourceImageIndex: 1,
      matchedText: '500 mg + 125 mg + 60 million spores',
    },
    dosageForm: {
      value: { form: 'TABLET', rawText: 'Tablets' },
      sourceImageIndex: 0,
      matchedText: 'Tablets',
    },
    packSize: {
      value: {
        quantity: 10,
        unit: 'TABLET',
        rawUnit: 'Tablets',
        displayText: '10 x 1 x 10 Tablets',
        outerQuantity: 10,
        innerQuantity: 10,
        packHierarchy: '10 x 1 x 10 Tablets',
      },
      sourceImageIndex: 0,
      matchedText: '10 x 1 x 10 Tablets',
    },
    batchNumber: {
      value: 'B26071A',
      sourceImageIndex: 2,
      matchedText: 'B.No. B26071A',
    },
    manufacturingDate: {
      value: {
        year: 2026,
        month: 7,
        day: null,
        precision: 'MONTH_YEAR',
        normalized: '2026-07',
        rawText: '07/2026',
      },
      sourceImageIndex: 2,
      matchedText: 'MFG. 07/2026',
    },
    expiryDate: null,
    mrp: {
      value: {
        amount: 257,
        currency: 'INR',
        currencySymbol: '₹',
        priceBasis: 'PER_PACK',
        formatted: '₹ 257.00',
      },
      sourceImageIndex: 2,
      matchedText: 'M.R.P. ₹ 257.00 Per 10 Tablets',
    },
    manufacturer: {
      value: {
        name: 'A.P. Reference Pharmaceutical Manufacturing Laboratories Private Limited',
        role: 'MANUFACTURER',
        marketerName: 'PrimeCare Lifesciences Marketing & Distribution Corporation Pvt. Ltd.',
      },
      sourceImageIndex: 1,
      matchedText: 'Mfd. by: A.P. Reference Pharmaceutical Manufacturing Laboratories Private Limited',
    },
    status: 'PARTIAL',
    missingFields: ['expiryDate'],
    ambiguousFields: [],
    conflictingFields: [],
    validationErrors: [],
    photosAnalyzed: 3,
    parserEngine: 'local-deterministic-ts',
    ...overrides,
  };
}

function buildAiResponse(
  overrides: Partial<AssistedOcrApiResponse['extracted']> = {},
): AssistedOcrApiResponse {
  return {
    extractionMethod: 'AI_ASSISTED',
    provider: 'gemini',
    model: 'gemini-3.5-flash-lite',
    promptVersion: '1.0.0',
    photosProcessed: 3,
    durationMs: 410,
    attempts: 1,
    extracted: {
      medicineName: {
        value: 'Primeclav-625 LB Ultra Extended Relief Film-Coated Tablets',
        supportingText: 'Primeclav-625 LB Ultra Extended Relief Film-Coated Tablets',
        sourceImageIndex: 0,
        certainty: 'CLEAR',
        ambiguityNote: null,
      },
      compositionText: {
        value:
          'Amoxycillin Trihydrate IP Eq. to Amoxycillin 500 mg + Potassium Clavulanate Diluted IP Eq. to Clavulanic Acid 125 mg + Lactic Acid Bacillus 60 million spores',
        supportingText: 'Each film coated tablet contains...',
        sourceImageIndex: 1,
        certainty: 'CLEAR',
        ambiguityNote: null,
      },
      ingredients: [
        {
          rawText: 'Amoxycillin Trihydrate IP Eq. to Amoxycillin 500 mg',
          name: 'Amoxycillin',
          strengthText: '500 mg',
          amount: 500,
          unit: 'mg',
          isEquivalentExpression: true,
          sourceImageIndex: 1,
        },
        {
          rawText: 'Potassium Clavulanate Diluted IP Eq. to Clavulanic Acid 125 mg',
          name: 'Clavulanic Acid',
          strengthText: '125 mg',
          amount: 125,
          unit: 'mg',
          isEquivalentExpression: true,
          sourceImageIndex: 1,
        },
        {
          rawText: 'Lactic Acid Bacillus 60 million spores',
          name: 'Lactic Acid Bacillus',
          strengthText: '60 million spores',
          amount: 60,
          unit: 'million spores',
          isEquivalentExpression: false,
          sourceImageIndex: 1,
        },
      ],
      ingredientCount: 3,
      strength: {
        value: {
          displayText: '500 mg + 125 mg + 60 million spores',
          components: [
            {
              amount: 500,
              unit: 'MG',
              rawUnit: 'mg',
              perAmount: null,
              perUnit: null,
              rawPerUnit: null,
              formatted: '500 mg',
            },
            {
              amount: 125,
              unit: 'MG',
              rawUnit: 'mg',
              perAmount: null,
              perUnit: null,
              rawPerUnit: null,
              formatted: '125 mg',
            },
            {
              amount: 60,
              unit: 'OTHER',
              rawUnit: 'million spores',
              perAmount: null,
              perUnit: null,
              rawPerUnit: null,
              formatted: '60 million spores',
            },
          ],
        },
        supportingText: '500 mg + 125 mg + 60 million spores',
        sourceImageIndex: 1,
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
        value: 10,
        supportingText: '10 x 1 x 10 Tablets',
        sourceImageIndex: 0,
        certainty: 'CLEAR',
        ambiguityNote: null,
      },
      packUnit: {
        value: { unit: 'TABLET', rawUnit: 'Tablets' },
        supportingText: '10 x 1 x 10 Tablets',
        sourceImageIndex: 0,
        certainty: 'CLEAR',
        ambiguityNote: null,
      },
      batchNumber: {
        value: 'B26071A',
        supportingText: 'B.No. B26071A',
        sourceImageIndex: 2,
        certainty: 'CLEAR',
        ambiguityNote: null,
      },
      manufacturingDate: {
        value: {
          year: 2026,
          month: 7,
          day: null,
          precision: 'MONTH_YEAR',
          normalized: '2026-07',
          rawText: '07/2026',
        },
        supportingText: 'MFG. 07/2026',
        sourceImageIndex: 2,
        certainty: 'CLEAR',
        ambiguityNote: null,
      },
      expiryDate: {
        value: null,
        supportingText: null,
        sourceImageIndex: 2,
        certainty: 'UNREADABLE',
        ambiguityNote: 'Dot-matrix expiry overprint obscured by glare',
      },
      mrp: {
        value: {
          amount: 257,
          currency: 'INR',
          currencySymbol: '₹',
          priceBasis: 'PER_PACK',
          priceBasisText: 'Per 10 Tablets',
          formatted: '₹ 257.00',
        },
        supportingText: 'M.R.P. ₹ 257.00 Per 10 Tablets',
        sourceImageIndex: 2,
        certainty: 'CLEAR',
        ambiguityNote: null,
      },
      manufacturer: {
        value: 'A.P. Reference Pharmaceutical Manufacturing Laboratories Private Limited',
        supportingText: 'Mfd. by: A.P. Reference Pharmaceutical Manufacturing Laboratories Private Limited',
        sourceImageIndex: 1,
        certainty: 'CLEAR',
        ambiguityNote: null,
      },
      marketer: {
        value: 'PrimeCare Lifesciences Marketing & Distribution Corporation Pvt. Ltd.',
        supportingText: 'Marketed by: PrimeCare Lifesciences Marketing & Distribution Corporation Pvt. Ltd.',
        sourceImageIndex: 1,
        certainty: 'CLEAR',
        ambiguityNote: null,
      },
      ...overrides,
    },
    validationErrors: [],
    ambiguities: [],
    conflicts: [],
    missingFields: ['expiryDate'],
    fieldsExtractedCount: 11,
    status: 'PARTIAL',
    privacyNotice: 'Images processed in memory only.',
  };
}

function buildExecution(options?: {
  localOverrides?: Partial<LocalOcrParseResult>;
  aiOverrides?: Partial<AssistedOcrApiResponse['extracted']> | null;
  source?: AssistedOcrExecutionResult['source'];
  fallbackUsed?: boolean;
  fallbackMessage?: string | null;
  photos?: OcrImageInput[];
}): AssistedOcrExecutionResult {
  const localParsed = buildLocalParsed(options?.localOverrides);
  const aiResponse = options?.aiOverrides === null ? null : buildAiResponse(options?.aiOverrides);
  const reconciled = reconcileOcrResults(localParsed, aiResponse, {
    aiStatus: aiResponse ? 'AVAILABLE' : 'UNAVAILABLE',
    aiUnavailableReason: options?.fallbackUsed ? 'QUOTA_EXCEEDED' : null,
  });

  return {
    source: options?.source ?? (aiResponse ? 'AI_ASSISTED' : 'LOCAL_OCR_FALLBACK'),
    fallbackUsed: options?.fallbackUsed ?? false,
    fallbackReason: options?.fallbackUsed ? 'QUOTA_EXCEEDED' : null,
    fallbackMessage: options?.fallbackMessage ?? null,
    photos: options?.photos ?? buildPhotos(),
    recognition: buildRecognition(),
    localParsed,
    aiResponse,
    effectiveParsed: localParsed,
    reconciled,
    aiAttempts: aiResponse || options?.fallbackUsed ? 1 : 0,
  };
}

describe('Phase E: Dedicated OCR Review Interface & Medicine Form Integration', () => {
  beforeEach(async () => {
    jest.clearAllMocks();
    clearAllOcrReviewSessions();
    await storage.clearMedicineDraft();
    mockAuthState = {
      user: { id: 'admin-1', name: 'Dr. Anshu Admin', role: 'ADMIN' },
      isAdmin: true,
      isEmployee: false,
      isAuthenticated: true,
      isLoading: false,
    };
  });

  afterEach(async () => {
    await cleanup();
    jest.restoreAllMocks();
  });

  describe('1. Presentation & Formatting', () => {
    it('renders long medicine names, structured 3-ingredient composition with Eq. to & biological units, multi-tier packaging hierarchy, month/year dates, unreadable expiry, currency with price basis, and separate manufacturer/marketer', async () => {
      const execution = buildExecution();
      const { getByTestId, getByText, getAllByText } = await render(
        <OcrReviewScreen executionResult={execution} />,
      );

      // Prominent Medicine Name heading
      expect(getByTestId('review-medicine-name-heading').props.children).toBe(
        'Primeclav-625 LB Ultra Extended Relief Film-Coated Tablets',
      );

      // Structured ingredient table preserving Eq. to, biological units, and count
      expect(getByTestId('review-ingredients-table')).toBeTruthy();
      expect(getByText('Amoxycillin Trihydrate IP — Eq. to Amoxycillin')).toBeTruthy();
      expect(getByText('500 mg')).toBeTruthy();
      expect(getByText('Potassium Clavulanate Diluted IP — Eq. to Clavulanic Acid')).toBeTruthy();
      expect(getByText('125 mg')).toBeTruthy();
      expect(getByText('Lactic Acid Bacillus')).toBeTruthy();
      expect(getByText('60 million spores')).toBeTruthy();
      expect(getByTestId('review-ingredient-count').props.children.join('')).toBe('3 ingredients');

      // Multi-tier packaging hierarchy preserved distinctly from inner strip
      expect(getByTestId('review-packaging-hierarchy')).toBeTruthy();
      expect(getByTestId('review-packaging-hierarchy-value').props.children).toBe(
        '10 × 1 × 10 Tablets',
      );
      expect(getByText('Outer pack: 10 × inner units')).toBeTruthy();
      expect(getByText('Inner retail unit: 10 Tablets')).toBeTruthy();
      expect(getByText('MRP price basis: Per 10 Tablets')).toBeTruthy();

      // Month/year date formatted cleanly ("Jul 2026") without inventing a day
      expect(getByTestId('review-value-manufacturingDate').props.children).toBe('Jul 2026');

      // Unreadable expiry remains empty (not calculated from manufacturing date)
      expect(getByTestId('review-value-expiryDate').props.children).toBe(
        'Unreadable on packaging — enter manually',
      );

      // Currency formatting & price basis
      expect(getByTestId('review-value-mrp').props.children).toBe('₹257.00');
      expect(getByTestId('review-subtext-mrp').props.children).toBe('Price basis: Per 10 Tablets');

      // Long manufacturer & marketer strictly separated
      expect(getByTestId('review-value-manufacturer').props.children).toBe(
        'A.P. Reference Pharmaceutical Manufacturing Laboratories Private Limited',
      );
      expect(getByTestId('review-value-marketer').props.children).toBe(
        'PrimeCare Lifesciences Marketing & Distribution Corporation Pvt. Ltd.',
      );
      expect(getAllByText('Sources agree').length).toBeGreaterThanOrEqual(5);
    });

    it('falls back to readable compositionText without manufacturing fake ingredient rows when structured ingredients are unavailable', async () => {
      const execution = buildExecution({
        aiOverrides: null,
        source: 'LOCAL_OCR_FALLBACK',
        fallbackUsed: true,
        fallbackMessage: 'AI extraction quota was reached. Using local on-device OCR result.',
      });

      const { queryByTestId, getByTestId } = await render(
        <OcrReviewScreen executionResult={execution} />,
      );

      expect(getByTestId('review-fallback-banner')).toBeTruthy();
      expect(queryByTestId('review-ingredients-table')).toBeNull();
      expect(getByTestId('review-value-compositionText').props.children).toContain(
        'Amoxycillin Trihydrate IP',
      );
    });

    it('formats helper functions accurately for dates, currency, packaging hierarchy, and missing strengths', () => {
      expect(
        formatOcrDateDisplay({
          year: 2026,
          month: 7,
          day: null,
          precision: 'MONTH_YEAR',
          normalized: '2026-07',
          rawText: '07/2026',
        }),
      ).toBe('Jul 2026');
      expect(
        formatOcrDateDisplay({
          year: 2026,
          month: 7,
          day: 15,
          precision: 'FULL_DATE',
          normalized: '2026-07-15',
          rawText: '15/07/2026',
        }),
      ).toBe('15 Jul 2026');
      expect(formatOcrDateDisplay(null)).toBe('');

      expect(
        formatOcrMrpDisplay({
          amount: 257,
          currency: 'INR',
          currencySymbol: '₹',
          priceBasis: 'PER_PACK',
          formatted: 'Rs. 257',
        }),
      ).toBe('₹257.00');
      expect(
        formatOcrMrpDisplay({
          amount: 34.155,
          currency: 'INR',
          currencySymbol: 'Rs.',
          priceBasis: 'PER_PACK',
          formatted: 'Rs. 34.155',
        }),
      ).toBe('₹34.155');

      const missingStrengthRows = formatStructuredIngredients([
        {
          rawText: 'Zinc Sulphate IP',
          name: 'Zinc Sulphate',
          strengthText: null,
          amount: null,
          unit: null,
          isEquivalentExpression: false,
          sourceImageIndex: 0,
        },
      ]);
      expect(missingStrengthRows[0].hasMissingStrength).toBe(true);
      expect(missingStrengthRows[0].strengthLabel).toBe('');

      const exec = buildExecution();
      const hier = getPackagingHierarchyPresentation(exec.reconciled);
      expect(hier.hasMultiTierHierarchy).toBe(true);
      expect(hier.hierarchyDisplay).toBe('10 × 1 × 10 Tablets');
    });
  });

  describe('2. Reconciliation Status Display & Photo Preview', () => {
    it('displays human-readable labels for all 5 reconciliation statuses (AGREEMENT, LOCAL_ONLY, AI_ONLY, CONFLICT, NOT_EXTRACTED) and accessible evidence', async () => {
      const execution = buildExecution({
        localOverrides: {
          batchNumber: { value: 'LOC-999', sourceImageIndex: 2, matchedText: 'B.No LOC-999' }, // CONFLICT vs AI
          mrp: {
            value: {
              amount: 257,
              currency: 'INR',
              currencySymbol: '₹',
              priceBasis: 'PER_PACK',
              formatted: '₹257.00',
            },
            sourceImageIndex: 2,
            matchedText: 'MRP 257',
          }, // LOCAL_ONLY (AI null)
          expiryDate: null, // NOT_EXTRACTED
        },
        aiOverrides: {
          batchNumber: {
            value: 'AI-888',
            supportingText: 'Batch: AI-888',
            sourceImageIndex: 2,
            certainty: 'CLEAR',
            ambiguityNote: null,
          },
          mrp: {
            value: null,
            supportingText: null,
            sourceImageIndex: null,
            certainty: 'NOT_VISIBLE',
            ambiguityNote: null,
          },
          marketer: {
            value: 'AI Only Marketer Ltd.',
            supportingText: 'Mkt. by: AI Only Marketer Ltd.',
            sourceImageIndex: 1,
            certainty: 'CLEAR',
            ambiguityNote: null,
          },
          expiryDate: {
            value: null,
            supportingText: null,
            sourceImageIndex: null,
            certainty: 'NOT_VISIBLE',
            ambiguityNote: null,
          },
        },
      });
      // Remove local marketer so marketer is strictly AI_ONLY
      execution.localParsed.manufacturer!.value.marketerName = null;
      execution.reconciled = reconcileOcrResults(execution.localParsed, execution.aiResponse, {
        aiStatus: 'AVAILABLE',
      });

      const { getByTestId, getByText, getAllByText } = await render(
        <OcrReviewScreen executionResult={execution} />,
      );

      expect(getByTestId('status-badge-medicineName')).toBeTruthy();
      expect(getAllByText('Sources agree').length).toBeGreaterThanOrEqual(1);
      expect(getAllByText('Local OCR only').length).toBeGreaterThanOrEqual(1);
      expect(getAllByText('AI extracted — verify').length).toBeGreaterThanOrEqual(1);
      expect(getAllByText('Conflicting information').length).toBeGreaterThanOrEqual(1);
      expect(getAllByText('Not detected').length).toBeGreaterThanOrEqual(1);

      // Expand original evidence for batchNumber
      await act(async () => {
        fireEvent.press(getByTestId('btn-evidence-batchNumber'));
      });

      expect(getByTestId('evidence-panel-batchNumber')).toBeTruthy();
      expect(getByText(/B\.No LOC-999/)).toBeTruthy();
      expect(getByText(/Batch: AI-888/)).toBeTruthy();
    });

    it('supports thumbnail strip, enlarged multi-photo preview modal, prev/next navigation, return to review, and missing photograph state', async () => {
      const execution = buildExecution();
      const { getByTestId, queryByTestId, unmount } = await render(
        <OcrReviewScreen executionResult={execution} />,
      );

      await act(async () => {
        fireEvent.press(getByTestId('review-photo-thumb-0'));
      });

      expect(getByTestId('ocr-photo-preview-modal')).toBeTruthy();
      expect(getByTestId('photo-preview-counter').props.children.join('')).toBe('Photo 1 of 3');
      expect(getByTestId('photo-preview-label').props.children).toBe('Front Packaging');

      await act(async () => {
        fireEvent.press(getByTestId('btn-photo-next'));
      });
      expect(getByTestId('photo-preview-counter').props.children.join('')).toBe('Photo 2 of 3');
      expect(getByTestId('photo-preview-label').props.children).toBe('Back / Composition');

      await act(async () => {
        fireEvent.press(getByTestId('btn-photo-prev'));
      });
      expect(getByTestId('photo-preview-counter').props.children.join('')).toBe('Photo 1 of 3');

      await act(async () => {
        fireEvent.press(getByTestId('btn-close-photo-preview'));
      });
      expect(queryByTestId('ocr-photo-preview-modal')).toBeNull();

      // Missing photograph state
      await unmount();
      const noPhotoExec = buildExecution({ photos: [] });
      const { getByTestId: getByIdNoPhoto } = await render(
        <OcrReviewScreen executionResult={noPhotoExec} />,
      );
      expect(getByIdNoPhoto('review-photos-empty')).toBeTruthy();
    });
  });

  describe('3. Individual Field Editing, Validation & Conflict Preservation', () => {
    it('edits a single field without affecting unrelated fields, preserves original extracted evidence, supports manual entry of missing fields, and validates edited values', async () => {
      const execution = buildExecution();
      const { getByTestId, getAllByText } = await render(
        <OcrReviewScreen executionResult={execution} />,
      );

      // 1. Edit batch number individually
      await act(async () => {
        fireEvent.press(getByTestId('btn-edit-batchNumber'));
      });
      await act(async () => {
        fireEvent.changeText(getByTestId('edit-input-batchNumber'), 'B26071Z');
        fireEvent.press(getByTestId('btn-save-edit-batchNumber'));
      });

      expect(getByTestId('review-value-batchNumber').props.children).toBe('B26071Z');
      expect(getByTestId('edited-badge-batchNumber')).toBeTruthy();
      // Unrelated field untouched
      expect(getByTestId('review-value-mrp').props.children).toBe('₹257.00');

      // Original value still preserved in evidence panel (both Local OCR and Gemini AI)
      await act(async () => {
        fireEvent.press(getByTestId('btn-evidence-batchNumber'));
      });
      expect(getAllByText(/B26071A/).length).toBeGreaterThanOrEqual(2);

      // 2. Manual entry of missing/unreadable expiry date with validation check
      await act(async () => {
        fireEvent.press(getByTestId('btn-edit-expiryDate'));
      });
      // Invalid expiry earlier than manufacturing date (Jul 2026) -> rejected
      await act(async () => {
        fireEvent.changeText(getByTestId('edit-input-expiryDate'), '05/2026');
        fireEvent.press(getByTestId('btn-save-edit-expiryDate'));
      });
      expect(getByTestId('edit-error-expiryDate').props.children).toMatch(
        /after manufacturing date/i,
      );

      // Valid month/year expiry -> accepted and formatted cleanly
      await act(async () => {
        fireEvent.changeText(getByTestId('edit-input-expiryDate'), '07/2028');
        fireEvent.press(getByTestId('btn-save-edit-expiryDate'));
      });
      expect(getByTestId('review-value-expiryDate').props.children).toBe('Jul 2028');

      // 3. Rejects PTR / non-MRP commercial input in MRP editor
      expect(validateAndParseFieldEdit('mrp', 'PTR 180.00').valid).toBe(false);
      expect(validateAndParseFieldEdit('packQuantity', '-5').valid).toBe(false);
      expect(validateAndParseFieldEdit('expiryDate', '2026-02-31').valid).toBe(false);
    });

    it('blocks Confirm & Continue while a critical conflict is unresolved, preserves conflict metadata after resolution, and requires explicit AI_ONLY verification without auto-verifying on open', async () => {
      const execution = buildExecution({
        localOverrides: {
          batchNumber: { value: 'BATCH-LOCAL', sourceImageIndex: 2, matchedText: 'B.No BATCH-LOCAL' },
        },
        aiOverrides: {
          batchNumber: {
            value: 'BATCH-AI',
            supportingText: 'B.No BATCH-AI',
            sourceImageIndex: 2,
            certainty: 'CLEAR',
            ambiguityNote: null,
          },
          marketer: {
            value: 'Verified Only Marketer Ltd.',
            supportingText: 'Mkt. by Verified Only Marketer Ltd.',
            sourceImageIndex: 1,
            certainty: 'CLEAR',
            ambiguityNote: null,
          },
        },
      });
      execution.localParsed.manufacturer!.value.marketerName = null;
      execution.reconciled = reconcileOcrResults(execution.localParsed, execution.aiResponse, {
        aiStatus: 'AVAILABLE',
      });

      const onConfirm = jest.fn();
      const { getByTestId, getByText } = await render(
        <OcrReviewScreen executionResult={execution} onConfirm={onConfirm} />,
      );

      // Opening screen starts in Conflict requires resolution; Confirm & Continue is disabled
      expect(getByText('Conflict requires resolution')).toBeTruthy();
      expect(getByTestId('confirm-block-reason')).toBeTruthy();
      expect(getByTestId('btn-confirm-continue').props.accessibilityState?.disabled).toBe(true);

      await act(async () => {
        fireEvent.press(getByTestId('btn-confirm-continue'));
      });
      expect(onConfirm).not.toHaveBeenCalled();

      // Resolve critical conflict via Local OCR — original conflict panel & metadata remain preserved!
      await act(async () => {
        fireEvent.press(getByTestId('btn-resolve-local-batchNumber'));
      });
      expect(getByTestId('review-value-batchNumber').props.children).toBe('BATCH-LOCAL');
      expect(getByText('Conflict resolved (original sources preserved)')).toBeTruthy();

      // Still blocked until AI_ONLY marketer is explicitly verified (editing/resolving 1 field NEVER verifies other fields!)
      expect(getByText('Needs verification')).toBeTruthy();
      expect(getByTestId('btn-confirm-continue').props.accessibilityState?.disabled).toBe(true);

      await act(async () => {
        fireEvent.press(getByTestId('btn-verify-marketer'));
      });

      // AUD-022: Unreadable expiryDate also requires explicit pharmacist verification before confirming
      expect(getByText('Needs verification')).toBeTruthy();
      expect(getByTestId('btn-confirm-continue').props.accessibilityState?.disabled).toBe(true);

      await act(async () => {
        fireEvent.press(getByTestId('btn-verify-expiryDate'));
      });

      // Now Ready for confirmation
      expect(getByText('Ready for confirmation')).toBeTruthy();
      expect(getByTestId('btn-confirm-continue').props.accessibilityState?.disabled).toBe(false);

      await act(async () => {
        fireEvent.press(getByTestId('btn-confirm-continue'));
      });

      expect(onConfirm).toHaveBeenCalledTimes(1);
      const confirmed = onConfirm.mock.calls[0][0] as ConfirmedOcrReviewResult;
      expect(confirmed.clinicallyVerified).toBe(false);
      expect(confirmed.reviewStatus).toBe('REVIEW_COMPLETED');
      expect(confirmed.fields.batchNumber.value).toBe('BATCH-LOCAL');
      expect(confirmed.fields.batchNumber.originalStatus).toBe('CONFLICT');
      expect(confirmed.fields.batchNumber.ai.value).toBe('BATCH-AI');
      expect(confirmed.resolvedConflictFields).toContain('batchNumber');
    });
  });

  describe('4. Navigation, MedicineForm Field Mapping, Edit Preservation & Catalogue Matching', () => {
    it('transfers confirmed & edited review values into MedicineForm without auto-saving, preserves edits on back navigation, and keeps manual entry intact', async () => {
      jest.spyOn(apiClient, 'get').mockImplementation((path: string) => {
        if (path === '/manufacturers') {
          return Promise.resolve({
            manufacturers: [
              {
                id: 'mfg-prime',
                name: 'A.P. Reference Pharmaceutical Manufacturing Laboratories Private Limited',
                active: true,
              },
            ],
          });
        }
        if (path === '/salts') {
          return Promise.resolve({
            salts: [
              { id: 'salt-amox', name: 'Amoxycillin', active: true },
              { id: 'salt-clav', name: 'Clavulanic Acid', active: true },
              { id: 'salt-lab', name: 'Lactic Acid Bacillus', active: true },
            ],
          });
        }
        if (path === '/mrs') return Promise.resolve({ mrs: [] });
        return Promise.resolve({});
      });
      const postSpy = jest.spyOn(apiClient, 'post').mockResolvedValue({
        medicine: { id: 'med-saved-1', name: 'Primeclav-625 LB Reviewed' },
      });

      const execution = buildExecution();
      const sessionId = createOcrReviewSession(execution);

      // Step 1: Pharmacist edits Medicine Name and taps Back — edits must be persisted in session
      const { getByTestId, unmount } = await render(
        <OcrReviewScreen sessionId={sessionId} />,
      );

      await act(async () => {
        fireEvent.press(getByTestId('btn-edit-medicineName'));
      });
      await act(async () => {
        fireEvent.changeText(getByTestId('edit-input-medicineName'), 'Primeclav-625 LB Reviewed');
        fireEvent.press(getByTestId('btn-save-edit-medicineName'));
      });
      // Pharmacist also enters the missing expiry date manually during review
      await act(async () => {
        fireEvent.press(getByTestId('btn-edit-expiryDate'));
      });
      await act(async () => {
        fireEvent.changeText(getByTestId('edit-input-expiryDate'), '06/2028');
        fireEvent.press(getByTestId('btn-save-edit-expiryDate'));
      });
      await act(async () => {
        fireEvent.press(getByTestId('btn-review-back'));
      });
      expect(mockGoBack).toHaveBeenCalledTimes(1);
      await unmount();

      // Step 2: Re-open review screen — previous edit is still intact!
      const reviewView = await render(<OcrReviewScreen sessionId={sessionId} />);
      expect(reviewView.getByTestId('review-medicine-name-heading').props.children).toBe(
        'Primeclav-625 LB Reviewed',
      );

      // Step 3: Tap Confirm & Continue -> navigates to AddMedicine with ZERO DB writes
      await act(async () => {
        fireEvent.press(reviewView.getByTestId('btn-confirm-continue'));
      });

      expect(postSpy).not.toHaveBeenCalled();
      expect(mockNavigate).toHaveBeenCalledWith('AddMedicine', {
        ocrReviewSessionId: sessionId,
      });
      expect(getOcrReviewSession(sessionId)?.confirmedResult?.clinicallyVerified).toBe(false);
      await reviewView.unmount();

      // Step 4: Render AddMedicineScreen receiving ocrReviewSessionId
      const formView = await render(
        <AddMedicineScreen
          route={{
            key: 'AddMedicine-test',
            name: 'AddMedicine',
            params: { ocrReviewSessionId: sessionId },
          }}
        />,
      );

      await waitFor(() => {
        expect(formView.getByTestId('input-medicine-name').props.value).toBe(
          'Primeclav-625 LB Reviewed',
        );
      });

      expect(formView.getByTestId('input-batch-number').props.value).toBe('B26071A');
      expect(formView.getByTestId('input-mrp').props.value).toBe('257');
      expect(formView.getByTestId('input-strips-per-pack').props.value).toBe('1');
      expect(formView.getByTestId('input-units-per-strip').props.value).toBe('10');
      expect(formView.getByTestId('salt-row-0')).toBeTruthy();
      expect(formView.getByTestId('salt-row-1')).toBeTruthy();
      expect(formView.getByTestId('salt-row-2')).toBeTruthy();
      expect(formView.getByTestId('btn-return-to-ocr-review')).toBeTruthy();

      // Still ZERO database writes until explicit pharmacist Save
      expect(postSpy).not.toHaveBeenCalled();

      // Return to Review button navigates back with same sessionId
      await act(async () => {
        fireEvent.press(formView.getByTestId('btn-return-to-ocr-review'));
      });
      expect(mockNavigate).toHaveBeenCalledWith('OcrReview', { sessionId });

      // Explicit Save submits via existing MedicineForm workflow
      await act(async () => {
        fireEvent.press(formView.getByTestId('submit-add-medicine-button'));
      });
      await waitFor(() => {
        expect(postSpy).toHaveBeenCalledWith(
          '/medicines',
          expect.objectContaining({
            name: 'Primeclav-625 LB Reviewed',
          }),
        );
      });
    });

    it('integrates Phase 3.1 catalogue matching cleanly with LASA warnings, excludes conflicted fields, and never auto-selects candidates', async () => {
      const execution = buildExecution({
        localOverrides: {
          batchNumber: { value: 'LOC-1', sourceImageIndex: 2, matchedText: 'LOC-1' },
        },
        aiOverrides: {
          batchNumber: {
            value: 'AI-2',
            supportingText: 'AI-2',
            sourceImageIndex: 2,
            certainty: 'CLEAR',
            ambiguityNote: null,
          },
        },
      });

      const mockMatchResult: CatalogueMatchResult = {
        outcome: 'STRONG_CANDIDATE',
        candidates: [
          {
            medicineId: 'med-cat-1',
            name: 'Primeclav-625 LB',
            form: 'TABLET',
            packQuantity: 10,
            packUnit: 'TABLET',
            prescriptionRequired: true,
            composition: {
              id: 'comp-1',
              displayText: 'Amoxycillin 500mg + Clavulanic Acid 125mg + Lactic Acid Bacillus',
              salts: [
                { saltId: 's1', saltName: 'Amoxycillin', amount: 500, unit: 'MG' },
                { saltId: 's2', saltName: 'Clavulanic Acid', amount: 125, unit: 'MG' },
              ],
            },
            manufacturer: { id: 'm1', name: 'Prime Pharma' },
            classification: 'STRONG_CANDIDATE',
            rankScore: 0.92,
            evidence: {
              medicineName: {
                status: 'EXACT',
                extractedName: 'Primeclav-625 LB',
                catalogueName: 'Primeclav-625 LB',
                trigramSimilarity: 1,
                tokenOverlap: 1,
                editSimilarity: 1,
                releaseProfileMismatch: false,
                notes: [],
              },
              composition: {
                status: 'EXACT',
                extractedText: 'Amoxycillin 500mg + Clavulanic Acid 125mg',
                catalogueDisplayText: 'Amoxycillin 500mg + Clavulanic Acid 125mg',
                matchedSalts: [],
                unmatchedExtractedSalts: [],
                unmatchedCatalogueSalts: [],
                combinationMismatch: false,
                notes: [],
              },
              strength: {
                status: 'EXACT',
                extractedDisplayText: '500 mg + 125 mg',
                catalogueStrengths: ['500 mg', '125 mg'],
                notes: [],
              },
              dosageForm: {
                status: 'EXACT',
                extractedForm: 'TABLET',
                catalogueForm: 'TABLET',
                notes: [],
              },
              manufacturer: {
                status: 'EXACT',
                extractedName: 'Prime Pharma',
                extractedRole: 'MANUFACTURER',
                catalogueName: 'Prime Pharma',
                notes: [],
              },
              packSize: {
                status: 'EXACT',
                extractedDisplayText: '10 Tablets',
                catalogueQuantity: 10,
                catalogueUnit: 'TABLET',
                notes: [],
              },
            },
            criticalMismatches: [],
            lasaWarnings: ['Verify Primeclav-625 LB vs Primeclav-625 (without Lactic Acid Bacillus)'],
          },
        ],
        ambiguityReasons: [],
        missingEvidenceFields: [],
        totalCandidatesEvaluated: 1,
        scoringDisclaimer: 'Pharmacist review required.',
      };

      const postSpy = jest.spyOn(apiClient, 'post').mockResolvedValueOnce(mockMatchResult);

      const { getByTestId, getByText } = await render(
        <OcrReviewScreen executionResult={execution} />,
      );

      await act(async () => {
        fireEvent.press(getByTestId('btn-check-catalogue'));
      });

      await waitFor(() => {
        expect(getByTestId('catalogue-match-results')).toBeTruthy();
      });

      expect(postSpy).toHaveBeenCalledTimes(1);
      expect(postSpy).toHaveBeenCalledWith(
        '/ocr/match-catalogue',
        expect.objectContaining({
          medicineName: 'Primeclav-625 LB Ultra Extended Relief Film-Coated Tablets',
        }),
        expect.objectContaining({ signal: expect.anything() }),
      );

      // LASA warning displayed clearly
      expect(getByTestId('lasa-warning-0')).toBeTruthy();
      expect(getByText(/LASA Safety Warning: Verify Primeclav-625 LB/i)).toBeTruthy();

      // Candidate is NOT auto-selected
      expect(getByText('Select Candidate')).toBeTruthy();

      // Pharmacist explicitly selects and can deselect
      await act(async () => {
        fireEvent.press(getByTestId('btn-select-candidate-0'));
      });
      expect(getByText('Selected — Tap to Clear')).toBeTruthy();
    });
  });

  describe('5. Safety & Role-Based Authorization (ADMIN vs EMPLOYEE)', () => {
    it('hides admin-only commercial MRP information and restricts Confirm & Continue for EMPLOYEE accounts', async () => {
      mockAuthState = {
        user: { id: 'emp-1', name: 'Staff Employee', role: 'EMPLOYEE' },
        isAdmin: false,
        isEmployee: true,
        isAuthenticated: true,
        isLoading: false,
      };

      const execution = buildExecution();
      const { queryByTestId, getByTestId, queryByText } = await render(
        <OcrReviewScreen executionResult={execution} />,
      );

      // MRP field & price value must NEVER be exposed to EMPLOYEE
      expect(queryByTestId('review-field-mrp')).toBeNull();
      expect(queryByText('₹257.00')).toBeNull();
      expect(getByTestId('employee-commercial-restricted-notice')).toBeTruthy();

      // Medicine creation confirmation button restricted to ADMIN
      expect(queryByTestId('btn-confirm-continue')).toBeNull();
      expect(getByTestId('employee-confirm-restricted')).toBeTruthy();
    });
  });
});
