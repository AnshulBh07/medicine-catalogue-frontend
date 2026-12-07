import { apiClient, ApiError } from '../src/services/api-client';
import {
  buildCatalogueMatchRequestFromReconciled,
  reconciledResultToSafeParseResult,
  reconcileOcrResults,
} from '../src/services/ocrReconciler';
import { ocrService } from '../src/services/ocrService';
import type {
  AiExtractedMedicineData,
  AssistedOcrApiResponse,
  LocalOcrParseResult,
  OcrImageInput,
  OcrRecognitionResult,
} from '../src/types/ocr';

function deepFreeze<T>(obj: T): T {
  if (obj && typeof obj === 'object' && !Object.isFrozen(obj)) {
    Object.freeze(obj);
    for (const value of Object.values(obj as Record<string, unknown>)) {
      deepFreeze(value);
    }
  }
  return obj;
}

function buildEmptyLocalParse(
  overrides: Partial<LocalOcrParseResult> = {},
): LocalOcrParseResult {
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
    photosAnalyzed: 1,
    parserEngine: 'local-deterministic-ts',
    ...overrides,
  };
}

function buildFullLocalParse(
  overrides: Partial<LocalOcrParseResult> = {},
): LocalOcrParseResult {
  return buildEmptyLocalParse({
    originalText:
      'DOLO-650\nParacetamol Tablets IP 650 mg\n15 Tablets\nB.No: G24019\nMFG: 01/2026\nEXP: 08/2027\nM.R.P. Rs. 34.15\nMfd. by: Micro Labs Limited',
    medicineName: {
      value: 'DOLO-650',
      sourceImageIndex: 0,
      matchedText: 'DOLO-650',
      confidence: null,
    },
    compositionText: {
      value: 'Paracetamol IP 650 mg',
      sourceImageIndex: 0,
      matchedText: 'Paracetamol IP 650 mg',
      confidence: null,
    },
    strength: {
      value: {
        displayText: '650 mg',
        components: [
          {
            amount: 650,
            unit: 'MG',
            rawUnit: 'mg',
            formatted: '650 mg',
          },
        ],
      },
      sourceImageIndex: 0,
      matchedText: '650 mg',
      confidence: null,
    },
    dosageForm: {
      value: { form: 'TABLET', rawText: 'Tablets' },
      sourceImageIndex: 0,
      matchedText: 'Tablets',
      confidence: null,
    },
    packSize: {
      value: {
        quantity: 15,
        unit: 'TABLET',
        rawUnit: 'Tablets',
        displayText: '15 Tablets',
      },
      sourceImageIndex: 0,
      matchedText: '15 Tablets',
      confidence: null,
    },
    batchNumber: {
      value: 'G24019',
      sourceImageIndex: 0,
      matchedText: 'B.No: G24019',
      confidence: null,
    },
    manufacturingDate: {
      value: {
        year: 2026,
        month: 1,
        day: null,
        precision: 'MONTH_YEAR',
        normalized: '2026-01',
        rawText: '01/2026',
      },
      sourceImageIndex: 0,
      matchedText: 'MFG: 01/2026',
      confidence: null,
    },
    expiryDate: {
      value: {
        year: 2027,
        month: 8,
        day: null,
        precision: 'MONTH_YEAR',
        normalized: '2027-08',
        rawText: '08/2027',
      },
      sourceImageIndex: 0,
      matchedText: 'EXP: 08/2027',
      confidence: null,
    },
    mrp: {
      value: {
        amount: 34.15,
        currency: 'INR',
        currencySymbol: 'Rs.',
        priceBasis: 'PER_PACK',
        formatted: 'Rs. 34.15',
      },
      sourceImageIndex: 0,
      matchedText: 'M.R.P. Rs. 34.15',
      confidence: null,
    },
    manufacturer: {
      value: {
        name: 'Micro Labs Limited',
        role: 'MANUFACTURER',
        marketerName: null,
        marketerSourceImageIndex: null,
        marketerMatchedText: null,
      },
      sourceImageIndex: 0,
      matchedText: 'Mfd. by: Micro Labs Limited',
      confidence: null,
    },
    status: 'EXTRACTED',
    missingFields: [],
    ...overrides,
  });
}

function buildEmptyAiResponse(
  extractedOverrides: Partial<AiExtractedMedicineData> = {},
): AssistedOcrApiResponse {
  const emptyField = {
    value: null,
    supportingText: null,
    sourceImageIndex: null,
    certainty: 'NOT_VISIBLE' as const,
    ambiguityNote: null,
  };
  return {
    extractionMethod: 'AI_ASSISTED',
    provider: 'gemini',
    model: 'gemini-3.5-flash-lite',
    promptVersion: '1.0.0',
    photosProcessed: 1,
    durationMs: 250,
    attempts: 1,
    extracted: {
      medicineName: { ...emptyField },
      compositionText: { ...emptyField },
      ingredients: [],
      ingredientCount: 0,
      strength: { ...emptyField },
      dosageForm: { ...emptyField },
      packQuantity: { ...emptyField },
      packUnit: { ...emptyField },
      batchNumber: { ...emptyField },
      manufacturingDate: { ...emptyField },
      expiryDate: { ...emptyField },
      mrp: { ...emptyField },
      manufacturer: { ...emptyField },
      marketer: { ...emptyField },
      ...extractedOverrides,
    },
    validationErrors: [],
    ambiguities: [],
    conflicts: [],
    missingFields: [],
    fieldsExtractedCount: 0,
    status: 'EMPTY',
    privacyNotice: 'Processed in memory only.',
  };
}

function buildFullAiResponse(
  extractedOverrides: Partial<AiExtractedMedicineData> = {},
): AssistedOcrApiResponse {
  return buildEmptyAiResponse({
    medicineName: {
      value: 'Dolo-650',
      supportingText: 'DOLO-650',
      sourceImageIndex: 0,
      certainty: 'CLEAR',
      ambiguityNote: null,
    },
    compositionText: {
      value: 'Paracetamol IP 650 mg',
      supportingText: 'Paracetamol IP 650 mg',
      sourceImageIndex: 0,
      certainty: 'CLEAR',
      ambiguityNote: null,
    },
    ingredients: [
      {
        rawText: 'Paracetamol IP 650 mg',
        name: 'Paracetamol',
        strengthText: '650 mg',
        amount: 650,
        unit: 'mg',
        isEquivalentExpression: false,
        sourceImageIndex: 0,
      },
    ],
    ingredientCount: 1,
    strength: {
      value: {
        displayText: '650 mg',
        components: [
          {
            amount: 650,
            unit: 'MG',
            rawUnit: 'mg',
            perAmount: null,
            perUnit: null,
            rawPerUnit: null,
            formatted: '650 mg',
          },
        ],
      },
      supportingText: '650 mg',
      sourceImageIndex: 0,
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
      value: 15,
      supportingText: '15 Tablets',
      sourceImageIndex: 0,
      certainty: 'CLEAR',
      ambiguityNote: null,
    },
    packUnit: {
      value: { unit: 'TABLET', rawUnit: 'Tablets' },
      supportingText: '15 Tablets',
      sourceImageIndex: 0,
      certainty: 'CLEAR',
      ambiguityNote: null,
    },
    batchNumber: {
      value: 'G24019',
      supportingText: 'B.No: G24019',
      sourceImageIndex: 0,
      certainty: 'CLEAR',
      ambiguityNote: null,
    },
    manufacturingDate: {
      value: {
        year: 2026,
        month: 1,
        day: null,
        precision: 'MONTH_YEAR',
        normalized: '2026-01',
        rawText: '01/2026',
      },
      supportingText: 'MFG: 01/2026',
      sourceImageIndex: 0,
      certainty: 'CLEAR',
      ambiguityNote: null,
    },
    expiryDate: {
      value: {
        year: 2027,
        month: 8,
        day: null,
        precision: 'MONTH_YEAR',
        normalized: '2027-08',
        rawText: '08/2027',
      },
      supportingText: 'EXP: 08/2027',
      sourceImageIndex: 0,
      certainty: 'CLEAR',
      ambiguityNote: null,
    },
    mrp: {
      value: {
        amount: 34.15,
        currency: 'INR',
        currencySymbol: '₹',
        priceBasis: 'PER_PACK',
        priceBasisText: 'Per 15 Tablets',
        formatted: '₹ 34.15',
      },
      supportingText: 'M.R.P. ₹ 34.15 Per 15 Tablets',
      sourceImageIndex: 0,
      certainty: 'CLEAR',
      ambiguityNote: null,
    },
    manufacturer: {
      value: 'Micro Labs Ltd.',
      supportingText: 'Mfd. by: Micro Labs Ltd.',
      sourceImageIndex: 0,
      certainty: 'CLEAR',
      ambiguityNote: null,
    },
    marketer: {
      value: null,
      supportingText: null,
      sourceImageIndex: null,
      certainty: 'NOT_VISIBLE',
      ambiguityNote: null,
    },
    ...extractedOverrides,
  });
}

describe('Phase C: Deterministic Local vs AI OCR Reconciliation & Conflict Detection', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  /* ------------------------------------------------------------------------ */
  /* 1–5. Medicine Name Agreement, Conflict, Local-Only, AI-Only, Missing     */
  /* ------------------------------------------------------------------------ */

  it('1. reconciles agreeing medicine names and preserves both sources and provenance', () => {
    const local = buildFullLocalParse();
    const ai = buildFullAiResponse({
      medicineName: {
        value: 'Dolo 650 Tablets',
        supportingText: 'Dolo-650 Tablets',
        sourceImageIndex: 0,
        certainty: 'CLEAR',
        ambiguityNote: null,
      },
    });

    const result = reconcileOcrResults(local, ai);

    expect(result.fields.medicineName.status).toBe('AGREEMENT');
    expect(result.fields.medicineName.value).toBe('Dolo 650 Tablets');
    expect(result.fields.medicineName.local.value).toBe('DOLO-650');
    expect(result.fields.medicineName.local.supportingText).toBe('DOLO-650');
    expect(result.fields.medicineName.ai.value).toBe('Dolo 650 Tablets');
    expect(result.fields.medicineName.ai.supportingText).toBe('Dolo-650 Tablets');
    expect(result.fields.medicineName.sourceImageIndex).toBe(0);
    expect(result.conflicts).toHaveLength(0);
    expect(result.overallStatus).toBe('RECONCILED');
  });

  it('2. detects unresolved critical conflict when medicine names disagree (e.g. Dolo-650 vs Dolo-500 or -LB)', () => {
    const local = buildFullLocalParse({
      medicineName: {
        value: 'Dolo-650',
        sourceImageIndex: 0,
        matchedText: 'Dolo-650',
        confidence: null,
      },
    });
    const ai = buildFullAiResponse({
      medicineName: {
        value: 'Dolo-500',
        supportingText: 'Dolo-500',
        sourceImageIndex: 1,
        certainty: 'CLEAR',
        ambiguityNote: null,
      },
    });

    const result = reconcileOcrResults(local, ai);

    expect(result.fields.medicineName.status).toBe('CONFLICT');
    expect(result.fields.medicineName.value).toBeNull();
    expect(result.fields.medicineName.requiresVerification).toBe(true);
    expect(result.fields.medicineName.local.value).toBe('Dolo-650');
    expect(result.fields.medicineName.local.sourceImageIndex).toBe(0);
    expect(result.fields.medicineName.ai.value).toBe('Dolo-500');
    expect(result.fields.medicineName.ai.sourceImageIndex).toBe(1);
    expect(result.criticalConflictFields).toContain('medicineName');
    expect(result.overallStatus).toBe('NEEDS_REVIEW');

    // Release/variant suffix disagreement ("Primeclav-625" vs "Primeclav-625 LB") must also conflict
    const lbResult = reconcileOcrResults(
      buildFullLocalParse({
        medicineName: {
          value: 'Primeclav-625',
          sourceImageIndex: 0,
          matchedText: 'Primeclav-625',
          confidence: null,
        },
      }),
      buildFullAiResponse({
        medicineName: {
          value: 'Primeclav-625 LB',
          supportingText: 'Primeclav-625 LB',
          sourceImageIndex: 0,
          certainty: 'CLEAR',
          ambiguityNote: null,
        },
      }),
    );
    expect(lbResult.fields.medicineName.status).toBe('CONFLICT');
    expect(lbResult.fields.medicineName.value).toBeNull();
  });

  it('3 & 4. handles LOCAL_ONLY and AI_ONLY medicine names, requiring verification for AI-only', () => {
    const localOnly = reconcileOcrResults(
      buildFullLocalParse(),
      buildFullAiResponse({
        medicineName: {
          value: null,
          supportingText: null,
          sourceImageIndex: null,
          certainty: 'NOT_VISIBLE',
          ambiguityNote: null,
        },
      }),
    );
    expect(localOnly.fields.medicineName.status).toBe('LOCAL_ONLY');
    expect(localOnly.fields.medicineName.value).toBe('DOLO-650');

    const aiOnly = reconcileOcrResults(
      buildFullLocalParse({ medicineName: null }),
      buildFullAiResponse(),
    );
    expect(aiOnly.fields.medicineName.status).toBe('AI_ONLY');
    expect(aiOnly.fields.medicineName.value).toBe('Dolo-650');
    expect(aiOnly.fields.medicineName.requiresVerification).toBe(true);
    expect(aiOnly.fields.medicineName.clinicallyApproved).toBe(false);
    expect(aiOnly.overallStatus).toBe('PARTIAL');
  });

  it('5. marks missing values as NOT_EXTRACTED and returns NO_DATA when neither source extracts anything', () => {
    const emptyResult = reconcileOcrResults(buildEmptyLocalParse(), buildEmptyAiResponse());

    expect(emptyResult.overallStatus).toBe('NO_DATA');
    expect(emptyResult.fields.medicineName.status).toBe('NOT_EXTRACTED');
    expect(emptyResult.fields.expiryDate.status).toBe('NOT_EXTRACTED');
    expect(emptyResult.fields.medicineName.value).toBeNull();
    expect(emptyResult.conflicts).toHaveLength(0);
    expect(emptyResult.requiresPharmacistReview).toBe(false);
  });

  /* ------------------------------------------------------------------------ */
  /* 6–8. Strengths: Safe Unit Conversion, Conflicts, Combination Strengths   */
  /* ------------------------------------------------------------------------ */

  it('6. reconciles equivalent strengths expressed in safely convertible exact mass units without rounding', () => {
    // 1 g == 1000 mg
    const gramVsMg = reconcileOcrResults(
      buildFullLocalParse({
        strength: {
          value: {
            displayText: '1 g',
            components: [{ amount: 1, unit: 'G', rawUnit: 'g', formatted: '1 g' }],
          },
          sourceImageIndex: 0,
          matchedText: '1 g',
          confidence: null,
        },
      }),
      buildFullAiResponse({
        strength: {
          value: {
            displayText: '1000 mg',
            components: [
              {
                amount: 1000,
                unit: 'MG',
                rawUnit: 'mg',
                perAmount: null,
                perUnit: null,
                rawPerUnit: null,
                formatted: '1000 mg',
              },
            ],
          },
          supportingText: '1000 mg',
          sourceImageIndex: 0,
          certainty: 'CLEAR',
          ambiguityNote: null,
        },
      }),
    );
    expect(gramVsMg.fields.strength.status).toBe('AGREEMENT');
    expect(gramVsMg.fields.strength.value?.displayText).toBe('1 g');

    // 500 mcg == 0.5 mg
    const mcgVsMg = reconcileOcrResults(
      buildFullLocalParse({
        strength: {
          value: {
            displayText: '500 mcg',
            components: [{ amount: 500, unit: 'MCG', rawUnit: 'mcg', formatted: '500 mcg' }],
          },
          sourceImageIndex: 0,
          matchedText: '500 mcg',
          confidence: null,
        },
      }),
      buildFullAiResponse({
        strength: {
          value: {
            displayText: '0.5 mg',
            components: [
              {
                amount: 0.5,
                unit: 'MG',
                rawUnit: 'mg',
                perAmount: null,
                perUnit: null,
                rawPerUnit: null,
                formatted: '0.5 mg',
              },
            ],
          },
          supportingText: '0.5 mg',
          sourceImageIndex: 0,
          certainty: 'CLEAR',
          ambiguityNote: null,
        },
      }),
    );
    expect(mcgVsMg.fields.strength.status).toBe('AGREEMENT');
  });

  it('7. flags conflict for different strength values or 1000x unit mismatch (500 mg vs 500 mcg)', () => {
    const unitConflict = reconcileOcrResults(
      buildFullLocalParse({
        strength: {
          value: {
            displayText: '500 mg',
            components: [{ amount: 500, unit: 'MG', rawUnit: 'mg', formatted: '500 mg' }],
          },
          sourceImageIndex: 0,
          matchedText: '500 mg',
          confidence: null,
        },
      }),
      buildFullAiResponse({
        strength: {
          value: {
            displayText: '500 mcg',
            components: [
              {
                amount: 500,
                unit: 'MCG',
                rawUnit: 'mcg',
                perAmount: null,
                perUnit: null,
                rawPerUnit: null,
                formatted: '500 mcg',
              },
            ],
          },
          supportingText: '500 mcg',
          sourceImageIndex: 0,
          certainty: 'CLEAR',
          ambiguityNote: null,
        },
      }),
    );
    expect(unitConflict.fields.strength.status).toBe('CONFLICT');
    expect(unitConflict.fields.strength.value).toBeNull();
    expect(unitConflict.criticalConflictFields).toContain('strength');
    expect(unitConflict.overallStatus).toBe('NEEDS_REVIEW');
  });

  it('8. compares combination strengths order-insensitively and flags count or ratio mismatches', () => {
    // Reversed order + exact mass conversion: (500 mg + 125 mg) == (125 mg + 0.5 g)
    const comboAgree = reconcileOcrResults(
      buildFullLocalParse({
        strength: {
          value: {
            displayText: '500 mg + 125 mg',
            components: [
              { amount: 500, unit: 'MG', rawUnit: 'mg', formatted: '500 mg' },
              { amount: 125, unit: 'MG', rawUnit: 'mg', formatted: '125 mg' },
            ],
          },
          sourceImageIndex: 1,
          matchedText: '500 mg + 125 mg',
          confidence: null,
        },
      }),
      buildFullAiResponse({
        strength: {
          value: {
            displayText: '125 mg + 0.5 g',
            components: [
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
                amount: 0.5,
                unit: 'G',
                rawUnit: 'g',
                perAmount: null,
                perUnit: null,
                rawPerUnit: null,
                formatted: '0.5 g',
              },
            ],
          },
          supportingText: '125 mg + 0.5 g',
          sourceImageIndex: 1,
          certainty: 'CLEAR',
          ambiguityNote: null,
        },
      }),
    );
    expect(comboAgree.fields.strength.status).toBe('AGREEMENT');

    // Missing 3rd probiotic component -> CONFLICT
    const comboMissing = reconcileOcrResults(
      buildFullLocalParse({
        strength: {
          value: {
            displayText: '500 mg + 125 mg',
            components: [
              { amount: 500, unit: 'MG', rawUnit: 'mg', formatted: '500 mg' },
              { amount: 125, unit: 'MG', rawUnit: 'mg', formatted: '125 mg' },
            ],
          },
          sourceImageIndex: 1,
          matchedText: '500 mg + 125 mg',
          confidence: null,
        },
      }),
      buildFullAiResponse({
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
      }),
    );
    expect(comboMissing.fields.strength.status).toBe('CONFLICT');
    expect(comboMissing.fields.strength.value).toBeNull();
  });

  /* ------------------------------------------------------------------------ */
  /* 9 & 10. Composition Conflicts & Probiotic / Missing Ingredient Safety    */
  /* ------------------------------------------------------------------------ */

  it('9 & 10. flags different compositions and never silently discards a missing ingredient', () => {
    // Different active drug (Cefuroxime vs Cefotaxime LASA pair)
    const lasaConflict = reconcileOcrResults(
      buildFullLocalParse({
        compositionText: {
          value: 'Cefuroxime 500 mg',
          sourceImageIndex: 1,
          matchedText: 'Cefuroxime 500 mg',
          confidence: null,
        },
      }),
      buildFullAiResponse({
        compositionText: {
          value: 'Cefotaxime 500 mg',
          supportingText: 'Cefotaxime 500 mg',
          sourceImageIndex: 1,
          certainty: 'CLEAR',
          ambiguityNote: null,
        },
        ingredients: [
          {
            rawText: 'Cefotaxime 500 mg',
            name: 'Cefotaxime',
            strengthText: '500 mg',
            amount: 500,
            unit: 'mg',
            isEquivalentExpression: false,
            sourceImageIndex: 1,
          },
        ],
        ingredientCount: 1,
      }),
    );
    expect(lasaConflict.fields.compositionText.status).toBe('CONFLICT');
    expect(lasaConflict.fields.compositionText.value).toBeNull();

    // Missing probiotic ingredient (2 local ingredients vs 3 AI ingredients) -> CONFLICT, never dropped
    const probioticConflict = reconcileOcrResults(
      buildFullLocalParse({
        compositionText: {
          value: 'Amoxycillin 500 mg + Clavulanic Acid 125 mg',
          sourceImageIndex: 1,
          matchedText: 'Amoxycillin 500 mg + Clavulanic Acid 125 mg',
          confidence: null,
        },
      }),
      buildFullAiResponse({
        compositionText: {
          value:
            'Amoxycillin Trihydrate IP Eq. to Amoxycillin 500 mg + Potassium Clavulanate Diluted IP Eq. to Clavulanic Acid 125 mg + Lactic Acid Bacillus 60 million spores',
          supportingText:
            'Amoxycillin Trihydrate IP Eq. to Amoxycillin 500 mg + Potassium Clavulanate Diluted IP Eq. to Clavulanic Acid 125 mg + Lactic Acid Bacillus 60 million spores',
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
      }),
    );
    expect(probioticConflict.fields.compositionText.status).toBe('CONFLICT');
    expect(probioticConflict.fields.compositionText.value).toBeNull();
    expect(probioticConflict.fields.compositionText.conflictReason).toMatch(/ingredient count/i);
    expect(probioticConflict.ingredients).toHaveLength(3);
  });

  /* ------------------------------------------------------------------------ */
  /* 11–14. Dosage Form, Date Precision, Expiry Conflict, Batch Conflict      */
  /* ------------------------------------------------------------------------ */

  it('11. flags conflict when dosage forms differ (TABLET vs CAPSULE, SYRUP vs SUSPENSION)', () => {
    const result = reconcileOcrResults(
      buildFullLocalParse({
        dosageForm: {
          value: { form: 'SYRUP', rawText: 'Syrup' },
          sourceImageIndex: 0,
          matchedText: 'Syrup',
          confidence: null,
        },
      }),
      buildFullAiResponse({
        dosageForm: {
          value: { form: 'SUSPENSION', rawText: 'Oral Suspension' },
          supportingText: 'Oral Suspension',
          sourceImageIndex: 0,
          certainty: 'CLEAR',
          ambiguityNote: null,
        },
      }),
    );

    expect(result.fields.dosageForm.status).toBe('CONFLICT');
    expect(result.fields.dosageForm.value).toBeNull();
    expect(result.criticalConflictFields).toContain('dosageForm');
  });

  it('12. preserves month-year vs full-date precision and refuses to equate 08/2027 with 01/08/2027', () => {
    const precisionMismatch = reconcileOcrResults(
      buildFullLocalParse({
        expiryDate: {
          value: {
            year: 2027,
            month: 8,
            day: null,
            precision: 'MONTH_YEAR',
            normalized: '2027-08',
            rawText: '08/2027',
          },
          sourceImageIndex: 2,
          matchedText: 'EXP 08/2027',
          confidence: null,
        },
      }),
      buildFullAiResponse({
        expiryDate: {
          value: {
            year: 2027,
            month: 8,
            day: 1,
            precision: 'FULL_DATE',
            normalized: '2027-08-01',
            rawText: '01/08/2027',
          },
          supportingText: 'EXP 01/08/2027',
          sourceImageIndex: 2,
          certainty: 'CLEAR',
          ambiguityNote: null,
        },
      }),
    );

    expect(precisionMismatch.fields.expiryDate.status).toBe('CONFLICT');
    expect(precisionMismatch.fields.expiryDate.value).toBeNull();
    expect(precisionMismatch.fields.expiryDate.conflictReason).toMatch(/precision/i);
    expect(precisionMismatch.overallStatus).toBe('NEEDS_REVIEW');
  });

  it('13 & 14. produces unresolved conflicts for disagreeing expiry dates and batch numbers', () => {
    const result = reconcileOcrResults(
      buildFullLocalParse({
        batchNumber: {
          value: 'G24019',
          sourceImageIndex: 2,
          matchedText: 'B.No G24019',
          confidence: null,
        },
        expiryDate: {
          value: {
            year: 2027,
            month: 8,
            day: null,
            precision: 'MONTH_YEAR',
            normalized: '2027-08',
            rawText: '08/2027',
          },
          sourceImageIndex: 2,
          matchedText: 'EXP 08/2027',
          confidence: null,
        },
      }),
      buildFullAiResponse({
        batchNumber: {
          value: 'G24018',
          supportingText: 'B.No G24018',
          sourceImageIndex: 2,
          certainty: 'CLEAR',
          ambiguityNote: null,
        },
        expiryDate: {
          value: {
            year: 2028,
            month: 8,
            day: null,
            precision: 'MONTH_YEAR',
            normalized: '2028-08',
            rawText: '08/2028',
          },
          supportingText: 'EXP 08/2028',
          sourceImageIndex: 2,
          certainty: 'CLEAR',
          ambiguityNote: null,
        },
      }),
    );

    expect(result.fields.batchNumber.status).toBe('CONFLICT');
    expect(result.fields.batchNumber.value).toBeNull();
    expect(result.fields.expiryDate.status).toBe('CONFLICT');
    expect(result.fields.expiryDate.value).toBeNull();
    expect(result.criticalConflictFields).toEqual(
      expect.arrayContaining(['batchNumber', 'expiryDate']),
    );
    expect(result.overallStatus).toBe('NEEDS_REVIEW');
  });

  /* ------------------------------------------------------------------------ */
  /* 15–18. MRP, PTR/PTS Rejection, Manufacturer vs Marketer, Pack Qty+Unit   */
  /* ------------------------------------------------------------------------ */

  it('15 & 16. reconciles equivalent MRP values and rejects PTR/PTS commercial prices', () => {
    // Equivalent MRP ("Rs. 34.15" vs "₹ 34.15")
    const agreeRes = reconcileOcrResults(buildFullLocalParse(), buildFullAiResponse());
    expect(agreeRes.fields.mrp.status).toBe('AGREEMENT');
    expect(agreeRes.fields.mrp.value?.amount).toBe(34.15);

    // PTR / PTS must NEVER be confused with MRP
    const ptrRejected = reconcileOcrResults(
      buildFullLocalParse({
        mrp: {
          value: {
            amount: 24.5,
            currency: 'INR',
            currencySymbol: '₹',
            priceBasis: 'PER_PACK',
            formatted: '₹ 24.50',
          },
          sourceImageIndex: 2,
          matchedText: 'PTR ₹ 24.50',
          confidence: null,
        },
      }),
      buildFullAiResponse({
        mrp: {
          value: {
            amount: 21.0,
            currency: 'INR',
            currencySymbol: '₹',
            priceBasis: 'PER_PACK',
            priceBasisText: null,
            formatted: '₹ 21.00',
          },
          supportingText: 'PTS ₹ 21.00',
          sourceImageIndex: 2,
          certainty: 'CLEAR',
          ambiguityNote: null,
        },
      }),
    );

    expect(ptrRejected.fields.mrp.status).toBe('NOT_EXTRACTED');
    expect(ptrRejected.fields.mrp.value).toBeNull();
    expect(
      ptrRejected.validationWarnings.filter((w) => w.code === 'NON_MRP_PRICE_REJECTED'),
    ).toHaveLength(2);
  });

  it('17. keeps manufacturer and marketer strictly separate without merging roles', () => {
    const local = buildFullLocalParse({
      manufacturer: {
        value: {
          name: 'Polestar Power Industries',
          role: 'MANUFACTURER',
          marketerName: null,
          marketerSourceImageIndex: null,
          marketerMatchedText: null,
        },
        sourceImageIndex: 1,
        matchedText: 'Mfd. in India by: Polestar Power Industries',
        confidence: null,
      },
    });
    const ai = buildFullAiResponse({
      manufacturer: {
        value: null,
        supportingText: null,
        sourceImageIndex: null,
        certainty: 'NOT_VISIBLE',
        ambiguityNote: null,
      },
      marketer: {
        value: 'Curiton Life Sciences',
        supportingText: 'Marketed by: Curiton Life Sciences',
        sourceImageIndex: 2,
        certainty: 'CLEAR',
        ambiguityNote: null,
      },
    });

    const result = reconcileOcrResults(local, ai);

    expect(result.fields.manufacturer.status).toBe('LOCAL_ONLY');
    expect(result.fields.manufacturer.value).toBe('Polestar Power Industries');
    expect(result.fields.marketer.status).toBe('AI_ONLY');
    expect(result.fields.marketer.value).toBe('Curiton Life Sciences');
    expect(result.fields.marketer.requiresVerification).toBe(true);
    expect(result.conflicts).toHaveLength(0);

    // Local marketer-only entry must stay in marketer, never leak into manufacturer
    const marketerOnlyLocal = reconcileOcrResults(
      buildFullLocalParse({
        manufacturer: {
          value: {
            name: 'Curiton Life Sciences',
            role: 'MARKETER',
            marketerName: 'Curiton Life Sciences',
            marketerSourceImageIndex: 2,
            marketerMatchedText: 'Marketed by: Curiton Life Sciences',
          },
          sourceImageIndex: 2,
          matchedText: 'Marketed by: Curiton Life Sciences',
          confidence: null,
        },
      }),
      buildEmptyAiResponse(),
    );
    expect(marketerOnlyLocal.fields.manufacturer.status).toBe('NOT_EXTRACTED');
    expect(marketerOnlyLocal.fields.manufacturer.value).toBeNull();
    expect(marketerOnlyLocal.fields.marketer.status).toBe('LOCAL_ONLY');
    expect(marketerOnlyLocal.fields.marketer.value).toBe('Curiton Life Sciences');
  });

  it('18. compares pack quantity and pack unit together and refuses to equate 10 Tablets with 10 Strips', () => {
    const result = reconcileOcrResults(
      buildFullLocalParse({
        packSize: {
          value: {
            quantity: 10,
            unit: 'TABLET',
            rawUnit: 'Tablets',
            displayText: '10 Tablets',
          },
          sourceImageIndex: 0,
          matchedText: '10 Tablets',
          confidence: null,
        },
      }),
      buildFullAiResponse({
        packQuantity: {
          value: 10,
          supportingText: '10 Strips',
          sourceImageIndex: 0,
          certainty: 'CLEAR',
          ambiguityNote: null,
        },
        packUnit: {
          value: { unit: 'OTHER', rawUnit: 'Strips' },
          supportingText: '10 Strips',
          sourceImageIndex: 0,
          certainty: 'CLEAR',
          ambiguityNote: null,
        },
      }),
    );

    expect(result.fields.packQuantity.status).toBe('CONFLICT');
    expect(result.fields.packQuantity.value).toBeNull();
    expect(result.fields.packUnit.status).toBe('CONFLICT');
    expect(result.fields.packUnit.value).toBeNull();
    expect(result.overallStatus).toBe('NEEDS_REVIEW');
  });

  /* ------------------------------------------------------------------------ */
  /* 19–24. Verification, Approval, Fallback, Immutability & Matcher Safety   */
  /* ------------------------------------------------------------------------ */

  it('19 & 20. marks AI-only values as requiring verification and ensures agreement never implies clinical approval', () => {
    const agreed = reconcileOcrResults(buildFullLocalParse(), buildFullAiResponse());

    expect(agreed.overallStatus).toBe('RECONCILED');
    expect(agreed.clinicallyVerified).toBe(false);
    expect(agreed.requiresPharmacistReview).toBe(true);
    expect(agreed.fields.medicineName.clinicallyApproved).toBe(false);
    expect(agreed.fields.expiryDate.clinicallyApproved).toBe(false);
    expect(agreed.disclaimer).toMatch(/does not prove clinical accuracy/i);
  });

  it('21 & 22. preserves complete local result on Gemini failure and leaves AI-disabled workflow unchanged', async () => {
    const photos: OcrImageInput[] = [
      {
        uri: 'file:///app/cache/dolo.jpg',
        base64: 'ZmFrZS1qcGVn',
        label: 'Front',
        mimeType: 'image/jpeg',
      },
    ];
    const recognition: OcrRecognitionResult = {
      text: 'DOLO-650\nParacetamol 650 mg',
      blocks: [],
      images: [
        {
          imageUri: 'file:///app/cache/dolo.jpg',
          text: 'DOLO-650\nParacetamol 650 mg',
          blocks: [],
          lineCount: 2,
          durationMs: 40,
        },
      ],
      photosProcessed: 1,
      totalBlocks: 0,
      totalLines: 2,
      durationMs: 40,
      engine: 'mlkit-on-device',
      script: 'Latin',
    };
    const localParsed = buildFullLocalParse();

    // AI disabled -> zero API calls, aiStatus: SKIPPED, zero artificial conflicts
    const postSpy = jest.spyOn(apiClient, 'post');
    const disabled = await ocrService.extractAssistedWithFallback(
      photos,
      recognition,
      localParsed,
      { aiEnabled: false, consentGranted: true },
    );
    expect(postSpy).not.toHaveBeenCalled();
    expect(disabled.reconciled.aiStatus).toBe('SKIPPED');
    expect(disabled.reconciled.aiUnavailableReason).toBe('AI_DISABLED');
    expect(disabled.reconciled.conflicts).toHaveLength(0);
    expect(disabled.reconciled.fields.medicineName.status).toBe('LOCAL_ONLY');
    expect(disabled.reconciled.fields.medicineName.value).toBe('DOLO-650');

    // Gemini 429 failure -> local preserved intact, aiStatus: UNAVAILABLE, zero artificial conflicts
    postSpy.mockRejectedValueOnce(new ApiError(429, 'AI_QUOTA_EXCEEDED', 'Quota exhausted'));
    const failed = await ocrService.extractAssistedWithFallback(
      photos,
      recognition,
      localParsed,
      { aiEnabled: true, consentGranted: true, isOnline: true },
    );
    expect(failed.fallbackUsed).toBe(true);
    expect(failed.reconciled.aiStatus).toBe('UNAVAILABLE');
    expect(failed.reconciled.aiUnavailableReason).toBe('QUOTA_EXCEEDED');
    expect(failed.reconciled.conflicts).toHaveLength(0);
    expect(failed.reconciled.fields.batchNumber.status).toBe('LOCAL_ONLY');
    expect(failed.reconciled.fields.batchNumber.value).toBe('G24019');
    expect(failed.effectiveParsed).toBe(localParsed);
  });

  it('23. never mutates original local or AI extraction objects (deep-frozen immutability check)', () => {
    const local = deepFreeze(buildFullLocalParse());
    const ai = deepFreeze(
      buildFullAiResponse({
        batchNumber: {
          value: 'DIFFERENT-BATCH',
          supportingText: 'B.No DIFFERENT-BATCH',
          sourceImageIndex: 0,
          certainty: 'CLEAR',
          ambiguityNote: null,
        },
      }),
    );

    const localSnapshot = JSON.stringify(local);
    const aiSnapshot = JSON.stringify(ai);

    const reconciled = reconcileOcrResults(local, ai);
    const safeParsed = reconciledResultToSafeParseResult(reconciled);
    const matchReq = buildCatalogueMatchRequestFromReconciled(reconciled);

    expect(JSON.stringify(local)).toBe(localSnapshot);
    expect(JSON.stringify(ai)).toBe(aiSnapshot);
    expect(reconciled.originalLocal).toBe(local);
    expect(reconciled.originalAi).toBe(ai);
    expect(safeParsed.batchNumber).toBeNull(); // conflicted batch nulled out safely
    expect(matchReq).not.toBeNull();
  });

  it('24. prevents unresolved critical conflicts and AI-only uncertain composition/strength from bypassing catalogue matching safety rules', () => {
    // 1. Conflicted medicineName & strength must be withheld from CatalogueMatchRequest
    const conflicted = reconcileOcrResults(
      buildFullLocalParse({
        medicineName: {
          value: 'Dolo-650',
          sourceImageIndex: 0,
          matchedText: 'Dolo-650',
          confidence: null,
        },
        strength: {
          value: {
            displayText: '650 mg',
            components: [{ amount: 650, unit: 'MG', rawUnit: 'mg', formatted: '650 mg' }],
          },
          sourceImageIndex: 0,
          matchedText: '650 mg',
          confidence: null,
        },
      }),
      buildFullAiResponse({
        medicineName: {
          value: 'Dolo-500',
          supportingText: 'Dolo-500',
          sourceImageIndex: 0,
          certainty: 'CLEAR',
          ambiguityNote: null,
        },
        strength: {
          value: {
            displayText: '500 mg',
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
            ],
          },
          supportingText: '500 mg',
          sourceImageIndex: 0,
          certainty: 'CLEAR',
          ambiguityNote: null,
        },
      }),
    );

    const matchReq1 = buildCatalogueMatchRequestFromReconciled(conflicted);
    expect(matchReq1).not.toBeNull();
    expect(matchReq1?.medicineName).toBeNull();
    expect(matchReq1?.strength).toBeNull();
    expect(matchReq1?.compositionText).toBe('Paracetamol IP 650 mg');

    // 2. AI-only UNCERTAIN composition & strength must be withheld so they cannot establish EXACT_MATCH
    const uncertainAiOnly = reconcileOcrResults(
      buildFullLocalParse({
        compositionText: null,
        strength: null,
      }),
      buildFullAiResponse({
        compositionText: {
          value: 'Paracetamol IP 650 mg',
          supportingText: 'Paracetamol ...',
          sourceImageIndex: 0,
          certainty: 'UNCERTAIN',
          ambiguityNote: 'Blurry back panel',
        },
        strength: {
          value: {
            displayText: '650 mg',
            components: [
              {
                amount: 650,
                unit: 'MG',
                rawUnit: 'mg',
                perAmount: null,
                perUnit: null,
                rawPerUnit: null,
                formatted: '650 mg',
              },
            ],
          },
          supportingText: '650 mg',
          sourceImageIndex: 0,
          certainty: 'UNCERTAIN',
          ambiguityNote: 'Glare over digits',
        },
      }),
    );

    const matchReq2 = buildCatalogueMatchRequestFromReconciled(uncertainAiOnly);
    expect(matchReq2).not.toBeNull();
    expect(matchReq2?.medicineName).toBe('Dolo-650');
    expect(matchReq2?.compositionText).toBeNull();
    expect(matchReq2?.strength).toBeNull();
  });

  /* ------------------------------------------------------------------------ */
  /* Phase C.1 Hardening: Potassium Clavulanate vs Clavulanic Acid            */
  /* ------------------------------------------------------------------------ */

  describe('Phase C.1 Hardening: Potassium Clavulanate vs Clavulanic Acid', () => {
    it('does NOT equate Potassium Clavulanate and Clavulanic Acid without an explicit Eq. to expression', () => {
      const local = buildFullLocalParse({
        compositionText: {
          value: 'Potassium Clavulanate 125 mg',
          sourceImageIndex: 1,
          matchedText: 'Potassium Clavulanate 125 mg',
          confidence: null,
        },
      });
      const ai = buildFullAiResponse({
        compositionText: {
          value: 'Clavulanic Acid 125 mg',
          supportingText: 'Clavulanic Acid 125 mg',
          sourceImageIndex: 1,
          certainty: 'CLEAR',
          ambiguityNote: null,
        },
        ingredients: [
          {
            rawText: 'Clavulanic Acid 125 mg',
            name: 'Clavulanic Acid',
            strengthText: '125 mg',
            amount: 125,
            unit: 'mg',
            isEquivalentExpression: false,
            sourceImageIndex: 1,
          },
        ],
        ingredientCount: 1,
      });

      const result = reconcileOcrResults(local, ai);

      expect(result.fields.compositionText.status).toBe('CONFLICT');
      expect(result.fields.compositionText.value).toBeNull();
      expect(result.fields.compositionText.local.value).toBe('Potassium Clavulanate 125 mg');
      expect(result.fields.compositionText.ai.value).toBe('Clavulanic Acid 125 mg');
      expect(result.overallStatus).toBe('NEEDS_REVIEW');

      // Reverse direction + guard against AI silently rewriting rawText "Potassium Clavulanate 125 mg" into name "Clavulanic Acid"
      const reverse = reconcileOcrResults(
        buildFullLocalParse({
          compositionText: {
            value: 'Clavulanic Acid 125 mg',
            sourceImageIndex: 1,
            matchedText: 'Clavulanic Acid 125 mg',
            confidence: null,
          },
        }),
        buildFullAiResponse({
          compositionText: {
            value: 'Potassium Clavulanate 125 mg',
            supportingText: 'Potassium Clavulanate 125 mg',
            sourceImageIndex: 1,
            certainty: 'CLEAR',
            ambiguityNote: null,
          },
          ingredients: [
            {
              rawText: 'Potassium Clavulanate 125 mg',
              name: 'Clavulanic Acid', // AI tried to rename without Eq. to evidence
              strengthText: '125 mg',
              amount: 125,
              unit: 'mg',
              isEquivalentExpression: false,
              sourceImageIndex: 1,
            },
          ],
          ingredientCount: 1,
        }),
      );
      expect(reverse.fields.compositionText.status).toBe('CONFLICT');
      expect(reverse.fields.compositionText.value).toBeNull();
    });

    it('reconciles Potassium Clavulanate with Clavulanic Acid ONLY when explicit Equivalent to + compatible strength exist', () => {
      const local = buildFullLocalParse({
        compositionText: {
          value: 'Potassium Clavulanate Diluted IP Eq. to Clavulanic Acid 125 mg',
          sourceImageIndex: 1,
          matchedText: 'Potassium Clavulanate Diluted IP Eq. to Clavulanic Acid 125 mg',
          confidence: null,
        },
      });
      const ai = buildFullAiResponse({
        compositionText: {
          value: 'Clavulanic Acid 125 mg',
          supportingText: 'Clavulanic Acid 125 mg',
          sourceImageIndex: 1,
          certainty: 'CLEAR',
          ambiguityNote: null,
        },
        ingredients: [
          {
            rawText: 'Clavulanic Acid 125 mg',
            name: 'Clavulanic Acid',
            strengthText: '125 mg',
            amount: 125,
            unit: 'mg',
            isEquivalentExpression: false,
            sourceImageIndex: 1,
          },
        ],
        ingredientCount: 1,
      });

      const result = reconcileOcrResults(local, ai);

      expect(result.fields.compositionText.status).toBe('AGREEMENT');
      // Original verbatim source evidence preserved on both sides
      expect(result.fields.compositionText.local.supportingText).toBe(
        'Potassium Clavulanate Diluted IP Eq. to Clavulanic Acid 125 mg',
      );
      expect(result.fields.compositionText.ai.supportingText).toBe('Clavulanic Acid 125 mg');
    });

    it('marks CONFLICT when explicit Eq. to has incompatible strength or missing strength', () => {
      // Incompatible strength (125 mg vs 62.5 mg)
      const incompatStrength = reconcileOcrResults(
        buildFullLocalParse({
          compositionText: {
            value: 'Potassium Clavulanate Diluted IP Eq. to Clavulanic Acid 125 mg',
            sourceImageIndex: 1,
            matchedText: 'Potassium Clavulanate Diluted IP Eq. to Clavulanic Acid 125 mg',
            confidence: null,
          },
        }),
        buildFullAiResponse({
          compositionText: {
            value: 'Clavulanic Acid 62.5 mg',
            supportingText: 'Clavulanic Acid 62.5 mg',
            sourceImageIndex: 1,
            certainty: 'CLEAR',
            ambiguityNote: null,
          },
          ingredients: [
            {
              rawText: 'Clavulanic Acid 62.5 mg',
              name: 'Clavulanic Acid',
              strengthText: '62.5 mg',
              amount: 62.5,
              unit: 'mg',
              isEquivalentExpression: false,
              sourceImageIndex: 1,
            },
          ],
          ingredientCount: 1,
        }),
      );
      expect(incompatStrength.fields.compositionText.status).toBe('CONFLICT');
      expect(incompatStrength.fields.compositionText.value).toBeNull();

      // Missing strength on Eq. to bridge (even if both omit strength) -> CONFLICT
      const missingStrength = reconcileOcrResults(
        buildFullLocalParse({
          compositionText: {
            value: 'Potassium Clavulanate Diluted IP Equivalent to Clavulanic Acid',
            sourceImageIndex: 1,
            matchedText: 'Potassium Clavulanate Diluted IP Equivalent to Clavulanic Acid',
            confidence: null,
          },
        }),
        buildFullAiResponse({
          compositionText: {
            value: 'Clavulanic Acid',
            supportingText: 'Clavulanic Acid',
            sourceImageIndex: 1,
            certainty: 'CLEAR',
            ambiguityNote: null,
          },
          ingredients: [
            {
              rawText: 'Clavulanic Acid',
              name: 'Clavulanic Acid',
              strengthText: null,
              amount: null,
              unit: null,
              isEquivalentExpression: false,
              sourceImageIndex: 1,
            },
          ],
          ingredientCount: 1,
        }),
      );
      expect(missingStrength.fields.compositionText.status).toBe('CONFLICT');
      expect(missingStrength.fields.compositionText.value).toBeNull();
    });

    it('enforces explicit Eq. to rules inside multi-ingredient Primeclav-625 LB compositions', () => {
      // Multi-ingredient WITHOUT Eq. to -> CONFLICT (never inferred from brand name)
      const withoutEq = reconcileOcrResults(
        buildFullLocalParse({
          medicineName: {
            value: 'Primeclav-625 LB',
            sourceImageIndex: 0,
            matchedText: 'Primeclav-625 LB',
            confidence: null,
          },
          compositionText: {
            value:
              'Amoxycillin 500 mg + Potassium Clavulanate 125 mg + Lactic Acid Bacillus 60 million spores',
            sourceImageIndex: 1,
            matchedText:
              'Amoxycillin 500 mg + Potassium Clavulanate 125 mg + Lactic Acid Bacillus 60 million spores',
            confidence: null,
          },
        }),
        buildFullAiResponse({
          medicineName: {
            value: 'Primeclav-625 LB',
            supportingText: 'Primeclav-625 LB',
            sourceImageIndex: 0,
            certainty: 'CLEAR',
            ambiguityNote: null,
          },
          compositionText: {
            value:
              'Amoxicillin 500 mg + Clavulanic Acid 125 mg + Lactic Acid Bacillus 60 million spores',
            supportingText:
              'Amoxicillin 500 mg + Clavulanic Acid 125 mg + Lactic Acid Bacillus 60 million spores',
            sourceImageIndex: 1,
            certainty: 'CLEAR',
            ambiguityNote: null,
          },
          ingredients: [
            {
              rawText: 'Amoxicillin 500 mg',
              name: 'Amoxicillin',
              strengthText: '500 mg',
              amount: 500,
              unit: 'mg',
              isEquivalentExpression: false,
              sourceImageIndex: 1,
            },
            {
              rawText: 'Clavulanic Acid 125 mg',
              name: 'Clavulanic Acid',
              strengthText: '125 mg',
              amount: 125,
              unit: 'mg',
              isEquivalentExpression: false,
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
        }),
      );
      expect(withoutEq.fields.compositionText.status).toBe('CONFLICT');

      // Multi-ingredient WITH explicit Eq. to + exact compatible strengths -> AGREEMENT
      const withEq = reconcileOcrResults(
        buildFullLocalParse({
          compositionText: {
            value:
              'Amoxycillin Trihydrate IP Eq. to Amoxycillin 500 mg + Potassium Clavulanate Diluted IP Eq. to Clavulanic Acid 125 mg + Lactic Acid Bacillus 60 million spores',
            sourceImageIndex: 1,
            matchedText:
              'Amoxycillin Trihydrate IP Eq. to Amoxycillin 500 mg + Potassium Clavulanate Diluted IP Eq. to Clavulanic Acid 125 mg + Lactic Acid Bacillus 60 million spores',
            confidence: null,
          },
        }),
        buildFullAiResponse({
          compositionText: {
            value:
              'Amoxicillin 500 mg + Clavulanic Acid 125 mg + Lactic Acid Bacillus 60 million spores',
            supportingText:
              'Amoxicillin 500 mg + Clavulanic Acid 125 mg + Lactic Acid Bacillus 60 million spores',
            sourceImageIndex: 1,
            certainty: 'CLEAR',
            ambiguityNote: null,
          },
          ingredients: [
            {
              rawText: 'Amoxicillin 500 mg',
              name: 'Amoxicillin',
              strengthText: '500 mg',
              amount: 500,
              unit: 'mg',
              isEquivalentExpression: false,
              sourceImageIndex: 1,
            },
            {
              rawText: 'Clavulanic Acid 125 mg',
              name: 'Clavulanic Acid',
              strengthText: '125 mg',
              amount: 125,
              unit: 'mg',
              isEquivalentExpression: false,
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
        }),
      );
      expect(withEq.fields.compositionText.status).toBe('AGREEMENT');
      expect(withEq.fields.compositionText.local.value).toContain('Potassium Clavulanate Diluted');
    });
  });

  /* ------------------------------------------------------------------------ */
  /* Phase C.1 Hardening: Exact Decimal-Safe MRP Precision                    */
  /* ------------------------------------------------------------------------ */

  describe('Phase C.1 Hardening: Decimal-Safe MRP Precision', () => {
    it('detects ₹0.01 differences and sub-paise fractional differences without floating-point rounding', () => {
      // Differing by ₹0.01 (34.15 vs 34.16) -> CONFLICT
      const onePaisaDiff = reconcileOcrResults(
        buildFullLocalParse({
          mrp: {
            value: {
              amount: 34.15,
              currency: 'INR',
              currencySymbol: '₹',
              priceBasis: 'PER_PACK',
              formatted: '₹ 34.15',
            },
            sourceImageIndex: 2,
            matchedText: 'M.R.P. ₹ 34.15',
            confidence: null,
          },
        }),
        buildFullAiResponse({
          mrp: {
            value: {
              amount: 34.16,
              currency: 'INR',
              currencySymbol: '₹',
              priceBasis: 'PER_PACK',
              priceBasisText: null,
              formatted: '₹ 34.16',
            },
            supportingText: 'M.R.P. ₹ 34.16',
            sourceImageIndex: 2,
            certainty: 'CLEAR',
            ambiguityNote: null,
          },
        }),
      );
      expect(onePaisaDiff.fields.mrp.status).toBe('CONFLICT');
      expect(onePaisaDiff.fields.mrp.value).toBeNull();

      // Sub-paise difference (34.151 vs 34.154 would falsely agree under Math.round(x*100)!) -> CONFLICT
      const subPaisaDiff = reconcileOcrResults(
        buildFullLocalParse({
          mrp: {
            value: {
              amount: 34.151,
              currency: 'INR',
              currencySymbol: '₹',
              priceBasis: 'PER_PACK',
              formatted: '₹ 34.151',
            },
            sourceImageIndex: 2,
            matchedText: 'M.R.P. ₹ 34.151',
            confidence: null,
          },
        }),
        buildFullAiResponse({
          mrp: {
            value: {
              amount: 34.154,
              currency: 'INR',
              currencySymbol: '₹',
              priceBasis: 'PER_PACK',
              priceBasisText: null,
              formatted: '₹ 34.154',
            },
            supportingText: 'M.R.P. ₹ 34.154',
            sourceImageIndex: 2,
            certainty: 'CLEAR',
            ambiguityNote: null,
          },
        }),
      );
      expect(subPaisaDiff.fields.mrp.status).toBe('CONFLICT');
      expect(subPaisaDiff.fields.mrp.value).toBeNull();
    });

    it('preserves extra printed decimal precision without truncation and handles equivalent trailing zeros & large values', () => {
      // Extra decimal place preserved (34.125 === 34.125, NOT truncated to 34.13)
      const threeDecimals = reconcileOcrResults(
        buildFullLocalParse({
          mrp: {
            value: {
              amount: 34.125,
              currency: 'INR',
              currencySymbol: '₹',
              priceBasis: 'PER_PACK',
              formatted: '₹ 34.125',
            },
            sourceImageIndex: 2,
            matchedText: 'M.R.P. ₹ 34.125',
            confidence: null,
          },
        }),
        buildFullAiResponse({
          mrp: {
            value: {
              amount: 34.125,
              currency: 'INR',
              currencySymbol: '₹',
              priceBasis: 'PER_PACK',
              priceBasisText: null,
              formatted: '₹ 34.125',
            },
            supportingText: 'M.R.P. ₹ 34.125',
            sourceImageIndex: 2,
            certainty: 'CLEAR',
            ambiguityNote: null,
          },
        }),
      );
      expect(threeDecimals.fields.mrp.status).toBe('AGREEMENT');
      expect(threeDecimals.fields.mrp.value?.amount).toBe(34.125);
      expect(threeDecimals.fields.mrp.value?.formatted).toBe('₹ 34.125');

      // Different printed trailing zeros (₹ 257 vs ₹ 257.00) -> exact mathematical AGREEMENT preserving printed precision
      const trailingZeros = reconcileOcrResults(
        buildFullLocalParse({
          mrp: {
            value: {
              amount: 257,
              currency: 'INR',
              currencySymbol: '₹',
              priceBasis: 'PER_PACK',
              formatted: '₹ 257',
            },
            sourceImageIndex: 2,
            matchedText: 'M.R.P. ₹ 257',
            confidence: null,
          },
        }),
        buildFullAiResponse({
          mrp: {
            value: {
              amount: 257.0,
              currency: 'INR',
              currencySymbol: '₹',
              priceBasis: 'PER_PACK',
              priceBasisText: null,
              formatted: '₹ 257.00',
            },
            supportingText: 'M.R.P. ₹ 257.00',
            sourceImageIndex: 2,
            certainty: 'CLEAR',
            ambiguityNote: null,
          },
        }),
      );
      expect(trailingZeros.fields.mrp.status).toBe('AGREEMENT');
      expect(trailingZeros.fields.mrp.value?.formatted).toBe('₹ 257.00');

      // Large decimal-safe comparison (999999999.12 vs 999999999.13 -> CONFLICT; identical -> AGREEMENT)
      const largeConflict = reconcileOcrResults(
        buildFullLocalParse({
          mrp: {
            value: {
              amount: 999999999.12,
              currency: 'INR',
              currencySymbol: '₹',
              priceBasis: 'PER_PACK',
              formatted: '₹ 999999999.12',
            },
            sourceImageIndex: 2,
            matchedText: 'M.R.P. ₹ 999999999.12',
            confidence: null,
          },
        }),
        buildFullAiResponse({
          mrp: {
            value: {
              amount: 999999999.13,
              currency: 'INR',
              currencySymbol: '₹',
              priceBasis: 'PER_PACK',
              priceBasisText: null,
              formatted: '₹ 999999999.13',
            },
            supportingText: 'M.R.P. ₹ 999999999.13',
            sourceImageIndex: 2,
            certainty: 'CLEAR',
            ambiguityNote: null,
          },
        }),
      );
      expect(largeConflict.fields.mrp.status).toBe('CONFLICT');
    });

    it('rejects currency mismatches, price-basis mismatches, PTR without MRP, and invalid numeric values', () => {
      // Different currency symbol ($ vs ₹) -> CONFLICT
      const currencyConflict = reconcileOcrResults(
        buildFullLocalParse({
          mrp: {
            value: {
              amount: 34.15,
              currency: null,
              currencySymbol: '$',
              priceBasis: 'PER_PACK',
              formatted: '$ 34.15',
            },
            sourceImageIndex: 2,
            matchedText: 'MRP $ 34.15',
            confidence: null,
          },
        }),
        buildFullAiResponse(),
      );
      expect(currencyConflict.fields.mrp.status).toBe('CONFLICT');

      // Different price basis (PER_PACK vs PER_UNIT) -> CONFLICT
      const basisConflict = reconcileOcrResults(
        buildFullLocalParse({
          mrp: {
            value: {
              amount: 34.15,
              currency: 'INR',
              currencySymbol: '₹',
              priceBasis: 'PER_UNIT',
              formatted: '₹ 34.15',
            },
            sourceImageIndex: 2,
            matchedText: 'MRP ₹ 34.15 per tablet',
            confidence: null,
          },
        }),
        buildFullAiResponse(),
      );
      expect(basisConflict.fields.mrp.status).toBe('CONFLICT');

      // Invalid numeric values (NaN and negative) rejected with INVALID_MRP_VALUE warning
      const invalidNums = reconcileOcrResults(
        buildFullLocalParse({
          mrp: {
            value: {
              amount: Number.NaN,
              currency: 'INR',
              currencySymbol: '₹',
              priceBasis: 'PER_PACK',
              formatted: '₹ NaN',
            },
            sourceImageIndex: 2,
            matchedText: 'MRP ₹ NaN',
            confidence: null,
          },
        }),
        buildFullAiResponse({
          mrp: {
            value: {
              amount: -25,
              currency: 'INR',
              currencySymbol: '₹',
              priceBasis: 'PER_PACK',
              priceBasisText: null,
              formatted: '₹ -25',
            },
            supportingText: 'MRP ₹ -25',
            sourceImageIndex: 2,
            certainty: 'CLEAR',
            ambiguityNote: null,
          },
        }),
      );
      expect(invalidNums.fields.mrp.status).toBe('NOT_EXTRACTED');
      expect(
        invalidNums.validationWarnings.filter((w) => w.code === 'INVALID_MRP_VALUE'),
      ).toHaveLength(2);
    });
  });
});
