import React from 'react';
import { Dimensions, StyleSheet } from 'react-native';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { MedicineDetailsScreen } from '../src/screens/medicines/MedicineDetailsScreen';
import { apiClient } from '../src/services/api-client';

const mockGoBack = jest.fn();
const mockNavigate = jest.fn();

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
      params: { id: 'med-1' },
    }),
  };
});

jest.mock('../src/features/auth', () => ({
  useAuth: () => ({
    user: { id: 'admin-1', name: 'Admin', role: 'ADMIN' },
    isAdmin: true,
    isEmployee: false,
    isAuthenticated: true,
  }),
}));

jest.mock('../src/services/api-client', () => ({
  apiClient: {
    get: jest.fn().mockResolvedValue({
      medicine: {
        id: 'med-1',
        name: 'Paracetamol 500mg Tablet',
        composition: { id: 'comp-1', displayText: 'Paracetamol 500mg' },
        form: 'TABLET',
        packQuantity: 10,
        packUnit: 'TABLET',
        shortDescription: 'Analgesic / Antipyretic',
        imageUrl: 'https://example.com/paracetamol.png',
        uses: 'Pain relief and fever reduction',
        recommendedAgeGroup: 'Adults and children over 12',
        directions: 'Take 1-2 tablets every 4-6 hours as needed',
        warnings: 'Do not exceed 4g in 24 hours',
        storageInstructions: 'Store below 25°C',
        barcode: '123456789012',
        prescriptionRequired: false,
        manufacturer: { id: 'mfg-1', name: 'Acme Pharma Ltd.' },
        mr: { id: 'mr-1', name: 'Ravi Kumar', company: 'Acme Pharma Ltd.', phone: '+919876543210' },
        active: true,
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
      },
    }),
    setToken: jest.fn(),
    setOnUnauthorized: jest.fn(),
  },
}));

describe('MedicineDetailsScreen Verification', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  afterEach(() => {
    cleanup();
  });

  it('renders all medicine details correctly from API data', async () => {
    await render(<MedicineDetailsScreen />);

    await waitFor(() => {
      expect(screen.getByTestId('medicine-details-name')).toBeTruthy();
      expect(screen.getAllByText('Paracetamol 500mg Tablet').length).toBeGreaterThanOrEqual(1);
      expect(screen.getByText('Analgesic / Antipyretic')).toBeTruthy();
      expect(screen.getByText('Paracetamol 500mg')).toBeTruthy();
      expect(screen.getByText('Acme Pharma Ltd.')).toBeTruthy();
      expect(screen.getByText('Pain relief and fever reduction')).toBeTruthy();
      expect(screen.getByText('Take 1-2 tablets every 4-6 hours as needed')).toBeTruthy();
      expect(screen.getByText('Do not exceed 4g in 24 hours')).toBeTruthy();
      expect(screen.getByText('Store below 25°C')).toBeTruthy();
      expect(screen.getByText('123456789012')).toBeTruthy();
    });
  });

  it('handles back button navigation', async () => {
    await render(<MedicineDetailsScreen />);

    await waitFor(() => {
      expect(screen.getByLabelText('Go back')).toBeTruthy();
    });

    fireEvent.press(screen.getByLabelText('Go back'));
    expect(mockGoBack).toHaveBeenCalledTimes(1);
  });

  it('navigates to EditMedicine with medicine ID when edit header button is pressed', async () => {
    await render(<MedicineDetailsScreen />);

    await waitFor(() => {
      expect(screen.getByTestId('app-header-right-button')).toBeTruthy();
    });

    fireEvent.press(screen.getByTestId('app-header-right-button'));
    expect(mockNavigate).toHaveBeenCalledWith('EditMedicine', { id: 'med-1' });
  });

  it('renders commercial trade scheme as clean string and current batch date human-formatted', async () => {
    (apiClient.get as jest.Mock).mockImplementation((url: string) => {
      if (url.includes('/commercial-details')) {
        return Promise.resolve({
          commercialDetails: {
            id: 'comm-1',
            mrp: 255,
            purchaseRate: 194.26,
            discountPercent: 5,
            gstPercent: 5,
            scheme: { description: '10+3' },
            batch: {
              id: 'batch-1',
              batchNumber: 'ZRST-4246',
              expiryDate: '2028-06-01T00:00:00.000Z',
            },
          },
        });
      }
      return Promise.resolve({
        medicine: {
          id: 'med-1',
          name: 'Paracetamol 500mg Tablet',
          composition: { id: 'comp-1', displayText: 'Paracetamol 500mg' },
          form: 'TABLET',
          packQuantity: 10,
          packUnit: 'TABLET',
          manufacturer: { id: 'mfg-1', name: 'Acme Pharma Ltd.' },
          active: true,
        },
      });
    });

    await render(<MedicineDetailsScreen />);

    await waitFor(() => {
      expect(screen.getByTestId('commercial-scheme')).toBeTruthy();
      expect(screen.getByText('10+3')).toBeTruthy();
      expect(screen.getByTestId('commercial-batch-number')).toBeTruthy();
      expect(screen.getByText('ZRST-4246 (Exp: 01 Jun 2028)')).toBeTruthy();
    });
  });

  it('left-aligns all field values, preserves compact badges, and uses two-column layout on standard widths', async () => {
    const dimsSpy = jest.spyOn(Dimensions, 'get').mockReturnValue({
      width: 390,
      height: 844,
      scale: 3,
      fontScale: 1,
    });

    (apiClient.get as jest.Mock).mockImplementation((url: string) => {
      if (url.includes('/commercial-details')) {
        return Promise.resolve({
          commercialDetails: {
            id: 'comm-1',
            mrp: 145,
            purchaseRate: 102.5,
            discountPercent: 10,
            gstPercent: 12,
            scheme: { description: '10+2' },
            batch: {
              id: 'batch-1',
              batchNumber: 'SYR-901',
              expiryDate: '2028-09-01T00:00:00.000Z',
            },
            privateNotes: 'Priority stock for pediatric cough season',
          },
        });
      }
      return Promise.resolve({
        medicine: {
          id: 'med-1',
          name: 'Ascoril LS Expectorant Syrup',
          composition: {
            id: 'comp-1',
            displayText:
              'Levosalbutamol Sulphate 1mg + Ambroxol Hydrochloride 30mg + Guaiphenesin 50mg per 5ml',
          },
          form: 'SYRUP',
          packQuantity: 100,
          packUnit: 'ML',
          shortDescription: 'Mucolytic & Bronchodilator Oral Suspension',
          uses: 'Used in the treatment of productive cough with mucus associated with bronchitis, asthma, and other respiratory tract conditions.',
          directions:
            'Shake the bottle well before use. Measure the prescribed dose with the provided measuring cup and take after meals.',
          warnings:
            'Use with caution in patients with cardiovascular disorders, hyperthyroidism, or severe renal impairment.',
          storageInstructions: 'Store in a cool, dry place below 25°C away from direct sunlight.',
          barcode: '8901234567890',
          prescriptionRequired: true,
          manufacturer: { id: 'mfg-1', name: 'Glenmark Pharmaceuticals Ltd.' },
          mr: { id: 'mr-1', name: 'Amit Sharma', phone: '+919876543210' },
          active: true,
        },
      });
    });

    try {
      await render(<MedicineDetailsScreen />);

      await waitFor(() => {
        expect(screen.getByTestId('medicine-details-name')).toBeTruthy();
        expect(screen.getByTestId('medicine-details-uses')).toBeTruthy();
      });

      const leftAlignedTestIds = [
        'commercial-purchase-rate',
        'commercial-mrp',
        'commercial-discount',
        'commercial-gst',
        'commercial-margin',
        'commercial-batch-number',
        'medicine-details-name',
        'medicine-details-composition',
        'medicine-details-uses',
        'medicine-details-directions',
        'medicine-details-warnings',
        'medicine-details-storage',
      ];

      for (const testId of leftAlignedTestIds) {
        const flatStyle = StyleSheet.flatten(screen.getByTestId(testId).props.style);
        expect(flatStyle.textAlign).toBe('left');
      }

      const formBadgeStyle = StyleSheet.flatten(
        screen.getByTestId('medicine-details-form-badge').props.style,
      );
      const rxBadgeStyle = StyleSheet.flatten(
        screen.getByTestId('medicine-details-prescription-badge').props.style,
      );
      expect(formBadgeStyle.alignSelf).toBe('flex-start');
      expect(rxBadgeStyle.alignSelf).toBe('flex-start');

      const overviewRowStyle = StyleSheet.flatten(
        screen.getByTestId('detail-row-medicine-name').props.style,
      );
      const compositionRowStyle = StyleSheet.flatten(
        screen.getByTestId('detail-row-composition').props.style,
      );
      const usesRowStyle = StyleSheet.flatten(
        screen.getByTestId('detail-row-uses').props.style,
      );
      expect(overviewRowStyle.flexDirection).toBe('row');
      expect(compositionRowStyle.flexDirection).toBe('row');
      expect(usesRowStyle.flexDirection).toBe('row');
    } finally {
      dimsSpy.mockRestore();
    }
  });

  it('stacks label and value vertically on narrow mobile widths without compressing text', async () => {
    const dimsSpy = jest.spyOn(Dimensions, 'get').mockReturnValue({
      width: 320,
      height: 640,
      scale: 2,
      fontScale: 1,
    });

    try {
      await render(<MedicineDetailsScreen />);

      await waitFor(() => {
        expect(screen.getByTestId('detail-row-medicine-name')).toBeTruthy();
      });

      const stackedRowIds = [
        'detail-row-medicine-name',
        'detail-row-dosage-form',
        'detail-row-prescription',
        'detail-row-composition',
        'detail-row-uses',
      ];

      for (const testId of stackedRowIds) {
        const rowStyle = StyleSheet.flatten(screen.getByTestId(testId).props.style);
        expect(rowStyle.flexDirection).toBe('column');
      }
    } finally {
      dimsSpy.mockRestore();
    }
  });
});
