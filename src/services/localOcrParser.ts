import type {
  CompositionSaltUnit,
  MedicineForm,
  MedicinePackUnit,
} from '../types/models';
import type {
  LocalOcrParseResult,
  OcrAmbiguousField,
  OcrBoundingBox,
  OcrExtractedDate,
  OcrExtractedDosageForm,
  OcrExtractedField,
  OcrExtractedManufacturer,
  OcrExtractedMrp,
  OcrExtractedPackSize,
  OcrExtractedStrength,
  OcrExtractionStatus,
  OcrFieldCandidate,
  OcrFieldConflict,
  OcrImageRecognitionResult,
  OcrParseFieldName,
  OcrRecognitionResult,
  OcrStrengthComponent,
  OcrTextBlock,
  OcrValidationError,
} from '../types/ocr';

export type LocalOcrParserInput =
  | OcrRecognitionResult
  | OcrImageRecognitionResult
  | readonly OcrImageRecognitionResult[]
  | null
  | undefined;

interface NormalizedLine {
  raw: string;
  normalized: string;
  sourceImageIndex: number;
  frame?: OcrBoundingBox;
  lineIndex: number;
}

interface PerImageExtraction {
  sourceImageIndex: number;
  medicineName: OcrExtractedField<string> | null;
  compositionText: OcrExtractedField<string> | null;
  strength: OcrExtractedField<OcrExtractedStrength> | null;
  dosageForm: OcrExtractedField<OcrExtractedDosageForm> | null;
  packSize: OcrExtractedField<OcrExtractedPackSize> | null;
  batchNumber: OcrExtractedField<string> | null;
  manufacturingDate: OcrExtractedField<OcrExtractedDate> | null;
  expiryDate: OcrExtractedField<OcrExtractedDate> | null;
  mrp: OcrExtractedField<OcrExtractedMrp> | null;
  manufacturer: OcrExtractedField<OcrExtractedManufacturer> | null;
  storageInstructions: OcrExtractedField<string> | null;
  scheduleWarning: OcrExtractedField<string> | null;
  prescriptionRequired: OcrExtractedField<boolean> | null;
  mfgLicenseNumber: OcrExtractedField<string> | null;
  dosageDirectionsPrinted: OcrExtractedField<string> | null;
  safetyCautionsPrinted: OcrExtractedField<string> | null;
  concentrationBasis: OcrExtractedField<{
    rawText: string;
    perAmount: number;
    perUnit: CompositionSaltUnit;
    rawPerUnit: string;
  }> | null;
  ambiguousFields: OcrAmbiguousField[];
  validationErrors: OcrValidationError[];
}

const ALL_PARSE_FIELDS: readonly OcrParseFieldName[] = [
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
];

const MONTH_NAME_MAP: Record<string, number> = {
  jan: 1,
  january: 1,
  feb: 2,
  february: 2,
  mar: 3,
  march: 3,
  apr: 4,
  april: 4,
  may: 5,
  jun: 6,
  june: 6,
  jul: 7,
  july: 7,
  aug: 8,
  august: 8,
  sep: 9,
  sept: 9,
  september: 9,
  oct: 10,
  october: 10,
  nov: 11,
  november: 11,
  dec: 12,
  december: 12,
};

const DOSAGE_FORM_PATTERNS: ReadonlyArray<{
  pattern: RegExp;
  form: MedicineForm;
}> = [
  { pattern: /\b(?:film[\s-]?coated\s+|uncoated\s+|chewable\s+|dispersible\s+|sustained[\s-]?release\s+|extended[\s-]?release\s+)?tablets?\b/i, form: 'TABLET' },
  { pattern: /\b(?:hard\s+gelatin\s+|soft\s+gelatin\s+|gastro[\s-]?resistant\s+)?capsules?\b/i, form: 'CAPSULE' },
  { pattern: /\b(?:oral\s+|dry\s+)?suspension\b|\bsusp\.?(?=\s|$)/i, form: 'SUSPENSION' },
  { pattern: /\bsyrup\b/i, form: 'SYRUP' },
  { pattern: /\binjection\b|\binj\.?(?=\s|$)/i, form: 'INJECTION' },
  { pattern: /\b(?:eye|ear|nasal|oral|pediatric|paediatric)?\s*drops\b/i, form: 'DROPS' },
  { pattern: /\bcream\b/i, form: 'CREAM' },
  { pattern: /\bointment\b|\boint\.?(?=\s|$)/i, form: 'OINTMENT' },
  { pattern: /\bgel\b/i, form: 'GEL' },
  { pattern: /\b(?:oral\s+|dry\s+)?powder\b/i, form: 'POWDER' },
  { pattern: /\b(?:oral\s+|topical\s+|iv\s+|infusion\s+)?solution\b/i, form: 'SOLUTION' },
  { pattern: /\b(?:nasal\s+|oral\s+|topical\s+)?spray\b/i, form: 'SPRAY' },
  { pattern: /\binhaler\b/i, form: 'INHALER' },
  { pattern: /\blotion\b/i, form: 'LOTION' },
  { pattern: /\b(?:tabs?\.?)\b/i, form: 'TABLET' },
  { pattern: /\b(?:caps?\.?)\b/i, form: 'CAPSULE' },
];

/* -------------------------------------------------------------------------- */
/* Stage 1: Normalization & Reading-Order Reconstruction                       */
/* -------------------------------------------------------------------------- */

export function normalizeWhitespace(text: string): string {
  return text
    .replace(/\u00A0/g, ' ')
    .replace(/[ \t]+/g, ' ')
    .replace(/\s*([:;])\s*/g, '$1 ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Applies O/0 and I/1 character confusion fixes strictly within tokens
 * already known to be numeric (e.g., price digits, date digits, strength numbers).
 */
export function normalizeNumericToken(token: string): string {
  return token
    .trim()
    .replace(/[Oo]/g, '0')
    .replace(/[Il|]/g, '1')
    .replace(/,/g, '');
}

/**
 * Collapses repeated dotted leader runs (e.g. "Amoxycillin ...... 500 mg.")
 * without disturbing decimal points (1.16, 257.00) or standard abbreviations (I.P., Eq. to).
 */
export function normalizeDottedLeaders(text: string): string {
  return text
    .replace(/\.{3,}/g, ' ')
    .replace(/(?:\.\s+){2,}\./g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function isOcrRecognitionResult(
  input: LocalOcrParserInput,
): input is OcrRecognitionResult {
  return Boolean(
    input &&
      typeof input === 'object' &&
      !Array.isArray(input) &&
      'images' in input &&
      Array.isArray(input.images),
  );
}

function normalizeImagesList(
  input: LocalOcrParserInput,
): { images: OcrImageRecognitionResult[]; originalText: string } {
  if (!input) {
    return { images: [], originalText: '' };
  }

  if (Array.isArray(input)) {
    const images = input.filter(Boolean);
    const originalText = images
      .map((img) => img.text?.trim() ?? '')
      .filter(Boolean)
      .join('\n\n');
    return { images, originalText };
  }

  if (isOcrRecognitionResult(input)) {
    const images =
      input.images.length > 0
        ? input.images
        : input.text.trim() || input.blocks.length > 0
          ? [
              {
                imageUri: '',
                text: input.text,
                blocks: input.blocks,
                lineCount: input.totalLines,
                durationMs: input.durationMs,
              },
            ]
          : [];
    return { images, originalText: input.text ?? '' };
  }

  const single = input as OcrImageRecognitionResult;
  return {
    images: [single],
    originalText: single.text ?? '',
  };
}

function sortLinesBySpatialOrder(
  lines: Array<{ raw: string; frame?: OcrBoundingBox; originalIndex: number }>,
): Array<{ raw: string; frame?: OcrBoundingBox; originalIndex: number }> {
  const hasFrames = lines.some((l) => l.frame !== undefined);
  if (!hasFrames) {
    return lines;
  }

  return [...lines].sort((a, b) => {
    if (a.frame && b.frame) {
      const bandTolerance = Math.max(
        10,
        Math.min(a.frame.height, b.frame.height) * 0.5,
      );
      if (Math.abs(a.frame.top - b.frame.top) > bandTolerance) {
        return a.frame.top - b.frame.top;
      }
      if (a.frame.left !== b.frame.left) {
        return a.frame.left - b.frame.left;
      }
    }
    return a.originalIndex - b.originalIndex;
  });
}

function extractLinesFromBlocks(
  blocks: readonly OcrTextBlock[],
): Array<{ raw: string; frame?: OcrBoundingBox; originalIndex: number }> {
  const collected: Array<{ raw: string; frame?: OcrBoundingBox; originalIndex: number }> = [];
  let idx = 0;

  for (const block of blocks) {
    if (Array.isArray(block.lines) && block.lines.length > 0) {
      for (const line of block.lines) {
        if (typeof line.text === 'string' && line.text.trim()) {
          collected.push({
            raw: line.text.trim(),
            frame: line.frame ?? block.frame,
            originalIndex: idx++,
          });
        }
      }
    } else if (typeof block.text === 'string' && block.text.trim()) {
      for (const splitLine of block.text.split(/\r?\n/)) {
        if (splitLine.trim()) {
          collected.push({
            raw: splitLine.trim(),
            frame: block.frame,
            originalIndex: idx++,
          });
        }
      }
    }
  }

  return sortLinesBySpatialOrder(collected);
}

/**
 * Reconstructs clean, deduplicated reading-order lines for a single image,
 * rejoining hyphen-broken words across lines without altering original text.
 */
function buildNormalizedImageLines(
  image: OcrImageRecognitionResult,
  sourceImageIndex: number,
): NormalizedLine[] {
  let rawLines =
    Array.isArray(image.blocks) && image.blocks.length > 0
      ? extractLinesFromBlocks(image.blocks)
      : [];

  if (rawLines.length === 0 && typeof image.text === 'string' && image.text.trim()) {
    rawLines = image.text
      .split(/\r?\n/)
      .map((line, i) => ({ raw: line.trim(), originalIndex: i }))
      .filter((l) => l.raw.length > 0);
  }

  // Rejoin hyphenated broken words across adjacent lines (e.g. "Paracet-\namol" -> "Paracetamol")
  const merged: Array<{ raw: string; frame?: OcrBoundingBox }> = [];
  for (let i = 0; i < rawLines.length; i++) {
    const current = rawLines[i];
    if (
      /[A-Za-z]-$/.test(current.raw) &&
      i + 1 < rawLines.length &&
      /^[a-z]/.test(rawLines[i + 1].raw)
    ) {
      merged.push({
        raw: `${current.raw.slice(0, -1)}${rawLines[i + 1].raw}`,
        frame: current.frame,
      });
      i += 1;
    } else {
      merged.push({ raw: current.raw, frame: current.frame });
    }
  }

  // Deduplicate identical lines from overlapping OCR blocks within the same image
  const seen = new Set<string>();
  const result: NormalizedLine[] = [];

  for (const item of merged) {
    const normalized = normalizeWhitespace(item.raw);
    if (!normalized) continue;
    const dedupKey = normalized.toLowerCase();
    if (seen.has(dedupKey)) continue;
    seen.add(dedupKey);
    result.push({
      raw: item.raw,
      normalized,
      sourceImageIndex,
      frame: item.frame,
      lineIndex: result.length,
    });
  }

  return result;
}

/* -------------------------------------------------------------------------- */
/* Stage 2: Dedicated Field Extractors                                         */
/* -------------------------------------------------------------------------- */

function getLineWithContinuation(lines: readonly NormalizedLine[], index: number): string {
  const current = lines[index].normalized;
  const next = lines[index + 1]?.normalized;
  if (!next) return current;
  return `${current} ${next}`;
}

/**
 * Strips Devanagari / Hindi bilingual helper labels (e.g., "घान संख्या", "निर्माण तिथि",
 * "अवसान तिथि", "अधिकतम खुदरा मूल्य (सभी कर सहित)") so English label->value extractors
 * work cleanly on Indian bilingual bottle and carton labels.
 */
function stripBilingualDevanagari(text: string): string {
  return text
    .replace(/[\u0900-\u097F]+/g, ' ')
    .replace(/\(\s*\)/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function extractBatchNumberFromLines(
  lines: readonly NormalizedLine[],
  sourceImageIndex: number,
): OcrExtractedField<string> | null {
  const labelPattern =
    /\b(?:batch\s*(?:no\.?|number|#)?|b\.?\s*no\.?|b\s*\/\s*n\.?|b\.?\s*n\.?|lot\s*(?:no\.?|number|#)?)\s*[:.#-]?\s*([A-Za-z0-9][A-Za-z0-9\-_/]{1,23})/i;

  const stopWords = new Set([
    'mfg',
    'mfd',
    'exp',
    'expiry',
    'mrp',
    'date',
    'no',
    'number',
    'lot',
    'batch',
    'rs',
    'inr',
  ]);

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const cleanLine = stripBilingualDevanagari(line.normalized);
    const match = cleanLine.match(labelPattern);
    if (match && match[1]) {
      const candidate = match[1].replace(/[.,;:]+$/, '');
      if (
        candidate.length >= 2 &&
        !stopWords.has(candidate.toLowerCase()) &&
        !/^\d{2}\/\d{2,4}$/.test(candidate)
      ) {
        return {
          value: candidate.toUpperCase(),
          sourceImageIndex,
          matchedText: match[0].trim(),
          confidence: null,
        };
      }
    }

    // Label-only line (including bilingual Hindi sub-line) followed by batch code on next 1..2 lines
    const labelOnlyPattern =
      /^(?:batch\s*(?:no\.?|number|#)?|b\.?\s*no\.?|b\s*\/\s*n\.?|lot\s*(?:no\.?|number|#)?)\s*[:.#-]?$/i;
    if (labelOnlyPattern.test(cleanLine) && i + 1 < lines.length) {
      for (let look = i + 1; look <= Math.min(lines.length - 1, i + 2); look++) {
        const nextCleaned = stripBilingualDevanagari(lines[look].normalized);
        if (!nextCleaned) continue;
        const nextToken = nextCleaned.split(/\s+/)[0]?.replace(/[.,;:]+$/, '') ?? '';
        if (
          /^[A-Za-z0-9][A-Za-z0-9\-_/]{1,23}$/.test(nextToken) &&
          !stopWords.has(nextToken.toLowerCase()) &&
          !/^\d{2}\/\d{2,4}$/.test(nextToken)
        ) {
          return {
            value: nextToken.toUpperCase(),
            sourceImageIndex,
            matchedText: `${line.raw} ${nextToken}`,
            confidence: null,
          };
        }
        break;
      }
    }
  }

  return null;
}

function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function expandTwoDigitYear(yy: number): number {
  return yy >= 70 ? 1900 + yy : 2000 + yy;
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function parseDateValue(
  rawDateFragment: string,
): { date: OcrExtractedDate | null; error?: { code: string; message: string } } {
  const trimmed = rawDateFragment.trim().replace(/[.,;:]+$/, '');
  if (!trimmed) {
    return { date: null };
  }

  // 1. ISO Full Date: YYYY-MM-DD or YYYY/MM/DD
  const isoFull = trimmed.match(
    /^([0-9OoIl|]{4})[-/.]([0-9OoIl|]{1,2})[-/.]([0-9OoIl|]{1,2})\b/,
  );
  if (isoFull) {
    const year = Number(normalizeNumericToken(isoFull[1]));
    const month = Number(normalizeNumericToken(isoFull[2]));
    const day = Number(normalizeNumericToken(isoFull[3]));
    if (year < 1970 || year > 2100 || month < 1 || month > 12) {
      return {
        date: null,
        error: {
          code: 'INVALID_CALENDAR_DATE',
          message: `Invalid calendar date "${isoFull[0]}"`,
        },
      };
    }
    if (day < 1 || day > daysInMonth(year, month)) {
      return {
        date: null,
        error: {
          code: 'INVALID_CALENDAR_DATE',
          message: `Invalid day in date "${isoFull[0]}"`,
        },
      };
    }
    return {
      date: {
        year,
        month,
        day,
        precision: 'FULL_DATE',
        normalized: `${year}-${pad2(month)}-${pad2(day)}`,
        rawText: isoFull[0],
      },
    };
  }

  // 2. Named Month with Day: DD MMM YYYY or DD-MMM-YYYY
  const dayMonthName = trimmed.match(
    /^([0-9OoIl|]{1,2})[\s./-]+([A-Za-z]{3,9})[\s.,/-]+([0-9OoIl|]{2,4})\b/,
  );
  if (dayMonthName) {
    const monthNum = MONTH_NAME_MAP[dayMonthName[2].toLowerCase()];
    if (monthNum) {
      const day = Number(normalizeNumericToken(dayMonthName[1]));
      const rawYear = Number(normalizeNumericToken(dayMonthName[3]));
      const year = dayMonthName[3].length === 2 ? expandTwoDigitYear(rawYear) : rawYear;
      if (year < 1970 || year > 2100 || day < 1 || day > daysInMonth(year, monthNum)) {
        return {
          date: null,
          error: {
            code: 'INVALID_CALENDAR_DATE',
            message: `Invalid calendar date "${dayMonthName[0]}"`,
          },
        };
      }
      return {
        date: {
          year,
          month: monthNum,
          day,
          precision: 'FULL_DATE',
          normalized: `${year}-${pad2(monthNum)}-${pad2(day)}`,
          rawText: dayMonthName[0],
        },
      };
    }
  }

  // 3. Named Month + Year: MAR 2027, FEB.26, OCT-2025, JANUARY 2027
  const monthNameYear = trimmed.match(
    /^([A-Za-z]{3,9})[\s.,/-]+([0-9OoIl|]{2,4})\b/,
  );
  if (monthNameYear) {
    const monthNum = MONTH_NAME_MAP[monthNameYear[1].toLowerCase()];
    if (monthNum) {
      const rawYear = Number(normalizeNumericToken(monthNameYear[2]));
      const year = monthNameYear[2].length === 2 ? expandTwoDigitYear(rawYear) : rawYear;
      if (year < 1970 || year > 2100) {
        return {
          date: null,
          error: {
            code: 'INVALID_CALENDAR_DATE',
            message: `Invalid year in date "${monthNameYear[0]}"`,
          },
        };
      }
      return {
        date: {
          year,
          month: monthNum,
          day: null,
          precision: 'MONTH_YEAR',
          normalized: `${year}-${pad2(monthNum)}`,
          rawText: monthNameYear[0],
        },
      };
    }
  }

  // 4. Full numeric date: DD/MM/YYYY, DD-MM-YYYY, DD/MM/YY, DD-MM-YY
  const dmyFull = trimmed.match(
    /^([0-9OoIl|]{1,2})[/.-]([0-9OoIl|]{1,2})[/.-]([0-9OoIl|]{2,4})\b/,
  );
  if (dmyFull) {
    const part1 = Number(normalizeNumericToken(dmyFull[1]));
    const part2 = Number(normalizeNumericToken(dmyFull[2]));
    const rawYearStr = normalizeNumericToken(dmyFull[3]);
    if (rawYearStr.length !== 2 && rawYearStr.length !== 4) {
      return {
        date: null,
        error: {
          code: 'INVALID_CALENDAR_DATE',
          message: `Invalid year format in date "${dmyFull[0]}"`,
        },
      };
    }
    const rawYear = Number(rawYearStr);
    const year = rawYearStr.length === 2 ? expandTwoDigitYear(rawYear) : rawYear;
    if (year < 1970 || year > 2100 || part2 < 1 || part2 > 12) {
      return {
        date: null,
        error: {
          code: 'INVALID_CALENDAR_DATE',
          message: `Invalid calendar date "${dmyFull[0]}"`,
        },
      };
    }
    if (part1 < 1 || part1 > daysInMonth(year, part2)) {
      return {
        date: null,
        error: {
          code: 'INVALID_CALENDAR_DATE',
          message: `Invalid day in date "${dmyFull[0]}"`,
        },
      };
    }
    return {
      date: {
        year,
        month: part2,
        day: part1,
        precision: 'FULL_DATE',
        normalized: `${year}-${pad2(part2)}-${pad2(part1)}`,
        rawText: dmyFull[0],
      },
    };
  }

  // 5. Numeric Month/Year: MM/YYYY, MM-YYYY, MM/YY, MM.YY (never match prefix of 3-part DD/MM/YY)
  const myNumeric = trimmed.match(
    /^([0-9OoIl|]{1,2})[/.-]([0-9OoIl|]{2,4})(?![/.-][0-9OoIl|])\b/,
  );
  if (myNumeric) {
    const month = Number(normalizeNumericToken(myNumeric[1]));
    const rawYearStr = normalizeNumericToken(myNumeric[2]);
    if (rawYearStr.length !== 2 && rawYearStr.length !== 4) {
      return {
        date: null,
        error: {
          code: 'INVALID_CALENDAR_DATE',
          message: `Invalid year format in date "${myNumeric[0]}"`,
        },
      };
    }
    const rawYear = Number(rawYearStr);
    const year = rawYearStr.length === 2 ? expandTwoDigitYear(rawYear) : rawYear;
    if (month < 1 || month > 12 || year < 1970 || year > 2100) {
      return {
        date: null,
        error: {
          code: 'INVALID_CALENDAR_DATE',
          message: `Invalid calendar month/year "${myNumeric[0]}"`,
        },
      };
    }
    return {
      date: {
        year,
        month,
        day: null,
        precision: 'MONTH_YEAR',
        normalized: `${year}-${pad2(month)}`,
        rawText: myNumeric[0],
      },
    };
  }

  // 6. ISO Month/Year: YYYY-MM
  const ymNumeric = trimmed.match(/^([0-9OoIl|]{4})[/.-]([0-9OoIl|]{1,2})\b/);
  if (ymNumeric) {
    const year = Number(normalizeNumericToken(ymNumeric[1]));
    const month = Number(normalizeNumericToken(ymNumeric[2]));
    if (month < 1 || month > 12 || year < 1970 || year > 2100) {
      return {
        date: null,
        error: {
          code: 'INVALID_CALENDAR_DATE',
          message: `Invalid calendar month/year "${ymNumeric[0]}"`,
        },
      };
    }
    return {
      date: {
        year,
        month,
        day: null,
        precision: 'MONTH_YEAR',
        normalized: `${year}-${pad2(month)}`,
        rawText: ymNumeric[0],
      },
    };
  }

  return {
    date: null,
    error: {
      code: 'UNRECOGNIZED_DATE_FORMAT',
      message: `Unable to parse date value "${trimmed}"`,
    },
  };
}

export function extractDatesFromLines(
  lines: readonly NormalizedLine[],
  sourceImageIndex: number,
): {
  manufacturingDate: OcrExtractedField<OcrExtractedDate> | null;
  expiryDate: OcrExtractedField<OcrExtractedDate> | null;
  validationErrors: OcrValidationError[];
} {
  let manufacturingDate: OcrExtractedField<OcrExtractedDate> | null = null;
  let expiryDate: OcrExtractedField<OcrExtractedDate> | null = null;
  const validationErrors: OcrValidationError[] = [];

  const mfgPattern =
    /\b(?:(?:mfd\b(?:\s+(?:dt\.?|date))?|mfg\b(?:\s+(?:dt\.?|date))?|date\s+of\s+mfg\.?|manufactured\s+on|dom)(?!\s*(?:dt\.?|date)\b)(?:\s*[:.-]\s*|\s+)|(?:mfd|mfg)\.(?:\s*(?:dt\.?|date))?(?!\s*(?:dt\.?|date)\b)\s*[:.-]?\s*)([A-Za-z0-9OoIl|]+(?:[\s.,/-]+[A-Za-z0-9OoIl|]+){1,2})/i;
  const expPattern =
    /\b(?:(?:expiry(?:\s+(?:dt\.?|date))?|exp\b(?:\s+(?:dt\.?|date))?|use\s+before|best\s+before|doe)(?!\s*(?:dt\.?|date)\b)(?:\s*[:.-]\s*|\s+)|exp\.(?:\s*(?:dt\.?|date))?(?!\s*(?:dt\.?|date)\b)\s*[:.-]?\s*)([A-Za-z0-9OoIl|]+(?:[\s.,/-]+[A-Za-z0-9OoIl|]+){1,2})/i;

  const mfgLabelOnly = /^(?:mfd\.?|mfg\.?\s*(?:dt\.?|date)?|date\s+of\s+mfg\.?|dom)\s*[:.-]?$/i;
  const expLabelOnly =
    /^(?:expiry(?:\s+(?:dt\.?|date))?|exp\.(?:\s*(?:dt\.?|date))?|exp(?:\s+(?:dt\.?|date))?|use\s+before|best\s+before|doe)\s*[:.-]?$/i;

  const isDateOrFieldLabel = (value: string): boolean => {
    const cleaned = value.trim().replace(/^[,;:.-]+|[,;:.-]+$/g, '').trim();
    if (!cleaned) return true;
    return (
      expLabelOnly.test(cleaned) ||
      mfgLabelOnly.test(cleaned) ||
      /^(?:dt\.?|date)$/i.test(cleaned) ||
      /^(?:batch|b\.?\s*no|lot|m\.?\s*r\.?\s*p\.?|max(?:imum)?\.?\s*retail\s*price|mfg|mfd|exp|expiry|use\s+before|best\s+before)\b/i.test(
        cleaned,
      )
    );
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const cleanLine = stripBilingualDevanagari(line.normalized);

    // Skip "Mfd. by" / "Mfd. in India by" / "Mfg. by" manufacturer lines and "Mfg. Lic. No." license lines
    const isMfgByLine = /\b(?:mfd\.?|mfg\.?)(?:\s+in\s+[a-z\s]{2,20})?\s+by\b/i.test(
      cleanLine,
    );
    const isMfgLicLine = /\bmfg\.?\s*lic\.?(?:\s*no\.?)?\b/i.test(cleanLine);

    if (!manufacturingDate && !isMfgByLine && !isMfgLicLine) {
      let fragment: string | null = null;
      let matchedText = line.raw;
      const match = cleanLine.match(mfgPattern);
      if (match && match[1]) {
        // Stop before inline EXP label if present
        const candidate = match[1]
          .split(/\b(?:expiry|exp\.?|mrp|max(?:imum)?\.?\s*retail\s*price|batch|b\.?no)\b/i)[0]
          .trim();
        if (candidate && !isDateOrFieldLabel(candidate)) {
          fragment = candidate;
          matchedText = match[0].trim();
        }
      } else if (mfgLabelOnly.test(cleanLine) && i + 1 < lines.length) {
        for (let look = i + 1; look <= Math.min(lines.length - 1, i + 2); look++) {
          const nextCandidate = stripBilingualDevanagari(lines[look].normalized);
          if (!nextCandidate) continue;
          if (!isDateOrFieldLabel(nextCandidate)) {
            fragment = nextCandidate;
            matchedText = `${line.raw} ${lines[look].raw}`;
          }
          break;
        }
      }

      if (fragment) {
        const parsed = parseDateValue(fragment);
        if (parsed.date) {
          manufacturingDate = {
            value: parsed.date,
            sourceImageIndex,
            matchedText,
            confidence: null,
          };
        } else if (parsed.error) {
          validationErrors.push({
            field: 'manufacturingDate',
            code: parsed.error.code,
            message: parsed.error.message,
            sourceImageIndex,
            matchedText,
          });
        }
      }
    }

    if (!expiryDate) {
      let fragment: string | null = null;
      let matchedText = line.raw;
      const match = cleanLine.match(expPattern);
      if (match && match[1]) {
        const candidate = match[1]
          .split(/\b(?:mfg|mfd|expiry|exp\.?|mrp|max(?:imum)?\.?\s*retail\s*price|batch|b\.?no)\b/i)[0]
          .trim();
        if (candidate && !isDateOrFieldLabel(candidate)) {
          fragment = candidate;
          matchedText = match[0].trim();
        }
      } else if (expLabelOnly.test(cleanLine) && i + 1 < lines.length) {
        for (let look = i + 1; look <= Math.min(lines.length - 1, i + 2); look++) {
          const nextCandidate = stripBilingualDevanagari(lines[look].normalized);
          if (!nextCandidate) continue;
          if (!isDateOrFieldLabel(nextCandidate)) {
            fragment = nextCandidate;
            matchedText = `${line.raw} ${lines[look].raw}`;
          }
          break;
        }
      }

      if (fragment) {
        const parsed = parseDateValue(fragment);
        if (parsed.date) {
          expiryDate = {
            value: parsed.date,
            sourceImageIndex,
            matchedText,
            confidence: null,
          };
        } else if (parsed.error) {
          validationErrors.push({
            field: 'expiryDate',
            code: parsed.error.code,
            message: parsed.error.message,
            sourceImageIndex,
            matchedText,
          });
        }
      }
    }
  }

  return { manufacturingDate, expiryDate, validationErrors };
}

export function extractMrpFromLines(
  lines: readonly NormalizedLine[],
  sourceImageIndex: number,
): {
  mrp: OcrExtractedField<OcrExtractedMrp> | null;
  validationErrors: OcrValidationError[];
} {
  const validationErrors: OcrValidationError[] = [];

  // Explicitly ignore commercial/invoice non-MRP price lines
  const nonMrpPricePattern =
    /\b(?:gst|cgst|sgst|igst|discount|disc\.?|ptr|pts|purchase\s+rate|net\s+rate|net\s+amount|total\s+amount|grand\s+total|sub\s*total|bill\s+amount|taxable)\b/i;

  const mrpLabelPattern =
    /\b(?:m\.?\s*r\.?\s*p\.?|max(?:imum)?\.?\s*retail\s*price)\b(?:[^0-9OoIl|₹\n]{0,60}?)?(₹|rs\.?|inr)?\s*[:.-]?\s*([0-9OoIl|,]+(?:\.[0-9OoIl|]{1,2})?)/i;

  const mrpLabelOnly =
    /^(?:m\.?\s*r\.?\s*p\.?|max(?:imum)?\.?\s*retail\s*price)(?:\s*(?:₹|rs\.?|inr))?(?:\s*[:.-]?\s*\(?incl(?:usive|\.)?\s*of\s*all\s*taxes\)?)?\s*[:.-]?$/i;

  const stripMrpTaxParens = (s: string): string =>
    s
      .replace(/\(\s*(?:incl(?:usive|\.)?\s*(?:of\s+all\s+taxes|gst)|all\s+taxes)?\s*\)/gi, ' ')
      .replace(/\s+/g, ' ')
      .trim();

  const detectPriceBasis = (
    context: string,
  ): 'PER_PACK' | 'PER_UNIT' | 'UNKNOWN' => {
    if (
      /\bper\s+(?:strip|pack|box|bottle|tube|vial|sachet|\d+\s*(?:tabs?|tablets?|caps?|capsules?))\b/i.test(
        context,
      )
    ) {
      return 'PER_PACK';
    }
    if (/\bper\s+(?:tablet|tab|capsule|cap|unit)\b|\beach\b/i.test(context)) {
      return 'PER_UNIT';
    }
    return 'UNKNOWN';
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const cleanLine = stripMrpTaxParens(stripBilingualDevanagari(line.normalized));

    // If line has GST/Discount/Total AND does NOT explicitly say MRP, skip it
    if (nonMrpPricePattern.test(cleanLine) && !/\b(?:m\.?\s*r\.?\s*p\.?|max(?:imum)?\.?\s*retail\s*price)\b/i.test(cleanLine)) {
      continue;
    }

    const match = cleanLine.match(mrpLabelPattern);
    if (match && match[2]) {
      // Never extract the quantity in "Per 10 Tablets" / "Per 15 Caps" as MRP
      const matchTextLower = match[0].toLowerCase();
      if (/\bper\s+[0-9ooil|]+(?:\.[0-9ooil|]+)?\s*$/i.test(matchTextLower)) {
        continue;
      }
      const normalizedAmountStr = normalizeNumericToken(match[2]);
      const amount = Number(normalizedAmountStr);
      if (!Number.isFinite(amount) || amount <= 0) {
        validationErrors.push({
          field: 'mrp',
          code: 'INVALID_MRP_VALUE',
          message: `Invalid MRP numeric value "${match[2]}"`,
          sourceImageIndex,
          matchedText: match[0].trim(),
        });
        continue;
      }

      const rawCurrency = match[1]?.trim() ?? null;
      const currency: 'INR' | null = rawCurrency ? 'INR' : null;
      const currencySymbol = rawCurrency
        ? rawCurrency === '₹'
          ? '₹'
          : rawCurrency.toUpperCase().startsWith('INR')
            ? 'INR'
            : 'Rs.'
        : null;

      const contextText = getLineWithContinuation(lines, i);
      const priceBasis = detectPriceBasis(contextText);

      return {
        mrp: {
          value: {
            amount: Number(amount.toFixed(2)),
            currency,
            currencySymbol,
            priceBasis,
            formatted: `${currencySymbol ? `${currencySymbol} ` : ''}${amount.toFixed(2)}`,
          },
          sourceImageIndex,
          matchedText: match[0].trim(),
          confidence: null,
        },
        validationErrors,
      };
    }

    // Label-only MRP line (possibly followed by "(inclusive of all taxes)" / Hindi sub-line) followed by price
    if (mrpLabelOnly.test(cleanLine) && i + 1 < lines.length) {
      const headerHasCurrency = /(₹|rs\.?|inr)/i.exec(cleanLine)?.[1]?.trim() ?? null;
      for (let look = i + 1; look <= Math.min(lines.length - 1, i + 3); look++) {
        const nextLine = lines[look];
        const nextClean = stripBilingualDevanagari(nextLine.normalized);
        if (!nextClean || /^\(?\s*incl(?:usive|\.)?\s*of\s*all\s*taxes\s*\)?$/i.test(nextClean)) {
          continue;
        }
        if (!nonMrpPricePattern.test(nextClean)) {
          const nextMatch = nextClean.match(
            /^(₹|rs\.?|inr)?\s*([0-9OoIl|,]+(?:\.[0-9OoIl|]{1,2})?)/i,
          );
          if (nextMatch && nextMatch[2]) {
            const amount = Number(normalizeNumericToken(nextMatch[2]));
            if (Number.isFinite(amount) && amount > 0) {
              const rawCurrency = nextMatch[1]?.trim() ?? headerHasCurrency;
              const currencySymbol = rawCurrency
                ? rawCurrency === '₹'
                  ? '₹'
                  : rawCurrency.toUpperCase().startsWith('INR')
                    ? 'INR'
                    : 'Rs.'
                : null;
              return {
                mrp: {
                  value: {
                    amount: Number(amount.toFixed(2)),
                    currency: rawCurrency ? 'INR' : null,
                    currencySymbol,
                    priceBasis: detectPriceBasis(`${cleanLine} ${nextClean}`),
                    formatted: `${currencySymbol ? `${currencySymbol} ` : ''}${amount.toFixed(2)}`,
                  },
                  sourceImageIndex,
                  matchedText: `${line.raw} ${nextMatch[0].trim()}`,
                  confidence: null,
                },
                validationErrors,
              };
            }
          }
        }
        break;
      }
    }
  }

  return { mrp: null, validationErrors };
}

/**
 * Conservative detector for Indian stacked overprint blocks where a combined
 * header (e.g., "Batch No., Mfg. Date, Expiry Date & Max. Retail Price ₹
 * (Including GST) Per 10 Tablets") points to unlabeled dot-matrix value lines
 * printed directly beneath it.
 *
 * Safety rules:
 * - Never mistakes "Per 10 Tablets" for MRP.
 * - Never invents a missing or unreadable expiry date.
 * - Never silently swaps inverted dates or assigns a lone date under a combined Mfg/Exp header.
 */
export function extractStackedOverprintBlockFromLines(
  lines: readonly NormalizedLine[],
  sourceImageIndex: number,
  existing: {
    batchNumber: OcrExtractedField<string> | null;
    manufacturingDate: OcrExtractedField<OcrExtractedDate> | null;
    expiryDate: OcrExtractedField<OcrExtractedDate> | null;
    mrp: OcrExtractedField<OcrExtractedMrp> | null;
  },
): {
  batchNumber: OcrExtractedField<string> | null;
  manufacturingDate: OcrExtractedField<OcrExtractedDate> | null;
  expiryDate: OcrExtractedField<OcrExtractedDate> | null;
  mrp: OcrExtractedField<OcrExtractedMrp> | null;
  ambiguousFields: OcrAmbiguousField[];
  validationErrors: OcrValidationError[];
} {
  const ambiguousFields: OcrAmbiguousField[] = [];
  const validationErrors: OcrValidationError[] = [];

  if (
    existing.batchNumber &&
    existing.manufacturingDate &&
    existing.expiryDate &&
    existing.mrp
  ) {
    return {
      ...existing,
      ambiguousFields,
      validationErrors,
    };
  }

  const hasBatchLabel = (s: string) =>
    /\b(?:batch\s*(?:no\.?|number|#)?|b\.?\s*no\.?|b\s*\/\s*n\.?|lot\s*(?:no\.?|number|#)?)\b/i.test(s);
  const hasMfgLabel = (s: string) =>
    /\b(?:mfd\.?|mfg\.?\s*(?:dt\.?|date)?|date\s+of\s+mfg\.?|dom)\b/i.test(s) &&
    !/\b(?:mfd\.?|mfg\.?)(?:\s+in\s+[a-z\s]{2,20})?\s+by\b/i.test(s);
  const hasExpLabel = (s: string) =>
    /\b(?:exp\.?\s*(?:dt\.?|date)?|expiry\s*(?:dt\.?|date)?|use\s+before|best\s+before|doe)\b/i.test(s);
  const hasMrpLabel = (s: string) =>
    /\b(?:m\.?\s*r\.?\s*p\.?|max(?:imum)?\.?\s*retail\s*price)\b/i.test(s);

  const isHeaderContinuationLine = (s: string) =>
    hasBatchLabel(s) ||
    hasMfgLabel(s) ||
    hasExpLabel(s) ||
    hasMrpLabel(s) ||
    /^(?:per\s+\d*\s*(?:tablets?|tabs?\.?|capsules?|caps?\.?|strip|pack|box|bottle|tube|vial|sachet|unit)|\(?\s*(?:incl(?:uding|\.)?\s*(?:of\s+all\s+taxes|gst)|all\s+taxes)\s*\)?|₹|rs\.?|inr)\b/i.test(
      s,
    );

  const stopSectionPattern =
    /^(?:marketed|mktd|manufactured|mfd\.?\s+(?:in\s+\w+\s+)?by|mfg\.?\s+(?:in\s+\w+\s+)?by|distributed|composition|each\s+|dosage|storage|schedule\s+h|caution|warning|keep\s+out|regd\.?\s+off|®|:registered)/i;

  // Locate a combined overprint header spanning 1..3 consecutive lines with >= 2 labels
  let headerStart = -1;
  let headerEnd = -1;
  let expectsBatch = false;
  let expectsMfg = false;
  let expectsExp = false;
  let expectsMrp = false;
  let headerCombinedText = '';

  for (let i = 0; i < lines.length; i++) {
    const startLine = lines[i].normalized;
    const initialCount =
      Number(hasBatchLabel(startLine)) +
      Number(hasMfgLabel(startLine)) +
      Number(hasExpLabel(startLine)) +
      Number(hasMrpLabel(startLine));
    if (initialCount === 0) continue;

    let end = i;
    let combined = startLine;
    for (let j = i + 1; j < Math.min(lines.length, i + 4); j++) {
      if (isHeaderContinuationLine(lines[j].normalized)) {
        end = j;
        combined = `${combined} ${lines[j].normalized}`;
      } else {
        break;
      }
    }

    const totalLabels =
      Number(hasBatchLabel(combined)) +
      Number(hasMfgLabel(combined)) +
      Number(hasExpLabel(combined)) +
      Number(hasMrpLabel(combined));

    if (totalLabels >= 2) {
      headerStart = i;
      headerEnd = end;
      expectsBatch = hasBatchLabel(combined);
      expectsMfg = hasMfgLabel(combined);
      expectsExp = hasExpLabel(combined);
      expectsMrp = hasMrpLabel(combined);
      headerCombinedText = combined;
      break;
    }
  }

  if (headerStart === -1 || headerEnd + 1 >= lines.length) {
    return {
      ...existing,
      ambiguousFields,
      validationErrors,
    };
  }

  // Extract header currency & price basis ("Per 10 Tablets" -> PER_PACK, never MRP amount!)
  const currencyMatch = headerCombinedText.match(/(₹|rs\.?|inr)/i);
  const rawCurrency = currencyMatch?.[1]?.trim() ?? null;
  const headerCurrency: 'INR' | null = rawCurrency ? 'INR' : null;
  const headerCurrencySymbol = rawCurrency
    ? rawCurrency === '₹'
      ? '₹'
      : rawCurrency.toUpperCase().startsWith('INR')
        ? 'INR'
        : 'Rs.'
    : null;

  let headerPriceBasis: 'PER_PACK' | 'PER_UNIT' | 'UNKNOWN' = 'UNKNOWN';
  if (
    /\bper\s+(?:strip|pack|box|bottle|tube|vial|sachet|\d+\s*(?:tabs?|tablets?|caps?|capsules?))\b/i.test(
      headerCombinedText,
    )
  ) {
    headerPriceBasis = 'PER_PACK';
  } else if (/\bper\s+(?:tablet|tab|capsule|cap|unit)\b|\beach\b/i.test(headerCombinedText)) {
    headerPriceBasis = 'PER_UNIT';
  }

  // Collect candidate value lines immediately below the header (max 6 lines)
  const valueLines: NormalizedLine[] = [];
  for (let i = headerEnd + 1; i < Math.min(lines.length, headerEnd + 7); i++) {
    const candidate = lines[i];
    if (stopSectionPattern.test(candidate.normalized)) {
      break;
    }
    // Skip stray neighboring shelf branding that explicitly mentions unrelated packaging words
    if (/\b(?:syrup|suspension|multivitamins?|tablets?|capsules?|ml|mg|mcg|life\s+sciences)\b/i.test(candidate.normalized)) {
      continue;
    }
    valueLines.push(candidate);
  }

  if (valueLines.length === 0) {
    return {
      ...existing,
      ambiguousFields,
      validationErrors,
    };
  }

  interface DateSlot {
    line: NormalizedLine;
    parsed: OcrExtractedDate | null;
    error?: { code: string; message: string };
    slotIndex: number;
  }

  const batchCandidates: NormalizedLine[] = [];
  const dateSlots: DateSlot[] = [];
  const priceCandidates: Array<{
    line: NormalizedLine;
    amount: number;
    currencySymbol: string | null;
    slotIndex: number;
  }> = [];

  const looksLikeDateAttempt = (s: string): boolean =>
    /^[0-9OoIl|?*.]{1,2}\s*[/.-]\s*[0-9OoIl|?*.]{2,4}$/.test(s) ||
    /^[0-9OoIl|?*.]{1,2}\s*[/.-]\s*[0-9OoIl|?*.]{1,2}\s*[/.-]\s*[0-9OoIl|?*.]{2,4}$/.test(s) ||
    /^[A-Za-z]{3,9}[\s.,/-]+[0-9OoIl|?*.]{2,4}$/.test(s);

  const strictPricePattern =
    /^(?:(₹|rs\.?|inr)\s*)?([0-9OoIl|,]+(?:\.[0-9OoIl|]{2}))$/i;
  const strictIntegerPricePattern =
    /^(?:(₹|rs\.?|inr)\s*)?([0-9OoIl|]{1,5})$/i;
  const strictBatchPattern = /^[A-Za-z0-9][A-Za-z0-9\-_/]{2,23}$/;

  for (let idx = 0; idx < valueLines.length; idx++) {
    const line = valueLines[idx];
    const trimmed = line.normalized.trim();

    // 1. Strict standalone date or malformed/degraded date attempt (e.g. "07/2026", "13/2028", "0?/2028")
    if (looksLikeDateAttempt(trimmed)) {
      if (/[?*]/.test(trimmed)) {
        dateSlots.push({
          line,
          parsed: null,
          error: {
            code: 'UNREADABLE_DATE',
            message: `Unreadable or degraded date value "${line.raw}" in overprint block.`,
          },
          slotIndex: idx,
        });
      } else {
        const res = parseDateValue(trimmed);
        if (res.date && res.date.rawText.trim().length >= trimmed.length - 1) {
          dateSlots.push({ line, parsed: res.date, slotIndex: idx });
        } else {
          dateSlots.push({
            line,
            parsed: null,
            error: res.error ?? {
              code: 'INVALID_CALENDAR_DATE',
              message: `Invalid calendar date "${line.raw}" in overprint block.`,
            },
            slotIndex: idx,
          });
        }
      }
      continue;
    }

    // 2. Strict standalone decimal price (e.g., "257.00" or "₹ 257.00")
    const priceMatch = trimmed.match(strictPricePattern);
    if (priceMatch && priceMatch[2]) {
      const amount = Number(normalizeNumericToken(priceMatch[2]));
      if (Number.isFinite(amount) && amount > 0 && amount <= 100000) {
        priceCandidates.push({
          line,
          amount: Number(amount.toFixed(2)),
          currencySymbol: priceMatch[1]?.trim() ?? null,
          slotIndex: idx,
        });
      }
      continue;
    }

    // 3. Batch identifier: alphanumeric token with >= 1 digit appearing BEFORE dates/prices
    if (
      expectsBatch &&
      dateSlots.length === 0 &&
      priceCandidates.length === 0 &&
      strictBatchPattern.test(trimmed) &&
      /\d/.test(trimmed) &&
      /[A-Za-z]/.test(trimmed)
    ) {
      batchCandidates.push(line);
      continue;
    }

    // 4. Integer MRP only when positioned AFTER date slots and explicitly expected
    if (expectsMrp && dateSlots.length > 0 && priceCandidates.length === 0) {
      const intPriceMatch = trimmed.match(strictIntegerPricePattern);
      if (intPriceMatch && intPriceMatch[2]) {
        const amount = Number(normalizeNumericToken(intPriceMatch[2]));
        if (Number.isFinite(amount) && amount > 0 && amount <= 100000) {
          priceCandidates.push({
            line,
            amount: Number(amount.toFixed(2)),
            currencySymbol: intPriceMatch[1]?.trim() ?? null,
            slotIndex: idx,
          });
        }
      }
    }
  }

  let batchNumber = existing.batchNumber;
  let manufacturingDate = existing.manufacturingDate;
  let expiryDate = existing.expiryDate;
  let mrp = existing.mrp;

  // Map batch conservatively
  if (!batchNumber && expectsBatch) {
    if (batchCandidates.length === 1) {
      batchNumber = {
        value: batchCandidates[0].normalized.toUpperCase(),
        sourceImageIndex,
        matchedText: batchCandidates[0].raw,
        confidence: null,
      };
    } else if (batchCandidates.length > 1) {
      ambiguousFields.push({
        field: 'batchNumber',
        candidates: batchCandidates.map((b) => ({
          value: b.normalized.toUpperCase(),
          sourceImageIndex,
          matchedText: b.raw,
        })),
        reason: 'Multiple plausible batch identifiers found under stacked overprint header.',
      });
    }
  }

  // Map Mfg & Exp dates conservatively
  if ((!manufacturingDate || !expiryDate) && (expectsMfg || expectsExp)) {
    if (expectsMfg && expectsExp) {
      if (dateSlots.length === 2) {
        const [first, second] = dateSlots;
        if (first.parsed && second.parsed) {
          const cmp = compareNormalizedDates(second.parsed, first.parsed);
          if (cmp < 0) {
            // Conflicting / inverted dates in unlabeled overprint block — do NOT guess or silently swap
            validationErrors.push({
              field: 'expiryDate',
              code: 'EXPIRY_BEFORE_MANUFACTURING',
              message: `Second overprint date (${second.parsed.normalized}) precedes first date (${first.parsed.normalized}); manual verification required.`,
              sourceImageIndex,
              matchedText: `${first.line.raw} / ${second.line.raw}`,
            });
            ambiguousFields.push({
              field: 'expiryDate',
              candidates: [
                { value: first.parsed.normalized, sourceImageIndex, matchedText: first.line.raw },
                { value: second.parsed.normalized, sourceImageIndex, matchedText: second.line.raw },
              ],
              reason:
                'Overprint dates are in descending order beneath combined Mfg/Exp header; manual verification required.',
            });
          } else {
            if (!manufacturingDate) {
              manufacturingDate = {
                value: first.parsed,
                sourceImageIndex,
                matchedText: first.line.raw,
                confidence: null,
              };
            }
            if (!expiryDate) {
              expiryDate = {
                value: second.parsed,
                sourceImageIndex,
                matchedText: second.line.raw,
                confidence: null,
              };
            }
          }
        } else {
          // One or both slots are invalid/unreadable: preserve valid positional slot only when unambiguous,
          // and explicitly record validation error for the unreadable/invalid slot (never guess!)
          if (first.parsed && !second.parsed) {
            if (!manufacturingDate) {
              manufacturingDate = {
                value: first.parsed,
                sourceImageIndex,
                matchedText: first.line.raw,
                confidence: null,
              };
            }
            if (second.error) {
              validationErrors.push({
                field: 'expiryDate',
                code: second.error.code,
                message: second.error.message,
                sourceImageIndex,
                matchedText: second.line.raw,
              });
            }
          } else if (!first.parsed && second.parsed) {
            if (first.error) {
              validationErrors.push({
                field: 'manufacturingDate',
                code: first.error.code,
                message: first.error.message,
                sourceImageIndex,
                matchedText: first.line.raw,
              });
            }
            if (!expiryDate) {
              expiryDate = {
                value: second.parsed,
                sourceImageIndex,
                matchedText: second.line.raw,
                confidence: null,
              };
            }
          } else {
            if (first.error) {
              validationErrors.push({
                field: 'manufacturingDate',
                code: first.error.code,
                message: first.error.message,
                sourceImageIndex,
                matchedText: first.line.raw,
              });
            }
            if (second.error) {
              validationErrors.push({
                field: 'expiryDate',
                code: second.error.code,
                message: second.error.message,
                sourceImageIndex,
                matchedText: second.line.raw,
              });
            }
          }
        }
      } else if (dateSlots.length === 1) {
        const only = dateSlots[0];
        if (only.parsed) {
          // Only 1 date beneath a combined Mfg & Exp header: CANNOT tell whether it is Mfg or Exp!
          ambiguousFields.push({
            field: 'expiryDate',
            candidates: [
              {
                value: only.parsed.normalized,
                sourceImageIndex,
                matchedText: only.line.raw,
              },
            ],
            reason:
              'Only one date was detected beneath a combined Mfg/Exp overprint header; cannot unambiguously assign manufacturing vs expiry date.',
          });
        } else if (only.error) {
          validationErrors.push({
            field: 'expiryDate',
            code: only.error.code,
            message: only.error.message,
            sourceImageIndex,
            matchedText: only.line.raw,
          });
        }
      } else if (dateSlots.length > 2) {
        const validDates = dateSlots.filter((d) => d.parsed !== null);
        ambiguousFields.push({
          field: 'expiryDate',
          candidates: validDates.map((d) => ({
            value: d.parsed!.normalized,
            sourceImageIndex,
            matchedText: d.line.raw,
          })),
          reason:
            'More than two dates detected beneath combined Mfg/Exp overprint header; manual verification required.',
        });
      }
    } else if (expectsExp && !expectsMfg && dateSlots.length === 1 && dateSlots[0].parsed && !expiryDate) {
      expiryDate = {
        value: dateSlots[0].parsed,
        sourceImageIndex,
        matchedText: dateSlots[0].line.raw,
        confidence: null,
      };
    } else if (expectsMfg && !expectsExp && dateSlots.length === 1 && dateSlots[0].parsed && !manufacturingDate) {
      manufacturingDate = {
        value: dateSlots[0].parsed,
        sourceImageIndex,
        matchedText: dateSlots[0].line.raw,
        confidence: null,
      };
    }
  }

  // Map MRP conservatively
  if (!mrp && expectsMrp) {
    if (priceCandidates.length === 1) {
      const p = priceCandidates[0];
      const symbol = p.currencySymbol
        ? p.currencySymbol === '₹'
          ? '₹'
          : p.currencySymbol.toUpperCase().startsWith('INR')
            ? 'INR'
            : 'Rs.'
        : headerCurrencySymbol;
      const currency: 'INR' | null = symbol ? 'INR' : headerCurrency;
      mrp = {
        value: {
          amount: p.amount,
          currency,
          currencySymbol: symbol,
          priceBasis: headerPriceBasis,
          formatted: `${symbol ? `${symbol} ` : ''}${p.amount.toFixed(2)}`,
        },
        sourceImageIndex,
        matchedText: p.line.raw,
        confidence: null,
      };
    } else if (priceCandidates.length > 1) {
      ambiguousFields.push({
        field: 'mrp',
        candidates: priceCandidates.map((p) => ({
          value: p.amount.toFixed(2),
          sourceImageIndex,
          matchedText: p.line.raw,
        })),
        reason: 'Multiple price values detected beneath stacked overprint header.',
      });
    }
  }

  return {
    batchNumber,
    manufacturingDate,
    expiryDate,
    mrp,
    ambiguousFields,
    validationErrors,
  };
}

export function extractDosageFormFromLines(
  lines: readonly NormalizedLine[],
  sourceImageIndex: number,
): OcrExtractedField<OcrExtractedDosageForm> | null {
  for (const line of lines) {
    // Skip pure manufacturer/address lines that might coincidentally say "Solutions Pvt Ltd"
    if (
      /\b(?:pvt\.?\s*ltd\.?|private\s+limited|limited|llp|inc\.?|pharma(?:ceuticals)?|laboratories|healthcare)\b/i.test(
        line.normalized,
      ) &&
      /\bsolution/i.test(line.normalized)
    ) {
      continue;
    }

    for (const entry of DOSAGE_FORM_PATTERNS) {
      const match = line.normalized.match(entry.pattern);
      if (match) {
        return {
          value: {
            form: entry.form,
            rawText: match[0].trim(),
          },
          sourceImageIndex,
          matchedText: match[0].trim(),
          confidence: null,
        };
      }
    }
  }

  return null;
}

function mapPackUnit(rawUnit: string): MedicinePackUnit | null {
  const u = rawUnit.toLowerCase().replace(/\.$/, '');
  if (/^(?:tablets?|tabs?)$/.test(u)) return 'TABLET';
  if (/^(?:capsules?|caps?)$/.test(u)) return 'CAPSULE';
  if (/^ml$/.test(u)) return 'ML';
  if (/^(?:g|gm|gms|grams?)$/.test(u)) return 'G';
  if (/^vials?$/.test(u)) return 'VIAL';
  if (/^ampoules?|ampules?|amps?$/.test(u)) return 'AMPULE';
  if (/^bottles?$/.test(u)) return 'BOTTLE';
  if (/^tubes?$/.test(u)) return 'TUBE';
  if (/^sachets?$/.test(u)) return 'SACHET';
  if (/^pieces?|pcs?$/.test(u)) return 'PIECE';
  return null;
}

export function extractPackSizeFromLines(
  lines: readonly NormalizedLine[],
  sourceImageIndex: number,
): OcrExtractedField<OcrExtractedPackSize> | null {
  // 0. Multi-tier outer-carton / inner-strip notation: "10 x 1 x 10 Tablets", "10 x 10 Tablets", "1 x 10 Tablets"
  // Preserves complete printed hierarchy without silently truncating the outer-carton multiplier.
  const threeTierPackPattern =
    /\b([0-9OoIl|]{1,3})\s*[x×]\s*([0-9OoIl|]{1,3})\s*[x×]\s*([0-9OoIl|]{1,3})\s*(tablets?|tabs?\.?|capsules?|caps?\.?|vials?|ampoules?|ampules?|sachets?)\b/i;
  const twoTierPackPattern =
    /\b([0-9OoIl|]{1,3})\s*[x×]\s*([0-9OoIl|]{1,3})\s*(tablets?|tabs?\.?|capsules?|caps?\.?|vials?|ampoules?|ampules?|sachets?)\b/i;

  // 1. Explicit container/pack phrasing: "Strip of 15 Tablets", "Bottle of 100 ml"
  const explicitPackPattern =
    /\b(?:(?:strip|pack|box|bottle|tube|carton|blister)\s+of\s+|net\s*(?:vol\.?|volume|wt\.?|weight|qty\.?|contents?)\s*[:.-]?\s*)([0-9OoIl|]{1,4}(?:\.[0-9OoIl|]{1,2})?)\s*(tablets?|tabs?\.?|capsules?|caps?\.?|ml|gms?|grams?|g|vials?|ampoules?|ampules?|bottles?|tubes?|sachets?|pcs?|pieces?)\b/i;

  // 2. Standalone count of discrete units at start of line (avoids confusing "Calpol 500 Tablet" brand+strength with pack size)
  const discreteCountPattern =
    /^(?:qty\.?\s*[:.-]?\s*)?([0-9OoIl|]{1,3})\s*(tablets?|tabs?\.?|capsules?|caps?\.?|vials?|ampoules?|ampules?|sachets?)\b/i;

  // 3. Standalone volume/weight line (not concentration like "5 mg / 5 ml" and not "Each 5 ml contains")
  const standaloneVolumePattern =
    /^(?:net\s*)?([0-9OoIl|]{1,4})\s*(ml|gms?|grams?|g)\b/i;

  for (const line of lines) {
    // Never extract pack size from composition header ("Each 5 ml contains") or MRP/price-basis lines ("Per 10 Tablets")
    if (
      /\beach\s+\d*\s*(?:ml|tablet|capsule|g|gm)\s+contains\b/i.test(line.normalized) ||
      /\b(?:m\.?\s*r\.?\s*p\.?|max(?:imum)?\.?\s*retail\s*price|per\s+\d+\s*(?:tablets?|tabs?|capsules?|caps?))\b/i.test(
        line.normalized,
      )
    ) {
      continue;
    }

    const threeTierMatch = line.normalized.match(threeTierPackPattern);
    if (threeTierMatch && threeTierMatch[1] && threeTierMatch[2] && threeTierMatch[3] && threeTierMatch[4]) {
      const outer = Number(normalizeNumericToken(threeTierMatch[1]));
      const middle = Number(normalizeNumericToken(threeTierMatch[2]));
      const inner = Number(normalizeNumericToken(threeTierMatch[3]));
      const unit = mapPackUnit(threeTierMatch[4]);
      if (
        Number.isFinite(outer) &&
        outer > 0 &&
        Number.isFinite(middle) &&
        middle > 0 &&
        Number.isFinite(inner) &&
        inner > 0 &&
        unit
      ) {
        const hierarchy = `${outer} x ${middle} x ${inner} ${threeTierMatch[4]}`;
        return {
          value: {
            quantity: inner,
            unit,
            rawUnit: threeTierMatch[4],
            displayText: hierarchy,
            outerQuantity: outer,
            innerQuantity: inner,
            packHierarchy: hierarchy,
          },
          sourceImageIndex,
          matchedText: threeTierMatch[0].trim(),
          confidence: null,
        };
      }
    }

    const twoTierMatch = line.normalized.match(twoTierPackPattern);
    if (twoTierMatch && twoTierMatch[1] && twoTierMatch[2] && twoTierMatch[3]) {
      const outer = Number(normalizeNumericToken(twoTierMatch[1]));
      const inner = Number(normalizeNumericToken(twoTierMatch[2]));
      const unit = mapPackUnit(twoTierMatch[3]);
      if (Number.isFinite(outer) && outer > 0 && Number.isFinite(inner) && inner > 0 && unit) {
        const hierarchy = `${outer} x ${inner} ${twoTierMatch[3]}`;
        return {
          value: {
            quantity: inner,
            unit,
            rawUnit: twoTierMatch[3],
            displayText: hierarchy,
            outerQuantity: outer,
            innerQuantity: inner,
            packHierarchy: hierarchy,
          },
          sourceImageIndex,
          matchedText: twoTierMatch[0].trim(),
          confidence: null,
        };
      }
    }

    const explicitMatch = line.normalized.match(explicitPackPattern);
    if (explicitMatch && explicitMatch[1] && explicitMatch[2]) {
      const qty = Number(normalizeNumericToken(explicitMatch[1]));
      const unit = mapPackUnit(explicitMatch[2]);
      if (Number.isFinite(qty) && qty > 0 && unit) {
        return {
          value: {
            quantity: qty,
            unit,
            rawUnit: explicitMatch[2],
            displayText: `${qty} ${explicitMatch[2]}`,
          },
          sourceImageIndex,
          matchedText: explicitMatch[0].trim(),
          confidence: null,
        };
      }
    }
  }

  for (const line of lines) {
    if (
      /\beach\s+\d*\s*(?:ml|tablet|capsule|g|gm)\s+contains\b/i.test(line.normalized) ||
      /\b(?:m\.?\s*r\.?\s*p\.?|max(?:imum)?\.?\s*retail\s*price|batch|b\.?\s*no|lot)\b/i.test(
        line.normalized,
      )
    ) {
      continue;
    }

    const discreteMatch = line.normalized.match(discreteCountPattern);
    if (discreteMatch && discreteMatch[1] && discreteMatch[2]) {
      const qty = Number(normalizeNumericToken(discreteMatch[1]));
      const unit = mapPackUnit(discreteMatch[2]);
      if (Number.isFinite(qty) && qty > 0 && qty <= 500 && unit) {
        return {
          value: {
            quantity: qty,
            unit,
            rawUnit: discreteMatch[2],
            displayText: `${qty} ${discreteMatch[2]}`,
          },
          sourceImageIndex,
          matchedText: discreteMatch[0].trim(),
          confidence: null,
        };
      }
    }

    // Standalone bottle/tube volume (exclude "5 mg/5 ml", measuring-cap graduations, or active ingredient lines)
    if (
      !/\b(?:mg|mcg|iu|%)\b/i.test(line.normalized) &&
      !/\b(?:press|unscrew|break\s+seal|open|measuring|cap)\b/i.test(line.normalized) &&
      !/\/\s*\d*\s*ml\b/i.test(line.normalized)
    ) {
      const volMatch =
        line.normalized.match(standaloneVolumePattern) ??
        line.normalized.match(/(?:^|\b(?:rx|net|vol\.?)\s+)([0-9OoIl|]{2,4})\s*(ml|gms?|grams?|g)(?:\.|\b)/i);
      if (volMatch && volMatch[1] && volMatch[2]) {
        const qty = Number(normalizeNumericToken(volMatch[1]));
        const unit = mapPackUnit(volMatch[2]);
        // Bottle/pack liquid volumes are typically >= 10 ml (or >= 5 g for tubes); avoids cap markings (2.5 ml / 5 ml / 7.5 ml)
        const minThreshold = unit === 'ML' ? 10 : 5;
        if (Number.isFinite(qty) && qty >= minThreshold && unit) {
          return {
            value: {
              quantity: qty,
              unit,
              rawUnit: volMatch[2],
              displayText: `${qty} ${volMatch[2]}`,
            },
            sourceImageIndex,
            matchedText: volMatch[0].trim(),
            confidence: null,
          };
        }
      }
    }
  }

  return null;
}

function mapStrengthUnit(rawUnit: string): CompositionSaltUnit | null {
  const u = rawUnit.toLowerCase().replace(/\.$/, '').trim();
  if (u === 'mg') return 'MG';
  if (u === 'mcg' || u === 'µg' || u === 'ug') return 'MCG';
  if (u === 'g' || u === 'gm' || u === 'gms') return 'G';
  if (u === 'ml') return 'ML';
  if (u === 'iu') return 'IU';
  if (u === '%' || u === '% w/v' || u === '% w/w' || u === '% v/v') return 'PERCENT';
  return null;
}

const BIOLOGICAL_UNIT_PATTERN =
  /\b(?:(?:million|billion|lakh|crore)\s+(?:spores|cfu)|spores|cfu)\b/i;

const PROBIOTIC_INGREDIENT_PATTERN =
  /\b(?:lactic\s+acid\s+bacillus|lactobacillus|saccharomyces\s+boulardii|bacillus\s+clausii|bifidobacterium|streptococcus\s+faecalis|clostridium\s+butyricum)\b/i;

function isIngredientLine(line: string): boolean {
  const cleaned = normalizeDottedLeaders(line);
  return (
    /\b(?:i\.?\s*p\.?|b\.?\s*p\.?|u\.?\s*s\.?\s*p\.?)\b/i.test(cleaned) ||
    /\beq\.?\s*to\b|\bequivalent\s+to\b/i.test(cleaned) ||
    BIOLOGICAL_UNIT_PATTERN.test(cleaned) ||
    PROBIOTIC_INGREDIENT_PATTERN.test(cleaned) ||
    /^[A-Za-z][A-Za-z0-9\s\-(),/+]+?\s+\d+(?:\.\d+)?\s*(?:mg|mcg|µg|ug|g|gm|iu|%)\b/i.test(
      cleaned,
    )
  );
}

export function extractCompositionFromLines(
  lines: readonly NormalizedLine[],
  sourceImageIndex: number,
): OcrExtractedField<string> | null {
  const compositionHeaderPattern =
    /^(?:composition|active\s+ingredients?|ingredients?|contains|each\s+(?:film[\s-]?coated\s+|uncoated\s+|dispersible\s+|chewable\s+|hard\s+gelatin\s+|soft\s+gelatin\s+)?(?:tablet|capsule|vial|ampoule|sachet|gram|g|\d*\s*ml)\s+contains)\s*[:.-]?\s*(.*)$/i;

  const secondaryHeaderPattern =
    /^each\s+(?:film[\s-]?coated\s+|uncoated\s+|dispersible\s+|chewable\s+|hard\s+gelatin\s+|soft\s+gelatin\s+)?(?:tablet|capsule|vial|ampoule|sachet|gram|g|\d*\s*ml)\s+contains\s*[:.-]?\s*$/i;

  const stopSectionPattern =
    /^(?:dosage|directions|storage|warning|caution|keep\s+out|schedule\s+h|m\.?\s*r\.?\s*p\.?|batch|b\.?\s*no|lot|mfg|mfd|exp|expiry|manufactured|marketed|mktd|store\s+in|medicine\s*:)/i;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const headerMatch = line.normalized.match(compositionHeaderPattern);
    if (!headerMatch) continue;

    const collectedParts: string[] = [];
    const matchedParts: string[] = [line.raw];

    const inlineRest = normalizeDottedLeaders(headerMatch[1]?.trim() ?? '');
    if (inlineRest) {
      collectedParts.push(inlineRest);
    }

    // Gather subsequent ingredient continuation lines (up to 12 lines for multi-ingredient + Eq. to + probiotics)
    for (let j = i + 1; j < Math.min(lines.length, i + 13); j++) {
      const next = lines[j];
      const cleanedNext = normalizeDottedLeaders(next.normalized);

      if (stopSectionPattern.test(cleanedNext)) {
        break;
      }
      if (secondaryHeaderPattern.test(cleanedNext)) {
        matchedParts.push(next.raw);
        continue;
      }
      if (/\b(?:excipients|color|colour)\b/i.test(cleanedNext)) {
        // Skip excipient/colour lines without breaking if another active line follows,
        // unless it's clearly the trailing colour line after excipients
        continue;
      }
      if (isIngredientLine(cleanedNext)) {
        // Coalesce "Eq. to <Salt> <Amount>" continuation lines onto their preceding salt-form line
        if (/^(?:eq\.?\s*to|equivalent\s+to)\b/i.test(cleanedNext) && collectedParts.length > 0) {
          collectedParts[collectedParts.length - 1] =
            `${collectedParts[collectedParts.length - 1]} ${cleanedNext}`;
        } else {
          collectedParts.push(cleanedNext);
        }
        matchedParts.push(next.raw);
      } else if (collectedParts.length > 0) {
        break;
      }
    }

    const joined = collectedParts.join('; ').trim();
    if (joined.length >= 3) {
      return {
        value: joined,
        sourceImageIndex,
        matchedText: matchedParts.join('\n'),
        confidence: null,
      };
    }
  }

  return null;
}

export function extractConcentrationBasisFromLines(
  lines: readonly NormalizedLine[],
  sourceImageIndex: number,
): OcrExtractedField<{
  rawText: string;
  perAmount: number;
  perUnit: CompositionSaltUnit;
  rawPerUnit: string;
}> | null {
  for (const line of lines) {
    const match = line.normalized.match(/\beach\s+(\d+(?:\.\d+)?)?\s*(ml|g|gm)\s+contains\b/i);
    if (match && match[2]) {
      const perAmount = match[1] ? Number(match[1]) : 1;
      const rawPerUnit = match[2].trim();
      const perUnit = mapStrengthUnit(rawPerUnit);
      if (Number.isFinite(perAmount) && perAmount > 0 && perUnit) {
        return {
          value: {
            rawText: match[0].trim(),
            perAmount,
            perUnit,
            rawPerUnit,
          },
          sourceImageIndex,
          matchedText: line.raw,
          confidence: null,
        };
      }
    }
  }
  return null;
}

export function extractExtendedPackagingFieldsFromLines(
  lines: readonly NormalizedLine[],
  sourceImageIndex: number,
): {
  storageInstructions: OcrExtractedField<string> | null;
  scheduleWarning: OcrExtractedField<string> | null;
  prescriptionRequired: OcrExtractedField<boolean> | null;
  mfgLicenseNumber: OcrExtractedField<string> | null;
  dosageDirectionsPrinted: OcrExtractedField<string> | null;
  safetyCautionsPrinted: OcrExtractedField<string> | null;
} {
  let storageInstructions: OcrExtractedField<string> | null = null;
  let scheduleWarning: OcrExtractedField<string> | null = null;
  let prescriptionRequired: OcrExtractedField<boolean> | null = null;
  let mfgLicenseNumber: OcrExtractedField<string> | null = null;
  const directionParts: string[] = [];
  const cautionParts: string[] = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const clean = stripBilingualDevanagari(line.normalized);

    if (!storageInstructions) {
      const storMatch = clean.match(/^(?:storage\s*[:.-]?\s*)?(store\s+(?:in|at|below)\b.+)$/i);
      if (storMatch?.[1]) {
        const parts = [storMatch[1].trim()];
        const nextLine = lines[i + 1]?.normalized;
        if (
          nextLine &&
          /(?:below\s+\d|not\s+exceeding|protect\s+from|dry\s+place|direct\s+light|moisture|freeze|cool)/i.test(
            nextLine,
          ) &&
          !/^(?:keep|dosage|schedule|mfg|mfd|batch)/i.test(nextLine)
        ) {
          parts.push(nextLine.trim());
        }
        const val = parts.join(' ').replace(/\s+/g, ' ').trim();
        storageInstructions = {
          value: val,
          sourceImageIndex,
          matchedText: parts.join('\n'),
          confidence: null,
        };
      }
    }

    if (!scheduleWarning) {
      const schedMatch = clean.match(/\b(schedule\s+h1?\s*prescription\s+drug(?:\s*[-–]?\s*caution)?|schedule\s+x\s*prescription\s+drug|schedule\s+h1?|schedule\s+x)\b/i);
      if (schedMatch?.[1]) {
        scheduleWarning = {
          value: schedMatch[1].trim(),
          sourceImageIndex,
          matchedText: line.raw,
          confidence: null,
        };
        prescriptionRequired = {
          value: true,
          sourceImageIndex,
          matchedText: line.raw,
          confidence: null,
        };
      } else if (/^rx\.?$/i.test(clean) && !prescriptionRequired) {
        scheduleWarning = {
          value: 'Rx',
          sourceImageIndex,
          matchedText: line.raw,
          confidence: null,
        };
        prescriptionRequired = {
          value: true,
          sourceImageIndex,
          matchedText: line.raw,
          confidence: null,
        };
      }
    }

    if (!mfgLicenseNumber) {
      const licMatch = clean.match(/\bmfg\.?\s*lic\.?\s*(?:no\.?)?\s*[:.-]?\s*([A-Za-z0-9\-/&,\s]{3,80})/i);
      if (licMatch?.[1]) {
        const val = licMatch[1].trim();
        if (val.length >= 3) {
          mfgLicenseNumber = {
            value: val,
            sourceImageIndex,
            matchedText: line.raw,
            confidence: null,
          };
        }
      }
    }

    if (/shake\s+well\s+before/i.test(clean)) {
      directionParts.push(clean);
    }
    if (/keep\s+(?:the\s+)?(?:medicine\s+)?out\s+of\s+reach\s+of\s+children|keep\s+the\s+cap\s+tightly\s+closed/i.test(clean)) {
      cautionParts.push(clean);
    }
  }

  return {
    storageInstructions,
    scheduleWarning,
    prescriptionRequired,
    mfgLicenseNumber,
    dosageDirectionsPrinted:
      directionParts.length > 0
        ? {
            value: directionParts.join('. '),
            sourceImageIndex,
            matchedText: directionParts.join('\n'),
            confidence: null,
          }
        : null,
    safetyCautionsPrinted:
      cautionParts.length > 0
        ? {
            value: cautionParts.join('. '),
            sourceImageIndex,
            matchedText: cautionParts.join('\n'),
            confidence: null,
          }
        : null,
  };
}

export function extractStrengthFromLines(
  lines: readonly NormalizedLine[],
  sourceImageIndex: number,
  compositionField: OcrExtractedField<string> | null,
  concentrationBasis?: {
    rawText: string;
    perAmount: number;
    perUnit: CompositionSaltUnit;
    rawPerUnit: string;
  } | null,
): {
  strength: OcrExtractedField<OcrExtractedStrength> | null;
  ambiguous: OcrAmbiguousField | null;
} {
  // Ratio / concentration: e.g. "5 mg/5 ml", "125 mg / 5 ml", "10 mg per ml"
  const ratioRegex =
    /(?:^|[^\d.])([0-9OoIl|]+(?:\.[0-9OoIl|]+)?)\s*(mg|mcg|µg|ug|g|gm|iu)\s*(?:\/|\bper\b)\s*([0-9OoIl|]+(?:\.[0-9OoIl|]+)?)?\s*(ml|g|gm)\b/gi;

  // Simple strength: e.g. "650 mg", "1 g", "500 mcg", "1000 IU", "2% w/v", "0.5%"
  const simpleRegex =
    /(?:^|[^\d.])([0-9OoIl|]+(?:\.[0-9OoIl|]+)?)\s*(mg|mcg|µg|ug|g|gm|iu|%\s*(?:w\/v|w\/w|v\/v)?)(?=\b|\s|$|[,;)+/.])/gi;

  // Biological / probiotic strength: e.g. "60 million spores", "2 billion CFU", "150 million spores"
  // Mapped to CompositionSaltUnit 'OTHER' while preserving exact printed rawUnit (never coerced to mg/mcg/g).
  const biologicalRegex =
    /(?:^|[^\d.])([0-9OoIl|]+(?:\.[0-9OoIl|]+)?)\s*((?:million|billion|lakh|crore)\s+(?:spores|cfu)|spores|cfu)\b/gi;

  const ignoreLineForStrength = (line: string): boolean => {
    if (
      /\b(?:gst|cgst|sgst|igst|discount|disc\.?|tax|m\.?\s*r\.?\s*p\.?|max(?:imum)?\.?\s*retail\s*price|batch|b\.?\s*no|lot|mfg|mfd|exp|expiry|net\s*(?:wt|vol|weight|volume)|bottle\s+of|tube\s+of|strip\s+of|pack\s+of)\b/i.test(
        line,
      )
    ) {
      return true;
    }
    return false;
  };

  interface FoundStrength {
    component: OcrStrengthComponent;
    lineIndex: number;
    lineText: string;
    isInComposition: boolean;
  }

  const found: FoundStrength[] = [];
  const seenKeys = new Set<string>();
  const compositionRawLower = compositionField?.matchedText.toLowerCase() ?? '';

  for (const line of lines) {
    const cleanedLine = normalizeDottedLeaders(line.normalized);
    if (ignoreLineForStrength(cleanedLine)) {
      continue;
    }

    const isInComposition =
      Boolean(compositionRawLower) &&
      compositionRawLower.includes(line.raw.toLowerCase());

    // First extract ratio concentrations on this line and mask them so simpleRegex doesn't double-match
    let maskedLine = cleanedLine;
    for (const match of cleanedLine.matchAll(ratioRegex)) {
      const amount = Number(normalizeNumericToken(match[1]));
      const unit = mapStrengthUnit(match[2]);
      const perAmount = match[3] ? Number(normalizeNumericToken(match[3])) : 1;
      const perUnit = mapStrengthUnit(match[4]);

      if (
        Number.isFinite(amount) &&
        amount > 0 &&
        unit &&
        Number.isFinite(perAmount) &&
        perAmount > 0 &&
        perUnit
      ) {
        const formatted = `${amount} ${match[2].toLowerCase()}/${perAmount === 1 && !match[3] ? '' : `${perAmount} `}${match[4].toLowerCase()}`;
        const key = `${amount}-${unit}/${perAmount}-${perUnit}`;
        if (!seenKeys.has(key)) {
          seenKeys.add(key);
          found.push({
            component: {
              amount,
              unit,
              rawUnit: match[2],
              perAmount,
              perUnit,
              rawPerUnit: match[4],
              formatted,
            },
            lineIndex: line.lineIndex,
            lineText: match[0].trim(),
            isInComposition,
          });
        }
        maskedLine = maskedLine.replace(match[0], ' ');
      }
    }

    // Extract biological / probiotic strengths (e.g. "60 million spores", "5 billion CFU")
    for (const match of maskedLine.matchAll(biologicalRegex)) {
      const amount = Number(normalizeNumericToken(match[1]));
      const rawUnit = match[2].replace(/\s+/g, ' ').trim();
      if (Number.isFinite(amount) && amount > 0 && rawUnit) {
        const formatted = `${amount} ${rawUnit}`;
        const key = `${amount}-OTHER-${rawUnit.toLowerCase()}`;
        if (!seenKeys.has(key)) {
          seenKeys.add(key);
          found.push({
            component: {
              amount,
              unit: 'OTHER',
              rawUnit,
              formatted,
            },
            lineIndex: line.lineIndex,
            lineText: match[0].trim(),
            isInComposition,
          });
        }
        maskedLine = maskedLine.replace(match[0], ' ');
      }
    }

    // Next extract simple strengths from remaining text on the line
    for (const match of maskedLine.matchAll(simpleRegex)) {
      const amount = Number(normalizeNumericToken(match[1]));
      const rawUnit = match[2].trim();
      const unit = mapStrengthUnit(rawUnit);

      // Avoid mistaking standalone "30 g" tube weight for a 30 g drug dose unless paired with an ingredient/form
      if (unit === 'G' && amount >= 10 && !isInComposition) {
        continue;
      }

      if (Number.isFinite(amount) && amount > 0 && unit) {
        const formatted =
          unit === 'PERCENT'
            ? `${amount}${rawUnit}`
            : `${amount} ${rawUnit}`;
        const key = `${amount}-${unit}`;
        if (!seenKeys.has(key)) {
          seenKeys.add(key);
          found.push({
            component: {
              amount,
              unit,
              rawUnit,
              formatted,
            },
            lineIndex: line.lineIndex,
            lineText: match[0].trim(),
            isInComposition,
          });
        }
      }
    }
  }

  if (found.length === 0) {
    return { strength: null, ambiguous: null };
  }

  // Detect ambiguous conflicting standalone strengths (e.g. "250 mg" and "500 mg" on separate lines with no multi-salt composition)
  const hasPlusCombination = lines.some((l) =>
    /\d+\s*(?:mg|mcg|g|iu|%)\s*(?:\+|\/|&|\band\b)\s*\d+\s*(?:mg|mcg|g|iu|%)/i.test(
      l.normalized,
    ),
  );
  const compositionFound = found.filter((f) => f.isInComposition);
  const nonCompositionFound = found.filter((f) => !f.isInComposition);

  if (
    compositionFound.length === 0 &&
    !hasPlusCombination &&
    nonCompositionFound.length > 1
  ) {
    const distinctUnits = new Set(nonCompositionFound.map((f) => f.component.unit));
    const distinctLines = new Set(nonCompositionFound.map((f) => f.lineIndex));
    // Multiple different strengths of the same unit on separate lines without composition context -> ambiguous!
    if (distinctUnits.size === 1 && distinctLines.size > 1) {
      return {
        strength: null,
        ambiguous: {
          field: 'strength',
          candidates: nonCompositionFound.map((f) => ({
            value: f.component.formatted,
            sourceImageIndex,
            matchedText: f.lineText,
          })),
          reason:
            'Multiple conflicting strength values detected without multi-ingredient composition context.',
        },
      };
    }
  }

  const selected = compositionFound.length > 0 ? compositionFound : found;
  const components = selected.map((f) => {
    const comp = f.component;
    if (
      concentrationBasis &&
      f.isInComposition &&
      comp.perAmount === undefined &&
      comp.perUnit === undefined &&
      comp.unit !== 'PERCENT'
    ) {
      const denomText = `${concentrationBasis.perAmount === 1 ? '' : `${concentrationBasis.perAmount} `}${concentrationBasis.rawPerUnit.toLowerCase()}`;
      return {
        ...comp,
        perAmount: concentrationBasis.perAmount,
        perUnit: concentrationBasis.perUnit,
        rawPerUnit: concentrationBasis.rawPerUnit,
        formatted: `${comp.formatted}/${denomText}`,
      };
    }
    return comp;
  });
  const displayText = components.map((c) => c.formatted).join(' + ');
  const matchedText = selected.map((f) => f.lineText).join(', ');

  return {
    strength: {
      value: {
        displayText,
        components,
      },
      sourceImageIndex,
      matchedText,
      confidence: null,
    },
    ambiguous: null,
  };
}

export function extractManufacturerFromLines(
  lines: readonly NormalizedLine[],
  sourceImageIndex: number,
): OcrExtractedField<OcrExtractedManufacturer> | null {
  const mfgPattern =
    /\b(?:manufactured(?:\s+in\s+[a-z\s]{2,20})?\s+by|mfd\.?(?:\s+in\s+[a-z\s]{2,20})?\s+by|mfg\.?(?:\s+in\s+[a-z\s]{2,20})?\s+by|made(?:\s+in\s+[a-z\s]{2,20})?\s+by)\s*[:.-]?\s*(.*)$/i;
  const mktPattern =
    /\b(?:marketed(?:\s+in\s+[a-z\s]{2,20})?\s+by|mktd\.?(?:\s+in\s+[a-z\s]{2,20})?\s+by|distributed(?:\s+in\s+[a-z\s]{2,20})?\s+by|manufactured\s+for|mfd\.?\s+for)\s*[:.-]?\s*(.*)$/i;

  const cleanCompanyName = (raw: string): string =>
    raw
      .replace(
        /\b(?:marketed(?:\s+in\s+[a-z\s]{2,20})?\s+by|manufactured(?:\s+in\s+[a-z\s]{2,20})?\s+by|mfd\.?(?:\s+in\s+[a-z\s]{2,20})?\s+by|mfg\.?(?:\s+in\s+[a-z\s]{2,20})?\s+by|regd\.?\s+off\.?|plot\s+no\.?).*$/i,
        '',
      )
      .replace(/[.,;:\s]+$/, '')
      .trim();

  let mfgName: string | null = null;
  let mfgMatched = '';
  let mktName: string | null = null;
  let mktMatched = '';

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];

    if (!mfgName) {
      const mfgMatch = line.normalized.match(mfgPattern);
      if (mfgMatch) {
        let candidate = cleanCompanyName(mfgMatch[1] ?? '');
        let matched = line.raw;
        if (!candidate && i + 1 < lines.length) {
          candidate = cleanCompanyName(lines[i + 1].normalized);
          matched = `${line.raw} ${lines[i + 1].raw}`;
        }
        if (candidate.length >= 2) {
          mfgName = candidate;
          mfgMatched = matched;
        }
      }
    }

    if (!mktName) {
      const mktMatch = line.normalized.match(mktPattern);
      if (mktMatch) {
        let candidate = cleanCompanyName(mktMatch[1] ?? '');
        let matched = line.raw;
        if (!candidate && i + 1 < lines.length) {
          candidate = cleanCompanyName(lines[i + 1].normalized);
          matched = `${line.raw} ${lines[i + 1].raw}`;
        }
        if (candidate.length >= 2) {
          mktName = candidate;
          mktMatched = matched;
        }
      }
    }
  }

  if (mfgName) {
    return {
      value: {
        name: mfgName,
        role: 'MANUFACTURER',
        marketerName: mktName ?? null,
      },
      sourceImageIndex,
      matchedText: mktName ? `${mfgMatched} | ${mktMatched}` : mfgMatched,
      confidence: null,
    };
  }

  if (mktName) {
    return {
      value: {
        name: mktName,
        role: 'MARKETER',
        marketerName: mktName,
      },
      sourceImageIndex,
      matchedText: mktMatched,
      confidence: null,
    };
  }

  return null;
}

const GENERIC_COMPOSITION_HEADLINE_SALTS =
  /\b(?:amoxycillin|amoxicillin|potassium\s+clavulanate|clavulanic\s+acid|lactic\s+acid\s+bacillus|paracetamol|acetaminophen|aceclofenac|diclofenac|pantoprazole|domperidone|rabeprazole|omeprazole|metformin|glimepiride|azithromycin|cefixime|cefpodoxime|cefuroxime|cefotaxime|ofloxacin|ornidazole|cetirizine|levocetirizine|montelukast|telmisartan|amlodipine|atorvastatin|rosuvastatin|ibuprofen|nimesulide|serratiopeptidase|chlorpheniramine|phenylephrine|ambroxol|terbutaline|guaiphenesin|guaifenesin|menthol|salbutamol|levosalbutamol|bromhexine|dextromethorphan)\b/gi;

function isGenericCompositionHeadline(norm: string): boolean {
  const matches = norm.match(GENERIC_COMPOSITION_HEADLINE_SALTS);
  if (!matches || matches.length === 0) return false;
  // Multi-ingredient generic headline (e.g. "Amoxycillin, Potassium Clavulanate &" or "Amoxycillin & Clavulanic Acid Tablets")
  if (matches.length >= 2 || /[,&+]/.test(norm)) {
    return true;
  }
  // Single generic salt/probiotic phrase + dosage form without any brand/strength number (e.g. "Lactic Acid Bacillus Tablets")
  if (
    !/\d/.test(norm) &&
    /\b(?:tablets?|capsules?|syrup|suspension|injection|drops|cream|ointment|gel|powder|solution)\b/i.test(
      norm,
    )
  ) {
    const remainder = norm
      .replace(GENERIC_COMPOSITION_HEADLINE_SALTS, '')
      .replace(
        /\b(?:oral|film[\s-]?coated|uncoated|dispersible|chewable|gastro[\s-]?resistant|sustained[\s-]?release|extended[\s-]?release|tablets?|capsules?|syrup|suspension|injection|drops|cream|ointment|gel|powder|solution|ip|bp|usp|and|with|&)\b/gi,
        '',
      )
      .replace(/[^a-z0-9]/gi, '');
    return remainder.length === 0;
  }
  return false;
}

export function extractMedicineNameFromLines(
  lines: readonly NormalizedLine[],
  sourceImageIndex: number,
  context: {
    hasPharmacySignal: boolean;
    manufacturerField: OcrExtractedField<OcrExtractedManufacturer> | null;
    compositionField: OcrExtractedField<string> | null;
  },
): {
  medicineName: OcrExtractedField<string> | null;
  ambiguous: OcrAmbiguousField | null;
} {
  // Never guess a medicine name from completely unrelated non-pharmacy text
  if (!context.hasPharmacySignal) {
    return { medicineName: null, ambiguous: null };
  }

  const excludedLinePattern =
    /^(?:rx|schedule\s+h\d?|caution|warning|danger|poison|keep\s+out|storage\b|store\s+in|store\s+at|protect\s+from|for\s+(?:external|oral|iv|im|paediatric|pediatric)\s+use|composition|active\s+ingredients?|ingredients?|each\s+|contains\b|dosage|directions|batch|b\.?\s*no|b\s*\/\s*n|lot\b|mfg|mfd|exp|expiry|use\s+before|best\s+before|m\.?\s*r\.?\s*p\.?|max(?:imum)?\.?\s*retail\s*price|manufactured|marketed|mktd|distributed|gst|cgst|sgst|discount|total|net\s+|strip\s+of|pack\s+of|bottle\s+of|tube\s+of|box\s+of|per\s+\d+\s*(?:tablets?|tabs?|capsules?|caps?)|regd\.?\s+off|lic\.?\s*no|mfg\.?\s*lic|medicine\s*:|colour|color|excipients|website|®|:registered)/i;

  const companySuffixPattern =
    /\b(?:pvt\.?\s*ltd\.?|private\s+limited|limited|ltd\.?|llp|inc\.?|laboratories|labs|pharma(?:ceuticals)?|healthcare|life\s+sciences|industries)\b/i;

  const manufacturerLower = context.manufacturerField?.value.name.toLowerCase() ?? '';
  const marketerLower = context.manufacturerField?.value.marketerName?.toLowerCase() ?? '';
  const compositionLinesLower = new Set(
    (context.compositionField?.matchedText ?? '')
      .split(/\r?\n/)
      .map((l) => l.trim().toLowerCase())
      .filter(Boolean),
  );

  // Score candidate lines instead of blindly taking line 0 or every uppercase line
  const scoredCandidates: Array<{
    line: NormalizedLine;
    score: number;
    isGenericHeadline: boolean;
  }> = [];

  for (let i = 0; i < Math.min(lines.length, 10); i++) {
    const line = lines[i];
    const norm = line.normalized;
    const lower = norm.toLowerCase();

    if (norm.length < 2 || norm.length > 65) continue;
    if (excludedLinePattern.test(norm)) continue;
    if (compositionLinesLower.has(line.raw.toLowerCase())) continue;
    if (manufacturerLower && lower.includes(manufacturerLower)) continue;
    if (marketerLower && lower.includes(marketerLower)) continue;
    if (companySuffixPattern.test(norm)) continue;
    // Skip pure numbers, pure prices, pure dates, pure URLs/emails/phones, standalone pack quantities, or multi-tier pack lines
    if (/^[0-9\s./:-]+$/.test(norm)) continue;
    if (/^\d+\s*[x×]\s*\d+/i.test(norm)) continue;
    if (
      /^\d+(?:\.\d+)?\s*(?:ml|mg|mcg|g|gm|gms|iu|tablets?|tabs?\.?|capsules?|caps?\.?|vials?|ampoules?|sachets?|bottles?|tubes?|pcs?|pieces?)$/i.test(
        norm,
      )
    ) {
      continue;
    }
    if (/[₹]|www\.|http|@|\+?\d{10}/.test(norm)) continue;
    // Skip generic warning/regulatory phrases
    if (
      /\b(?:prescription\s+drug|sold\s+by\s+retail|registered\s+medical\s+practitioner|physician|children|shake\s+well|refrigerat|incl\.?\s*of\s*all\s*taxes|including\s+gst|certified\s+company)\b/i.test(
        norm,
      )
    ) {
      continue;
    }
    // Skip standalone dosage form word without a brand name (e.g. just "TABLETS")
    if (/^(?:tablets?|capsules?|syrup|suspension|injection|drops|cream|ointment|gel|powder|solution)$/i.test(norm)) {
      continue;
    }

    let score = 0;
    const genericHeadline = isGenericCompositionHeadline(norm);

    // Prefer prominent top-half lines, using bounding box height if available
    if (i <= 4) score += 2;
    if (line.frame && line.frame.height >= 28) score += 2;
    if (line.frame && line.frame.height >= 36) score += 1;

    // Brand + strength or trademark symbol or hyphenated pharmaceutical brand code (e.g. "Dolo-650", "Primeclav-625® LB", "GEXCE-O", "GEKOX-AX")
    if (/[A-Za-z][\s-]*\d+(?:\.\d+)?(?:\s*(?:mg|mcg|g|iu|ml|lb|sr|er|ds|dt|mr|xr|plus|duo|forte|cv))?\b/i.test(norm)) {
      score += 3;
    } else if (/^[A-Z][A-Za-z]{2,}-[A-Z0-9]{1,5}(?:\s+[A-Z0-9]{1,5})?$/.test(norm)) {
      score += 3;
    } else if (/\b\d+(?:\.\d+)?\s*(?:mg|mcg|g|iu|ml)?\b/i.test(norm)) {
      score += 2;
    }
    if (/[®™]/.test(norm)) {
      score += 2;
    }
    if (
      /\b(?:tablets?|tabs?|capsules?|caps?|syrup|suspension|injection|inj\.?|drops|cream|ointment|gel|powder|solution|sr|er|ds|forte|plus|duo|junior|kid|lb|d)\b/i.test(
        norm,
      )
    ) {
      score += 2;
    }
    // Concise brand-like phrase (1 to 5 words, starts with a letter)
    const wordCount = norm.split(/\s+/).length;
    if (/^[A-Za-z]/.test(norm) && wordCount >= 1 && wordCount <= 5) {
      score += 2;
    }

    // Penalize generic composition headlines printed above Indian Schedule H brand names,
    // while retaining legitimate generic medicine names when no brand name is present.
    if (genericHeadline) {
      score -= 3;
    }

    if (score >= 4) {
      scoredCandidates.push({ line, score, isGenericHeadline: genericHeadline });
    }
  }

  if (scoredCandidates.length === 0) {
    return { medicineName: null, ambiguous: null };
  }

  scoredCandidates.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return a.line.lineIndex - b.line.lineIndex;
  });

  const best = scoredCandidates[0];
  const second = scoredCandidates[1];

  // If two distinct non-generic plausible medicine names (e.g. target box vs neighboring shelf box)
  // score closely with no clear winner, surface ambiguity instead of selecting one arbitrarily.
  if (
    second &&
    !best.isGenericHeadline &&
    !second.isGenericHeadline &&
    best.score - second.score <= 1 &&
    best.line.normalized.toLowerCase() !== second.line.normalized.toLowerCase()
  ) {
    // Check whether both look like unrelated brands (not merely a continuation/form of the same name)
    const bestFirstToken = best.line.normalized.toLowerCase().split(/[\s-]+/)[0] ?? '';
    const secondFirstToken = second.line.normalized.toLowerCase().split(/[\s-]+/)[0] ?? '';
    const hasSpatialSeparation =
      Boolean(best.line.frame && second.line.frame) &&
      (Math.abs(best.line.frame!.left - second.line.frame!.left) >= 120 ||
        Math.abs(best.line.frame!.top - second.line.frame!.top) >= 150);

    if (
      bestFirstToken !== secondFirstToken &&
      (hasSpatialSeparation || best.score === second.score)
    ) {
      return {
        medicineName: null,
        ambiguous: {
          field: 'medicineName',
          candidates: [
            {
              value: best.line.normalized,
              sourceImageIndex,
              matchedText: best.line.raw,
            },
            {
              value: second.line.normalized,
              sourceImageIndex,
              matchedText: second.line.raw,
            },
          ],
          reason:
            'Multiple plausible medicine names detected (possibly from neighboring background packaging); manual verification required.',
        },
      };
    }
  }

  return {
    medicineName: {
      value: best.line.normalized,
      sourceImageIndex,
      matchedText: best.line.raw,
      confidence: null,
    },
    ambiguous: null,
  };
}

/* -------------------------------------------------------------------------- */
/* Stage 3: Per-Image Extraction & Multi-Photo Aggregation                     */
/* -------------------------------------------------------------------------- */

function parseSingleImage(
  image: OcrImageRecognitionResult,
  sourceImageIndex: number,
): PerImageExtraction {
  const lines = buildNormalizedImageLines(image, sourceImageIndex);
  const ambiguousFields: OcrAmbiguousField[] = [];
  const validationErrors: OcrValidationError[] = [];

  const inlineBatch = extractBatchNumberFromLines(lines, sourceImageIndex);
  const datesResult = extractDatesFromLines(lines, sourceImageIndex);
  validationErrors.push(...datesResult.validationErrors);

  const mrpResult = extractMrpFromLines(lines, sourceImageIndex);
  validationErrors.push(...mrpResult.validationErrors);

  // Conservative stacked Indian overprint fallback (Batch/Mfg/Exp/MRP combined header -> unlabeled lines)
  const overprint = extractStackedOverprintBlockFromLines(lines, sourceImageIndex, {
    batchNumber: inlineBatch,
    manufacturingDate: datesResult.manufacturingDate,
    expiryDate: datesResult.expiryDate,
    mrp: mrpResult.mrp,
  });
  ambiguousFields.push(...overprint.ambiguousFields);
  validationErrors.push(...overprint.validationErrors);

  const dosageForm = extractDosageFormFromLines(lines, sourceImageIndex);
  const packSize = extractPackSizeFromLines(lines, sourceImageIndex);
  const compositionText = extractCompositionFromLines(lines, sourceImageIndex);
  const concentrationBasis = extractConcentrationBasisFromLines(lines, sourceImageIndex);
  const extendedFields = extractExtendedPackagingFieldsFromLines(lines, sourceImageIndex);
  const manufacturer = extractManufacturerFromLines(lines, sourceImageIndex);

  const strengthResult = extractStrengthFromLines(
    lines,
    sourceImageIndex,
    compositionText,
    concentrationBasis?.value ?? null,
  );
  if (strengthResult.ambiguous) {
    ambiguousFields.push(strengthResult.ambiguous);
  }

  const hasPharmacySignal = Boolean(
    dosageForm ||
      strengthResult.strength ||
      compositionText ||
      overprint.batchNumber ||
      overprint.manufacturingDate ||
      overprint.expiryDate ||
      overprint.mrp ||
      manufacturer ||
      packSize,
  );

  const nameResult = extractMedicineNameFromLines(lines, sourceImageIndex, {
    hasPharmacySignal,
    manufacturerField: manufacturer,
    compositionField: compositionText,
  });
  if (nameResult.ambiguous) {
    ambiguousFields.push(nameResult.ambiguous);
  }

  return {
    sourceImageIndex,
    medicineName: nameResult.medicineName,
    compositionText,
    strength: strengthResult.strength,
    dosageForm,
    packSize,
    batchNumber: overprint.batchNumber,
    manufacturingDate: overprint.manufacturingDate,
    expiryDate: overprint.expiryDate,
    mrp: overprint.mrp,
    manufacturer,
    storageInstructions: extendedFields.storageInstructions,
    scheduleWarning: extendedFields.scheduleWarning,
    prescriptionRequired: extendedFields.prescriptionRequired,
    mfgLicenseNumber: extendedFields.mfgLicenseNumber,
    dosageDirectionsPrinted: extendedFields.dosageDirectionsPrinted,
    safetyCautionsPrinted: extendedFields.safetyCautionsPrinted,
    concentrationBasis,
    ambiguousFields,
    validationErrors,
  };
}

function mergeFieldAcrossImages<T>(
  field: OcrParseFieldName,
  extractions: readonly PerImageExtraction[],
  selector: (e: PerImageExtraction) => OcrExtractedField<T> | null,
  toComparableKey: (value: T) => string,
  toDisplayString: (value: T) => string,
  conflictingFields: OcrFieldConflict[],
): OcrExtractedField<T> | null {
  const distinctByKey = new Map<string, OcrExtractedField<T>>();

  for (const ext of extractions) {
    const found = selector(ext);
    if (!found) continue;
    const key = toComparableKey(found.value);
    if (!distinctByKey.has(key)) {
      distinctByKey.set(key, found);
    }
  }

  if (distinctByKey.size === 0) {
    return null;
  }

  if (distinctByKey.size === 1) {
    return Array.from(distinctByKey.values())[0];
  }

  // Conflicting values detected across photos — preserve all candidates and do NOT silently overwrite
  const candidates: OcrFieldCandidate[] = Array.from(distinctByKey.values()).map(
    (entry) => ({
      value: toDisplayString(entry.value),
      sourceImageIndex: entry.sourceImageIndex,
      matchedText: entry.matchedText,
    }),
  );

  conflictingFields.push({
    field,
    values: candidates,
    reason: `Conflicting ${field} values detected across multiple photographs.`,
  });

  return null;
}

/**
 * Merges MANUFACTURER and MARKETER roles independently across multiple photographs
 * so that a manufacturer on one face (e.g. "Mfd. in India by: Polestar Power Industries")
 * and a marketer on another face (e.g. "Marketed by: Curiton Life Sciences") are combined
 * cleanly without creating a false manufacturer conflict, while genuine manufacturer-vs-manufacturer
 * or marketer-vs-marketer conflicts remain explicitly flagged.
 */
function mergeManufacturerAndMarketerAcrossImages(
  extractions: readonly PerImageExtraction[],
  conflictingFields: OcrFieldConflict[],
): OcrExtractedField<OcrExtractedManufacturer> | null {
  const normalizeKey = (s: string) => s.toLowerCase().replace(/\s+/g, ' ').trim();

  const distinctManufacturers = new Map<
    string,
    { name: string; sourceImageIndex: number; matchedText: string }
  >();
  const distinctMarketers = new Map<
    string,
    { name: string; sourceImageIndex: number; matchedText: string }
  >();

  for (const ext of extractions) {
    const found = ext.manufacturer;
    if (!found) continue;

    if (found.value.role === 'MANUFACTURER' || found.value.role === 'UNKNOWN') {
      const key = normalizeKey(found.value.name);
      if (key && !distinctManufacturers.has(key)) {
        distinctManufacturers.set(key, {
          name: found.value.name,
          sourceImageIndex: found.sourceImageIndex,
          matchedText: found.matchedText,
        });
      }
      if (found.value.marketerName) {
        const mktKey = normalizeKey(found.value.marketerName);
        if (mktKey && !distinctMarketers.has(mktKey)) {
          distinctMarketers.set(mktKey, {
            name: found.value.marketerName,
            sourceImageIndex: found.sourceImageIndex,
            matchedText: found.matchedText,
          });
        }
      }
    } else if (found.value.role === 'MARKETER') {
      const mktName = found.value.marketerName ?? found.value.name;
      const mktKey = normalizeKey(mktName);
      if (mktKey && !distinctMarketers.has(mktKey)) {
        distinctMarketers.set(mktKey, {
          name: mktName,
          sourceImageIndex: found.sourceImageIndex,
          matchedText: found.matchedText,
        });
      }
    }
  }

  let hasConflict = false;

  if (distinctManufacturers.size > 1) {
    hasConflict = true;
    conflictingFields.push({
      field: 'manufacturer',
      values: Array.from(distinctManufacturers.values()).map((entry) => ({
        value: entry.name,
        sourceImageIndex: entry.sourceImageIndex,
        matchedText: entry.matchedText,
      })),
      reason: 'Conflicting manufacturer values detected across multiple photographs.',
    });
  }

  if (distinctMarketers.size > 1) {
    hasConflict = true;
    conflictingFields.push({
      field: 'manufacturer',
      values: Array.from(distinctMarketers.values()).map((entry) => ({
        value: entry.name,
        sourceImageIndex: entry.sourceImageIndex,
        matchedText: entry.matchedText,
      })),
      reason: 'Conflicting marketer values detected across multiple photographs.',
    });
  }

  if (hasConflict) {
    return null;
  }

  const uniqueMfg =
    distinctManufacturers.size === 1
      ? Array.from(distinctManufacturers.values())[0]
      : null;
  const uniqueMkt =
    distinctMarketers.size === 1
      ? Array.from(distinctMarketers.values())[0]
      : null;

  if (uniqueMfg) {
    const combinedMatched =
      uniqueMkt && uniqueMkt.sourceImageIndex !== uniqueMfg.sourceImageIndex
        ? `${uniqueMfg.matchedText} | ${uniqueMkt.matchedText}`
        : uniqueMfg.matchedText;
    return {
      value: {
        name: uniqueMfg.name,
        role: 'MANUFACTURER',
        marketerName: uniqueMkt?.name ?? null,
        marketerSourceImageIndex: uniqueMkt?.sourceImageIndex ?? null,
        marketerMatchedText: uniqueMkt?.matchedText ?? null,
      },
      sourceImageIndex: uniqueMfg.sourceImageIndex,
      matchedText: combinedMatched,
      confidence: null,
    };
  }

  if (uniqueMkt) {
    return {
      value: {
        name: uniqueMkt.name,
        role: 'MARKETER',
        marketerName: uniqueMkt.name,
        marketerSourceImageIndex: uniqueMkt.sourceImageIndex,
        marketerMatchedText: uniqueMkt.matchedText,
      },
      sourceImageIndex: uniqueMkt.sourceImageIndex,
      matchedText: uniqueMkt.matchedText,
      confidence: null,
    };
  }

  return null;
}

function compareNormalizedDates(a: OcrExtractedDate, b: OcrExtractedDate): number {
  if (a.year !== b.year) return a.year - b.year;
  if (a.month !== b.month) return a.month - b.month;
  if (a.day !== null && b.day !== null) return a.day - b.day;
  return 0;
}

/**
 * Deterministically parses structured Google ML Kit OCR output into pharmacy
 * fields entirely on-device with zero network, AI, or database calls.
 */
export function parseLocalOcrResult(
  input: LocalOcrParserInput,
): LocalOcrParseResult {
  const { images, originalText } = normalizeImagesList(input);

  if (images.length === 0) {
    return {
      originalText,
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
      missingFields: [...ALL_PARSE_FIELDS],
      ambiguousFields: [],
      conflictingFields: [],
      validationErrors: [],
      photosAnalyzed: 0,
      parserEngine: 'local-deterministic-ts',
    };
  }

  const perImage = images.map((img, idx) => parseSingleImage(img, idx));

  const ambiguousFields: OcrAmbiguousField[] = perImage.flatMap(
    (e) => e.ambiguousFields,
  );
  const validationErrors: OcrValidationError[] = perImage.flatMap(
    (e) => e.validationErrors,
  );
  const conflictingFields: OcrFieldConflict[] = [];

  const medicineName = mergeFieldAcrossImages(
    'medicineName',
    perImage,
    (e) => e.medicineName,
    (v) => v.toLowerCase().replace(/\s+/g, ' ').trim(),
    (v) => v,
    conflictingFields,
  );

  const compositionText = mergeFieldAcrossImages(
    'compositionText',
    perImage,
    (e) => e.compositionText,
    (v) => v.toLowerCase().replace(/\s+/g, ' ').trim(),
    (v) => v,
    conflictingFields,
  );

  const strength = mergeFieldAcrossImages(
    'strength',
    perImage,
    (e) => e.strength,
    (v) => v.displayText.toLowerCase().replace(/\s+/g, ' ').trim(),
    (v) => v.displayText,
    conflictingFields,
  );

  const dosageForm = mergeFieldAcrossImages(
    'dosageForm',
    perImage,
    (e) => e.dosageForm,
    (v) => v.form,
    (v) => v.form,
    conflictingFields,
  );

  const packSize = mergeFieldAcrossImages(
    'packSize',
    perImage,
    (e) => e.packSize,
    (v) => `${v.quantity}-${v.unit}`,
    (v) => v.displayText,
    conflictingFields,
  );

  const batchNumber = mergeFieldAcrossImages(
    'batchNumber',
    perImage,
    (e) => e.batchNumber,
    (v) => v.toUpperCase(),
    (v) => v,
    conflictingFields,
  );

  const manufacturingDate = mergeFieldAcrossImages(
    'manufacturingDate',
    perImage,
    (e) => e.manufacturingDate,
    (v) => v.normalized,
    (v) => v.normalized,
    conflictingFields,
  );

  const expiryDate = mergeFieldAcrossImages(
    'expiryDate',
    perImage,
    (e) => e.expiryDate,
    (v) => v.normalized,
    (v) => v.normalized,
    conflictingFields,
  );

  const mrp = mergeFieldAcrossImages(
    'mrp',
    perImage,
    (e) => e.mrp,
    (v) => v.amount.toFixed(2),
    (v) => v.formatted,
    conflictingFields,
  );

  const manufacturer = mergeManufacturerAndMarketerAcrossImages(
    perImage,
    conflictingFields,
  );

  // Cross-field date consistency check (does NOT block historical/expired dates)
  if (
    manufacturingDate &&
    expiryDate &&
    compareNormalizedDates(expiryDate.value, manufacturingDate.value) < 0
  ) {
    validationErrors.push({
      field: 'expiryDate',
      code: 'EXPIRY_BEFORE_MANUFACTURING',
      message: `Expiry date (${expiryDate.value.normalized}) precedes manufacturing date (${manufacturingDate.value.normalized}).`,
      sourceImageIndex: expiryDate.sourceImageIndex,
      matchedText: expiryDate.matchedText,
    });
  }

  const fieldMap: Record<OcrParseFieldName, unknown> = {
    medicineName,
    compositionText,
    strength,
    dosageForm,
    packSize,
    batchNumber,
    manufacturingDate,
    expiryDate,
    mrp,
    manufacturer,
  };

  const missingFields = ALL_PARSE_FIELDS.filter((f) => fieldMap[f] === null);
  const extractedCount = ALL_PARSE_FIELDS.length - missingFields.length;

  let status: OcrExtractionStatus;
  if (extractedCount === 0 && ambiguousFields.length === 0 && conflictingFields.length === 0) {
    status = 'EMPTY';
  } else if (conflictingFields.length > 0 || ambiguousFields.length > 0) {
    status = 'AMBIGUOUS';
  } else if (missingFields.length === 0) {
    status = 'EXTRACTED';
  } else {
    status = 'PARTIAL';
  }

  const storageInstructions = perImage.find((e) => e.storageInstructions)?.storageInstructions ?? null;
  const scheduleWarning =
    perImage.find((e) => e.scheduleWarning && /schedule/i.test(e.scheduleWarning.value))
      ?.scheduleWarning ??
    perImage.find((e) => e.scheduleWarning)?.scheduleWarning ??
    null;
  const prescriptionRequired = perImage.find((e) => e.prescriptionRequired)?.prescriptionRequired ?? null;
  const mfgLicenseNumber = perImage.find((e) => e.mfgLicenseNumber)?.mfgLicenseNumber ?? null;
  const dosageDirectionsPrinted =
    perImage.find((e) => e.dosageDirectionsPrinted)?.dosageDirectionsPrinted ?? null;
  const safetyCautionsPrinted =
    perImage.find((e) => e.safetyCautionsPrinted)?.safetyCautionsPrinted ?? null;
  const concentrationBasis = perImage.find((e) => e.concentrationBasis)?.concentrationBasis ?? null;

  return {
    originalText,
    medicineName,
    compositionText,
    strength,
    dosageForm,
    packSize,
    batchNumber,
    manufacturingDate,
    expiryDate,
    mrp,
    manufacturer,
    ...(storageInstructions ? { storageInstructions } : {}),
    ...(scheduleWarning ? { scheduleWarning } : {}),
    ...(prescriptionRequired ? { prescriptionRequired } : {}),
    ...(mfgLicenseNumber ? { mfgLicenseNumber } : {}),
    ...(dosageDirectionsPrinted ? { dosageDirectionsPrinted } : {}),
    ...(safetyCautionsPrinted ? { safetyCautionsPrinted } : {}),
    ...(concentrationBasis ? { concentrationBasis } : {}),
    status,
    missingFields,
    ambiguousFields,
    conflictingFields,
    validationErrors,
    photosAnalyzed: images.length,
    parserEngine: 'local-deterministic-ts',
  };
}

export const localOcrParser = {
  parse: parseLocalOcrResult,
  normalizeWhitespace,
  normalizeNumericToken,
};
