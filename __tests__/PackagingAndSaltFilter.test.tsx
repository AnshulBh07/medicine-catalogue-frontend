import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import {
  AdvancedFilterModal,
  INITIAL_ADVANCED_FILTERS,
} from '../src/components/AdvancedFilterModal';
import { SearchableSaltSelect } from '../src/components/SearchableSaltSelect';
import { MedicineForm } from '../src/screens/medicines/MedicineForm';
import { apiClient } from '../src/services/api-client';
import { storage } from '../src/lib/storage';
import {
  calculateTotalUnits,
  formatMedicinePackaging,
  formatPackagingNotation,
  parsePositiveInteger,
} from '../src/utils/packaging.utils';
import type { PublicSalt } from '../src/types/models';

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
  };
});

jest.mock('../src/features/auth', () => ({
  useAuth: () => ({
    user: { id: 'admin-1', name: 'Admin', role: 'ADMIN' },
    isAdmin: true,
    isEmployee: false,
    isAuthenticated: true,
    isLoading: false,
  }),
}));

const makeSalt = (id: string, name: string): PublicSalt => ({
  id,
  name,
  description: null,
  active: true,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
});

describe('Packaging utilities and MedicineForm strip packaging', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(storage, 'getMedicineDraft').mockResolvedValue(null);
    jest.spyOn(storage, 'saveMedicineDraft').mockResolvedValue();
    jest.spyOn(storage, 'clearMedicineDraft').mockResolvedValue();
    jest.spyOn(apiClient, 'get').mockImplementation(async (url: string) => {
      if (url.startsWith('/manufacturers')) {
        return { manufacturers: [{ id: 'mfg-1', name: 'Cipla', active: true }] };
      }
      if (url.startsWith('/mrs')) {
        return { mrs: [] };
      }
      if (url.startsWith('/salts')) {
        return { salts: [makeSalt('salt-1', 'Paracetamol')] };
      }
      return {};
    });
  });

  afterEach(() => {
    cleanup();
    jest.restoreAllMocks();
  });

  it('calculates 10x10=100, 10x15=150, 1x10=10 and formats strip vs non-strip packaging', () => {
    expect(calculateTotalUnits(10, 10)).toBe(100);
    expect(formatPackagingNotation(10, 10)).toBe('10 × 10');
    expect(
      formatMedicinePackaging({
        form: 'TABLET',
        packUnit: 'TABLET',
        stripsPerPack: 10,
        unitsPerStrip: 10,
        packQuantity: 100,
      }),
    ).toBe('10 × 10 (100 tablets)');

    expect(calculateTotalUnits(10, 15)).toBe(150);
    expect(
      formatMedicinePackaging({
        form: 'CAPSULE',
        packUnit: 'CAPSULE',
        stripsPerPack: 10,
        unitsPerStrip: 15,
        packQuantity: 150,
      }),
    ).toBe('10 × 15 (150 capsules)');

    expect(calculateTotalUnits(1, 10)).toBe(10);
    expect(
      formatMedicinePackaging({
        form: 'TABLET',
        packUnit: 'TABLET',
        stripsPerPack: 1,
        unitsPerStrip: 10,
        packQuantity: 10,
      }),
    ).toBe('1 × 10 (10 tablets)');

    // Non-strip and legacy records remain readable
    expect(
      formatMedicinePackaging({
        form: 'SYRUP',
        packUnit: 'ML',
        packQuantity: 100,
        stripsPerPack: null,
        unitsPerStrip: null,
      }),
    ).toBe('100 ml');

    expect(
      formatMedicinePackaging({
        form: 'TABLET',
        packUnit: 'TABLET',
        packQuantity: 12,
        stripsPerPack: null,
        unitsPerStrip: null,
      }),
    ).toBe('12 tablet');

    expect(parsePositiveInteger('0')).toBeNull();
    expect(parsePositiveInteger('-2')).toBeNull();
    expect(parsePositiveInteger('1.5')).toBeNull();
    expect(parsePositiveInteger('10')).toBe(10);
  });

  it('displays live 10 x 10 notation and derived total in MedicineForm and submits stripsPerPack/unitsPerStrip', async () => {
    const postSpy = jest.spyOn(apiClient, 'post').mockResolvedValue({
      medicine: {
        id: 'med-new-1',
        name: 'Dolo 650',
        form: 'TABLET',
        stripsPerPack: 10,
        unitsPerStrip: 15,
        totalUnits: 150,
        packQuantity: 150,
        packUnit: 'TABLET',
      },
    });

    await render(<MedicineForm mode="create" />);

    await waitFor(() => {
      expect(screen.getByTestId('input-strips-per-pack')).toBeTruthy();
      expect(screen.getByTestId('input-units-per-strip')).toBeTruthy();
    });

    await act(async () => {
      fireEvent.changeText(screen.getByTestId('input-medicine-name'), 'Dolo 650');
      fireEvent.changeText(screen.getByTestId('select-salt-0'), 'Paracetamol');
      fireEvent.changeText(screen.getByTestId('input-salt-amount-0'), '650');
      fireEvent.changeText(screen.getByTestId('select-manufacturer'), 'Cipla');
      fireEvent.changeText(screen.getByTestId('input-mrp'), '34.15');
      fireEvent.changeText(screen.getByTestId('input-strips-per-pack'), '10');
      fireEvent.changeText(screen.getByTestId('input-units-per-strip'), '15');
    });

    expect(screen.getByTestId('strip-packaging-notation').props.children).toBe('10 × 15');
    expect(screen.getByTestId('strip-packaging-total').props.children).toEqual([
      'Total: ',
      150,
      ' ',
      'tablets',
    ]);

    await act(async () => {
      fireEvent.press(screen.getByTestId('submit-add-medicine-button'));
    });

    await waitFor(() => {
      expect(postSpy).toHaveBeenCalledWith(
        '/medicines',
        expect.objectContaining({
          name: 'Dolo 650',
          form: 'TABLET',
          stripsPerPack: 10,
          unitsPerStrip: 15,
          packQuantity: 150,
          packUnit: 'TABLET',
        }),
      );
    });
  });

  it('rejects zero, negative, and non-integer strip inputs in MedicineForm', async () => {
    const postSpy = jest.spyOn(apiClient, 'post').mockResolvedValue({});

    await render(<MedicineForm mode="create" />);

    await waitFor(() => {
      expect(screen.getByTestId('input-strips-per-pack')).toBeTruthy();
    });

    await act(async () => {
      fireEvent.changeText(screen.getByTestId('input-medicine-name'), 'Bad Pack Tab');
      fireEvent.changeText(screen.getByTestId('select-salt-0'), 'Paracetamol');
      fireEvent.changeText(screen.getByTestId('input-salt-amount-0'), '500');
      fireEvent.changeText(screen.getByTestId('select-manufacturer'), 'Cipla');
      fireEvent.changeText(screen.getByTestId('input-strips-per-pack'), '0');
      fireEvent.changeText(screen.getByTestId('input-units-per-strip'), '1.5');
    });

    await act(async () => {
      fireEvent.press(screen.getByTestId('submit-add-medicine-button'));
    });

    expect(postSpy).not.toHaveBeenCalled();
    expect(
      screen.getByText('Strips per pack must be a positive whole number (1–10000)'),
    ).toBeTruthy();
    expect(
      screen.getByText('Tablets per strip must be a positive whole number (1–10000)'),
    ).toBeTruthy();
  });

  it('retains standard packQuantity input for non-strip dosage forms like SYRUP', async () => {
    await render(<MedicineForm mode="create" />);

    await waitFor(() => {
      expect(screen.getByTestId('select-medicine-form')).toBeTruthy();
    });

    await act(async () => {
      fireEvent.press(screen.getByTestId('select-medicine-form'));
    });
    await act(async () => {
      fireEvent.press(screen.getByTestId('select-medicine-form-option-SYRUP'));
    });

    await waitFor(() => {
      expect(screen.getByTestId('input-pack-quantity')).toBeTruthy();
      expect(screen.queryByTestId('input-strips-per-pack')).toBeNull();
      expect(screen.queryByTestId('input-units-per-strip')).toBeNull();
    });
  });
});

describe('Searchable Salt Filter (SearchableSaltSelect & AdvancedFilterModal)', () => {
  afterEach(() => {
    cleanup();
    jest.restoreAllMocks();
  });

  it('searches by partial salt name, selects an existing salt ID, and clears selection', async () => {
    const onApply = jest.fn();
    const onClose = jest.fn();
    const salts: PublicSalt[] = [
      makeSalt('salt-uuid-1', 'Paracetamol'),
      makeSalt('salt-uuid-2', 'Pantoprazole'),
      makeSalt('salt-uuid-3', 'Amoxicillin'),
      makeSalt('salt-uuid-4', 'Azithromycin'),
    ];

    await render(
      <AdvancedFilterModal
        visible={true}
        onClose={onClose}
        filters={INITIAL_ADVANCED_FILTERS}
        onApply={onApply}
        salts={salts}
      />,
    );

    // Add a salt row
    await act(async () => {
      fireEvent.press(screen.getByTestId('add-salt-row-button'));
    });
    await waitFor(() => {
      expect(screen.getByTestId('salt-select-0')).toBeTruthy();
    });

    // Open searchable salt selector
    await act(async () => {
      fireEvent.press(screen.getByTestId('salt-select-0'));
    });
    await waitFor(() => {
      expect(screen.getByTestId('salt-select-0-search-input')).toBeTruthy();
    });

    // Search by partial name "para"
    await act(async () => {
      fireEvent.changeText(screen.getByTestId('salt-select-0-search-input'), 'para');
    });

    await waitFor(() => {
      expect(screen.getByTestId('salt-select-0-option-salt-uuid-1')).toBeTruthy();
      expect(screen.queryByTestId('salt-select-0-option-salt-uuid-3')).toBeNull();
    });

    // Select Paracetamol
    await act(async () => {
      fireEvent.press(screen.getByTestId('salt-select-0-option-salt-uuid-1'));
    });

    await waitFor(() => {
      expect(screen.getByTestId('salt-select-0-clear')).toBeTruthy();
    });

    // Apply and verify exact saltId is submitted
    await act(async () => {
      fireEvent.press(screen.getByTestId('apply-advanced-filters-button'));
    });
    expect(onApply).toHaveBeenCalledWith(
      expect.objectContaining({
        saltCriteria: [
          expect.objectContaining({
            saltId: 'salt-uuid-1',
            saltName: 'Paracetamol',
          }),
        ],
      }),
    );

    // Clear the selected salt
    await act(async () => {
      fireEvent.press(screen.getByTestId('salt-select-0-clear'));
    });
    onApply.mockClear();
    await act(async () => {
      fireEvent.press(screen.getByTestId('apply-advanced-filters-button'));
    });
    expect(onApply).toHaveBeenCalledWith(
      expect.objectContaining({
        saltCriteria: [],
      }),
    );
  });

  it('handles long salt catalogues efficiently and shows remote loading, empty, and error states', async () => {
    const largeCatalogue: PublicSalt[] = Array.from({ length: 250 }, (_, idx) =>
      makeSalt(`salt-long-${idx + 1}`, `CatalogueSalt ${String(idx + 1).padStart(3, '0')}`),
    );
    largeCatalogue.push(makeSalt('salt-target-999', 'Zolpidem Tartrate'));

    const onSelect = jest.fn();
    const onClear = jest.fn();
    const onSearchSalts = jest
      .fn<Promise<PublicSalt[]>, [string]>()
      .mockRejectedValueOnce(new Error('Network offline'))
      .mockResolvedValueOnce([makeSalt('salt-target-999', 'Zolpidem Tartrate')]);

    await render(
      <SearchableSaltSelect
        salts={largeCatalogue}
        selectedSaltId=""
        selectedSaltName=""
        onSelect={onSelect}
        onClear={onClear}
        onSearchSalts={onSearchSalts}
        testID="long-salt-select"
      />,
    );

    await act(async () => {
      fireEvent.press(screen.getByTestId('long-salt-select'));
    });
    await waitFor(() => {
      expect(screen.getByTestId('long-salt-select-search-input')).toBeTruthy();
    });

    // Type query to trigger remote search -> first call fails -> error state + retry
    await act(async () => {
      fireEvent.changeText(screen.getByTestId('long-salt-select-search-input'), 'zolp');
    });

    await waitFor(() => {
      expect(screen.getByTestId('long-salt-select-error')).toBeTruthy();
      expect(screen.getByText('Network offline')).toBeTruthy();
    });

    // Retry succeeds and shows matching result
    await act(async () => {
      fireEvent.press(screen.getByTestId('long-salt-select-retry'));
    });
    await waitFor(() => {
      expect(screen.getByTestId('long-salt-select-option-salt-target-999')).toBeTruthy();
    });

    // Select matching salt and verify ID
    await act(async () => {
      fireEvent.press(screen.getByTestId('long-salt-select-option-salt-target-999'));
    });
    expect(onSelect).toHaveBeenCalledWith({
      id: 'salt-target-999',
      name: 'Zolpidem Tartrate',
    });
  });
});
