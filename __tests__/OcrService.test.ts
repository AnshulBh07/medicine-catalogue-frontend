import { Platform } from 'react-native';
import TextRecognition, {
  TextRecognitionScript,
  type TextRecognitionResult,
} from '@react-native-ml-kit/text-recognition';
import { File } from 'expo-file-system';
import { apiClient, ApiError } from '../src/services/api-client';
import { parseLocalOcrResult } from '../src/services/localOcrParser';
import {
  cleanupTemporaryOcrFiles,
  ocrService,
  OcrServiceError,
} from '../src/services/ocrService';
import type { CatalogueMatchResult } from '../src/types/ocr';

/**
 * NOTE: These tests verify service validation, error classification,
 * concurrency/cancellation guards, result normalization, and temporary file
 * cleanup using mocked native ML Kit boundaries. They do NOT substitute for
 * on-device offline ML Kit recognition verification.
 */
describe('On-Device ML Kit OCR Service (Phase 1)', () => {
  const mockRecognize = TextRecognition.recognize as jest.MockedFunction<
    typeof TextRecognition.recognize
  >;
  const MockFile = File as unknown as jest.Mock;
  const originalPlatformOs = Platform.OS;

  beforeEach(() => {
    jest.clearAllMocks();
    Object.defineProperty(Platform, 'OS', {
      value: 'android',
      configurable: true,
    });
  });

  afterAll(() => {
    Object.defineProperty(Platform, 'OS', {
      value: originalPlatformOs,
      configurable: true,
    });
  });

  it('recognizes text on-device with Latin script and preserves blocks, lines, elements, and bounding boxes', async () => {
    const nativeResponse: TextRecognitionResult = {
      text: 'DOLO-650\nParacetamol Tablets IP\nB.No: G24019',
      blocks: [
        {
          text: 'DOLO-650\nParacetamol Tablets IP',
          frame: { left: 12, top: 20, width: 320, height: 96 },
          cornerPoints: [
            { x: 12, y: 20 },
            { x: 332, y: 20 },
            { x: 332, y: 116 },
            { x: 12, y: 116 },
          ],
          recognizedLanguages: [{ languageCode: 'en' }],
          lines: [
            {
              text: 'DOLO-650',
              frame: { left: 12, top: 20, width: 180, height: 42 },
              cornerPoints: [
                { x: 12, y: 20 },
                { x: 192, y: 20 },
                { x: 192, y: 62 },
                { x: 12, y: 62 },
              ],
              recognizedLanguages: [{ languageCode: 'en' }],
              elements: [
                {
                  text: 'DOLO-650',
                  frame: { left: 12, top: 20, width: 180, height: 42 },
                },
              ],
            },
            {
              text: 'Paracetamol Tablets IP',
              frame: { left: 12, top: 72, width: 320, height: 44 },
              recognizedLanguages: [{ languageCode: 'en' }],
              elements: [
                { text: 'Paracetamol', frame: { left: 12, top: 72, width: 160, height: 44 } },
                { text: 'Tablets', frame: { left: 180, top: 72, width: 100, height: 44 } },
                { text: 'IP', frame: { left: 290, top: 72, width: 42, height: 44 } },
              ],
            },
          ],
        },
        {
          text: 'B.No: G24019',
          frame: { left: 15, top: 140, width: 200, height: 34 },
          recognizedLanguages: [{ languageCode: 'en' }],
          lines: [
            {
              text: 'B.No: G24019',
              frame: { left: 15, top: 140, width: 200, height: 34 },
              recognizedLanguages: [{ languageCode: 'en' }],
              elements: [
                { text: 'B.No:', frame: { left: 15, top: 140, width: 70, height: 34 } },
                { text: 'G24019', frame: { left: 95, top: 140, width: 120, height: 34 } },
              ],
            },
          ],
        },
      ],
    };

    mockRecognize.mockResolvedValueOnce(nativeResponse);
    const fetchSpy = jest.spyOn(global, 'fetch');

    const result = await ocrService.recognizeTextFromImages([
      {
        uri: 'file:///app/cache/ImagePicker/dolo-front.jpg',
        label: 'Front Packaging',
        mimeType: 'image/jpeg',
        isTemporary: true,
      },
    ]);

    expect(mockRecognize).toHaveBeenCalledTimes(1);
    expect(mockRecognize).toHaveBeenCalledWith(
      'file:///app/cache/ImagePicker/dolo-front.jpg',
      TextRecognitionScript.LATIN,
    );
    expect(fetchSpy).not.toHaveBeenCalled();

    expect(result.engine).toBe('mlkit-on-device');
    expect(result.script).toBe('Latin');
    expect(result.photosProcessed).toBe(1);
    expect(result.totalBlocks).toBe(2);
    expect(result.totalLines).toBe(3);
    expect(result.text).toBe('DOLO-650\nParacetamol Tablets IP\nB.No: G24019');

    // Verify structured block, line, element, and bounding-box preservation
    expect(result.blocks[0].frame).toEqual({ left: 12, top: 20, width: 320, height: 96 });
    expect(result.blocks[0].cornerPoints).toHaveLength(4);
    expect(result.blocks[0].recognizedLanguages).toEqual(['en']);
    expect(result.blocks[0].lines).toHaveLength(2);
    expect(result.blocks[0].lines[1].elements).toHaveLength(3);
    expect(result.blocks[0].lines[1].elements[0].text).toBe('Paracetamol');
    expect(result.images).toHaveLength(1);
    expect(result.images[0].label).toBe('Front Packaging');
  });

  it('aggregates multiple images while preserving per-image text and structured blocks', async () => {
    mockRecognize
      .mockResolvedValueOnce({
        text: 'DOLO-650',
        blocks: [
          {
            text: 'DOLO-650',
            frame: { left: 10, top: 10, width: 100, height: 30 },
            recognizedLanguages: [{ languageCode: 'en' }],
            lines: [
              {
                text: 'DOLO-650',
                frame: { left: 10, top: 10, width: 100, height: 30 },
                recognizedLanguages: [{ languageCode: 'en' }],
                elements: [{ text: 'DOLO-650' }],
              },
            ],
          },
        ],
      })
      .mockResolvedValueOnce({
        text: 'MRP Rs. 34.15',
        blocks: [
          {
            text: 'MRP Rs. 34.15',
            frame: { left: 20, top: 50, width: 150, height: 28 },
            recognizedLanguages: [{ languageCode: 'en' }],
            lines: [
              {
                text: 'MRP Rs. 34.15',
                frame: { left: 20, top: 50, width: 150, height: 28 },
                recognizedLanguages: [{ languageCode: 'en' }],
                elements: [{ text: 'MRP' }, { text: 'Rs.' }, { text: '34.15' }],
              },
            ],
          },
        ],
      });

    const result = await ocrService.recognizeTextFromImages([
      { uri: 'file:///app/cache/front.jpg', label: 'Front Packaging' },
      { uri: 'content://media/external/images/media/42', label: 'Back / Composition' },
    ]);

    expect(result.photosProcessed).toBe(2);
    expect(result.totalBlocks).toBe(2);
    expect(result.totalLines).toBe(2);
    expect(result.text).toBe('DOLO-650\n\nMRP Rs. 34.15');
    expect(result.images[0].text).toBe('DOLO-650');
    expect(result.images[1].text).toBe('MRP Rs. 34.15');
  });

  it('rejects with NO_TEXT_DETECTED when ML Kit returns empty text and no blocks', async () => {
    mockRecognize.mockResolvedValueOnce({ text: '   ', blocks: [] });

    await expect(
      ocrService.recognizeTextFromImages([{ uri: 'file:///app/cache/blank.jpg' }]),
    ).rejects.toMatchObject({
      name: 'OcrServiceError',
      code: 'NO_TEXT_DETECTED',
    });
  });

  it('rejects empty, remote HTTP(S), or malformed image URIs with INVALID_IMAGE_URI', async () => {
    await expect(ocrService.recognizeTextFromImages([])).rejects.toMatchObject({
      code: 'INVALID_IMAGE_URI',
    });

    await expect(
      ocrService.recognizeTextFromImages([{ uri: '   ' }]),
    ).rejects.toMatchObject({
      code: 'INVALID_IMAGE_URI',
    });

    await expect(
      ocrService.recognizeTextFromImages([{ uri: 'https://example.com/box.jpg' }]),
    ).rejects.toMatchObject({
      code: 'INVALID_IMAGE_URI',
    });

    await expect(
      ocrService.recognizeTextFromImages([{ uri: 'ftp://internal/box.jpg' }]),
    ).rejects.toMatchObject({
      code: 'INVALID_IMAGE_URI',
    });

    expect(mockRecognize).not.toHaveBeenCalled();
  });

  it('rejects unsupported file formats with UNSUPPORTED_IMAGE_FORMAT', async () => {
    await expect(
      ocrService.recognizeTextFromImages([
        { uri: 'file:///app/cache/invoice.pdf', mimeType: 'application/pdf' },
      ]),
    ).rejects.toMatchObject({
      code: 'UNSUPPORTED_IMAGE_FORMAT',
    });

    await expect(
      ocrService.recognizeTextFromImages([
        { uri: 'file:///app/cache/diagram.svg' },
      ]),
    ).rejects.toMatchObject({
      code: 'UNSUPPORTED_IMAGE_FORMAT',
    });

    expect(mockRecognize).not.toHaveBeenCalled();
  });

  it('classifies unlinked native module errors and web platform as NATIVE_MODULE_UNAVAILABLE', async () => {
    mockRecognize.mockRejectedValueOnce(
      new Error("The package '@react-native-ml-kit/text-recognition' doesn't seem to be linked."),
    );

    await expect(
      ocrService.recognizeTextFromImages([{ uri: 'file:///app/cache/box.jpg' }]),
    ).rejects.toMatchObject({
      code: 'NATIVE_MODULE_UNAVAILABLE',
    });

    Object.defineProperty(Platform, 'OS', { value: 'web', configurable: true });
    expect(ocrService.isAvailable()).toBe(false);
    await expect(
      ocrService.recognizeTextFromImages([{ uri: 'file:///app/cache/box.jpg' }]),
    ).rejects.toMatchObject({
      code: 'NATIVE_MODULE_UNAVAILABLE',
    });
  });

  it('classifies file read/bitmap errors as IMAGE_DECODE_FAILED and generic native errors as OCR_PROCESSING_FAILED', async () => {
    mockRecognize.mockRejectedValueOnce(
      new Error('java.io.FileNotFoundException: No such file or directory'),
    );

    await expect(
      ocrService.recognizeTextFromImages([{ uri: 'file:///app/cache/missing.jpg' }]),
    ).rejects.toMatchObject({
      code: 'IMAGE_DECODE_FAILED',
    });

    mockRecognize.mockRejectedValueOnce(new Error('Internal ML Kit pipeline failure'));

    await expect(
      ocrService.recognizeTextFromImages([{ uri: 'file:///app/cache/box.jpg' }]),
    ).rejects.toMatchObject({
      code: 'OCR_PROCESSING_FAILED',
    });
  });

  it('blocks repeated concurrent scan submissions with SCAN_IN_PROGRESS', async () => {
    let resolveFirst!: (val: TextRecognitionResult) => void;
    mockRecognize.mockImplementationOnce(
      () =>
        new Promise<TextRecognitionResult>((resolve) => {
          resolveFirst = resolve;
        }),
    );

    const firstPromise = ocrService.recognizeTextFromImages([
      { uri: 'file:///app/cache/box1.jpg' },
    ]);

    await expect(
      ocrService.recognizeTextFromImages([{ uri: 'file:///app/cache/box2.jpg' }]),
    ).rejects.toMatchObject({
      code: 'SCAN_IN_PROGRESS',
    });

    resolveFirst({
      text: 'CROSCIN 500',
      blocks: [
        {
          text: 'CROSCIN 500',
          lines: [{ text: 'CROSCIN 500', elements: [], recognizedLanguages: [] }],
          recognizedLanguages: [],
        },
      ],
    });

    const firstResult = await firstPromise;
    expect(firstResult.text).toBe('CROSCIN 500');
  });

  it('aborts cleanly with SCAN_CANCELLED when AbortSignal is already aborted or triggered in-flight', async () => {
    const preAborted = new AbortController();
    preAborted.abort();

    await expect(
      ocrService.recognizeTextFromImages(
        [{ uri: 'file:///app/cache/box.jpg' }],
        { signal: preAborted.signal },
      ),
    ).rejects.toBeInstanceOf(OcrServiceError);

    expect(mockRecognize).not.toHaveBeenCalled();

    const inFlightController = new AbortController();
    mockRecognize.mockImplementationOnce(async () => {
      inFlightController.abort();
      return {
        text: 'SHOULD BE IGNORED',
        blocks: [],
      };
    });

    await expect(
      ocrService.recognizeTextFromImages(
        [
          { uri: 'file:///app/cache/box1.jpg' },
          { uri: 'file:///app/cache/box2.jpg' },
        ],
        { signal: inFlightController.signal },
      ),
    ).rejects.toMatchObject({
      code: 'SCAN_CANCELLED',
    });

    // Second image must not be processed after abort
    expect(mockRecognize).toHaveBeenCalledTimes(1);
  });

  it('deletes only temporary cache OCR files and preserves gallery photos and protected URIs', () => {
    const deleteSpy = jest.fn();
    MockFile.mockImplementation((uri: string) => ({
      uri,
      exists: true,
      delete: deleteSpy,
    }));

    const deletedCount = cleanupTemporaryOcrFiles(
      [
        // Should be deleted: temporary camera capture in app cache
        {
          uri: 'file:///app/cache/ImagePicker/temp-scan-1.jpg',
          isTemporary: true,
        },
        // Must NOT be deleted: gallery photo (not temporary)
        {
          uri: 'file:///app/cache/ImagePicker/gallery-photo.jpg',
          isTemporary: false,
        },
        // Must NOT be deleted: protected URI owned by another workflow
        {
          uri: 'file:///app/cache/ImagePicker/selected-packaging.jpg',
          isTemporary: true,
        },
        // Must NOT be deleted: non-cache document path even if marked temporary
        {
          uri: 'file:///app/document/important.jpg',
          isTemporary: true,
        },
        // Must NOT be deleted: Android content:// URI
        {
          uri: 'content://media/external/images/media/99',
          isTemporary: true,
        },
      ],
      new Set(['file:///app/cache/ImagePicker/selected-packaging.jpg']),
    );

    expect(deletedCount).toBe(1);
    expect(MockFile).toHaveBeenCalledTimes(1);
    expect(MockFile).toHaveBeenCalledWith(
      'file:///app/cache/ImagePicker/temp-scan-1.jpg',
    );
    expect(deleteSpy).toHaveBeenCalledTimes(1);
  });

  it('submits structured Phase 2 fields (without images) to /ocr/match-catalogue and preserves parsed results when offline', async () => {
    const parsed = parseLocalOcrResult({
      text: 'Dolo-650 Tablets\nComposition: Paracetamol IP 650 mg\nStrip of 15 Tablets\nManufactured by: Micro Labs Limited',
      blocks: [
        {
          text: 'Dolo-650 Tablets\nComposition: Paracetamol IP 650 mg\nStrip of 15 Tablets\nManufactured by: Micro Labs Limited',
          lines: [
            { text: 'Dolo-650 Tablets', elements: [], recognizedLanguages: ['en'] },
            { text: 'Composition: Paracetamol IP 650 mg', elements: [], recognizedLanguages: ['en'] },
            { text: 'Strip of 15 Tablets', elements: [], recognizedLanguages: ['en'] },
            { text: 'Manufactured by: Micro Labs Limited', elements: [], recognizedLanguages: ['en'] },
          ],
          recognizedLanguages: ['en'],
        },
      ],
      images: [
        {
          imageUri: 'file:///app/cache/ImagePicker/dolo.jpg',
          text: 'Dolo-650 Tablets\nComposition: Paracetamol IP 650 mg\nStrip of 15 Tablets\nManufactured by: Micro Labs Limited',
          blocks: [],
          lineCount: 4,
          durationMs: 100,
        },
      ],
      photosProcessed: 1,
      totalBlocks: 1,
      totalLines: 4,
      durationMs: 100,
      engine: 'mlkit-on-device',
      script: 'Latin',
    });

    const mockServerMatch: CatalogueMatchResult = {
      outcome: 'EXACT_MATCH',
      candidates: [
        {
          medicineId: 'med-dolo-650',
          name: 'Dolo-650 Tablets',
          form: 'TABLET',
          packQuantity: 15,
          packUnit: 'TABLET',
          prescriptionRequired: false,
          composition: {
            id: 'comp-1',
            displayText: 'Paracetamol 650 MG',
            salts: [{ saltId: 'salt-1', saltName: 'Paracetamol', amount: 650, unit: 'MG' }],
          },
          manufacturer: { id: 'mfg-1', name: 'Micro Labs Limited' },
          classification: 'EXACT_MATCH',
          rankScore: 432,
          evidence: {
            medicineName: {
              status: 'EXACT',
              extractedName: 'Dolo-650 Tablets',
              catalogueName: 'Dolo-650 Tablets',
              trigramSimilarity: 1,
              tokenOverlap: 1,
              editSimilarity: 1,
              releaseProfileMismatch: false,
              notes: [],
            },
            composition: {
              status: 'EXACT',
              extractedText: 'Paracetamol IP 650 mg',
              catalogueDisplayText: 'Paracetamol 650 MG',
              matchedSalts: [],
              unmatchedExtractedSalts: [],
              unmatchedCatalogueSalts: [],
              combinationMismatch: false,
              notes: [],
            },
            strength: {
              status: 'EXACT',
              extractedDisplayText: '650 mg',
              catalogueStrengths: ['650 MG'],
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
              extractedName: 'Micro Labs Limited',
              extractedRole: 'MANUFACTURER',
              catalogueName: 'Micro Labs Limited',
              notes: [],
            },
            packSize: {
              status: 'EXACT',
              extractedDisplayText: '15 TABLET',
              catalogueQuantity: 15,
              catalogueUnit: 'TABLET',
              notes: [],
            },
          },
          criticalMismatches: [],
          lasaWarnings: [],
        },
      ],
      ambiguityReasons: [],
      missingEvidenceFields: [],
      totalCandidatesEvaluated: 1,
      scoringDisclaimer: 'Lexical and structural comparison only.',
    };

    const postSpy = jest.spyOn(apiClient, 'post').mockResolvedValueOnce(mockServerMatch);

    const onlineEnvelope = await ocrService.matchCatalogueFromParsedResult(parsed);
    expect(onlineEnvelope.available).toBe(true);
    expect(onlineEnvelope.parsed).toBe(parsed);
    expect(onlineEnvelope.matchResult?.outcome).toBe('EXACT_MATCH');

    // Verify strictly structured text payload — zero images/URIs/base64 sent
    const sentPayload = postSpy.mock.calls[0][1] as Record<string, unknown>;
    expect(postSpy.mock.calls[0][0]).toBe('/ocr/match-catalogue');
    expect(sentPayload.medicineName).toBe('Dolo-650 Tablets');
    expect(sentPayload).not.toHaveProperty('images');
    expect(sentPayload).not.toHaveProperty('uri');
    expect(sentPayload).not.toHaveProperty('base64');

    // Ambiguous and NO_MATCH responses are preserved transparently without auto-selection
    postSpy.mockResolvedValueOnce({
      ...mockServerMatch,
      outcome: 'AMBIGUOUS',
      ambiguityReasons: ['Multiple compatible candidates ranked closely.'],
    });
    const ambiguousEnvelope = await ocrService.matchCatalogueFromParsedResult(parsed);
    expect(ambiguousEnvelope.available).toBe(true);
    expect(ambiguousEnvelope.parsed).toBe(parsed);
    expect(ambiguousEnvelope.matchResult?.outcome).toBe('AMBIGUOUS');

    postSpy.mockResolvedValueOnce({
      ...mockServerMatch,
      outcome: 'NO_MATCH',
      candidates: [],
    });
    const noMatchEnvelope = await ocrService.matchCatalogueFromParsedResult(parsed);
    expect(noMatchEnvelope.available).toBe(true);
    expect(noMatchEnvelope.parsed).toBe(parsed);
    expect(noMatchEnvelope.matchResult?.outcome).toBe('NO_MATCH');
    expect(noMatchEnvelope.matchResult?.candidates).toEqual([]);

    // Offline / network failure preserves local parsed result cleanly
    postSpy.mockRejectedValueOnce(new Error('Network request failed'));
    const offlineEnvelope = await ocrService.matchCatalogueFromParsedResult(parsed);
    expect(offlineEnvelope.available).toBe(false);
    expect(offlineEnvelope.matchResult).toBeNull();
    expect(offlineEnvelope.parsed).toBe(parsed);
    expect(offlineEnvelope.unavailableReason).toMatch(/offline|unavailable/i);

    // 401 unauthorized preserves local parsed result and reports auth requirement
    postSpy.mockRejectedValueOnce(new ApiError(401, 'UNAUTHENTICATED', 'Unauthorized'));
    const unauthEnvelope = await ocrService.matchCatalogueFromParsedResult(parsed);
    expect(unauthEnvelope.available).toBe(false);
    expect(unauthEnvelope.parsed).toBe(parsed);
    expect(unauthEnvelope.unavailableReason).toMatch(/authentication required/i);

    // Empty parsed result does not perform any network call
    const emptyParsed = parseLocalOcrResult(null);
    const emptyEnvelope = await ocrService.matchCatalogueFromParsedResult(emptyParsed);
    expect(emptyEnvelope.available).toBe(false);
    expect(emptyEnvelope.matchResult).toBeNull();
    expect(emptyEnvelope.parsed).toBe(emptyParsed);
    expect(postSpy).toHaveBeenCalledTimes(5);

    // Aborted signal cancels cleanly
    const abortController = new AbortController();
    postSpy.mockImplementationOnce(async () => {
      abortController.abort();
      throw new Error('Aborted');
    });
    await expect(
      ocrService.matchCatalogueFromParsedResult(parsed, { signal: abortController.signal }),
    ).rejects.toMatchObject({ code: 'SCAN_CANCELLED' });

    postSpy.mockRestore();
  });
});
