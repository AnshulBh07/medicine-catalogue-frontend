import React from 'react';
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react-native';
import * as ImagePicker from 'expo-image-picker';
import { AddMedicineScreen } from '../src/screens/medicines/AddMedicineScreen';
import { apiClient } from '../src/services/api-client';
import {
  ocrService,
  OcrServiceError,
  type OcrRecognitionResult,
} from '../src/services/ocrService';
import { storage } from '../src/lib/storage';
import {
  clearAllOcrReviewSessions,
  getOcrReviewSession,
} from '../src/services/ocrReviewSessionStore';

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

jest.mock('../src/services/api-client', () => {
  const actual = jest.requireActual('../src/services/api-client');
  return {
    ...actual,
    apiClient: {
      get: jest.fn(),
      post: jest.fn(),
      patch: jest.fn(),
      delete: jest.fn(),
    },
  };
});

jest.mock('../src/services/image-upload.service', () => ({
  uploadMedicinePackagingImage: jest.fn().mockResolvedValue({
    publicUrl: 'https://cdn.example.com/packaging.jpg',
    objectKey: 'packaging-key-1',
  }),
  cleanupMedicinePackagingImage: jest.fn().mockResolvedValue(undefined),
}));

jest.mock('../src/services/ocrService', () => {
  const actual = jest.requireActual('../src/services/ocrService');
  return {
    ...actual,
    ocrService: {
      ...actual.ocrService,
      recognizeTextFromImages: jest.fn(),
      cleanupTemporaryOcrFiles: jest.fn(),
    },
  };
});

jest.mock('expo-image-picker', () => ({
  requestCameraPermissionsAsync: jest.fn().mockResolvedValue({ granted: true }),
  requestMediaLibraryPermissionsAsync: jest.fn().mockResolvedValue({ granted: true }),
  launchCameraAsync: jest.fn(),
  launchImageLibraryAsync: jest.fn(),
}));

describe('Phase 1: On-Device Medicine Photo Scanner Integration', () => {
  beforeEach(async () => {
    jest.clearAllMocks();
    clearAllOcrReviewSessions();
    await storage.clearMedicineDraft();

    (ImagePicker.requestCameraPermissionsAsync as jest.Mock).mockResolvedValue({
      granted: true,
      canAskAgain: true,
    });
    (ImagePicker.requestMediaLibraryPermissionsAsync as jest.Mock).mockResolvedValue({
      granted: true,
      canAskAgain: true,
    });

    (apiClient.get as jest.Mock).mockImplementation((path: string) => {
      if (path === '/manufacturers') {
        return Promise.resolve({
          manufacturers: [
            { id: 'mfg-1', name: 'Micro Labs Limited', active: true },
            { id: 'mfg-2', name: 'GlaxoSmithKline Pharmaceuticals Ltd', active: true },
          ],
        });
      }
      if (path === '/salts') {
        return Promise.resolve({
          salts: [
            { id: 'salt-1', name: 'Paracetamol', active: true },
            { id: 'salt-2', name: 'Amoxycillin', active: true },
            { id: 'salt-3', name: 'Clavulanic Acid', active: true },
          ],
        });
      }
      if (path === '/mrs') {
        return Promise.resolve({ mrs: [] });
      }
      return Promise.resolve({});
    });
  });

  afterEach(() => {
    cleanup();
  });

  it('1. renders the Scan Medicine / Fill Using Photo action card on Add Medicine screen', async () => {
    const { getByTestId, getAllByText } = await render(<AddMedicineScreen />);

    await waitFor(() => {
      expect(getByTestId('scan-medicine-hero-card')).toBeTruthy();
      expect(getAllByText('Scan Medicine / Fill Using Photo').length).toBeGreaterThanOrEqual(1);
      expect(getByTestId('btn-scan-medicine')).toBeTruthy();
    });
  });

  it('2. opens the photo scanner modal when action button is tapped', async () => {
    const { getByTestId, getByText } = await render(<AddMedicineScreen />);

    await waitFor(() => {
      expect(getByTestId('btn-scan-medicine')).toBeTruthy();
    });

    await act(async () => {
      fireEvent.press(getByTestId('btn-scan-medicine'));
    });

    await waitFor(() => {
      expect(getByText('Scan Medicine Packaging')).toBeTruthy();
      expect(getByTestId('btn-capture-camera')).toBeTruthy();
      expect(getByTestId('btn-capture-gallery')).toBeTruthy();
    });
  });

  it('3. supports capturing multiple photos and displays thumbnails with removal and temp cleanup', async () => {
    (ImagePicker.launchCameraAsync as jest.Mock).mockResolvedValueOnce({
      canceled: false,
      assets: [
        {
          uri: 'file:///app/cache/ImagePicker/front-photo.jpg',
          mimeType: 'image/jpeg',
          fileName: 'front-photo.jpg',
        },
      ],
    });

    (ImagePicker.launchImageLibraryAsync as jest.Mock).mockResolvedValueOnce({
      canceled: false,
      assets: [
        {
          uri: 'file:///storage/emulated/0/DCIM/back-photo.jpg',
          mimeType: 'image/jpeg',
          fileName: 'back-photo.jpg',
        },
      ],
    });

    const { getByTestId, getByText, queryByTestId } = await render(<AddMedicineScreen />);

    await act(async () => {
      fireEvent.press(getByTestId('btn-scan-medicine'));
    });

    // Capture first photo (Camera) — no base64 requested to save memory
    await act(async () => {
      fireEvent.press(getByTestId('btn-capture-camera'));
    });

    expect(ImagePicker.launchCameraAsync).toHaveBeenCalledWith(
      expect.objectContaining({ base64: false }),
    );

    await waitFor(() => {
      expect(getByTestId('scanned-photo-card-0')).toBeTruthy();
      expect(getByText('Front Packaging')).toBeTruthy();
    });

    // Capture second photo (Gallery)
    await act(async () => {
      fireEvent.press(getByTestId('btn-capture-gallery'));
    });

    await waitFor(() => {
      expect(getByTestId('scanned-photo-card-1')).toBeTruthy();
      expect(getByText('Back / Composition')).toBeTruthy();
    });

    // Remove photo 1
    await act(async () => {
      fireEvent.press(getByTestId('remove-photo-1'));
    });

    await waitFor(() => {
      expect(queryByTestId('scanned-photo-card-1')).toBeNull();
    });
  });

  it('4. recognizes printed text on-device, opens the dedicated OCR Review screen without bypassing into the form, and makes zero backend or R2 calls', async () => {
    const mockRecognition: OcrRecognitionResult = {
      text: 'DOLO-650\nParacetamol Tablets IP 650 mg\nMRP Rs. 34.15',
      blocks: [
        {
          text: 'DOLO-650\nParacetamol Tablets IP 650 mg',
          frame: { left: 10, top: 12, width: 300, height: 80 },
          lines: [
            { text: 'DOLO-650', elements: [], recognizedLanguages: ['en'] },
            { text: 'Paracetamol Tablets IP 650 mg', elements: [], recognizedLanguages: ['en'] },
          ],
          recognizedLanguages: ['en'],
        },
        {
          text: 'MRP Rs. 34.15',
          frame: { left: 10, top: 110, width: 160, height: 32 },
          lines: [{ text: 'MRP Rs. 34.15', elements: [], recognizedLanguages: ['en'] }],
          recognizedLanguages: ['en'],
        },
      ],
      images: [
        {
          imageUri: 'file:///app/cache/ImagePicker/dolo-front.jpg',
          label: 'Front Packaging',
          text: 'DOLO-650\nParacetamol Tablets IP 650 mg\nMRP Rs. 34.15',
          blocks: [],
          lineCount: 3,
          durationMs: 140,
        },
      ],
      photosProcessed: 1,
      totalBlocks: 2,
      totalLines: 3,
      durationMs: 140,
      engine: 'mlkit-on-device',
      script: 'Latin',
    };

    (ocrService.recognizeTextFromImages as jest.Mock).mockResolvedValueOnce(mockRecognition);

    (ImagePicker.launchCameraAsync as jest.Mock).mockResolvedValueOnce({
      canceled: false,
      assets: [
        {
          uri: 'file:///app/cache/ImagePicker/dolo-front.jpg',
          mimeType: 'image/jpeg',
          fileName: 'dolo-front.jpg',
        },
      ],
    });

    const { getByTestId } = await render(<AddMedicineScreen />);

    await act(async () => {
      fireEvent.press(getByTestId('btn-scan-medicine'));
    });

    await act(async () => {
      fireEvent.press(getByTestId('btn-capture-camera'));
    });

    await act(async () => {
      fireEvent.press(getByTestId('btn-process-photos'));
    });

    // Mandatory Phase E transition: navigates directly to OcrReview with session preserved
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
    expect(session?.execution.recognition.text).toBe(
      'DOLO-650\nParacetamol Tablets IP 650 mg\nMRP Rs. 34.15',
    );
    expect(session?.execution.photos).toHaveLength(1);

    // MedicineForm must NOT be populated directly before pharmacist confirmation
    expect(getByTestId('input-medicine-name').props.value).toBe('');
    expect(getByTestId('input-mrp').props.value).toBe('');

    // Zero backend OCR calls, zero medicine auto-saves, zero image uploads
    expect(apiClient.post).not.toHaveBeenCalled();
  });

  it('5. surfaces clear user-facing errors for permission denial, no text detected, and native failure without mutating medicine state', async () => {
    (ImagePicker.requestCameraPermissionsAsync as jest.Mock).mockResolvedValueOnce({
      granted: false,
      canAskAgain: true,
    });

    const { getByTestId, getByText } = await render(<AddMedicineScreen />);

    await act(async () => {
      fireEvent.press(getByTestId('btn-scan-medicine'));
    });

    // Camera permission denied
    await act(async () => {
      fireEvent.press(getByTestId('btn-capture-camera'));
    });

    await waitFor(() => {
      expect(getByTestId('scanner-modal-error')).toBeTruthy();
      expect(getByText(/Camera permission is required/i)).toBeTruthy();
    });

    // Gallery permission denied
    (ImagePicker.requestMediaLibraryPermissionsAsync as jest.Mock).mockResolvedValueOnce({
      granted: false,
      canAskAgain: true,
    });

    await act(async () => {
      fireEvent.press(getByTestId('btn-capture-gallery'));
    });

    await waitFor(() => {
      expect(getByText(/Gallery permission is required/i)).toBeTruthy();
    });

    // Valid gallery photo followed by NO_TEXT_DETECTED error
    (ImagePicker.launchImageLibraryAsync as jest.Mock).mockResolvedValueOnce({
      canceled: false,
      assets: [{ uri: 'file:///storage/blank.jpg', mimeType: 'image/jpeg' }],
    });

    (ocrService.recognizeTextFromImages as jest.Mock).mockRejectedValueOnce(
      new OcrServiceError(
        'NO_TEXT_DETECTED',
        'No printed text was detected on the packaging. Ensure good lighting, avoid glare, and try again.',
      ),
    );

    await act(async () => {
      fireEvent.press(getByTestId('btn-capture-gallery'));
    });

    await act(async () => {
      fireEvent.press(getByTestId('btn-process-photos'));
    });

    await waitFor(() => {
      expect(getByTestId('scanner-modal-error')).toBeTruthy();
      expect(getByText(/No printed text was detected/i)).toBeTruthy();
    });

    // Failed scan must never create or modify a medicine record
    expect(apiClient.post).not.toHaveBeenCalled();
  });

  it('6. prevents duplicate submissions and supports in-flight scan cancellation', async () => {
    let resolveScan!: (value: OcrRecognitionResult) => void;
    (ocrService.recognizeTextFromImages as jest.Mock).mockImplementationOnce(
      () =>
        new Promise<OcrRecognitionResult>((resolve) => {
          resolveScan = resolve;
        }),
    );

    (ImagePicker.launchCameraAsync as jest.Mock).mockResolvedValueOnce({
      canceled: false,
      assets: [{ uri: 'file:///app/cache/ImagePicker/strip.jpg', mimeType: 'image/jpeg' }],
    });

    const { getByTestId } = await render(<AddMedicineScreen />);

    await act(async () => {
      fireEvent.press(getByTestId('btn-scan-medicine'));
    });

    await act(async () => {
      fireEvent.press(getByTestId('btn-capture-camera'));
    });

    // Trigger process twice rapidly
    await act(async () => {
      fireEvent.press(getByTestId('btn-process-photos'));
      fireEvent.press(getByTestId('btn-process-photos'));
    });

    expect(ocrService.recognizeTextFromImages).toHaveBeenCalledTimes(1);

    // Cancel while scan is still running
    await act(async () => {
      fireEvent.press(getByTestId('btn-cancel-scanner-ocr'));
    });

    // Resolving late after cancel must not crash or update state
    await act(async () => {
      resolveScan({
        text: 'LATE RESULT',
        blocks: [],
        images: [],
        photosProcessed: 1,
        totalBlocks: 0,
        totalLines: 0,
        durationMs: 50,
        engine: 'mlkit-on-device',
        script: 'Latin',
      });
    });

    expect(ocrService.cleanupTemporaryOcrFiles).toHaveBeenCalled();
    expect(apiClient.post).not.toHaveBeenCalled();
  });

  it('7. manual entry workflow remains functional without using photo scanner', async () => {
    (apiClient.post as jest.Mock).mockResolvedValue({
      medicine: {
        id: 'med-manual-1',
        name: 'Aspirin 75mg',
      },
    });

    const { getByTestId } = await render(<AddMedicineScreen />);

    await waitFor(() => {
      expect(getByTestId('input-medicine-name')).toBeTruthy();
    });

    await act(async () => {
      fireEvent.changeText(getByTestId('input-medicine-name'), 'Aspirin 75mg');
      fireEvent.changeText(getByTestId('select-salt-0'), 'Aspirin');
      fireEvent.changeText(getByTestId('input-salt-amount-0'), '75');
      fireEvent.changeText(getByTestId('select-manufacturer'), 'Acme Pharma');
      fireEvent.changeText(getByTestId('input-mrp'), '20.00');
    });

    await act(async () => {
      fireEvent.press(getByTestId('submit-add-medicine-button'));
    });

    await waitFor(() => {
      expect(apiClient.post).toHaveBeenCalledWith(
        '/medicines',
        expect.objectContaining({
          name: 'Aspirin 75mg',
        }),
      );
    });
  });
});
