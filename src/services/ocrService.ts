import { NativeModules, Platform } from 'react-native';
import TextRecognition, {
  TextRecognitionScript,
  type Frame as MlKitFrame,
  type Point as MlKitPoint,
  type TextBlock as MlKitTextBlock,
  type TextElement as MlKitTextElement,
  type TextLine as MlKitTextLine,
  type TextRecognitionResult as MlKitTextRecognitionResult,
} from '@react-native-ml-kit/text-recognition';
import { File, Paths } from 'expo-file-system';
import { apiClient, ApiError } from './api-client';
import { parseLocalOcrResult } from './localOcrParser';
import { executeAssistedOcrWithFallback } from './ocrAssistedClient';
import {
  buildCatalogueMatchRequestFromReconciled,
  reconcileOcrResults,
} from './ocrReconciler';
import {
  OcrServiceError,
  type AssistedOcrApiResponse,
  type AssistedOcrExecutionResult,
  type AssistedOcrOptions,
  type CatalogueMatchEnvelope,
  type CatalogueMatchRequest,
  type CatalogueMatchResult,
  type LocalOcrParseResult,
  type OcrBoundingBox,
  type OcrImageInput,
  type OcrImageRecognitionResult,
  type OcrPoint,
  type OcrRecognitionResult,
  type OcrTextBlock,
  type OcrTextElement,
  type OcrTextLine,
  type ReconciledOcrResult,
  type ReconcileOcrOptions,
} from '../types/ocr';

export type {
  AssistedOcrApiResponse,
  AssistedOcrExecutionResult,
  AssistedOcrFallbackReason,
  AssistedOcrOptions,
  OcrBoundingBox,
  OcrErrorCode,
  OcrExtractionSource,
  OcrImageInput,
  OcrImageRecognitionResult,
  OcrPoint,
  OcrRecognitionResult,
  OcrTextBlock,
  OcrTextElement,
  OcrTextLine,
  ReconciledConflictRecord,
  ReconciledField,
  ReconciledFieldName,
  ReconciledOcrFields,
  ReconciledOcrResult,
  ReconciledSourceEvidence,
  ReconciledValidationWarning,
  ReconcileOcrOptions,
  ReconciliationFieldStatus,
  ReconciliationOverallStatus,
} from '../types/ocr';
export { OcrServiceError } from '../types/ocr';

export interface OcrRecognizeOptions {
  signal?: AbortSignal;
}

const SUPPORTED_MIME_TYPES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'image/heic',
  'image/heif',
  'image/bmp',
]);

const SUPPORTED_EXTENSIONS = new Set([
  'jpg',
  'jpeg',
  'png',
  'webp',
  'heic',
  'heif',
  'bmp',
]);

const ALLOWED_LOCAL_URI_SCHEMES = ['file://', 'content://', 'ph://', 'assets-library://'];

let activeScanCount = 0;

function isValidNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function mapBoundingBox(frame?: MlKitFrame): OcrBoundingBox | undefined {
  if (!frame) return undefined;
  if (
    !isValidNumber(frame.left) ||
    !isValidNumber(frame.top) ||
    !isValidNumber(frame.width) ||
    !isValidNumber(frame.height)
  ) {
    return undefined;
  }
  return {
    left: frame.left,
    top: frame.top,
    width: frame.width,
    height: frame.height,
  };
}

function mapCornerPoints(
  points?: readonly MlKitPoint[],
): readonly OcrPoint[] | undefined {
  if (!Array.isArray(points) || points.length === 0) return undefined;
  const mapped: OcrPoint[] = [];
  for (const pt of points) {
    if (pt && isValidNumber(pt.x) && isValidNumber(pt.y)) {
      mapped.push({ x: pt.x, y: pt.y });
    }
  }
  return mapped.length > 0 ? mapped : undefined;
}

function mapLanguages(
  langs?: readonly { languageCode?: string }[],
): string[] {
  if (!Array.isArray(langs)) return [];
  const codes: string[] = [];
  for (const lang of langs) {
    if (lang && typeof lang.languageCode === 'string' && lang.languageCode.trim()) {
      codes.push(lang.languageCode.trim());
    }
  }
  return codes;
}

function mapElement(element: MlKitTextElement): OcrTextElement {
  return {
    text: typeof element.text === 'string' ? element.text : '',
    frame: mapBoundingBox(element.frame),
    cornerPoints: mapCornerPoints(element.cornerPoints),
  };
}

function mapLine(line: MlKitTextLine): OcrTextLine {
  const elements = Array.isArray(line.elements)
    ? line.elements.map(mapElement)
    : [];
  return {
    text: typeof line.text === 'string' ? line.text : '',
    frame: mapBoundingBox(line.frame),
    cornerPoints: mapCornerPoints(line.cornerPoints),
    elements,
    recognizedLanguages: mapLanguages(line.recognizedLanguages),
  };
}

function mapBlock(block: MlKitTextBlock): OcrTextBlock {
  const lines = Array.isArray(block.lines) ? block.lines.map(mapLine) : [];
  return {
    text: typeof block.text === 'string' ? block.text : '',
    frame: mapBoundingBox(block.frame),
    cornerPoints: mapCornerPoints(block.cornerPoints),
    lines,
    recognizedLanguages: mapLanguages(block.recognizedLanguages),
  };
}

function extractExtension(value?: string | null): string | null {
  if (!value) return null;
  const stripped = value.split(/[?#]/)[0];
  const lastSegment = stripped.split('/').pop() ?? '';
  const dotIndex = lastSegment.lastIndexOf('.');
  if (dotIndex <= 0 || dotIndex === lastSegment.length - 1) {
    return null;
  }
  return lastSegment.slice(dotIndex + 1).toLowerCase();
}

export function validateImageInput(input: OcrImageInput): string {
  const rawUri = typeof input?.uri === 'string' ? input.uri.trim() : '';
  if (!rawUri) {
    throw new OcrServiceError(
      'INVALID_IMAGE_URI',
      'The selected image path is empty or invalid. Please capture or choose another photo.',
    );
  }

  const lowerUri = rawUri.toLowerCase();
  if (lowerUri.startsWith('http://') || lowerUri.startsWith('https://')) {
    throw new OcrServiceError(
      'INVALID_IMAGE_URI',
      'Only local on-device packaging photos are supported for offline scanning.',
    );
  }

  const hasAllowedScheme =
    ALLOWED_LOCAL_URI_SCHEMES.some((scheme) => lowerUri.startsWith(scheme)) ||
    rawUri.startsWith('/');

  if (!hasAllowedScheme) {
    throw new OcrServiceError(
      'INVALID_IMAGE_URI',
      'Unsupported image URI. Please capture a photo with the camera or select one from the gallery.',
    );
  }

  // Validate MIME type when supplied by the image picker
  if (input.mimeType) {
    const normalizedMime = input.mimeType.toLowerCase().trim();
    if (!SUPPORTED_MIME_TYPES.has(normalizedMime)) {
      throw new OcrServiceError(
        'UNSUPPORTED_IMAGE_FORMAT',
        `Unsupported image format (${normalizedMime}). Please select a JPEG, PNG, WebP, or HEIC photo.`,
      );
    }
  }

  // Validate file extension when explicitly present on fileName or URI
  const ext = extractExtension(input.fileName) ?? extractExtension(rawUri);
  if (ext && !SUPPORTED_EXTENSIONS.has(ext)) {
    throw new OcrServiceError(
      'UNSUPPORTED_IMAGE_FORMAT',
      `Unsupported image format (.${ext}). Please select a JPEG, PNG, WebP, or HEIC photo.`,
    );
  }

  // Normalize bare absolute local paths to file:// for ML Kit InputImage
  return rawUri.startsWith('/') ? `file://${rawUri}` : rawUri;
}

function assertNotAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw new OcrServiceError('SCAN_CANCELLED', 'Scan was cancelled.');
  }
}

export function isNativeOcrModuleAvailable(): boolean {
  if (Platform.OS === 'web') {
    return false;
  }
  if (!TextRecognition || typeof TextRecognition.recognize !== 'function') {
    return false;
  }
  // In Jest tests, TextRecognition.recognize may be mocked directly without setting NativeModules.TextRecognition.
  const recognizeFn = TextRecognition.recognize as { _isMockFunction?: boolean };
  if (recognizeFn._isMockFunction) {
    return true;
  }
  return Boolean(NativeModules?.TextRecognition);
}

function classifyNativeError(error: unknown): OcrServiceError {
  if (error instanceof OcrServiceError) {
    return error;
  }

  const message =
    error instanceof Error
      ? error.message
      : typeof error === 'string'
        ? error
        : 'Unknown native OCR error';
  const normalized = message.toLowerCase();

  if (
    normalized.includes("doesn't seem to be linked") ||
    normalized.includes('native module') ||
    normalized.includes('not linked') ||
    normalized.includes('cannot read properties of undefined') ||
    normalized.includes('cannot read property')
  ) {
    return new OcrServiceError(
      'NATIVE_MODULE_UNAVAILABLE',
      'On-device OCR is unavailable in this build. Please use a native development or preview build with ML Kit bundled.',
      { cause: error },
    );
  }

  if (
    normalized.includes('no such file') ||
    normalized.includes('file not found') ||
    normalized.includes('filenotfound') ||
    normalized.includes('ioexception') ||
    normalized.includes('decode') ||
    normalized.includes('corrupt') ||
    normalized.includes('unreadable') ||
    normalized.includes('bitmap') ||
    normalized.includes('failed to open') ||
    normalized.includes('invalid image')
  ) {
    return new OcrServiceError(
      'IMAGE_DECODE_FAILED',
      'Could not read the selected image file. Please retake the photo or choose a different image.',
      { cause: error },
    );
  }

  return new OcrServiceError(
    'OCR_PROCESSING_FAILED',
    'On-device text recognition failed. Please retake a clear, well-lit photo and try again.',
    { cause: error },
  );
}

function normalizeMlKitOutput(
  raw: MlKitTextRecognitionResult | null | undefined,
  imageUri: string,
  durationMs: number,
  label?: string,
): OcrImageRecognitionResult {
  const blocks: OcrTextBlock[] = Array.isArray(raw?.blocks)
    ? raw.blocks.map(mapBlock).filter((b) => b.text.trim().length > 0 || b.lines.length > 0)
    : [];

  const lineCount = blocks.reduce((acc, block) => acc + block.lines.length, 0);

  const rawText = typeof raw?.text === 'string' ? raw.text.trim() : '';
  const fallbackText = blocks
    .map((b) => b.text.trim())
    .filter(Boolean)
    .join('\n\n');

  return {
    imageUri,
    label,
    text: rawText || fallbackText,
    blocks,
    lineCount,
    durationMs,
  };
}

function isSafeTemporaryCacheUri(uri: string): boolean {
  const normalized = uri.trim();
  if (!normalized.toLowerCase().startsWith('file://')) {
    return false;
  }

  let cacheUri: string;
  try {
    cacheUri = Paths?.cache?.uri ?? '';
  } catch {
    cacheUri = '';
  }

  if (cacheUri && normalized.startsWith(cacheUri)) {
    return true;
  }

  const lower = normalized.toLowerCase();
  return (
    lower.includes('/cache/imagepicker/') ||
    lower.includes('/caches/imagepicker/') ||
    lower.includes('/cache/experience') ||
    lower.includes('/tmp/')
  );
}

/**
 * Deletes temporary OCR image files created during a scanner session without
 * touching gallery assets or images owned by other workflows (e.g. selected
 * medicine packaging preview images).
 */
export function cleanupTemporaryOcrFiles(
  inputs: readonly OcrImageInput[],
  preservedUris: ReadonlySet<string> = new Set(),
): number {
  let deletedCount = 0;

  for (const input of inputs) {
    if (!input.isTemporary || !input.uri) {
      continue;
    }
    if (preservedUris.has(input.uri)) {
      continue;
    }
    if (!isSafeTemporaryCacheUri(input.uri)) {
      continue;
    }

    try {
      const file = new File(input.uri);
      if (file.exists) {
        file.delete();
        deletedCount += 1;
      }
    } catch {
      // Best-effort cleanup: never crash or block UX if OS already purged cache
    }
  }

  return deletedCount;
}

export const ocrService = {
  isAvailable: isNativeOcrModuleAvailable,

  /**
   * Runs on-device Google ML Kit Latin text recognition on a single local image.
   * Performs zero network calls and preserves blocks, lines, and bounding boxes.
   */
  recognizeTextFromImage: async (
    input: OcrImageInput,
    options?: OcrRecognizeOptions,
  ): Promise<OcrImageRecognitionResult> => {
    assertNotAborted(options?.signal);

    const normalizedUri = validateImageInput(input);

    if (!isNativeOcrModuleAvailable()) {
      throw new OcrServiceError(
        'NATIVE_MODULE_UNAVAILABLE',
        'On-device OCR is unavailable in this build. Please use a native development or preview build with ML Kit bundled.',
      );
    }

    assertNotAborted(options?.signal);

    const startedAt = Date.now();
    try {
      const rawResult = await TextRecognition.recognize(
        normalizedUri,
        TextRecognitionScript.LATIN,
      );
      assertNotAborted(options?.signal);

      const durationMs = Math.max(0, Date.now() - startedAt);
      return normalizeMlKitOutput(rawResult, normalizedUri, durationMs, input.label);
    } catch (error) {
      assertNotAborted(options?.signal);
      throw classifyNativeError(error);
    }
  },

  /**
   * Runs on-device Google ML Kit Latin text recognition across one or more
   * captured packaging photos. Guards against concurrent submissions and
   * preserves full structured output for Phase 2 parsing.
   */
  recognizeTextFromImages: async (
    inputs: readonly OcrImageInput[],
    options?: OcrRecognizeOptions,
  ): Promise<OcrRecognitionResult> => {
    if (activeScanCount > 0) {
      throw new OcrServiceError(
        'SCAN_IN_PROGRESS',
        'A scan is already in progress. Please wait for it to finish or cancel it first.',
      );
    }

    if (!Array.isArray(inputs) || inputs.length === 0) {
      throw new OcrServiceError(
        'INVALID_IMAGE_URI',
        'Please capture or select at least one packaging photo before scanning.',
      );
    }

    assertNotAborted(options?.signal);

    if (!isNativeOcrModuleAvailable()) {
      throw new OcrServiceError(
        'NATIVE_MODULE_UNAVAILABLE',
        'On-device OCR is unavailable in this build. Please use a native development or preview build with ML Kit bundled.',
      );
    }

    // Validate all image inputs up front before invoking native recognition
    const validatedInputs = inputs.map((item) => ({
      ...item,
      uri: validateImageInput(item),
    }));

    activeScanCount += 1;
    const startedAt = Date.now();

    try {
      const imageResults: OcrImageRecognitionResult[] = [];

      for (const item of validatedInputs) {
        assertNotAborted(options?.signal);

        const imgStart = Date.now();
        let rawResult: MlKitTextRecognitionResult;
        try {
          rawResult = await TextRecognition.recognize(
            item.uri,
            TextRecognitionScript.LATIN,
          );
        } catch (error) {
          assertNotAborted(options?.signal);
          throw classifyNativeError(error);
        }

        assertNotAborted(options?.signal);
        const imgDurationMs = Math.max(0, Date.now() - imgStart);
        imageResults.push(
          normalizeMlKitOutput(rawResult, item.uri, imgDurationMs, item.label),
        );
      }

      const combinedBlocks = imageResults.flatMap((img) => img.blocks);
      const combinedText = imageResults
        .map((img) => img.text.trim())
        .filter(Boolean)
        .join('\n\n');
      const totalLines = imageResults.reduce((acc, img) => acc + img.lineCount, 0);

      if (!combinedText) {
        throw new OcrServiceError(
          'NO_TEXT_DETECTED',
          'No printed text was detected on the packaging. Ensure good lighting, avoid glare, and try again.',
        );
      }

      return {
        text: combinedText,
        blocks: combinedBlocks,
        images: imageResults,
        photosProcessed: imageResults.length,
        totalBlocks: combinedBlocks.length,
        totalLines,
        durationMs: Math.max(0, Date.now() - startedAt),
        engine: 'mlkit-on-device',
        script: 'Latin',
      };
    } finally {
      activeScanCount = Math.max(0, activeScanCount - 1);
    }
  },

  cleanupTemporaryOcrFiles,

  /**
   * Deterministically parses Phase 1 ML Kit recognition output into structured
   * pharmacy fields on-device (Phase 2). Performs zero network or DB calls.
   */
  parseRecognitionResult: (
    result: OcrRecognitionResult | OcrImageRecognitionResult | null | undefined,
  ): LocalOcrParseResult => parseLocalOcrResult(result),

  /**
   * Builds a strictly structured, image-free catalogue matching request from a
   * Phase 2 local parse result. Returns null if no searchable fields exist.
   */
  buildCatalogueMatchRequest: (
    parsed: LocalOcrParseResult,
    maxCandidates?: number,
  ): CatalogueMatchRequest | null => {
    const medicineName = parsed.medicineName?.value?.trim() || null;
    const compositionText = parsed.compositionText?.value?.trim() || null;
    const strength = parsed.strength?.value
      ? {
          displayText: parsed.strength.value.displayText,
          components: parsed.strength.value.components.map((c) => ({
            amount: c.amount,
            unit: c.unit,
            perAmount: c.perAmount,
            perUnit: c.perUnit,
            formatted: c.formatted,
          })),
        }
      : null;
    const dosageForm = parsed.dosageForm?.value?.form ?? null;
    const packSize = parsed.packSize?.value
      ? {
          quantity: parsed.packSize.value.quantity,
          unit: parsed.packSize.value.unit,
        }
      : null;
    const manufacturer = parsed.manufacturer?.value
      ? {
          name: parsed.manufacturer.value.name,
          role: parsed.manufacturer.value.role,
          marketerName: parsed.manufacturer.value.marketerName ?? null,
        }
      : null;

    if (
      !medicineName &&
      !compositionText &&
      (!strength || strength.components.length === 0) &&
      !manufacturer?.name
    ) {
      return null;
    }

    return {
      medicineName,
      compositionText,
      strength,
      dosageForm,
      packSize,
      manufacturer,
      ...(typeof maxCandidates === 'number' ? { maxCandidates } : {}),
    };
  },

  /**
   * Submits structured Phase 2 extraction fields (never images) to
   * POST /api/v1/ocr/match-catalogue when online. When offline or unreachable,
   * preserves the local parsed result and reports matching as unavailable.
   */
  matchCatalogueFromParsedResult: async (
    parsed: LocalOcrParseResult,
    options?: { signal?: AbortSignal; maxCandidates?: number },
  ): Promise<CatalogueMatchEnvelope> => {
    const payload = ocrService.buildCatalogueMatchRequest(
      parsed,
      options?.maxCandidates,
    );

    if (!payload) {
      return {
        available: false,
        unavailableReason:
          'No searchable medicine fields were extracted locally for catalogue matching.',
        parsed,
        matchResult: null,
      };
    }

    try {
      const matchResult = await apiClient.post<CatalogueMatchResult>(
        '/ocr/match-catalogue',
        payload,
        {
          signal: options?.signal,
        },
      );

      return {
        available: true,
        unavailableReason: null,
        parsed,
        matchResult,
      };
    } catch (error) {
      if (options?.signal?.aborted) {
        throw new OcrServiceError('SCAN_CANCELLED', 'Catalogue matching was cancelled.');
      }

      const reason =
        error instanceof ApiError && error.statusCode === 401
          ? 'Authentication required for catalogue matching. Local OCR extraction was preserved.'
          : 'Catalogue matching is unavailable while offline or when the server cannot be reached. Local OCR extraction was preserved.';

      return {
        available: false,
        unavailableReason: reason,
        parsed,
        matchResult: null,
      };
    }
  },

  /**
   * Phase B: Runs opt-in backend Gemini-assisted extraction when explicitly enabled
   * and consented to, with mandatory fallback to the already-preserved local OCR result.
   */
  extractAssistedWithFallback: async (
    photos: readonly OcrImageInput[],
    recognition: OcrRecognitionResult,
    localParsed: LocalOcrParseResult,
    options?: AssistedOcrOptions,
  ): Promise<AssistedOcrExecutionResult> =>
    executeAssistedOcrWithFallback(photos, recognition, localParsed, options),

  /**
   * Phase B orchestration:
   * 1. Runs local on-device ML Kit recognition (always independent).
   * 2. Runs deterministic local TypeScript parser and emits local result immediately.
   * 3. Attempts Gemini-assisted extraction ONLY when explicitly enabled and consented to.
   * 4. Falls back cleanly to local parser output on any AI failure without losing photos or OCR text.
   */
  scanAndExtractMedicine: async (
    inputs: readonly OcrImageInput[],
    options?: AssistedOcrOptions,
  ): Promise<AssistedOcrExecutionResult> => {
    const recognition = await ocrService.recognizeTextFromImages(inputs, {
      signal: options?.signal,
    });
    const localParsed = ocrService.parseRecognitionResult(recognition);

    // Expose local OCR immediately so it is preserved while any opt-in AI request is pending
    options?.onLocalResultReady?.(recognition, localParsed);

    return executeAssistedOcrWithFallback(inputs, recognition, localParsed, options);
  },

  /**
   * Phase C: Deterministically reconciles local ML Kit parser output with optional
   * validated Gemini extraction output without mutating either source object.
   */
  reconcileResults: (
    localParsed: LocalOcrParseResult,
    aiResponse: AssistedOcrApiResponse | null,
    options?: ReconcileOcrOptions,
  ): ReconciledOcrResult => reconcileOcrResults(localParsed, aiResponse, options),

  /**
   * Phase C safety bridge to Phase 3.1 catalogue matching: builds a strictly filtered
   * CatalogueMatchRequest excluding unresolved conflicts and AI-only uncertain composition/strength.
   */
  buildCatalogueMatchRequestFromReconciled: (
    reconciled: ReconciledOcrResult,
    maxCandidates?: number,
  ): CatalogueMatchRequest | null =>
    buildCatalogueMatchRequestFromReconciled(reconciled, maxCandidates),
};
