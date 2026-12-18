import React from 'react';
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react-native';
import { AddMedicineScreen } from '../src/screens/medicines/AddMedicineScreen';
import { OcrReviewScreen } from '../src/screens/medicines/OcrReviewScreen';
import { storage } from '../src/lib/storage';
import { apiClient } from '../src/services/api-client';
import {
  mergeAiWithLocalParseResult,
  validateAssistedOcrApiResponse,
} from '../src/services/ocrAssistedClient';
import {
  reconcileOcrResults,
  reconciledResultToSafeParseResult,
} from '../src/services/ocrReconciler';
import {
  buildConfirmedOcrReviewResult,
  computeOcrReviewSummary,
  createInitialOcrReviewDraft,
  isDateFieldRejectedDueToUncertainty,
  mapConfirmedReviewToMedicineFormValues,
} from '../src/services/ocrReviewHelper';
import {
  clearAllOcrReviewSessions,
  createOcrReviewSession,
} from '../src/services/ocrReviewSessionStore';
import type {
  AssistedOcrApiResponse,
  AssistedOcrExecutionResult,
  CatalogueMatchCandidate,
  LocalOcrParseResult,
  OcrExtractedDate,
  OcrRecognitionResult,
} from '../src/types/ocr';

// Load ACTUAL archived Phase G.1 Gemini v1.1 response (containing UNCERTAIN 03/2024 mfg & 02/2026 exp)
// eslint-disable-next-line @typescript-eslint/no-require-imports
const pkg001V11Archive = require('../../docs/ocr-test-results/gemini-responses/PKG-001-v1.1.json') as {
  groupId: string;
  promptVersion: string;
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
    user: { id: 'admin-g2', name: 'Admin Pharmacist', role: 'ADMIN' },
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

function buildLocalParsed(overrides?: Partial<LocalOcrParseResult>): LocalOcrParseResult {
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
    ...overrides,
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

function cloneArchivedV11(): AssistedOcrApiResponse {
  return JSON.parse(JSON.stringify(pkg001V11Archive.responseBody)) as AssistedOcrApiResponse;
}

function buildBackendGatedV11Response(): AssistedOcrApiResponse {
  const gated = cloneArchivedV11();
  gated.extracted.manufacturingDate = {
    value: null,
    supportingText: '03/2024',
    sourceImageIndex: 2,
    certainty: 'UNCERTAIN',
    ambiguityNote:
      'Dot-matrix overprint is low contrast. (Rejected as usable date because certainty was UNCERTAIN.)',
  };
  gated.extracted.expiryDate = {
    value: null,
    supportingText: '02/2026',
    sourceImageIndex: 2,
    certainty: 'UNCERTAIN',
    ambiguityNote:
      'Dot-matrix overprint is low contrast. (Rejected as usable date because certainty was UNCERTAIN.)',
  };
  gated.validationErrors = [
    {
      field: 'manufacturingDate',
      code: 'MANUFACTURING_DATE_REJECTED_UNCERTAIN',
      message:
        'Rejected manufacturingDate value because certainty was UNCERTAIN (only CLEAR dates may become usable medicine dates).',
      sourceImageIndex: 2,
      supportingText: '03/2024',
    },
    {
      field: 'expiryDate',
      code: 'EXPIRY_DATE_REJECTED_UNCERTAIN',
      message:
        'Rejected expiryDate value because certainty was UNCERTAIN (only CLEAR dates may become usable medicine dates).',
      sourceImageIndex: 2,
      supportingText: '02/2026',
    },
  ];
  gated.missingFields = ['manufacturingDate', 'expiryDate'];
  gated.fieldsExtractedCount = 10;
  return gated;
}

function buildExecution(
  localParsed: LocalOcrParseResult,
  aiResponse: AssistedOcrApiResponse | null,
): AssistedOcrExecutionResult {
  const reconciled = reconcileOcrResults(localParsed, aiResponse, {
    aiStatus: aiResponse ? 'AVAILABLE' : 'SKIPPED',
    aiUnavailableReason: null,
  });
  return {
    source: aiResponse ? 'AI_ASSISTED' : 'ON_DEVICE_OCR',
    fallbackUsed: false,
    fallbackReason: null,
    fallbackMessage: null,
    photos: [
      { uri: 'file:///front.jpg', label: 'Front Packaging', mimeType: 'image/jpeg' },
      { uri: 'file:///back.jpg', label: 'Back / Composition', mimeType: 'image/jpeg' },
      { uri: 'file:///side.jpg', label: 'Side Flap', mimeType: 'image/jpeg' },
    ],
    recognition: buildEmptyRecognition(),
    localParsed,
    aiResponse,
    effectiveParsed: reconciledResultToSafeParseResult(reconciled),
    reconciled,
    aiAttempts: aiResponse ? 1 : 0,
  };
}

describe('Phase G.2: Deterministic Date Safety Gate (Mobile Defence-in-Depth, Reconciliation, Review & Saving)', () => {
  beforeEach(() => {
    jest.restoreAllMocks();
    mockNavigate.mockReset();
    mockGoBack.mockReset();
    clearAllOcrReviewSessions();
  });

  afterEach(async () => {
    await cleanup();
  });

  /* ------------------------------------------------------------------------ */
  /* Reconciliation & Client Defence-in-Depth (Cases 13–17)                   */
  /* ------------------------------------------------------------------------ */

  it('13. retains valid local date candidate when AI date is UNCERTAIN (never overwritten by AI)', () => {
    const localMfg: OcrExtractedDate = {
      year: 2026,
      month: 7,
      day: null,
      precision: 'MONTH_YEAR',
      normalized: '2026-07',
      rawText: '07/2026',
    };
    const local = buildLocalParsed({
      manufacturingDate: {
        value: localMfg,
        sourceImageIndex: 2,
        matchedText: 'MFG 07/2026',
        confidence: null,
      },
      status: 'PARTIAL',
    });

    // Pass UN-GATED Phase G.1 archived payload with UNCERTAIN 03/2024 directly into reconciler & merge helper
    const unGatedAi = cloneArchivedV11();
    const reconciled = reconcileOcrResults(local, unGatedAi);

    expect(reconciled.fields.manufacturingDate.status).toBe('LOCAL_ONLY');
    expect(reconciled.fields.manufacturingDate.value).toEqual(localMfg);
    expect(reconciled.fields.manufacturingDate.ai.value).toBeNull();
    expect(reconciled.fields.manufacturingDate.ai.certainty).toBe('UNCERTAIN');
    expect(reconciled.fields.manufacturingDate.requiresVerification).toBe(true);
    expect(reconciled.conflicts.some((c) => c.field === 'manufacturingDate')).toBe(false);

    // mergeAiWithLocalParseResult must ALSO preserve local manufacturingDate
    const merged = mergeAiWithLocalParseResult(local, unGatedAi);
    expect(merged.manufacturingDate?.value).toEqual(localMfg);
  });

  it('14. keeps reconciled value null when local date is missing and AI date is UNCERTAIN (including archived PKG-001-v1.1)', () => {
    const emptyLocal = buildLocalParsed();
    const unGatedAi = cloneArchivedV11();

    // Mobile API contract validator itself enforces date safety gate
    const clientSanitized = validateAssistedOcrApiResponse(unGatedAi);
    expect(clientSanitized).not.toBeNull();
    expect(clientSanitized!.extracted.manufacturingDate.value).toBeNull();
    expect(clientSanitized!.extracted.expiryDate.value).toBeNull();
    expect(clientSanitized!.validationErrors.map((e) => e.code)).toEqual(
      expect.arrayContaining([
        'MANUFACTURING_DATE_REJECTED_UNCERTAIN',
        'EXPIRY_DATE_REJECTED_UNCERTAIN',
      ]),
    );

    // Reconciler directly given un-gated AI payload also forces both dates to null
    const reconciled = reconcileOcrResults(emptyLocal, unGatedAi);
    expect(reconciled.fields.manufacturingDate.status).toBe('NOT_EXTRACTED');
    expect(reconciled.fields.manufacturingDate.value).toBeNull();
    expect(reconciled.fields.expiryDate.status).toBe('NOT_EXTRACTED');
    expect(reconciled.fields.expiryDate.value).toBeNull();

    // Safe parse result projection keeps both null
    const safeParsed = reconciledResultToSafeParseResult(reconciled);
    expect(safeParsed.manufacturingDate).toBeNull();
    expect(safeParsed.expiryDate).toBeNull();
  });

  it('15. produces no false AGREEMENT when local date is valid and AI date was rejected by backend', () => {
    const localExp: OcrExtractedDate = {
      year: 2026,
      month: 2,
      day: null,
      precision: 'MONTH_YEAR',
      normalized: '2026-02',
      rawText: '02/2026',
    };
    const local = buildLocalParsed({
      expiryDate: {
        value: localExp,
        sourceImageIndex: 2,
        matchedText: 'EXP 02/2026',
        confidence: null,
      },
      status: 'PARTIAL',
    });

    // Backend already rejected AI's 02/2026 (even though supportingText matches local!)
    const backendGated = buildBackendGatedV11Response();
    const reconciled = reconcileOcrResults(local, backendGated);

    expect(reconciled.fields.expiryDate.status).toBe('LOCAL_ONLY');
    expect(reconciled.fields.expiryDate.status).not.toBe('AGREEMENT');
    expect(reconciled.fields.expiryDate.value).toEqual(localExp);
    expect(reconciled.fields.expiryDate.ai.value).toBeNull();
    expect(reconciled.fields.expiryDate.requiresVerification).toBe(true);
  });

  it('16. ensures a rejected AI date cannot overwrite a pharmacist-edited date', () => {
    const execution = buildExecution(buildLocalParsed(), cloneArchivedV11());
    const pharmacistMfg: OcrExtractedDate = {
      year: 2026,
      month: 7,
      day: null,
      precision: 'MONTH_YEAR',
      normalized: '2026-07',
      rawText: '07/2026',
    };
    const pharmacistExp: OcrExtractedDate = {
      year: 2028,
      month: 6,
      day: null,
      precision: 'MONTH_YEAR',
      normalized: '2028-06',
      rawText: '06/2028',
    };

    const draft = createInitialOcrReviewDraft();
    draft.hasInteracted = true;
    draft.edits.manufacturingDate = {
      value: pharmacistMfg,
      displayText: 'Jul 2026',
      resolution: 'MANUALLY_EDITED',
      editedAt: new Date().toISOString(),
    };
    draft.edits.expiryDate = {
      value: pharmacistExp,
      displayText: 'Jun 2028',
      resolution: 'MANUALLY_EDITED',
      editedAt: new Date().toISOString(),
    };
    // Mark remaining AI_ONLY fields verified
    for (const f of [
      'medicineName',
      'compositionText',
      'strength',
      'dosageForm',
      'packQuantity',
      'packUnit',
      'batchNumber',
      'mrp',
      'manufacturer',
      'marketer',
    ] as const) {
      draft.verifiedFields[f] = true;
    }

    const confirmed = buildConfirmedOcrReviewResult('sess-16', execution, draft);
    expect(confirmed.fields.manufacturingDate.value).toEqual(pharmacistMfg);
    expect(confirmed.fields.manufacturingDate.isManuallyEdited).toBe(true);
    expect(confirmed.fields.expiryDate.value).toEqual(pharmacistExp);
    expect(confirmed.fields.expiryDate.isManuallyEdited).toBe(true);

    const formValues = mapConfirmedReviewToMedicineFormValues(confirmed, {
      existingSalts: [],
      existingManufacturers: [],
      isAdmin: true,
    });
    expect(formValues.manufacturingDate).toBe('2026-07-01');
    expect(formValues.expiryDate).toBe('2028-06-30');
  });

  it('17. preserves provenance and rejection status on rejected dates and distinguishes from genuinely missing/unreadable dates', () => {
    const gated = buildBackendGatedV11Response();
    // Make expiry genuinely NOT_VISIBLE (not rejected) while keeping manufacturingDate rejected UNCERTAIN
    gated.extracted.expiryDate = {
      value: null,
      supportingText: null,
      sourceImageIndex: null,
      certainty: 'NOT_VISIBLE',
      ambiguityNote: null,
    };
    gated.validationErrors = gated.validationErrors.filter((e) => e.field === 'manufacturingDate');

    const reconciled = reconcileOcrResults(buildLocalParsed(), gated);

    expect(isDateFieldRejectedDueToUncertainty(reconciled, 'manufacturingDate')).toBe(true);
    expect(reconciled.fields.manufacturingDate.ai.certainty).toBe('UNCERTAIN');
    expect(reconciled.fields.manufacturingDate.ai.supportingText).toBe('03/2024');
    expect(reconciled.fields.manufacturingDate.ai.sourceImageIndex).toBe(2);
    expect(reconciled.fields.manufacturingDate.ambiguityReason).toMatch(/Rejected as usable date/i);
    expect(reconciled.validationWarnings).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          field: 'manufacturingDate',
          code: 'MANUFACTURING_DATE_REJECTED_UNCERTAIN',
        }),
      ]),
    );

    // Genuinely NOT_VISIBLE expiry is NOT flagged as rejected due to uncertainty
    expect(isDateFieldRejectedDueToUncertainty(reconciled, 'expiryDate')).toBe(false);
  });

  /* ------------------------------------------------------------------------ */
  /* Review Screen & Saving (Cases 18–25)                                     */
  /* ------------------------------------------------------------------------ */

  it('18, 19 & 21. does not prefill rejected manufacturing or expiry dates in review screen or inline editor, distinguishes all 3 date states, preserves evidence, and blocks Confirm & Continue until verified', async () => {
    // Setup a scenario with:
    // - manufacturingDate: rejected due to uncertainty
    // - expiryDate: rejected due to uncertainty
    const execution = buildExecution(buildLocalParsed(), buildBackendGatedV11Response());
    const sessionId = createOcrReviewSession(execution);

    const view = await render(<OcrReviewScreen sessionId={sessionId} />);

    // Both rejected dates show explicit rejection message — NEVER 'Mar 2024' or 'Feb 2026'
    expect(view.getByTestId('review-value-manufacturingDate').props.children).toBe(
      'Date rejected due to uncertainty — enter manually',
    );
    expect(view.getByTestId('review-value-expiryDate').props.children).toBe(
      'Date rejected due to uncertainty — enter manually',
    );
    expect(view.queryByText('Mar 2024')).toBeNull();
    expect(view.queryByText('Feb 2026')).toBeNull();
    expect(view.getByTestId('status-badge-manufacturingDate').props.children).toBeTruthy();

    // Opening inline editor for manufacturingDate & expiryDate MUST start empty ('')
    await act(async () => {
      fireEvent.press(view.getByTestId('btn-edit-manufacturingDate'));
    });
    expect(view.getByTestId('edit-input-manufacturingDate').props.value).toBe('');
    await act(async () => {
      fireEvent.press(view.getByTestId('btn-cancel-edit-manufacturingDate'));
    });

    await act(async () => {
      fireEvent.press(view.getByTestId('btn-edit-expiryDate'));
    });
    expect(view.getByTestId('edit-input-expiryDate').props.value).toBe('');
    await act(async () => {
      fireEvent.press(view.getByTestId('btn-cancel-edit-expiryDate'));
    });

    // Original evidence remains inspectable via View evidence
    await act(async () => {
      fireEvent.press(view.getByTestId('btn-evidence-expiryDate'));
    });
    expect(view.getByTestId('evidence-panel-expiryDate')).toBeTruthy();
    expect(view.getByText(/Rejected due to uncertainty \(not used\)/i)).toBeTruthy();
    expect(view.getByText(/02\/2026/)).toBeTruthy();

    // Verify all 10 non-date AI_ONLY fields, leaving the 2 rejected dates unverified
    for (const f of [
      'medicineName',
      'compositionText',
      'strength',
      'dosageForm',
      'packQuantity',
      'packUnit',
      'batchNumber',
      'mrp',
      'manufacturer',
      'marketer',
    ] as const) {
      await act(async () => {
        fireEvent.press(view.getByTestId(`btn-verify-${f}`));
      });
    }

    // Confirm & Continue MUST STILL BE BLOCKED because rejected dates have not been entered or verified!
    expect(view.getByTestId('btn-confirm-continue').props.accessibilityState?.disabled).toBe(true);
    expect(view.getByTestId('confirm-block-reason')).toBeTruthy();

    // Direct helper confirmation MUST also throw when rejected dates are unverified
    const unverifiedDraft = createInitialOcrReviewDraft();
    for (const f of [
      'medicineName',
      'compositionText',
      'strength',
      'dosageForm',
      'packQuantity',
      'packUnit',
      'batchNumber',
      'mrp',
      'manufacturer',
      'marketer',
    ] as const) {
      unverifiedDraft.verifiedFields[f] = true;
    }
    const summary = computeOcrReviewSummary(execution.reconciled, unverifiedDraft);
    expect(summary.canConfirm).toBe(false);
    expect(summary.unverifiedRejectedDateFields).toEqual(['manufacturingDate', 'expiryDate']);
    expect(() => buildConfirmedOcrReviewResult(sessionId, execution, unverifiedDraft)).toThrow(
      /rejected date/i,
    );

    await view.unmount();

    // Also verify visual distinction across the 3 states:
    // (1) No date extracted (`NOT_VISIBLE` null) vs (2) Rejected due to uncertainty vs (3) Valid AI date requiring verification
    const threeStateAi = buildBackendGatedV11Response();
    threeStateAi.extracted.manufacturingDate = {
      value: {
        year: 2026,
        month: 7,
        day: null,
        precision: 'MONTH_YEAR',
        normalized: '2026-07',
        rawText: '07/2026',
      },
      supportingText: 'MFG 07/2026',
      sourceImageIndex: 2,
      certainty: 'CLEAR',
      ambiguityNote: null,
    };
    threeStateAi.validationErrors = threeStateAi.validationErrors.filter(
      (e) => e.field === 'expiryDate',
    );
    const viewThreeStates = await render(
      <OcrReviewScreen executionResult={buildExecution(buildLocalParsed(), threeStateAi)} />,
    );
    expect(viewThreeStates.getByTestId('review-value-manufacturingDate').props.children).toBe(
      'Jul 2026',
    );
    expect(viewThreeStates.getByTestId('review-value-expiryDate').props.children).toBe(
      'Date rejected due to uncertainty — enter manually',
    );
    await viewThreeStates.unmount();

    const notDetectedAi = buildBackendGatedV11Response();
    notDetectedAi.extracted.manufacturingDate = {
      value: null,
      supportingText: null,
      sourceImageIndex: null,
      certainty: 'NOT_VISIBLE',
      ambiguityNote: null,
    };
    notDetectedAi.extracted.expiryDate = {
      value: null,
      supportingText: null,
      sourceImageIndex: null,
      certainty: 'NOT_VISIBLE',
      ambiguityNote: null,
    };
    notDetectedAi.validationErrors = [];
    const viewNotDetected = await render(
      <OcrReviewScreen executionResult={buildExecution(buildLocalParsed(), notDetectedAi)} />,
    );
    expect(viewNotDetected.getByTestId('review-value-expiryDate').props.children).toBe(
      'Not detected',
    );
    await viewNotDetected.unmount();
  });

  it('20 & 25. allows pharmacist to manually enter and confirm valid dates, performing ZERO database writes until explicit Save', async () => {
    const postSpy = jest.spyOn(apiClient, 'post').mockResolvedValue({
      medicine: {
        id: 'med-g2-saved',
        name: 'Primeclav-625 LB',
        form: 'TABLET',
        packQuantity: 10,
        packUnit: 'TABLET',
      },
    });
    jest.spyOn(apiClient, 'get').mockImplementation((path: string) => {
      if (path === '/manufacturers') return Promise.resolve({ manufacturers: [] });
      if (path === '/salts') return Promise.resolve({ salts: [] });
      if (path === '/mrs') return Promise.resolve({ mrs: [] });
      return Promise.resolve({});
    });
    jest.spyOn(storage, 'getMedicineDraft').mockResolvedValue(null);
    jest.spyOn(storage, 'clearMedicineDraft').mockResolvedValue();

    const execution = buildExecution(buildLocalParsed(), buildBackendGatedV11Response());
    const sessionId = createOcrReviewSession(execution);

    const reviewView = await render(<OcrReviewScreen sessionId={sessionId} />);

    // Pharmacist manually enters verified packaging dates: MFG 07/2026 & EXP 06/2028
    await act(async () => {
      fireEvent.press(reviewView.getByTestId('btn-edit-manufacturingDate'));
    });
    await act(async () => {
      fireEvent.changeText(reviewView.getByTestId('edit-input-manufacturingDate'), '07/2026');
      fireEvent.press(reviewView.getByTestId('btn-save-edit-manufacturingDate'));
    });
    expect(reviewView.getByTestId('review-value-manufacturingDate').props.children).toBe('Jul 2026');

    await act(async () => {
      fireEvent.press(reviewView.getByTestId('btn-edit-expiryDate'));
    });
    await act(async () => {
      fireEvent.changeText(reviewView.getByTestId('edit-input-expiryDate'), '06/2028');
      fireEvent.press(reviewView.getByTestId('btn-save-edit-expiryDate'));
    });
    expect(reviewView.getByTestId('review-value-expiryDate').props.children).toBe('Jun 2028');

    for (const f of [
      'medicineName',
      'compositionText',
      'strength',
      'dosageForm',
      'packQuantity',
      'packUnit',
      'batchNumber',
      'mrp',
      'manufacturer',
      'marketer',
    ] as const) {
      await act(async () => {
        fireEvent.press(reviewView.getByTestId(`btn-verify-${f}`));
      });
    }

    expect(reviewView.getByTestId('btn-confirm-continue').props.accessibilityState?.disabled).toBe(
      false,
    );
    await act(async () => {
      fireEvent.press(reviewView.getByTestId('btn-confirm-continue'));
    });
    await reviewView.unmount();

    // ZERO DB writes after confirmation
    expect(postSpy).not.toHaveBeenCalled();

    const formView = await render(
      <AddMedicineScreen
        route={{ key: 'add-g2-save', name: 'AddMedicine', params: { ocrReviewSessionId: sessionId } }}
      />,
    );
    await waitFor(() => {
      expect(formView.getByTestId('input-medicine-name').props.value).toBe('Primeclav-625 LB');
    });

    // Still ZERO DB writes upon loading MedicineForm
    expect(postSpy).not.toHaveBeenCalled();

    // Pharmacist explicitly taps Save Medicine
    await act(async () => {
      fireEvent.press(formView.getByTestId('submit-add-medicine-button'));
    });

    await waitFor(() => {
      expect(postSpy).toHaveBeenCalledWith(
        '/medicines',
        expect.objectContaining({
          name: 'Primeclav-625 LB',
          firstBatch: expect.objectContaining({
            batchNumber: 'TB260451F',
            manufacturingDate: '2026-07-01',
            expiryDate: '2028-06-30',
          }),
        }),
      );
    });

    await formView.unmount();
  });

  it('22 & 24. blocks stale draft restoration and catalogue candidate selection from reintroducing rejected dates, and preserves blank expiry save protection', async () => {
    const postSpy = jest.spyOn(apiClient, 'post');
    jest.spyOn(apiClient, 'get').mockImplementation((path: string) => {
      if (path === '/manufacturers') return Promise.resolve({ manufacturers: [] });
      if (path === '/salts') return Promise.resolve({ salts: [] });
      if (path === '/mrs') return Promise.resolve({ mrs: [] });
      return Promise.resolve({});
    });

    // Seed stale saved draft containing the rejected uncertain dates (2024-03-01 & 2026-02-01)!
    jest.spyOn(storage, 'getMedicineDraft').mockResolvedValue({
      name: 'Stale Draft Medicine',
      form: 'TABLET',
      shortDescription: '',
      barcode: '',
      selectedImage: null,
      saltRows: [{ id: 's1', saltId: '', name: 'Paracetamol', amount: '500', unit: 'MG' }],
      packQuantity: '10',
      packUnit: 'TABLET',
      uses: '',
      recommendedAgeGroup: 'Adults',
      directions: '',
      warnings: '',
      storageInstructions: '',
      prescriptionRequired: false,
      manufacturerName: 'Stale Pharma',
      manufacturerId: null,
      mrId: null,
      batchNumber: 'STALE-B1',
      manufacturingDate: '2024-03-01',
      expiryDate: '2026-02-01',
      mrp: '100',
      purchaseRate: '',
      discountPercent: '',
      gstPercent: '',
      scheme: '',
      privateNotes: '',
      savedAt: '2026-11-26T00:00:00.000Z',
    });

    const execution = buildExecution(buildLocalParsed(), buildBackendGatedV11Response());
    const sessionId = createOcrReviewSession(execution);

    // Pharmacist verifies all fields and explicitly acknowledges both rejected dates as blank (unreadable on package)
    // plus selects a catalogue candidate to prove catalogue selection cannot inject dates
    const mockCandidate: CatalogueMatchCandidate = {
      medicineId: 'cat-1',
      name: 'Primeclav-625 LB',
      form: 'TABLET',
      packQuantity: 10,
      packUnit: 'TABLET',
      prescriptionRequired: true,
      manufacturer: { id: 'mfg-1', name: 'Polestar Power Industries' },
      composition: {
        id: 'comp-1',
        displayText: 'Amoxycillin 500 mg + Clavulanic Acid 125 mg',
        salts: [
          { saltId: 's-1', saltName: 'Amoxycillin', amount: 500, unit: 'MG' },
          { saltId: 's-2', saltName: 'Clavulanic Acid', amount: 125, unit: 'MG' },
        ],
      },
      classification: 'EXACT_MATCH',
      rankScore: 98,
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
          extractedText: 'Amoxycillin 500 mg + Clavulanic Acid 125 mg',
          catalogueDisplayText: 'Amoxycillin 500 mg + Clavulanic Acid 125 mg',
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
          extractedName: 'Polestar Power Industries',
          extractedRole: 'MANUFACTURER',
          catalogueName: 'Polestar Power Industries',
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
      lasaWarnings: [],
    };

    const reviewView = await render(
      <OcrReviewScreen
        sessionId={sessionId}
        initialDraft={{
          ...createInitialOcrReviewDraft(),
          selectedCatalogueCandidate: mockCandidate,
        }}
      />,
    );

    // Explicitly verify all 10 AI fields + acknowledge the 2 rejected dates as missing (NOT entering dates)
    for (const f of [
      'medicineName',
      'compositionText',
      'strength',
      'dosageForm',
      'packQuantity',
      'packUnit',
      'batchNumber',
      'manufacturingDate',
      'expiryDate',
      'mrp',
      'manufacturer',
      'marketer',
    ] as const) {
      await act(async () => {
        fireEvent.press(reviewView.getByTestId(`btn-verify-${f}`));
      });
    }

    await act(async () => {
      fireEvent.press(reviewView.getByTestId('btn-confirm-continue'));
    });
    await reviewView.unmount();

    // Load MedicineForm with confirmed OCR session (stale draft has 2024-03-01 & 2026-02-01!)
    const formView = await render(
      <AddMedicineScreen
        route={{ key: 'add-g2-draft', name: 'AddMedicine', params: { ocrReviewSessionId: sessionId } }}
      />,
    );
    await waitFor(() => {
      expect(formView.getByTestId('input-medicine-name').props.value).toBe('Primeclav-625 LB');
    });

    // Stale draft dates MUST NOT be restored into the form
    expect(formView.queryByText('Mar 2024')).toBeNull();
    expect(formView.queryByText('Feb 2026')).toBeNull();

    // Existing OCR blank-expiry save protection MUST block submit and NEVER fabricate '2028-12-31' or 'BATCH-2026-001'
    await act(async () => {
      fireEvent.press(formView.getByTestId('submit-add-medicine-button'));
    });
    await waitFor(() => {
      expect(
        formView.getByText(/Expiry date is required for scanned medicines/i),
      ).toBeTruthy();
    });
    expect(postSpy).not.toHaveBeenCalled();

    await formView.unmount();
  });

  it('23. keeps existing manual medicine entry workflow completely unaffected', async () => {
    const postSpy = jest.spyOn(apiClient, 'post').mockResolvedValue({
      medicine: {
        id: 'med-manual-g2',
        name: 'Dolo-650 Tablet',
        form: 'TABLET',
        packQuantity: 15,
        packUnit: 'TABLET',
      },
    });
    jest.spyOn(apiClient, 'get').mockImplementation((path: string) => {
      if (path === '/manufacturers') return Promise.resolve({ manufacturers: [] });
      if (path === '/salts') return Promise.resolve({ salts: [] });
      if (path === '/mrs') return Promise.resolve({ mrs: [] });
      return Promise.resolve({});
    });
    jest.spyOn(storage, 'getMedicineDraft').mockResolvedValue(null);
    jest.spyOn(storage, 'clearMedicineDraft').mockResolvedValue();

    // Standard manual entry (NO ocrReviewSessionId)
    const manualView = await render(<AddMedicineScreen />);

    await act(async () => {
      fireEvent.changeText(manualView.getByTestId('input-medicine-name'), 'Dolo-650 Tablet');
      fireEvent.changeText(manualView.getByTestId('select-salt-0'), 'Paracetamol');
      fireEvent.changeText(manualView.getByTestId('input-salt-amount-0'), '650');
      fireEvent.changeText(manualView.getByTestId('select-manufacturer'), 'Micro Labs');
      fireEvent.changeText(manualView.getByTestId('input-mrp'), '34.15');
      fireEvent.changeText(manualView.getByTestId('input-units-per-strip'), '15');
    });

    await act(async () => {
      fireEvent.press(manualView.getByTestId('submit-add-medicine-button'));
    });

    await waitFor(() => {
      expect(postSpy).toHaveBeenCalledWith(
        '/medicines',
        expect.objectContaining({
          name: 'Dolo-650 Tablet',
        }),
      );
    });

    await manualView.unmount();
  });
});
