import type {
  CompositionSaltUnit,
  MedicineForm,
  MedicinePackUnit,
} from '../types/models';
import type {
  AiExtractedField,
  AiIngredientItem,
  AiPackUnitValue,
  AssistedOcrApiResponse,
  CatalogueMatchRequest,
  LocalOcrParseResult,
  OcrExtractedDate,
  OcrExtractedDosageForm,
  OcrExtractedManufacturer,
  OcrExtractedMrp,
  OcrExtractedPackSize,
  OcrExtractedStrength,
  OcrFieldConflict,
  OcrParseFieldName,
  OcrStrengthComponent,
  ReconciledConflictRecord,
  ReconciledField,
  ReconciledFieldName,
  ReconciledOcrFields,
  ReconciledOcrResult,
  ReconciledSourceEvidence,
  ReconciledValidationWarning,
  ReconcileOcrOptions,
  ReconciliationAiAvailability,
  ReconciliationOverallStatus,
} from '../types/ocr';

export const CRITICAL_RECONCILED_FIELDS: ReadonlySet<ReconciledFieldName> = new Set([
  'medicineName',
  'compositionText',
  'strength',
  'dosageForm',
  'batchNumber',
  'manufacturingDate',
  'expiryDate',
]);

const IMPORTANT_COMPLETENESS_FIELDS: readonly ReconciledFieldName[] = [
  'medicineName',
  'compositionText',
  'strength',
  'dosageForm',
  'batchNumber',
  'expiryDate',
  'mrp',
];

export const ALL_RECONCILED_FIELDS: readonly ReconciledFieldName[] = [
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
];

const ALL_LOCAL_PARSE_FIELDS: readonly OcrParseFieldName[] = [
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

export const RECONCILIATION_DISCLAIMER =
  'Reconciled OCR output is an intermediate review artifact. Agreement between local ML Kit OCR and Gemini AI extraction does not prove clinical accuracy and requires pharmacist verification before saving.';

const NON_MRP_COMMERCIAL_PATTERN =
  /\b(?:ptr|pts|purchase\s+rate|net\s+rate|discount|disc\.?|gst|cgst|sgst|igst|net\s+amount|total\s+amount|grand\s+total)\b/i;

const EXPLICIT_MRP_PATTERN = /\b(?:m\.?\s*r\.?\s*p\.?|max(?:imum)?\.?\s*retail\s*price)\b/i;

const TRAILING_PURE_DOSAGE_FORM_PATTERN =
  /\s+(?:tablets?|tabs?\.?|capsules?|caps?\.?|syrup|suspension|liquid|injection|inj\.?|drops|cream|ointment|gel|powder|lotion|solution|spray|inhaler)$/i;

/**
 * Exact, clinically identical pharmaceutical spelling synonyms ONLY (matching Phase 3.1 matcher).
 * Never maps different therapeutic molecules or performs fuzzy string matching.
 */
const EXACT_SALT_SPELLING_SYNONYMS: Record<string, string> = {
  amoxycillin: 'amoxicillin',
  'amoxycillin trihydrate': 'amoxicillin',
  'amoxicillin trihydrate': 'amoxicillin',
  acetaminophen: 'paracetamol',
  'pantoprazole sodium': 'pantoprazole',
  'pantoprazole sodium sesquihydrate': 'pantoprazole',
  'rabeprazole sodium': 'rabeprazole',
  'omeprazole magnesium': 'omeprazole',
  'cetirizine hydrochloride': 'cetirizine',
  'cetirizine dihydrochloride': 'cetirizine',
  'levocetirizine dihydrochloride': 'levocetirizine',
  'diclofenac sodium': 'diclofenac',
  'diclofenac potassium': 'diclofenac',
  'diclofenac diethylamine': 'diclofenac',
  'ceftriaxone sodium': 'ceftriaxone',
  'anhydrous ceftriaxone': 'ceftriaxone',
  'azithromycin dihydrate': 'azithromycin',
  'metformin hydrochloride': 'metformin',
  'atorvastatin calcium': 'atorvastatin',
  'amlodipine besylate': 'amlodipine',
  'amlodipine besilate': 'amlodipine',
  'losartan potassium': 'losartan',
  'montelukast sodium': 'montelukast',
  'domperidone maleate': 'domperidone',
  'ondansetron hydrochloride': 'ondansetron',
  'ciprofloxacin hydrochloride': 'ciprofloxacin',
  'vitamin d3': 'cholecalciferol',
  colecalciferol: 'cholecalciferol',
  'vitamin b12': 'methylcobalamin',
  mecobalamin: 'methylcobalamin',
  guaiphenesin: 'guaifenesin',
  'terbutaline sulphate': 'terbutaline sulfate',
  'salbutamol sulphate': 'salbutamol sulfate',
  'ambroxol hydrochloride': 'ambroxol',
  'ambroxol hcl': 'ambroxol',
};

/* -------------------------------------------------------------------------- */
/* Defensive Cloning Helpers (Guarantee Zero Mutation of Input Objects)        */
/* -------------------------------------------------------------------------- */

function cloneDate(d: OcrExtractedDate | null): OcrExtractedDate | null {
  return d ? { ...d } : null;
}

function cloneStrength(s: OcrExtractedStrength | null): OcrExtractedStrength | null {
  if (!s) return null;
  return {
    displayText: s.displayText,
    components: s.components.map((c) => ({ ...c })),
  };
}

function cloneDosageForm(f: OcrExtractedDosageForm | null): OcrExtractedDosageForm | null {
  return f ? { ...f } : null;
}

function clonePackUnit(p: AiPackUnitValue | null): AiPackUnitValue | null {
  return p ? { ...p } : null;
}

function cloneMrp(m: OcrExtractedMrp | null): OcrExtractedMrp | null {
  return m ? { ...m } : null;
}

function cloneIngredient(i: AiIngredientItem): AiIngredientItem {
  return { ...i };
}

/* -------------------------------------------------------------------------- */
/* Deterministic Field-Specific Normalizers & Comparators                      */
/* -------------------------------------------------------------------------- */

function normalizeWhitespace(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

function normalizeMedicineNameKey(
  rawName: string,
  agreedDosageForm: MedicineForm | null,
): string {
  let normalized = rawName
    .toLowerCase()
    .replace(/[®™©]/g, '')
    .replace(/[-–—/]+/g, ' ')
    .replace(/[.,;:]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  // Only strip a lone trailing pure dosage form word when dosage form is not in dispute
  // (e.g., "DOLO-650" vs "Dolo-650 Tablets" when both indicate TABLET),
  // NEVER stripping numbers, strengths, or release profile modifiers (SR/XL/LB/Duo/etc.).
  if (agreedDosageForm !== null) {
    normalized = normalized.replace(TRAILING_PURE_DOSAGE_FORM_PATTERN, '').trim();
  }

  return normalized;
}

/**
 * Converts mass units (G, MG, MCG) to exact nanograms (integer scale 1e9 per g)
 * using exact decimal arithmetic without rounding. Returns null for non-mass units
 * or unsafe/non-exact inputs.
 */
function toExactMassMicrograms(amount: number, unit: CompositionSaltUnit): number | null {
  if (!Number.isFinite(amount) || amount <= 0) return null;
  if (unit === 'MCG') return amount;
  if (unit === 'MG') return amount * 1_000;
  if (unit === 'G') return amount * 1_000_000;
  return null;
}

function areExactNumbersEqual(a: number, b: number): boolean {
  if (!Number.isFinite(a) || !Number.isFinite(b)) return false;
  // Compare within floating-point representation noise (1e-9 relative tolerance) without rounding clinical values
  const scale = Math.max(1, Math.abs(a), Math.abs(b));
  return Math.abs(a - b) <= 1e-9 * scale;
}

function normalizeOtherUnitLabel(rawUnit: string | undefined): string {
  return (rawUnit ?? '')
    .toLowerCase()
    .replace(/\./g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function areSingleUnitAmountsEquivalent(
  aAmount: number,
  aUnit: CompositionSaltUnit,
  aRawUnit: string | undefined,
  bAmount: number,
  bUnit: CompositionSaltUnit,
  bRawUnit: string | undefined,
): boolean {
  const aMassMcg = toExactMassMicrograms(aAmount, aUnit);
  const bMassMcg = toExactMassMicrograms(bAmount, bUnit);
  if (aMassMcg !== null && bMassMcg !== null) {
    return areExactNumbersEqual(aMassMcg, bMassMcg);
  }

  // Never equate mass with non-mass, or different non-mass units
  if (aUnit !== bUnit) {
    return false;
  }

  if (aUnit === 'OTHER') {
    const normA = normalizeOtherUnitLabel(aRawUnit);
    const normB = normalizeOtherUnitLabel(bRawUnit);
    if (!normA || !normB || normA !== normB) {
      return false;
    }
  }

  return areExactNumbersEqual(aAmount, bAmount);
}

export function areStrengthComponentsEquivalent(
  a: OcrStrengthComponent,
  b: OcrStrengthComponent,
): boolean {
  const numeratorMatches = areSingleUnitAmountsEquivalent(
    a.amount,
    a.unit,
    a.rawUnit,
    b.amount,
    b.unit,
    b.rawUnit,
  );
  if (!numeratorMatches) {
    return false;
  }

  const aHasDenom = a.perAmount !== undefined && a.perUnit !== undefined;
  const bHasDenom = b.perAmount !== undefined && b.perUnit !== undefined;
  if (aHasDenom !== bHasDenom) {
    return false;
  }
  if (!aHasDenom && !bHasDenom) {
    return true;
  }

  return areSingleUnitAmountsEquivalent(
    a.perAmount!,
    a.perUnit!,
    a.rawPerUnit,
    b.perAmount!,
    b.perUnit!,
    b.rawPerUnit,
  );
}

/**
 * Compares combination strengths as an exact 1-to-1 multiset (order-insensitive,
 * count-preserving, exact safe unit conversion only, zero rounding).
 */
export function areStrengthsEquivalent(
  a: OcrExtractedStrength,
  b: OcrExtractedStrength,
): boolean {
  if (a.components.length === 0 && b.components.length === 0) {
    return (
      normalizeWhitespace(a.displayText).toLowerCase() ===
      normalizeWhitespace(b.displayText).toLowerCase()
    );
  }
  if (a.components.length !== b.components.length) {
    return false;
  }

  const usedB = new Set<number>();
  for (const compA of a.components) {
    let matchedIdx = -1;
    for (let j = 0; j < b.components.length; j += 1) {
      if (usedB.has(j)) continue;
      if (areStrengthComponentsEquivalent(compA, b.components[j])) {
        matchedIdx = j;
        break;
      }
    }
    if (matchedIdx === -1) {
      return false;
    }
    usedB.add(matchedIdx);
  }

  return true;
}

interface ParsedCompositionEntry {
  rawText: string;
  canonicalName: string;
  /** True only when an explicit "Eq. to" / "Equivalent to" clause established the active name. */
  hasExplicitEquivalent: boolean;
  /** Normalized precursor salt name before "Eq. to", when present. */
  precursorName: string | null;
  amount: number | null;
  unit: CompositionSaltUnit | null;
  rawUnit: string | null;
  perAmount?: number;
  perUnit?: CompositionSaltUnit;
  rawPerUnit?: string;
}

const COMPOSITION_STRENGTH_REGEX =
  /(\d+(?:\.\d+)?)\s*(million\s+spores|billion\s+spores|million\s+cfu|billion\s+cfu|cfu|mg|mcg|µg|μg|ug|gms?|grams?|g|ml|iu|i\.u\.?|%\s*(?:w\/v|w\/w|v\/v)?)(?:\s*\/\s*(\d+(?:\.\d+)?)\s*(ml|g|gm|mg))?/i;

function mapRawUnitToSaltUnit(rawUnit: string): CompositionSaltUnit {
  const cleaned = rawUnit.toLowerCase().replace(/\.$/, '').trim();
  if (cleaned === 'mg') return 'MG';
  if (cleaned === 'mcg' || cleaned === 'µg' || cleaned === 'μg' || cleaned === 'ug') return 'MCG';
  if (cleaned === 'g' || cleaned === 'gm' || cleaned === 'gms' || cleaned === 'gram' || cleaned === 'grams') {
    return 'G';
  }
  if (cleaned === 'ml') return 'ML';
  if (cleaned === 'iu' || cleaned === 'i.u') return 'IU';
  if (cleaned === '%' || cleaned.startsWith('%')) return 'PERCENT';
  return 'OTHER';
}

function cleanSaltPhrase(raw: string): string {
  return raw
    .replace(/\.{2,}/g, ' ')
    .replace(/\b(?:i\.?p\.?|b\.?p\.?|u\.?s\.?p\.?|ph\.?\s*eur\.?)\b/gi, ' ')
    .replace(
      /\b(?:each|uncoated|film[\s-]?coated|enteric[\s-]?coated|tablet|capsule|contains|composition|active\s+ingredients?)\b/gi,
      ' ',
    )
    .replace(/[:;,()]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

function parseIngredientNameWithEquivalence(raw: string): {
  canonicalName: string;
  hasExplicitEquivalent: boolean;
  precursorName: string | null;
} {
  // Handle explicit "Eq. to <active>" / "Equivalent to <active>" while preserving original text elsewhere.
  // Never equate Potassium Clavulanate and Clavulanic Acid without an explicit Equivalent-to relationship.
  const eqMatch = raw.match(/^(.*?)\b(?:eq\.?\s*to|equivalent\s+to)\s+(.+)$/i);
  if (eqMatch && eqMatch[2]) {
    const precursorCleaned = cleanSaltPhrase(eqMatch[1] ?? '');
    const activeCleaned = cleanSaltPhrase(eqMatch[2]);
    return {
      canonicalName: EXACT_SALT_SPELLING_SYNONYMS[activeCleaned] ?? activeCleaned,
      hasExplicitEquivalent: true,
      precursorName: precursorCleaned || null,
    };
  }

  const cleaned = cleanSaltPhrase(raw);
  return {
    canonicalName: EXACT_SALT_SPELLING_SYNONYMS[cleaned] ?? cleaned,
    hasExplicitEquivalent: false,
    precursorName: null,
  };
}

function parseCompositionTextEntries(text: string): ParsedCompositionEntry[] {
  const cleaned = text
    .replace(/\.{2,}/g, ' ')
    .replace(/^(?:composition\s*[:.-]?\s*)?(?:each\s+[^:]{0,60}contains\s*[:.-]?\s*)/i, '')
    .trim();

  if (!cleaned) return [];

  // Split by '+', ';', newline, or comma when followed by a new ingredient phrase
  const rawSegments = cleaned
    .split(/\s*(?:\+|;|\r?\n)\s*/g)
    .flatMap((seg) => {
      // Split comma-separated ingredient clauses only when both sides look like ingredients with strengths
      const commaParts = seg.split(/\s*,\s*/g).filter((p) => p.trim().length > 0);
      if (
        commaParts.length > 1 &&
        commaParts.every((p) => /\d/.test(p) && /[a-zA-Z]{3,}/.test(p))
      ) {
        return commaParts;
      }
      return [seg];
    })
    .map((s) => s.trim())
    .filter((s) => s.length > 0);

  // Merge leading precursor lines like "Amoxycillin Trihydrate IP" followed by "Eq. to Amoxycillin 500 mg"
  const mergedSegments: string[] = [];
  for (const seg of rawSegments) {
    if (
      /^(?:eq\.?\s*to|equivalent\s+to)\b/i.test(seg) &&
      mergedSegments.length > 0 &&
      !/\d/.test(mergedSegments[mergedSegments.length - 1])
    ) {
      mergedSegments[mergedSegments.length - 1] = `${mergedSegments[mergedSegments.length - 1]} ${seg}`;
    } else {
      mergedSegments.push(seg);
    }
  }

  const entries: ParsedCompositionEntry[] = [];

  for (const seg of mergedSegments) {
    const match = seg.match(COMPOSITION_STRENGTH_REGEX);
    if (match && match[1] && match[2]) {
      const amount = Number(match[1]);
      const rawUnit = match[2].trim();
      const unit = mapRawUnitToSaltUnit(rawUnit);
      const namePart = seg.slice(0, match.index).trim() || seg.replace(match[0], '').trim();
      const parsedName = parseIngredientNameWithEquivalence(namePart);
      if (parsedName.canonicalName) {
        const entry: ParsedCompositionEntry = {
          rawText: seg,
          canonicalName: parsedName.canonicalName,
          hasExplicitEquivalent: parsedName.hasExplicitEquivalent,
          precursorName: parsedName.precursorName,
          amount: Number.isFinite(amount) && amount > 0 ? amount : null,
          unit,
          rawUnit,
        };
        if (match[3] && match[4]) {
          const perAmount = Number(match[3]);
          if (Number.isFinite(perAmount) && perAmount > 0) {
            entry.perAmount = perAmount;
            entry.perUnit = mapRawUnitToSaltUnit(match[4]);
            entry.rawPerUnit = match[4].trim();
          }
        }
        entries.push(entry);
        continue;
      }
    }

    const fallbackName = parseIngredientNameWithEquivalence(seg);
    if (fallbackName.canonicalName) {
      entries.push({
        rawText: seg,
        canonicalName: fallbackName.canonicalName,
        hasExplicitEquivalent: fallbackName.hasExplicitEquivalent,
        precursorName: fallbackName.precursorName,
        amount: null,
        unit: null,
        rawUnit: null,
      });
    }
  }

  return entries;
}

function buildEntriesFromAiIngredients(
  ingredients: readonly AiIngredientItem[],
  compositionText: string,
): ParsedCompositionEntry[] {
  if (ingredients.length === 0) {
    return parseCompositionTextEntries(compositionText);
  }

  return ingredients.map((ing) => {
    // Derive explicit Eq.-to provenance from verbatim rawText so AI cannot silently
    // equate a salt form (e.g., Potassium Clavulanate) with a free acid (Clavulanic Acid)
    // when no explicit "Eq. to" / "Equivalent to" wording appears on the packaging.
    const rawWithoutStrength = ing.rawText.replace(COMPOSITION_STRENGTH_REGEX, '').trim();
    const parsedFromRaw = parseIngredientNameWithEquivalence(rawWithoutStrength || ing.rawText);
    const parsedFromName = parseIngredientNameWithEquivalence(ing.name || ing.rawText);

    const hasExplicitEquivalent = parsedFromRaw.hasExplicitEquivalent;
    const canonicalName = parsedFromRaw.canonicalName || parsedFromName.canonicalName;

    const rawUnit = ing.unit?.trim() ?? null;
    const unit = rawUnit ? mapRawUnitToSaltUnit(rawUnit) : null;
    const hasPer =
      typeof ing.perAmount === 'number' &&
      Number.isFinite(ing.perAmount) &&
      ing.perAmount > 0 &&
      Boolean(ing.perUnit?.trim());
    return {
      rawText: ing.rawText,
      canonicalName,
      hasExplicitEquivalent,
      precursorName: parsedFromRaw.precursorName,
      amount:
        typeof ing.amount === 'number' && Number.isFinite(ing.amount) && ing.amount > 0
          ? ing.amount
          : null,
      unit,
      rawUnit,
      ...(hasPer
        ? {
            perAmount: ing.perAmount!,
            perUnit: mapRawUnitToSaltUnit(ing.perUnit!.trim()),
            rawPerUnit: ing.perUnit!.trim(),
          }
        : {}),
    };
  });
}

function areCompositionEntriesEquivalent(
  a: ParsedCompositionEntry,
  b: ParsedCompositionEntry,
): boolean {
  if (!a.canonicalName || !b.canonicalName || a.canonicalName !== b.canonicalName) {
    return false;
  }

  const aHasStrength = a.amount !== null && a.unit !== null;
  const bHasStrength = b.amount !== null && b.unit !== null;

  // When reconciling via an explicit "Eq. to" / "Equivalent to" relationship across
  // differing precursor forms (e.g. "Potassium Clavulanate Diluted IP Eq. to Clavulanic Acid 125 mg"
  // vs "Clavulanic Acid 125 mg"), BOTH sides must establish compatible explicit strengths.
  const bridgesSaltToActiveViaEq =
    (a.hasExplicitEquivalent !== b.hasExplicitEquivalent ||
      a.precursorName !== b.precursorName) &&
    (a.hasExplicitEquivalent || b.hasExplicitEquivalent);

  if (bridgesSaltToActiveViaEq && (!aHasStrength || !bHasStrength)) {
    return false;
  }

  // If both specify strength/amount, they must match via exact safe unit conversion
  if (aHasStrength && bHasStrength) {
    const numMatch = areSingleUnitAmountsEquivalent(
      a.amount!,
      a.unit!,
      a.rawUnit ?? undefined,
      b.amount!,
      b.unit!,
      b.rawUnit ?? undefined,
    );
    if (!numMatch) return false;

    const aHasPer = a.perAmount !== undefined && a.perUnit !== undefined;
    const bHasPer = b.perAmount !== undefined && b.perUnit !== undefined;
    if (aHasPer !== bHasPer) return false;
    if (aHasPer && bHasPer) {
      return areSingleUnitAmountsEquivalent(
        a.perAmount!,
        a.perUnit!,
        a.rawPerUnit,
        b.perAmount!,
        b.perUnit!,
        b.rawPerUnit,
      );
    }
    return true;
  }

  // If one has a strength and the other does not, do NOT assume equivalence
  if (aHasStrength !== bHasStrength) {
    return false;
  }

  return true;
}

function compareCompositions(
  localText: string,
  aiText: string,
  aiIngredients: readonly AiIngredientItem[],
): { equivalent: boolean; reason: string | null } {
  const localEntries = parseCompositionTextEntries(localText);
  const aiEntries = buildEntriesFromAiIngredients(aiIngredients, aiText);

  // Preserve ingredient count strictly — never silently discard missing ingredients!
  if (localEntries.length !== aiEntries.length) {
    return {
      equivalent: false,
      reason: `Composition ingredient count differs (local OCR: ${localEntries.length} ingredient(s) vs AI: ${aiEntries.length} ingredient(s)); missing ingredients must not be discarded.`,
    };
  }

  if (localEntries.length === 0) {
    const sameRaw =
      normalizeWhitespace(localText).toLowerCase() ===
      normalizeWhitespace(aiText).toLowerCase();
    return {
      equivalent: sameRaw,
      reason: sameRaw
        ? null
        : 'Composition text differs and could not be deterministically proven equivalent.',
    };
  }

  const usedAi = new Set<number>();
  for (const localEntry of localEntries) {
    let matchedIdx = -1;
    for (let j = 0; j < aiEntries.length; j += 1) {
      if (usedAi.has(j)) continue;
      if (areCompositionEntriesEquivalent(localEntry, aiEntries[j])) {
        matchedIdx = j;
        break;
      }
    }
    if (matchedIdx === -1) {
      return {
        equivalent: false,
        reason: `Composition mismatch on ingredient "${localEntry.rawText}"; local OCR and AI extraction disagree on ingredient identity or strength.`,
      };
    }
    usedAi.add(matchedIdx);
  }

  return { equivalent: true, reason: null };
}

function areDatesEquivalent(
  localDate: OcrExtractedDate,
  aiDate: OcrExtractedDate,
): { equivalent: boolean; reason: string | null } {
  if (localDate.precision !== aiDate.precision) {
    return {
      equivalent: false,
      reason: `Date precision differs (local: ${localDate.normalized} [${localDate.precision}] vs AI: ${aiDate.normalized} [${aiDate.precision}]); month-year dates must not be treated as exact full dates.`,
    };
  }

  if (
    localDate.year !== aiDate.year ||
    localDate.month !== aiDate.month ||
    localDate.day !== aiDate.day
  ) {
    return {
      equivalent: false,
      reason: `Dates disagree (local: ${localDate.normalized} vs AI: ${aiDate.normalized}).`,
    };
  }

  return { equivalent: true, reason: null };
}

function normalizeCompanyNameKey(name: string): string {
  return name
    .toLowerCase()
    .replace(/\bpvt\.?\s*ltd\.?\b/g, 'private limited')
    .replace(/\bltd\.?\b/g, 'limited')
    .replace(/\blabs\.?\b/g, 'laboratories')
    .replace(/\bpharma\.?\b/g, 'pharmaceuticals')
    .replace(/[.,;:'"()]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizePackUnitKey(unit: AiPackUnitValue): string {
  if (unit.unit !== 'OTHER') {
    return unit.unit;
  }
  const raw = unit.rawUnit
    .toLowerCase()
    .replace(/\.$/, '')
    .replace(/s$/, '')
    .trim();
  return `OTHER:${raw}`;
}

function isNonMrpCommercialEvidence(supportingText: string | null): boolean {
  if (!supportingText) return false;
  return (
    NON_MRP_COMMERCIAL_PATTERN.test(supportingText) &&
    !EXPLICIT_MRP_PATTERN.test(supportingText)
  );
}

interface ExactDecimalValue {
  unscaled: bigint;
  scale: number;
}

/**
 * Parses a finite positive number or decimal string into a canonical exact BigInt
 * representation `(unscaled, scale)` with trailing fractional zeros removed solely
 * for exact mathematical comparison — never rounds or truncates any non-zero digit.
 */
export function parseExactPositiveDecimal(
  input: number | string,
): ExactDecimalValue | null {
  let raw: string;
  if (typeof input === 'number') {
    if (!Number.isFinite(input) || input <= 0) {
      return null;
    }
    raw = input.toString();
  } else {
    raw = input.trim().replace(/,/g, '');
  }

  if (!raw || raw.startsWith('-')) {
    return null;
  }

  // Handle decimal and scientific notation (e.g., "34.150", "1.25e-3", "1.5e+7")
  const match = raw.match(/^\+?(\d+)(?:\.(\d+))?(?:[eE]([+-]?\d+))?$/);
  if (!match) {
    return null;
  }

  const intPart = match[1];
  const fracPart = match[2] ?? '';
  const exponent = match[3] ? Number.parseInt(match[3], 10) : 0;
  if (!Number.isSafeInteger(exponent)) {
    return null;
  }

  let digits = `${intPart}${fracPart}`.replace(/^0+/, '');
  if (!digits) {
    return null; // zero is not a valid positive MRP
  }

  let scale = fracPart.length - exponent;
  if (scale < 0) {
    digits = `${digits}${'0'.repeat(-scale)}`;
    scale = 0;
  }

  while (scale > 0 && digits.endsWith('0')) {
    digits = digits.slice(0, -1);
    scale -= 1;
  }

  return {
    unscaled: BigInt(digits),
    scale,
  };
}

export function areExactPositiveDecimalsEqual(
  a: number | string,
  b: number | string,
): boolean {
  const decA = parseExactPositiveDecimal(a);
  const decB = parseExactPositiveDecimal(b);
  if (!decA || !decB) {
    return false;
  }
  return decA.unscaled === decB.unscaled && decA.scale === decB.scale;
}

function resolveCanonicalMrpCurrency(mrp: OcrExtractedMrp): string | null {
  if (typeof mrp.currency === 'string' && mrp.currency.trim().length > 0) {
    return mrp.currency.trim().toUpperCase();
  }
  const sym = mrp.currencySymbol?.trim().toLowerCase();
  if (!sym) return null;
  if (sym === '₹' || sym === 'rs' || sym === 'rs.' || sym === 'inr') return 'INR';
  if (sym === '$' || sym === 'usd' || sym === 'us$') return 'USD';
  if (sym === '€' || sym === 'eur') return 'EUR';
  if (sym === '£' || sym === 'gbp') return 'GBP';
  return sym.toUpperCase();
}

function extractPrintedDecimalFromMrp(mrp: OcrExtractedMrp): string | null {
  const formattedMatch = mrp.formatted?.match(/(\d[\d,]*(?:\.\d+)?)/);
  if (formattedMatch?.[1]) {
    const candidate = formattedMatch[1].replace(/,/g, '');
    const printedDec = parseExactPositiveDecimal(candidate);
    const amountDec = parseExactPositiveDecimal(mrp.amount);
    if (
      printedDec &&
      amountDec &&
      printedDec.unscaled === amountDec.unscaled &&
      printedDec.scale === amountDec.scale
    ) {
      return candidate;
    }
  }
  return null;
}

/* -------------------------------------------------------------------------- */
/* Local & AI Evidence Extractors                                              */
/* -------------------------------------------------------------------------- */

function isValidReconcilerDate(
  value: OcrExtractedDate | null | undefined,
): value is OcrExtractedDate {
  if (!value || typeof value !== 'object') return false;
  const { year, month, day, precision } = value;
  if (!Number.isInteger(year) || year < 1970 || year > 2100) return false;
  if (!Number.isInteger(month) || month < 1 || month > 12) return false;
  if (precision !== 'MONTH_YEAR' && precision !== 'FULL_DATE') return false;
  if (precision === 'MONTH_YEAR') {
    return day === null;
  }
  if (typeof day !== 'number' || !Number.isInteger(day) || day < 1) return false;
  const maxDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return day <= maxDay;
}

/**
 * Mobile-side deterministic date safety gate for reconciliation.
 * Never allows a non-CLEAR or invalid AI date to become a usable AI date value,
 * overwrite a valid local candidate, or create a false agreement/conflict.
 * Preserves provenance, supporting text, certainty, and rejection status.
 */
function getSafeAiDateEvidence(
  fieldName: 'manufacturingDate' | 'expiryDate',
  aiResponse: AssistedOcrApiResponse | null,
  validationWarnings: ReconciledValidationWarning[],
): ReconciledSourceEvidence<OcrExtractedDate> {
  const raw = getAiFieldEvidence(
    aiResponse,
    (ai) => ai.extracted[fieldName],
    cloneDate,
  );

  if (!aiResponse) {
    return raw;
  }

  const rejectedCode =
    fieldName === 'manufacturingDate'
      ? 'MANUFACTURING_DATE_REJECTED_UNCERTAIN'
      : 'EXPIRY_DATE_REJECTED_UNCERTAIN';
  const invalidCode =
    fieldName === 'manufacturingDate'
      ? 'MANUFACTURING_DATE_INVALID'
      : 'EXPIRY_DATE_INVALID';

  const hasExistingRejectionWarning = validationWarnings.some(
    (w) =>
      w.field === fieldName &&
      (w.code === rejectedCode ||
        w.code === invalidCode ||
        w.code === 'VALUE_REJECTED_BY_CERTAINTY'),
  );

  if (raw.value !== null) {
    if (!isValidReconcilerDate(raw.value)) {
      if (!validationWarnings.some((w) => w.field === fieldName && w.code === invalidCode)) {
        validationWarnings.push({
          field: fieldName,
          source: 'RECONCILER',
          code: invalidCode,
          message: `AI ${fieldName} candidate is not a valid calendar date and was rejected.`,
          sourceImageIndex: raw.sourceImageIndex,
          supportingText: raw.supportingText,
        });
      }
      return {
        ...raw,
        value: null,
        certainty: raw.certainty === 'CLEAR' || raw.certainty === null ? 'UNCERTAIN' : raw.certainty,
        ambiguityNote: raw.ambiguityNote ?? 'Rejected invalid AI calendar date.',
      };
    }

    if (raw.certainty !== 'CLEAR') {
      const effectiveCertainty = raw.certainty ?? 'UNCERTAIN';
      if (!hasExistingRejectionWarning) {
        validationWarnings.push({
          field: fieldName,
          source: 'RECONCILER',
          code: rejectedCode,
          message: `Rejected AI ${fieldName} value because certainty was ${effectiveCertainty} (only CLEAR dates may become usable).`,
          sourceImageIndex: raw.sourceImageIndex,
          supportingText: raw.supportingText,
        });
      }
      const rejectionReason = `Rejected as usable date because certainty was ${effectiveCertainty}.`;
      const combinedNote = raw.ambiguityNote
        ? raw.ambiguityNote.includes('Rejected as usable date')
          ? raw.ambiguityNote
          : `${raw.ambiguityNote} (${rejectionReason})`
        : rejectionReason;

      return {
        ...raw,
        value: null,
        certainty: effectiveCertainty,
        ambiguityNote: combinedNote,
      };
    }

    return raw;
  }

  if (hasExistingRejectionWarning && !raw.ambiguityNote) {
    return {
      ...raw,
      ambiguityNote: `AI ${fieldName} was rejected due to uncertainty and requires pharmacist verification.`,
    };
  }

  return raw;
}

function getAiFieldEvidence<T>(
  aiResponse: AssistedOcrApiResponse | null,
  selector: (ai: AssistedOcrApiResponse) => AiExtractedField<T>,
  cloneValue: (val: T | null) => T | null,
): ReconciledSourceEvidence<T> {
  if (!aiResponse) {
    return {
      value: null,
      supportingText: null,
      sourceImageIndex: null,
      certainty: null,
      ambiguityNote: null,
    };
  }
  const f = selector(aiResponse);
  return {
    value: cloneValue(f.value),
    supportingText: f.supportingText,
    sourceImageIndex: f.sourceImageIndex,
    certainty: f.certainty,
    ambiguityNote: f.ambiguityNote,
  };
}

function extractLocalManufacturerAndMarketer(localParsed: LocalOcrParseResult): {
  manufacturer: ReconciledSourceEvidence<string>;
  marketer: ReconciledSourceEvidence<string>;
} {
  const empty: ReconciledSourceEvidence<string> = {
    value: null,
    supportingText: null,
    sourceImageIndex: null,
    certainty: null,
    ambiguityNote: null,
  };

  if (!localParsed.manufacturer) {
    return { manufacturer: { ...empty }, marketer: { ...empty } };
  }

  const m = localParsed.manufacturer;
  if (m.value.role === 'MARKETER') {
    return {
      manufacturer: { ...empty },
      marketer: {
        value: m.value.marketerName ?? m.value.name,
        supportingText: m.value.marketerMatchedText ?? m.matchedText,
        sourceImageIndex: m.value.marketerSourceImageIndex ?? m.sourceImageIndex,
        certainty: null,
        ambiguityNote: null,
      },
    };
  }

  return {
    manufacturer: {
      value: m.value.name,
      supportingText: m.matchedText,
      sourceImageIndex: m.sourceImageIndex,
      certainty: null,
      ambiguityNote: null,
    },
    marketer: m.value.marketerName
      ? {
          value: m.value.marketerName,
          supportingText: m.value.marketerMatchedText ?? m.matchedText,
          sourceImageIndex: m.value.marketerSourceImageIndex ?? m.sourceImageIndex,
          certainty: null,
          ambiguityNote: null,
        }
      : { ...empty },
  };
}

function buildReconciledField<T>(params: {
  field: ReconciledFieldName;
  local: ReconciledSourceEvidence<T>;
  ai: ReconciledSourceEvidence<T>;
  compare: (localVal: T, aiVal: T) => { equivalent: boolean; reason: string | null };
  chooseAgreedValue: (localVal: T, aiVal: T) => T;
  formatDisplay: (val: T) => string;
  conflicts: ReconciledConflictRecord[];
  ambiguityReasons: string[];
}): ReconciledField<T> {
  const { field, local, ai, compare, chooseAgreedValue, formatDisplay, conflicts, ambiguityReasons } =
    params;
  const isCritical = CRITICAL_RECONCILED_FIELDS.has(field);

  const hasLocal = local.value !== null;
  const hasAi = ai.value !== null;

  const aiUncertainNote =
    ai.certainty === 'UNCERTAIN' || ai.certainty === 'UNREADABLE'
      ? ai.ambiguityNote ?? `AI marked ${field} certainty as ${ai.certainty}.`
      : ai.ambiguityNote ?? null;

  if (!hasLocal && !hasAi) {
    if (aiUncertainNote) {
      ambiguityReasons.push(`${field}: ${aiUncertainNote}`);
    }
    return {
      field,
      isCritical,
      status: 'NOT_EXTRACTED',
      value: null,
      local,
      ai,
      requiresVerification: aiUncertainNote !== null,
      clinicallyApproved: false,
      sourceImageIndex: null,
      conflictReason: null,
      ambiguityReason: aiUncertainNote,
    };
  }

  if (hasLocal && !hasAi) {
    if (aiUncertainNote) {
      ambiguityReasons.push(`${field}: ${aiUncertainNote}`);
    }
    return {
      field,
      isCritical,
      status: 'LOCAL_ONLY',
      value: local.value,
      local,
      ai,
      requiresVerification: aiUncertainNote !== null,
      clinicallyApproved: false,
      sourceImageIndex: local.sourceImageIndex,
      conflictReason: null,
      ambiguityReason: aiUncertainNote,
    };
  }

  if (!hasLocal && hasAi) {
    if (aiUncertainNote) {
      ambiguityReasons.push(`${field}: ${aiUncertainNote}`);
    }
    return {
      field,
      isCritical,
      status: 'AI_ONLY',
      value: ai.value,
      local,
      ai,
      // Mandatory Phase C rule: AI-only values MUST ALWAYS require pharmacist verification
      requiresVerification: true,
      clinicallyApproved: false,
      sourceImageIndex: ai.sourceImageIndex,
      conflictReason: null,
      ambiguityReason: aiUncertainNote,
    };
  }

  // Both local and AI provided values -> run deterministic comparison
  const comparison = compare(local.value as T, ai.value as T);
  if (comparison.equivalent) {
    const agreedVal = chooseAgreedValue(local.value as T, ai.value as T);
    if (aiUncertainNote) {
      ambiguityReasons.push(`${field}: ${aiUncertainNote}`);
    }
    return {
      field,
      isCritical,
      status: 'AGREEMENT',
      value: agreedVal,
      local,
      ai,
      // Even on agreement, clinicallyApproved is ALWAYS false; flag verification if uncertain note exists
      requiresVerification: aiUncertainNote !== null,
      clinicallyApproved: false,
      sourceImageIndex: local.sourceImageIndex ?? ai.sourceImageIndex,
      conflictReason: null,
      ambiguityReason: aiUncertainNote,
    };
  }

  const reason =
    comparison.reason ??
    `Conflicting ${field} values between local OCR (${formatDisplay(local.value as T)}) and AI extraction (${formatDisplay(ai.value as T)}).`;

  conflicts.push({
    field,
    isCritical,
    reason,
    localDisplayValue: formatDisplay(local.value as T),
    localSupportingText: local.supportingText,
    localSourceImageIndex: local.sourceImageIndex,
    aiDisplayValue: formatDisplay(ai.value as T),
    aiSupportingText: ai.supportingText,
    aiSourceImageIndex: ai.sourceImageIndex,
  });

  return {
    field,
    isCritical,
    status: 'CONFLICT',
    // Never silently prefer either source on conflict
    value: null,
    local,
    ai,
    requiresVerification: true,
    clinicallyApproved: false,
    sourceImageIndex: null,
    conflictReason: reason,
    ambiguityReason: aiUncertainNote,
  };
}

/* -------------------------------------------------------------------------- */
/* Main Deterministic Reconciliation Service                                   */
/* -------------------------------------------------------------------------- */

/**
 * Deterministically reconciles Phase 2 local ML Kit parser output with optional
 * Phase B validated Gemini extraction output.
 *
 * Guarantees:
 * - Pure & deterministic (zero network, AI, or DB calls).
 * - Never mutates `localParsed` or `aiResponse`.
 * - Preserves both sources' values, supporting text, and image provenance.
 * - Never silently resolves critical or material disagreements.
 * - Never treats AI-only values or OCR agreement as clinically approved.
 */
export function reconcileOcrResults(
  localParsed: LocalOcrParseResult,
  aiResponse: AssistedOcrApiResponse | null,
  options?: ReconcileOcrOptions,
): ReconciledOcrResult {
  const aiStatus: ReconciliationAiAvailability =
    options?.aiStatus ?? (aiResponse ? 'AVAILABLE' : 'SKIPPED');
  const aiUnavailableReason = options?.aiUnavailableReason ?? null;

  const conflicts: ReconciledConflictRecord[] = [];
  const ambiguityReasons: string[] = [];
  const validationWarnings: ReconciledValidationWarning[] = [];

  // Carry over existing local validation errors & ambiguities without mutating inputs
  for (const err of localParsed.validationErrors) {
    const mappedField: ReconciledFieldName =
      err.field === 'packSize' ? 'packQuantity' : err.field;
    validationWarnings.push({
      field: mappedField,
      source: 'LOCAL',
      code: err.code,
      message: err.message,
      sourceImageIndex: err.sourceImageIndex ?? null,
      supportingText: err.matchedText ?? null,
    });
  }
  for (const amb of localParsed.ambiguousFields) {
    ambiguityReasons.push(`local ${amb.field}: ${amb.reason}`);
  }
  for (const localConflict of localParsed.conflictingFields) {
    ambiguityReasons.push(`local ${localConflict.field}: ${localConflict.reason}`);
  }

  // Carry over AI validation warnings & ambiguities without mutating inputs
  if (aiResponse) {
    for (const err of aiResponse.validationErrors) {
      validationWarnings.push({
        field: err.field,
        source: 'AI',
        code: err.code,
        message: err.message,
        sourceImageIndex: err.sourceImageIndex ?? null,
        supportingText: err.supportingText ?? null,
      });
    }
    for (const amb of aiResponse.ambiguities) {
      ambiguityReasons.push(`ai ${amb.field}: ${amb.reason}`);
    }
    for (const aiConflict of aiResponse.conflicts) {
      ambiguityReasons.push(`ai ${aiConflict.field}: ${aiConflict.reason}`);
    }
  }

  // 1. Dosage form (reconciled first so medicineName knows whether dosageForm is agreed)
  const localDosageForm: ReconciledSourceEvidence<OcrExtractedDosageForm> = {
    value: cloneDosageForm(localParsed.dosageForm?.value ?? null),
    supportingText: localParsed.dosageForm?.matchedText ?? null,
    sourceImageIndex: localParsed.dosageForm?.sourceImageIndex ?? null,
    certainty: null,
    ambiguityNote: null,
  };
  const aiDosageForm = getAiFieldEvidence(
    aiResponse,
    (ai) => ai.extracted.dosageForm,
    cloneDosageForm,
  );
  const dosageForm = buildReconciledField({
    field: 'dosageForm',
    local: localDosageForm,
    ai: aiDosageForm,
    compare: (l, a) => {
      if (l.form !== a.form) {
        return {
          equivalent: false,
          reason: `Dosage form disagrees (local: ${l.form} vs AI: ${a.form}).`,
        };
      }
      if (l.form === 'OTHER') {
        const sameOther =
          normalizeWhitespace(l.rawText).toLowerCase() ===
          normalizeWhitespace(a.rawText).toLowerCase();
        return {
          equivalent: sameOther,
          reason: sameOther
            ? null
            : `Other dosage form descriptions disagree (local: "${l.rawText}" vs AI: "${a.rawText}").`,
        };
      }
      return { equivalent: true, reason: null };
    },
    chooseAgreedValue: (l) => cloneDosageForm(l)!,
    formatDisplay: (v) => `${v.form} (${v.rawText})`,
    conflicts,
    ambiguityReasons,
  });

  const agreedDosageFormForName =
    dosageForm.status === 'AGREEMENT' || dosageForm.status === 'LOCAL_ONLY'
      ? dosageForm.value?.form ?? null
      : null;

  // 2. Medicine Name
  const localMedicineName: ReconciledSourceEvidence<string> = {
    value: localParsed.medicineName?.value ?? null,
    supportingText: localParsed.medicineName?.matchedText ?? null,
    sourceImageIndex: localParsed.medicineName?.sourceImageIndex ?? null,
    certainty: null,
    ambiguityNote: null,
  };
  const aiMedicineName = getAiFieldEvidence(
    aiResponse,
    (ai) => ai.extracted.medicineName,
    (v) => v,
  );
  const medicineName = buildReconciledField({
    field: 'medicineName',
    local: localMedicineName,
    ai: aiMedicineName,
    compare: (l, a) => {
      const lKey = normalizeMedicineNameKey(l, agreedDosageFormForName);
      const aKey = normalizeMedicineNameKey(a, agreedDosageFormForName);
      if (lKey === aKey && lKey.length > 0) {
        return { equivalent: true, reason: null };
      }
      return {
        equivalent: false,
        reason: `Medicine name disagrees (local: "${l}" vs AI: "${a}").`,
      };
    },
    chooseAgreedValue: (l, a) => (a.length >= l.length ? a : l),
    formatDisplay: (v) => v,
    conflicts,
    ambiguityReasons,
  });

  // 3. Composition Text (+ preserve ingredients list without silently discarding any)
  const aiIngredients = aiResponse ? aiResponse.extracted.ingredients.map(cloneIngredient) : [];
  const localComposition: ReconciledSourceEvidence<string> = {
    value: localParsed.compositionText?.value ?? null,
    supportingText: localParsed.compositionText?.matchedText ?? null,
    sourceImageIndex: localParsed.compositionText?.sourceImageIndex ?? null,
    certainty: null,
    ambiguityNote: null,
  };
  const aiComposition = getAiFieldEvidence(
    aiResponse,
    (ai) => ai.extracted.compositionText,
    (v) => v,
  );
  const compositionText = buildReconciledField({
    field: 'compositionText',
    local: localComposition,
    ai: aiComposition,
    compare: (l, a) => compareCompositions(l, a, aiIngredients),
    chooseAgreedValue: (l, a) => (a.length >= l.length ? a : l),
    formatDisplay: (v) => v,
    conflicts,
    ambiguityReasons,
  });

  // 4. Strength
  const localStrength: ReconciledSourceEvidence<OcrExtractedStrength> = {
    value: cloneStrength(localParsed.strength?.value ?? null),
    supportingText: localParsed.strength?.matchedText ?? null,
    sourceImageIndex: localParsed.strength?.sourceImageIndex ?? null,
    certainty: null,
    ambiguityNote: null,
  };
  const aiStrength: ReconciledSourceEvidence<OcrExtractedStrength> = aiResponse
    ? {
        value: aiResponse.extracted.strength.value
          ? {
              displayText: aiResponse.extracted.strength.value.displayText,
              components: aiResponse.extracted.strength.value.components.map((c) => ({
                amount: c.amount,
                unit: c.unit,
                rawUnit: c.rawUnit,
                ...(c.perAmount !== null ? { perAmount: c.perAmount } : {}),
                ...(c.perUnit !== null ? { perUnit: c.perUnit } : {}),
                ...(c.rawPerUnit !== null ? { rawPerUnit: c.rawPerUnit } : {}),
                formatted: c.formatted,
              })),
            }
          : null,
        supportingText: aiResponse.extracted.strength.supportingText,
        sourceImageIndex: aiResponse.extracted.strength.sourceImageIndex,
        certainty: aiResponse.extracted.strength.certainty,
        ambiguityNote: aiResponse.extracted.strength.ambiguityNote,
      }
    : {
        value: null,
        supportingText: null,
        sourceImageIndex: null,
        certainty: null,
        ambiguityNote: null,
      };

  const strength = buildReconciledField({
    field: 'strength',
    local: localStrength,
    ai: aiStrength,
    compare: (l, a) => {
      if (areStrengthsEquivalent(l, a)) {
        return { equivalent: true, reason: null };
      }
      return {
        equivalent: false,
        reason: `Strength disagrees (local: "${l.displayText}" vs AI: "${a.displayText}").`,
      };
    },
    chooseAgreedValue: (l) => cloneStrength(l)!,
    formatDisplay: (v) => v.displayText,
    conflicts,
    ambiguityReasons,
  });

  // 5 & 6. Pack Quantity & Pack Unit — compared TOGETHER so "10 Tablets" !== "10 Strips"
  const localPackQty: ReconciledSourceEvidence<number> = {
    value: localParsed.packSize?.value.quantity ?? null,
    supportingText: localParsed.packSize?.matchedText ?? null,
    sourceImageIndex: localParsed.packSize?.sourceImageIndex ?? null,
    certainty: null,
    ambiguityNote: null,
  };
  const aiPackQty = getAiFieldEvidence(
    aiResponse,
    (ai) => ai.extracted.packQuantity,
    (v) => v,
  );
  const localPackUnit: ReconciledSourceEvidence<AiPackUnitValue> = {
    value: localParsed.packSize
      ? {
          unit: localParsed.packSize.value.unit,
          rawUnit: localParsed.packSize.value.rawUnit,
        }
      : null,
    supportingText: localParsed.packSize?.matchedText ?? null,
    sourceImageIndex: localParsed.packSize?.sourceImageIndex ?? null,
    certainty: null,
    ambiguityNote: null,
  };
  const aiPackUnit = getAiFieldEvidence(
    aiResponse,
    (ai) => ai.extracted.packUnit,
    clonePackUnit,
  );

  const packUnitsConflict =
    localPackUnit.value !== null &&
    aiPackUnit.value !== null &&
    normalizePackUnitKey(localPackUnit.value) !== normalizePackUnitKey(aiPackUnit.value);

  const packQuantity = buildReconciledField({
    field: 'packQuantity',
    local: localPackQty,
    ai: aiPackQty,
    compare: (l, a) => {
      if (packUnitsConflict) {
        return {
          equivalent: false,
          reason: `Pack quantity and unit disagree when evaluated together (local: ${l} ${localPackUnit.value!.rawUnit} vs AI: ${a} ${aiPackUnit.value!.rawUnit}).`,
        };
      }
      if (!areExactNumbersEqual(l, a)) {
        return {
          equivalent: false,
          reason: `Pack quantity disagrees (local: ${l} vs AI: ${a}).`,
        };
      }
      return { equivalent: true, reason: null };
    },
    chooseAgreedValue: (l) => l,
    formatDisplay: (v) => String(v),
    conflicts,
    ambiguityReasons,
  });

  const packUnit = buildReconciledField({
    field: 'packUnit',
    local: localPackUnit,
    ai: aiPackUnit,
    compare: (l, a) => {
      if (normalizePackUnitKey(l) !== normalizePackUnitKey(a)) {
        return {
          equivalent: false,
          reason: `Pack unit disagrees (local: ${l.unit} [${l.rawUnit}] vs AI: ${a.unit} [${a.rawUnit}]).`,
        };
      }
      return { equivalent: true, reason: null };
    },
    chooseAgreedValue: (l) => clonePackUnit(l)!,
    formatDisplay: (v) => `${v.unit} (${v.rawUnit})`,
    conflicts,
    ambiguityReasons,
  });

  // 7. Batch Number
  const localBatch: ReconciledSourceEvidence<string> = {
    value: localParsed.batchNumber?.value ?? null,
    supportingText: localParsed.batchNumber?.matchedText ?? null,
    sourceImageIndex: localParsed.batchNumber?.sourceImageIndex ?? null,
    certainty: null,
    ambiguityNote: null,
  };
  const aiBatch = getAiFieldEvidence(
    aiResponse,
    (ai) => ai.extracted.batchNumber,
    (v) => v,
  );
  const batchNumber = buildReconciledField({
    field: 'batchNumber',
    local: localBatch,
    ai: aiBatch,
    compare: (l, a) => {
      const same = l.trim().toUpperCase() === a.trim().toUpperCase();
      return {
        equivalent: same,
        reason: same ? null : `Batch number disagrees (local: "${l}" vs AI: "${a}").`,
      };
    },
    chooseAgreedValue: (l) => l.trim().toUpperCase(),
    formatDisplay: (v) => v,
    conflicts,
    ambiguityReasons,
  });

  // 8. Manufacturing Date (deterministic non-CLEAR AI date safety gate enforced)
  const localMfgDate: ReconciledSourceEvidence<OcrExtractedDate> = {
    value: isValidReconcilerDate(localParsed.manufacturingDate?.value)
      ? cloneDate(localParsed.manufacturingDate!.value)
      : null,
    supportingText: localParsed.manufacturingDate?.matchedText ?? null,
    sourceImageIndex: localParsed.manufacturingDate?.sourceImageIndex ?? null,
    certainty: null,
    ambiguityNote: null,
  };
  const aiMfgDate = getSafeAiDateEvidence(
    'manufacturingDate',
    aiResponse,
    validationWarnings,
  );
  const manufacturingDate = buildReconciledField({
    field: 'manufacturingDate',
    local: localMfgDate,
    ai: aiMfgDate,
    compare: areDatesEquivalent,
    chooseAgreedValue: (l) => cloneDate(l)!,
    formatDisplay: (v) => `${v.normalized} (${v.precision})`,
    conflicts,
    ambiguityReasons,
  });

  // 9. Expiry Date (deterministic non-CLEAR AI date safety gate enforced)
  const localExpDate: ReconciledSourceEvidence<OcrExtractedDate> = {
    value: isValidReconcilerDate(localParsed.expiryDate?.value)
      ? cloneDate(localParsed.expiryDate!.value)
      : null,
    supportingText: localParsed.expiryDate?.matchedText ?? null,
    sourceImageIndex: localParsed.expiryDate?.sourceImageIndex ?? null,
    certainty: null,
    ambiguityNote: null,
  };
  const aiExpDate = getSafeAiDateEvidence(
    'expiryDate',
    aiResponse,
    validationWarnings,
  );
  const expiryDate = buildReconciledField({
    field: 'expiryDate',
    local: localExpDate,
    ai: aiExpDate,
    compare: areDatesEquivalent,
    chooseAgreedValue: (l) => cloneDate(l)!,
    formatDisplay: (v) => `${v.normalized} (${v.precision})`,
    conflicts,
    ambiguityReasons,
  });

  // 10. MRP (reject invalid numeric values and PTR / PTS / purchase-rate evidence deterministically)
  let localMrpVal = cloneMrp(localParsed.mrp?.value ?? null);
  const localMrpSupport = localParsed.mrp?.matchedText ?? null;
  if (localMrpVal && !parseExactPositiveDecimal(localMrpVal.amount)) {
    validationWarnings.push({
      field: 'mrp',
      source: 'RECONCILER',
      code: 'INVALID_MRP_VALUE',
      message: `Local MRP numeric value (${String(localMrpVal.amount)}) is invalid and was rejected.`,
      sourceImageIndex: localParsed.mrp?.sourceImageIndex ?? null,
      supportingText: localMrpSupport,
    });
    localMrpVal = null;
  } else if (localMrpVal && isNonMrpCommercialEvidence(localMrpSupport)) {
    validationWarnings.push({
      field: 'mrp',
      source: 'RECONCILER',
      code: 'NON_MRP_PRICE_REJECTED',
      message: 'Local MRP candidate was rejected because supporting text indicates a non-MRP commercial price (PTR/PTS/purchase rate).',
      sourceImageIndex: localParsed.mrp?.sourceImageIndex ?? null,
      supportingText: localMrpSupport,
    });
    localMrpVal = null;
  }

  let aiMrpVal: OcrExtractedMrp | null = aiResponse?.extracted.mrp.value
    ? {
        amount: aiResponse.extracted.mrp.value.amount,
        currency: aiResponse.extracted.mrp.value.currency,
        currencySymbol: aiResponse.extracted.mrp.value.currencySymbol,
        priceBasis: aiResponse.extracted.mrp.value.priceBasis,
        formatted: aiResponse.extracted.mrp.value.formatted,
      }
    : null;
  const aiMrpSupport = aiResponse?.extracted.mrp.supportingText ?? null;
  if (aiMrpVal && !parseExactPositiveDecimal(aiMrpVal.amount)) {
    validationWarnings.push({
      field: 'mrp',
      source: 'RECONCILER',
      code: 'INVALID_MRP_VALUE',
      message: `AI MRP numeric value (${String(aiMrpVal.amount)}) is invalid and was rejected.`,
      sourceImageIndex: aiResponse?.extracted.mrp.sourceImageIndex ?? null,
      supportingText: aiMrpSupport,
    });
    aiMrpVal = null;
  } else if (aiMrpVal && isNonMrpCommercialEvidence(aiMrpSupport)) {
    validationWarnings.push({
      field: 'mrp',
      source: 'RECONCILER',
      code: 'NON_MRP_PRICE_REJECTED',
      message: 'AI MRP candidate was rejected because supporting text indicates a non-MRP commercial price (PTR/PTS/purchase rate).',
      sourceImageIndex: aiResponse?.extracted.mrp.sourceImageIndex ?? null,
      supportingText: aiMrpSupport,
    });
    aiMrpVal = null;
  }

  const localMrpEvidence: ReconciledSourceEvidence<OcrExtractedMrp> = {
    value: localMrpVal,
    supportingText: localMrpSupport,
    sourceImageIndex: localParsed.mrp?.sourceImageIndex ?? null,
    certainty: null,
    ambiguityNote: null,
  };
  const aiMrpEvidence: ReconciledSourceEvidence<OcrExtractedMrp> = {
    value: aiMrpVal,
    supportingText: aiMrpSupport,
    sourceImageIndex: aiResponse?.extracted.mrp.sourceImageIndex ?? null,
    certainty: aiResponse?.extracted.mrp.certainty ?? null,
    ambiguityNote: aiResponse?.extracted.mrp.ambiguityNote ?? null,
  };

  const mrp = buildReconciledField({
    field: 'mrp',
    local: localMrpEvidence,
    ai: aiMrpEvidence,
    compare: (l, a) => {
      // Exact decimal-safe comparison — never rounds or truncates fractional digits
      if (!areExactPositiveDecimalsEqual(l.amount, a.amount)) {
        return {
          equivalent: false,
          reason: `MRP amount disagrees under exact decimal comparison (local: ${l.formatted} [${l.amount}] vs AI: ${a.formatted} [${a.amount}]).`,
        };
      }
      const localCurrency = resolveCanonicalMrpCurrency(l);
      const aiCurrency = resolveCanonicalMrpCurrency(a);
      if (localCurrency && aiCurrency && localCurrency !== aiCurrency) {
        return {
          equivalent: false,
          reason: `MRP currency disagrees (local: ${localCurrency} vs AI: ${aiCurrency}).`,
        };
      }
      if (
        l.priceBasis !== 'UNKNOWN' &&
        a.priceBasis !== 'UNKNOWN' &&
        l.priceBasis !== a.priceBasis
      ) {
        return {
          equivalent: false,
          reason: `MRP price basis disagrees (local: ${l.priceBasis} vs AI: ${a.priceBasis}).`,
        };
      }
      return { equivalent: true, reason: null };
    },
    chooseAgreedValue: (l, a) => {
      // Preserve exact original extracted amount and printed precision (never truncate via .toFixed(2))
      const localPrinted = extractPrintedDecimalFromMrp(l);
      const aiPrinted = extractPrintedDecimalFromMrp(a);
      const localDecPlaces = localPrinted?.split('.')[1]?.length ?? 0;
      const aiDecPlaces = aiPrinted?.split('.')[1]?.length ?? 0;
      const chosenFormatted =
        aiDecPlaces > localDecPlaces && a.formatted
          ? a.formatted
          : l.currencySymbol
            ? l.formatted
            : a.formatted;
      return {
        amount: l.amount,
        currency: l.currency ?? a.currency,
        currencySymbol: l.currencySymbol ?? a.currencySymbol,
        priceBasis: l.priceBasis !== 'UNKNOWN' ? l.priceBasis : a.priceBasis,
        formatted: chosenFormatted,
      };
    },
    formatDisplay: (v) => v.formatted,
    conflicts,
    ambiguityReasons,
  });

  // 11 & 12. Manufacturer & Marketer (strictly separate roles; never merged!)
  const { manufacturer: localManufacturer, marketer: localMarketer } =
    extractLocalManufacturerAndMarketer(localParsed);
  const aiManufacturer = getAiFieldEvidence(
    aiResponse,
    (ai) => ai.extracted.manufacturer,
    (v) => v,
  );
  const aiMarketer = getAiFieldEvidence(
    aiResponse,
    (ai) => ai.extracted.marketer,
    (v) => v,
  );

  const manufacturer = buildReconciledField({
    field: 'manufacturer',
    local: localManufacturer,
    ai: aiManufacturer,
    compare: (l, a) => {
      const same = normalizeCompanyNameKey(l) === normalizeCompanyNameKey(a);
      return {
        equivalent: same,
        reason: same
          ? null
          : `Manufacturer disagrees (local: "${l}" vs AI: "${a}").`,
      };
    },
    chooseAgreedValue: (l, a) => (a.length >= l.length ? a : l),
    formatDisplay: (v) => v,
    conflicts,
    ambiguityReasons,
  });

  const marketer = buildReconciledField({
    field: 'marketer',
    local: localMarketer,
    ai: aiMarketer,
    compare: (l, a) => {
      const same = normalizeCompanyNameKey(l) === normalizeCompanyNameKey(a);
      return {
        equivalent: same,
        reason: same ? null : `Marketer disagrees (local: "${l}" vs AI: "${a}").`,
      };
    },
    chooseAgreedValue: (l, a) => (a.length >= l.length ? a : l),
    formatDisplay: (v) => v,
    conflicts,
    ambiguityReasons,
  });

  const fields: ReconciledOcrFields = {
    medicineName,
    compositionText,
    strength,
    dosageForm,
    packQuantity,
    packUnit,
    batchNumber,
    manufacturingDate,
    expiryDate,
    mrp,
    manufacturer,
    marketer,
  };

  // Compute deterministic overall status
  const criticalConflictFields = conflicts
    .filter((c) => c.isCritical)
    .map((c) => c.field);

  const allNotExtracted = ALL_RECONCILED_FIELDS.every(
    (name) => fields[name].status === 'NOT_EXTRACTED',
  );
  const hasAnyAiOnly = ALL_RECONCILED_FIELDS.some(
    (name) => fields[name].status === 'AI_ONLY',
  );
  const hasMissingImportantField = IMPORTANT_COMPLETENESS_FIELDS.some(
    (name) => fields[name].status === 'NOT_EXTRACTED',
  );

  let overallStatus: ReconciliationOverallStatus;
  if (allNotExtracted) {
    overallStatus = 'NO_DATA';
  } else if (criticalConflictFields.length > 0 || conflicts.length > 0) {
    overallStatus = 'NEEDS_REVIEW';
  } else if (hasAnyAiOnly || hasMissingImportantField || ambiguityReasons.length > 0) {
    overallStatus = 'PARTIAL';
  } else {
    overallStatus = 'RECONCILED';
  }

  return {
    reconcilerEngine: 'deterministic-ts-reconciler',
    originalLocal: localParsed,
    originalAi: aiResponse,
    aiStatus,
    aiUnavailableReason,
    fields,
    ingredients: aiIngredients,
    resolvedComposition: aiResponse?.resolvedComposition ?? null,
    conflicts,
    criticalConflictFields,
    ambiguityReasons,
    validationWarnings,
    overallStatus,
    requiresPharmacistReview: overallStatus !== 'NO_DATA',
    clinicallyVerified: false,
    disclaimer: RECONCILIATION_DISCLAIMER,
  };
}

/* -------------------------------------------------------------------------- */
/* Safe Projection to LocalOcrParseResult & Phase 3.1 Catalogue Match Request  */
/* -------------------------------------------------------------------------- */

function toLocalFieldConflict(c: ReconciledConflictRecord): OcrFieldConflict {
  const mappedField: OcrParseFieldName =
    c.field === 'packQuantity' || c.field === 'packUnit'
      ? 'packSize'
      : c.field === 'marketer'
        ? 'manufacturer'
        : c.field;
  const values = [];
  if (c.localDisplayValue !== null) {
    values.push({
      value: c.localDisplayValue,
      sourceImageIndex: c.localSourceImageIndex ?? 0,
      matchedText: c.localSupportingText ?? c.localDisplayValue,
    });
  }
  if (c.aiDisplayValue !== null) {
    values.push({
      value: c.aiDisplayValue,
      sourceImageIndex: c.aiSourceImageIndex ?? 0,
      matchedText: c.aiSupportingText ?? c.aiDisplayValue,
    });
  }
  return {
    field: mappedField,
    values,
    reason: c.reason,
  };
}

/**
 * Projects a ReconciledOcrResult into a LocalOcrParseResult without mutating inputs.
 * - Unresolved conflicts always map to `null` + recorded in `conflictingFields`.
 * - Non-null local values are never overwritten by AI `null` values.
 */
export function reconciledResultToSafeParseResult(
  reconciled: ReconciledOcrResult,
): LocalOcrParseResult {
  const { originalLocal, fields } = reconciled;

  const pickField = <T>(
    f: ReconciledField<T>,
    defaultMatched: (v: T) => string,
  ) =>
    f.value !== null
      ? {
          value: f.value,
          sourceImageIndex: f.sourceImageIndex ?? 0,
          matchedText:
            f.local.supportingText ?? f.ai.supportingText ?? defaultMatched(f.value),
          confidence: null,
        }
      : null;

  const medicineName = pickField(fields.medicineName, (v) => v);
  const compositionText = pickField(fields.compositionText, (v) => v);
  const strength = pickField(fields.strength, (v) => v.displayText);
  const dosageForm = pickField(fields.dosageForm, (v) => v.rawText);

  let packSize = null;
  if (
    fields.packQuantity.value !== null &&
    fields.packUnit.value !== null &&
    fields.packQuantity.status !== 'CONFLICT' &&
    fields.packUnit.status !== 'CONFLICT'
  ) {
    const val: OcrExtractedPackSize = {
      quantity: fields.packQuantity.value,
      unit: fields.packUnit.value.unit,
      rawUnit: fields.packUnit.value.rawUnit,
      displayText: `${fields.packQuantity.value} ${fields.packUnit.value.rawUnit}`,
    };
    packSize = {
      value: val,
      sourceImageIndex:
        fields.packQuantity.sourceImageIndex ??
        fields.packUnit.sourceImageIndex ??
        0,
      matchedText:
        fields.packQuantity.local.supportingText ??
        fields.packQuantity.ai.supportingText ??
        val.displayText,
      confidence: null,
    };
  }

  const batchNumber = pickField(fields.batchNumber, (v) => v);
  const manufacturingDate = pickField(fields.manufacturingDate, (v) => v.rawText);
  const expiryDate = pickField(fields.expiryDate, (v) => v.rawText);
  const mrp = pickField(fields.mrp, (v) => v.formatted);

  let manufacturer = null;
  const mfgVal = fields.manufacturer.value;
  const mktVal = fields.marketer.value;
  if (mfgVal !== null) {
    const combined: OcrExtractedManufacturer = {
      name: mfgVal,
      role: 'MANUFACTURER',
      marketerName: mktVal,
      marketerSourceImageIndex: fields.marketer.sourceImageIndex,
      marketerMatchedText:
        fields.marketer.local.supportingText ?? fields.marketer.ai.supportingText,
    };
    manufacturer = {
      value: combined,
      sourceImageIndex: fields.manufacturer.sourceImageIndex ?? 0,
      matchedText:
        fields.manufacturer.local.supportingText ??
        fields.manufacturer.ai.supportingText ??
        mfgVal,
      confidence: null,
    };
  } else if (mktVal !== null && fields.manufacturer.status !== 'CONFLICT') {
    const combined: OcrExtractedManufacturer = {
      name: mktVal,
      role: 'MARKETER',
      marketerName: mktVal,
      marketerSourceImageIndex: fields.marketer.sourceImageIndex,
      marketerMatchedText:
        fields.marketer.local.supportingText ?? fields.marketer.ai.supportingText,
    };
    manufacturer = {
      value: combined,
      sourceImageIndex: fields.marketer.sourceImageIndex ?? 0,
      matchedText:
        fields.marketer.local.supportingText ??
        fields.marketer.ai.supportingText ??
        mktVal,
      confidence: null,
    };
  }

  const mergedConflicts: OcrFieldConflict[] = [
    ...originalLocal.conflictingFields,
    ...reconciled.conflicts.map(toLocalFieldConflict),
  ];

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

  const missingFields = ALL_LOCAL_PARSE_FIELDS.filter((f) => fieldMap[f] === null);
  const extractedCount = ALL_LOCAL_PARSE_FIELDS.length - missingFields.length;

  let status: LocalOcrParseResult['status'];
  if (
    extractedCount === 0 &&
    originalLocal.ambiguousFields.length === 0 &&
    mergedConflicts.length === 0
  ) {
    status = 'EMPTY';
  } else if (mergedConflicts.length > 0 || originalLocal.ambiguousFields.length > 0) {
    status = 'AMBIGUOUS';
  } else if (missingFields.length === 0) {
    status = 'EXTRACTED';
  } else {
    status = 'PARTIAL';
  }

  return {
    ...originalLocal,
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
    missingFields,
    conflictingFields: mergedConflicts,
    status,
  };
}

/**
 * Safely builds a Phase 3.1 `CatalogueMatchRequest` from a Phase C `ReconciledOcrResult`
 * without altering or bypassing any backend catalogue matching or LASA safety rules:
 *
 * - Unresolved conflicted fields are NEVER passed as authoritative inputs.
 * - AI-only uncertain/ambiguous composition or strength is NEVER passed so it cannot
 *   establish an `EXACT_MATCH` in the backend matcher.
 * - Preserves manufacturer vs marketer role distinction.
 * - Returns `null` if no safe searchable field remains.
 */
export function buildCatalogueMatchRequestFromReconciled(
  reconciled: ReconciledOcrResult,
  maxCandidates?: number,
): CatalogueMatchRequest | null {
  const { fields } = reconciled;

  const warningFields = new Set(reconciled.validationWarnings.map((w) => w.field));

  const isFieldSafeForAuthoritativeMatch = <T>(
    f: ReconciledField<T>,
    blockUncertainAiOnly: boolean,
  ): boolean => {
    if (f.value === null || f.status === 'CONFLICT' || f.status === 'NOT_EXTRACTED') {
      return false;
    }
    if (blockUncertainAiOnly && f.status === 'AI_ONLY') {
      const hasFieldWarning =
        warningFields.has(f.field) ||
        (f.field === 'compositionText' && warningFields.has('ingredients'));
      if (f.ai.certainty !== 'CLEAR' || f.ambiguityReason !== null || hasFieldWarning) {
        return false;
      }
    }
    return true;
  };

  const medicineName = isFieldSafeForAuthoritativeMatch(fields.medicineName, true)
    ? fields.medicineName.value!.trim()
    : null;

  const compositionText = isFieldSafeForAuthoritativeMatch(fields.compositionText, true)
    ? fields.compositionText.value!.trim()
    : null;

  const strength = isFieldSafeForAuthoritativeMatch(fields.strength, true)
    ? {
        displayText: fields.strength.value!.displayText,
        components: fields.strength.value!.components.map((c) => ({
          amount: c.amount,
          unit: c.unit,
          perAmount: c.perAmount,
          perUnit: c.perUnit,
          formatted: c.formatted,
        })),
      }
    : null;

  const dosageForm = isFieldSafeForAuthoritativeMatch(fields.dosageForm, true)
    ? fields.dosageForm.value!.form
    : null;

  const packSize =
    isFieldSafeForAuthoritativeMatch(fields.packQuantity, false) &&
    isFieldSafeForAuthoritativeMatch(fields.packUnit, false)
      ? {
          quantity: fields.packQuantity.value!,
          unit: fields.packUnit.value!.unit as MedicinePackUnit,
        }
      : null;

  let manufacturer: CatalogueMatchRequest['manufacturer'] = null;
  if (isFieldSafeForAuthoritativeMatch(fields.manufacturer, false)) {
    manufacturer = {
      name: fields.manufacturer.value!,
      role: 'MANUFACTURER',
      marketerName: isFieldSafeForAuthoritativeMatch(fields.marketer, false)
        ? fields.marketer.value
        : null,
    };
  } else if (
    fields.manufacturer.status !== 'CONFLICT' &&
    isFieldSafeForAuthoritativeMatch(fields.marketer, false)
  ) {
    manufacturer = {
      name: fields.marketer.value!,
      role: 'MARKETER',
      marketerName: fields.marketer.value!,
    };
  }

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
}

export const ocrReconciler = {
  reconcile: reconcileOcrResults,
  toSafeParseResult: reconciledResultToSafeParseResult,
  buildCatalogueMatchRequest: buildCatalogueMatchRequestFromReconciled,
  areStrengthsEquivalent,
  areStrengthComponentsEquivalent,
};
