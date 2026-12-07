import React from 'react';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react-native';
import { parseLocalOcrResult } from '../src/services/localOcrParser';
import {
  buildConfirmedOcrReviewResult,
  computeOcrReviewSummary,
  createInitialOcrReviewDraft,
  mapConfirmedReviewToMedicineFormValues,
} from '../src/services/ocrReviewHelper';
import {
  clearAllOcrReviewSessions,
  createOcrReviewSession,
  getOcrReviewSession,
} from '../src/services/ocrReviewSessionStore';
import {
  calculateCommercialMetrics,
  formatBatchExpiryDate,
  parseSchemeQuantities,
} from '../src/utils/commercial.utils';
import {
  parseStrictDecimal,
  parseStrictSalaryInput,
} from '../src/utils/validation.utils';
import { getIstDateParts, shiftIsoDateByDays } from '../src/utils/ist-date.utils';
import { apiClient, ApiError } from '../src/services/api-client';
import { CommercialDetailsModal } from '../src/screens/commercial-details/CommercialDetailsModal';
import { DealsListScreen } from '../src/screens/deals/DealsListScreen';
import { MedicineAlternativesListScreen } from '../src/screens/medicine-alternatives/MedicineAlternativesListScreen';
import { NotificationsScreen } from '../src/screens/notifications/NotificationsScreen';
import { MrsScreen } from '../src/screens/mrs/MrsScreen';
import { AddShortageMedicineScreen } from '../src/screens/shortage/AddShortageMedicineScreen';
import { MedicineDetailsScreen } from '../src/screens/medicines/MedicineDetailsScreen';
import { dealService } from '../src/services/dealService';
import { medicineAlternativeService } from '../src/services/medicineAlternativeService';
import { fetchNotifications } from '../src/services/notification.service';
import type { PublicMedicine } from '../src/types/models';
import type { OcrExtractedDate, ReconciledField, ReconciledOcrResult } from '../src/types/ocr';

const mockNavigate = jest.fn();
const mockGoBack = jest.fn();
let mockRouteParams: Record<string, unknown> = {};
let mockAuthState = {
  user: { id: 'admin-1', name: 'Admin User', role: 'ADMIN' as 'ADMIN' | 'EMPLOYEE' },
  isAdmin: true,
  isEmployee: false,
  isAuthenticated: true,
  logout: jest.fn(),
  updateUser: jest.fn(),
  refreshUser: jest.fn(),
};

jest.mock('@react-navigation/native', () => {
  const actualNav = jest.requireActual('@react-navigation/native');
  const actualReact = jest.requireActual<typeof React>('react');
  return {
    ...actualNav,
    useNavigation: () => ({
      navigate: mockNavigate,
      goBack: mockGoBack,
      dispatch: jest.fn(),
      addListener: jest.fn(() => jest.fn()),
    }),
    useRoute: () => ({
      params: mockRouteParams,
    }),
    useFocusEffect: (cb: () => void) => {
      actualReact.useEffect(() => {
        cb();
      }, [cb]);
    },
  };
});

jest.mock('../src/features/auth', () => ({
  useAuth: () => mockAuthState,
}));

jest.mock('../src/services/api-client', () => {
  const actual = jest.requireActual('../src/services/api-client');
  return {
    ...actual,
    apiClient: {
      get: jest.fn(),
      post: jest.fn(),
      patch: jest.fn(),
      delete: jest.fn(),
      setToken: jest.fn(),
      setOnUnauthorized: jest.fn(),
    },
  };
});

jest.mock('../src/services/dealService', () => ({
  dealService: {
    listDeals: jest.fn(),
    updateDealStatus: jest.fn(),
    deleteDeal: jest.fn(),
    checkPendingDeal: jest.fn(),
  },
}));

jest.mock('../src/services/medicineAlternativeService', () => ({
  medicineAlternativeService: {
    listAlternatives: jest.fn(),
    getByMedicineId: jest.fn(),
    deleteAlternatives: jest.fn(),
  },
}));

jest.mock('../src/services/notification.service', () => ({
  fetchNotifications: jest.fn(),
  fetchUnreadNotificationCount: jest.fn(),
  markNotificationAsRead: jest.fn(),
  markAllNotificationsAsRead: jest.fn(),
}));

const makeReconciledField = <T,>(
  field: string,
  value: T | null,
  status: string = value === null ? 'NOT_EXTRACTED' : 'CONFIRMED_MATCH',
  reviewStatus: string = value === null ? 'UNRESOLVED' : 'CONFIRMED',
  isCritical = false,
  aiCertainty: string = value === null ? 'NOT_VISIBLE' : 'EXTRACTED',
): ReconciledField<T> =>
  ({
    field,
    status,
    reviewStatus,
    finalValue: value,
    value,
    localValue: value,
    aiValue: value,
    local: {
      value,
      confidence: value === null ? 'NONE' : 'HIGH',
      source: 'LOCAL_OCR',
      evidence: null,
    },
    ai: {
      value,
      certainty: aiCertainty,
      sourceImageIndex: value === null ? null : 0,
      evidence: null,
      notes: null,
    },
    localEvidence: null,
    aiEvidence: null,
    confidence: value === null ? 'NONE' : 'HIGH',
    source: value === null ? 'NONE' : 'BOTH',
    reason: 'test',
    isCritical,
    requiresManualReview: false,
    requiresVerification: false,
    clinicallyApproved: value !== null,
    sourceImageIndex: value === null ? null : 0,
    conflictReason: null,
    ambiguityReason: null,
    conflictValues: [],
    warnings: [],
  }) as unknown as ReconciledField<T>;

const makeMinimalReconciliation = (
  overrides: Partial<ReconciledOcrResult['fields']> = {},
): ReconciledOcrResult =>
  ({
    overallStatus: 'PARTIAL',
    aiAvailability: 'SUCCEEDED',
    fields: {
      medicineName: makeReconciledField('medicineName', 'Dolo 650', 'CONFIRMED_MATCH', 'CONFIRMED', true),
      compositionText: makeReconciledField(
        'compositionText',
        'Paracetamol 650 mg',
        'CONFIRMED_MATCH',
        'CONFIRMED',
        true,
      ),
      strength: makeReconciledField(
        'strength',
        {
          displayText: '650 mg',
          components: [{ amount: 650, unit: 'MG', perVolumeAmount: null, perVolumeUnit: null }],
        },
        'CONFIRMED_MATCH',
        'CONFIRMED',
        true,
      ),
      dosageForm: makeReconciledField(
        'dosageForm',
        { form: 'TABLET', rawText: 'Tablets' },
        'CONFIRMED_MATCH',
        'CONFIRMED',
        true,
      ),
      packQuantity: makeReconciledField('packQuantity', 15),
      packUnit: makeReconciledField('packUnit', { unit: 'TABLET', rawUnit: 'tablets' }),
      batchNumber: makeReconciledField('batchNumber', 'B123', 'CONFIRMED_MATCH', 'CONFIRMED', true),
      manufacturingDate: makeReconciledField(
        'manufacturingDate',
        {
          rawText: '08/2024',
          isoDate: '2024-08-01',
          month: 8,
          year: 2024,
          day: null,
          precision: 'MONTH_YEAR',
        },
        'CONFIRMED_MATCH',
        'CONFIRMED',
        true,
      ),
      expiryDate: makeReconciledField(
        'expiryDate',
        {
          rawText: '07/2026',
          isoDate: '2026-07-01',
          month: 7,
          year: 2026,
          day: null,
          precision: 'MONTH_YEAR',
        },
        'CONFIRMED_MATCH',
        'CONFIRMED',
        true,
      ),
      mrp: makeReconciledField('mrp', {
        amount: 34.15,
        currency: 'INR',
        rawText: 'Rs. 34.15',
        priceBasis: 'PER_STRIP',
      }),
      manufacturer: makeReconciledField('manufacturer', 'Micro Labs'),
      marketer: makeReconciledField('marketer', null),
      ...overrides,
    },
    ingredients: [],
    conflicts: [],
    validationWarnings: [],
    ambiguities: [],
  }) as unknown as ReconciledOcrResult;

describe('Functional Correctness Regressions — Mobile Suite', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    clearAllOcrReviewSessions();
    mockRouteParams = {};
    mockAuthState = {
      user: { id: 'admin-1', name: 'Admin User', role: 'ADMIN' },
      isAdmin: true,
      isEmployee: false,
      isAuthenticated: true,
      logout: jest.fn(),
      updateUser: jest.fn(),
      refreshUser: jest.fn(),
    };
  });

  afterEach(() => {
    cleanup();
  });

  describe('AUD-005, AUD-022, AUD-023, AUD-025: OCR parsing, Date Safety Gate & session cap', () => {
    it('parses DD/MM/YY (06/07/26) as 2026-07-06 instead of corrupting into MM/YYYY', () => {
      const parsed = parseLocalOcrResult({
        imageUri: 'file:///test.jpg',
        text: 'DOLO 650\nMFG 01/02/24\nEXP 06/07/26',
        blocks: [],
        lineCount: 3,
        durationMs: 1,
      });
      expect(parsed.expiryDate?.value.normalized).toBe('2026-07-06');
      expect(parsed.manufacturingDate?.value.normalized).toBe('2024-02-01');
    });

    it('maps MONTH_YEAR expiry date (07/2026) to the last day of the month (2026-07-31)', () => {
      const recon = makeMinimalReconciliation();
      const draft = createInitialOcrReviewDraft();
      draft.verifiedFields.expiryDate = true;
      draft.verifiedFields.manufacturingDate = true;
      draft.verifiedFields.batchNumber = true;
      draft.verifiedFields.mrp = true;

      const confirmed = buildConfirmedOcrReviewResult(
        'session-1',
        { reconciled: recon } as unknown as Parameters<typeof buildConfirmedOcrReviewResult>[1],
        draft,
      );
      const mapped = mapConfirmedReviewToMedicineFormValues(confirmed, {
        existingSalts: [],
        existingManufacturers: [],
        isAdmin: true,
      });
      expect(mapped.expiryDate).toBe('2026-07-31');
      expect(mapped.manufacturingDate).toBe('2024-08-01');
    });

    it('blocks confirmation when expiryDate is UNREADABLE or <= manufacturingDate', () => {
      const unreadableRecon = makeMinimalReconciliation({
        expiryDate: makeReconciledField<OcrExtractedDate>(
          'expiryDate',
          null,
          'UNREADABLE',
          'UNREADABLE',
          true,
          'UNREADABLE',
        ),
      });
      const unreadableSummary = computeOcrReviewSummary(
        unreadableRecon,
        createInitialOcrReviewDraft(),
      );
      expect(unreadableSummary.canConfirm).toBe(false);

      const equalDateRecon = makeMinimalReconciliation({
        manufacturingDate: makeReconciledField<OcrExtractedDate>(
          'manufacturingDate',
          {
            rawText: '07/2026',
            normalized: '2026-07',
            month: 7,
            year: 2026,
            day: null,
            precision: 'MONTH_YEAR',
          },
          'CONFIRMED_MATCH',
          'CONFIRMED',
          true,
        ),
        expiryDate: makeReconciledField<OcrExtractedDate>(
          'expiryDate',
          {
            rawText: '07/2026',
            normalized: '2026-07',
            month: 7,
            year: 2026,
            day: null,
            precision: 'MONTH_YEAR',
          },
          'CONFIRMED_MATCH',
          'CONFIRMED',
          true,
        ),
      });
      const equalDraft = createInitialOcrReviewDraft();
      equalDraft.verifiedFields.expiryDate = true;
      equalDraft.verifiedFields.manufacturingDate = true;
      const equalSummary = computeOcrReviewSummary(equalDateRecon, equalDraft);
      expect(equalSummary.canConfirm).toBe(false);
    });

    it('evicts oldest OCR review sessions beyond cap (5) and clears all on logout', () => {
      const recon = makeMinimalReconciliation();
      const ids: string[] = [];
      for (let i = 0; i < 7; i++) {
        const sessionId = createOcrReviewSession({
          reconciled: recon,
          photos: [],
        } as unknown as Parameters<typeof createOcrReviewSession>[0]);
        ids.push(sessionId);
      }

      // First two evicted, latest 5 retained
      expect(getOcrReviewSession(ids[0])).toBeNull();
      expect(getOcrReviewSession(ids[1])).toBeNull();
      expect(getOcrReviewSession(ids[6])).not.toBeNull();

      clearAllOcrReviewSessions();
      expect(getOcrReviewSession(ids[6])).toBeNull();
    });
  });

  describe('AUD-055, AUD-063, AUD-066: Commercial utils, strict validators & IST dates', () => {
    it('formats negative profit as "-₹..." and validates day bounds in formatBatchExpiryDate', () => {
      const metrics = calculateCommercialMetrics(112.5, 100, 0, null, 0);
      expect(metrics.profit).toBe(-12.5);
      expect(metrics.formattedProfit).toBe('-₹12.50');
      expect(parseSchemeQuantities({ buy: 10.5, free: 1 })).toBeNull();
      expect(formatBatchExpiryDate('2028-02-31')).toBe('');
      expect(formatBatchExpiryDate('2028-02-29')).toBe('29 Feb 2028');
    });

    it('strictly rejects trailing garbage and >2 decimal digits on financial inputs', () => {
      expect(parseStrictDecimal('255abc', { min: 0 }).valid).toBe(false);
      expect(parseStrictDecimal('255.123', { min: 0, maxDecimals: 2 }).valid).toBe(false);
      expect(parseStrictDecimal('255.50', { min: 0, maxDecimals: 2 })).toEqual({
        valid: true,
        value: 255.5,
      });
      expect(parseStrictSalaryInput('30000abc').valid).toBe(false);
      expect(parseStrictSalaryInput('').valid).toBe(true);
    });

    it('computes IST calendar dates consistently across UTC midnight boundary', () => {
      // 2026-08-10 20:00 UTC is 2026-08-11 01:30 IST
      const parts = getIstDateParts(new Date('2026-08-10T20:00:00.000Z'));
      expect(parts).toEqual({ year: 2026, month: 8, day: 11 });
      expect(shiftIsoDateByDays('2026-02-28', 1)).toBe('2026-03-01');
    });
  });

  describe('AUD-020: CommercialDetailsModal error & PATCH fallback guards', () => {
    const sampleMedicine = {
      id: 'med-1',
      name: 'Dolo 650',
      form: 'TABLET',
      packQuantity: 15,
      packUnit: 'TABLET',
      active: true,
    } as unknown as PublicMedicine;

    it('does NOT fall back from PATCH to POST on 400 validation errors', async () => {
      (apiClient.get as jest.Mock).mockImplementation((url: string) => {
        if (url.includes('/batches')) {
          return Promise.resolve({
            batches: [
              {
                id: 'batch-1',
                medicineId: 'med-1',
                batchNumber: 'B001',
                expiryDate: '2027-06-30',
                commercialDetails: {
                  id: 'bcd-1',
                  purchaseRate: 80,
                  mrp: 100,
                  discountPercent: 10,
                  gstPercent: 5,
                  scheme: null,
                  privateNotes: null,
                },
              },
            ],
          });
        }
        return Promise.resolve({
          commercialDetails: {
            id: 'cd-1',
            purchaseRate: 80,
            mrp: 100,
            discountPercent: 10,
            gstPercent: 5,
            scheme: null,
            privateNotes: null,
          },
        });
      });
      (apiClient.patch as jest.Mock).mockRejectedValueOnce(
        new ApiError(400, 'VALIDATION_ERROR', 'Invalid MRP'),
      );

      const { findByTestId } = await render(
        <CommercialDetailsModal
          visible={true}
          medicine={sampleMedicine}
          onClose={jest.fn()}
          onSuccess={jest.fn()}
        />,
      );

      const editBatchBtn = await findByTestId('edit-batch-batch-1');
      await fireEvent.press(editBatchBtn);

      const saveBtn = await findByTestId('commercial-modal-save-btn');
      await fireEvent.press(saveBtn);

      await waitFor(() => {
        expect(apiClient.patch).toHaveBeenCalledTimes(1);
      });
      expect(apiClient.post).not.toHaveBeenCalled();
    }, 15000);

    it('shows load error state instead of blank form when GET fails with 500', async () => {
      (apiClient.get as jest.Mock).mockRejectedValue(
        new ApiError(500, 'INTERNAL_ERROR', 'Server Error'),
      );

      const { findByTestId, queryByTestId } = await render(
        <CommercialDetailsModal
          visible={true}
          medicine={sampleMedicine}
          onClose={jest.fn()}
          onSuccess={jest.fn()}
        />,
      );

      expect(await findByTestId('commercial-modal-load-error')).toBeTruthy();
      expect(queryByTestId('commercial-modal-save-btn')).toBeNull();
    });
  });

  describe('AUD-017, AUD-019, AUD-021, AUD-036, AUD-045: Operational workflow screen guards', () => {
    it('hides "Revert to Pending" action on terminal RECEIVED deals in DealsListScreen', async () => {
      (dealService.listDeals as jest.Mock).mockResolvedValue({
        deals: [
          {
            id: 'deal-1',
            medicineId: 'med-1',
            mrId: 'mr-1',
            dealDate: '2026-08-10T00:00:00.000Z',
            agreedMrp: 100,
            agreedScheme: '10+2',
            agreedBillDiscount: 5,
            status: 'RECEIVED',
            medicine: { id: 'med-1', name: 'Dolo 650', form: 'TABLET' },
            mr: { id: 'mr-1', name: 'Ravi', phone: '9876543210' },
          },
        ],
        summary: { total: 1, pending: 0, received: 1, cancelled: 0 },
        pagination: { page: 1, limit: 20, total: 1, totalPages: 1 },
      });

      const { findByText, queryByText } = await render(<DealsListScreen />);
      expect(await findByText('Dolo 650')).toBeTruthy();
      expect(queryByText(/Revert to Pending/i)).toBeNull();
    });

    it('renders retryable ErrorState in MedicineAlternativesListScreen on fetch failure', async () => {
      (medicineAlternativeService.listAlternatives as jest.Mock).mockRejectedValue(
        new Error('Network down'),
      );

      const { findByText } = await render(<MedicineAlternativesListScreen />);
      expect(await findByText('Network down')).toBeTruthy();
    });

    it('renders retryable ErrorState in NotificationsScreen on fetch failure', async () => {
      (fetchNotifications as jest.Mock).mockRejectedValue(new Error('Network down'));

      const { findByText } = await render(<NotificationsScreen />);
      expect(await findByText('Network down')).toBeTruthy();
    });

    it('hides Add MR FAB for non-ADMIN users in MrsScreen', async () => {
      mockAuthState = {
        ...mockAuthState,
        user: { id: 'emp-1', name: 'Staff', role: 'EMPLOYEE' },
        isAdmin: false,
        isEmployee: true,
      };
      (apiClient.get as jest.Mock).mockResolvedValue({
        mrs: [],
        pagination: { page: 1, limit: 50, total: 0, totalPages: 1 },
      });

      const { queryByTestId } = await render(<MrsScreen />);
      await waitFor(() => {
        expect(apiClient.get).toHaveBeenCalled();
      });
      expect(queryByTestId('add-mr-fab')).toBeNull();
    });

    it('allows decrementing currentQuantity down to 0 in AddShortageMedicineScreen', async () => {
      mockRouteParams = { date: '2026-08-10' };
      (apiClient.get as jest.Mock).mockResolvedValue({
        medicines: [
          {
            id: 'med-1',
            name: 'Dolo 650',
            form: 'TABLET',
            packQuantity: 15,
            packUnit: 'TABLET',
          },
        ],
      });

      const { getByTestId } = await render(<AddShortageMedicineScreen />);
      await waitFor(() => {
        expect(getByTestId('shortage-current-qty-decrement')).toBeTruthy();
      });
      // Increment from empty -> 0, increment to 1, then decrement back to 0 (confirming 0 is permitted)
      await fireEvent.press(getByTestId('shortage-current-qty-increment'));
      await fireEvent.press(getByTestId('shortage-current-qty-increment'));
      await fireEvent.press(getByTestId('shortage-current-qty-decrement'));
      expect(getByTestId('add-shortage-current-qty-input').props.value).toBe('0');
    });

    it('shows error state instead of fake SAMPLE_MEDICINES when MedicineDetailsScreen API fails', async () => {
      mockRouteParams = { id: 'med-1' };
      (apiClient.get as jest.Mock).mockRejectedValue(new Error('500 Server Error'));
      (medicineAlternativeService.getByMedicineId as jest.Mock).mockResolvedValue(null);

      const { findByText, queryByText } = await render(<MedicineDetailsScreen />);
      expect(await findByText(/Unable to load medicine details/i)).toBeTruthy();
      expect(queryByText('Paracetamol 500mg Tablet')).toBeNull();
    });
  });
});
