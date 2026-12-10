import React from 'react';
import { render, fireEvent, waitFor } from '@testing-library/react-native';
import {
  buildConfirmPurchaseInvoicePayload,
  buildInitialInvoiceReviewDraft,
  validateInvoiceReviewDraft,
} from '../src/services/purchaseInvoiceService';
import {
  buildAcceptedResearchPatch,
  medicineResearchService,
} from '../src/services/medicineResearchService';
import { mapConfirmedReviewToMedicineFormValues } from '../src/services/ocrReviewHelper';
import { MedicineResearchModal } from '../src/screens/medicines/MedicineResearchModal';
import type { PurchaseInvoiceExtractionResponse } from '../src/types/purchaseInvoice';
import type { MedicineResearchApiResponse } from '../src/types/medicineResearch';
import type { ConfirmedOcrReviewResult } from '../src/types/ocr';

function buildSampleInvoiceResponse(): PurchaseInvoiceExtractionResponse {
  const f = <T,>(value: T | null, status: 'FOUND' | 'NOT_FOUND' = value !== null ? 'FOUND' : 'NOT_FOUND') => ({
    value,
    status,
    evidenceText: value !== null ? String(value) : null,
    sourceImageIndex: value !== null ? 0 : null,
    uncertaintyReason: null,
  });

  return {
    extractionMethod: 'AI_ASSISTED',
    provider: 'gemini',
    model: 'gemini-3.5-flash-lite',
    promptVersion: '1.0.0',
    pagesProcessed: 1,
    durationMs: 900,
    attempts: 1,
    privacyNotice: 'In memory only.',
    extraction: {
      header: {
        supplierName: f('SANYOG ENTERPRISES'),
        supplierAddress: f('Azadpur, Delhi'),
        supplierGstin: f('07AAECS8168D1ZW'),
        supplierPhone: f('9811623678'),
        supplierDrugLicense: f('WLF(20B2025DL000165/21B000161)'),
        invoiceNumber: f('A040915'),
        invoiceDate: f({
          year: 2026,
          month: 12,
          day: 8,
          precision: 'FULL_DATE' as const,
          normalized: '2026-12-08',
          rawText: '08/12/2026',
        }),
        purchaseOrderNumber: f(null),
        taxableAmount: f(9355.6),
        cgstAmount: f(233.89),
        sgstAmount: f(233.89),
        igstAmount: f(null),
        totalGstAmount: f(null),
        totalDiscountAmount: f(492),
        otherCharges: f(0),
        invoiceTotal: f(9823),
      },
      calculatedTotals: {
        calculatedGstSum: 467.78,
        calculatedGstSource: 'CALCULATED_CGST_SGST_IGST',
        calculatedLineAmountSum: 9848,
      },
      lineItems: [
        {
          lineIndex: 0,
          printed: {
            productDescription: f('PRIMECLAV-625 LB 1*10'),
            brandName: f('PRIMECLAV-625 LB'),
            manufacturer: f(null),
            packSizeText: f('1*10'),
            hsnCode: f('30049099'),
            batchNumber: f('TB260451F'),
            expiryDate: f({
              year: 2028,
              month: 3,
              day: null,
              precision: 'MONTH_YEAR' as const,
              normalized: '2028-03',
              rawText: '3/28',
            }),
            quantity: f(50),
            freeQuantity: f(10),
            schemeText: f('50+10'),
            mrp: f(257),
            purchaseRate: f(196.96),
            ptr: f(null),
            rateAfterDiscount: f(null),
            discountPercent: f(5),
            discountAmount: f(null),
            sgstPercent: f(2.5),
            cgstPercent: f(2.5),
            igstPercent: f(null),
            gstPercent: f(null),
            gstAmount: f(null),
            netLineAmount: f(9848),
          },
          calculated: {
            effectiveGstPercent: 5,
            effectiveGstSource: 'CALCULATED_SGST_PLUS_CGST',
            derivedScheme: '50+10',
            derivedSchemeSource: 'PRINTED',
            expectedGrossAmount: 9848,
            commercialMetrics: {
              marginPercent: 36.29,
              effectivePurchaseRate: 163.72,
              formattedMargin: '36.29%',
              formattedEffectivePurchaseRate: '₹163.72',
            },
          },
          validationIssues: [],
        },
      ],
      validationIssues: [],
      warnings: [],
      unresolvedFieldCount: 0,
    },
    catalogueMatch: {
      distributorMatch: {
        outcome: 'CANDIDATES',
        recommendedDistributorId: null,
        requiresManualSelection: true,
        candidates: [
          {
            distributorId: 'dist-1',
            name: 'Sanyog Enterprises',
            gstin: '07AAECS8168D1ZW',
            phone: null,
            address: null,
            matchType: 'FUZZY_NAME',
            similarityScore: 0.9,
            reasons: ['Fuzzy match'],
          },
        ],
        notes: ['Manual selection required'],
      },
      lineMatches: [
        {
          lineIndex: 0,
          outcome: 'AMBIGUOUS',
          recommendedMedicineId: null,
          requiresManualSelection: true,
          candidates: [
            {
              medicineId: 'med-primeclav-lb',
              name: 'Primeclav-625 LB',
              form: 'TABLET',
              packQuantity: 10,
              packUnit: 'TABLET',
              manufacturerName: 'Polestar Power Industries',
              compositionDisplayText: 'Amoxicillin 500 MG + Clavulanic Acid 125 MG',
              confidenceLabel: 'HIGH',
              rankScore: 85,
              matchReasons: ['Exact name'],
              warnings: [],
              existingBatch: null,
            },
          ],
          notes: ['Select medicine manually'],
        },
      ],
      duplicateCheck: {
        isDuplicate: false,
        fingerprint: '07AAECS8168D1ZW|A040915|2026-12-08',
        matchingBatchCount: 0,
        message: null,
      },
      catalogueLookupPerformed: true,
    },
  };
}

describe('Mobile Purchase Invoice, Medicine Research & Composition Resolution', () => {
  it('blocks invoice confirmation until unresolved medicine is manually selected and maps commercial fields accurately', () => {
    const response = buildSampleInvoiceResponse();
    const draft = buildInitialInvoiceReviewDraft(response);

    // Fuzzy distributor & ambiguous medicine are NOT auto-selected
    expect(draft.distributorId).toBeNull();
    expect(draft.lines[0]!.selectedMedicineId).toBeNull();
    expect(draft.lines[0]!.expiryDate).toBe('2028-03-31'); // Last day of Mar 2028

    // Validation must block confirmation while medicine is unresolved
    const initialValidation = validateInvoiceReviewDraft(draft, false);
    expect(initialValidation.valid).toBe(false);
    expect(initialValidation.lineErrors[0]?.[0]).toContain('Select an existing catalogue medicine');

    // After pharmacist manually selects medicine & edits notes
    draft.lines[0]!.selectedMedicineId = 'med-primeclav-lb';
    draft.lines[0]!.selectedMedicineName = 'Primeclav-625 LB';
    const validAfterSelect = validateInvoiceReviewDraft(draft, false);
    expect(validAfterSelect.valid).toBe(true);

    const payload = buildConfirmPurchaseInvoicePayload(draft, 'idem-key-123');
    expect(payload.invoiceNumber).toBe('A040915');
    expect(payload.invoiceDate).toBe('2026-12-08');
    expect(payload.lineItems[0]).toMatchObject({
      medicineId: 'med-primeclav-lb',
      batchNumber: 'TB260451F',
      expiryDate: '2028-03-31',
      mrp: 257,
      purchaseRate: 196.96,
      discountPercent: 5,
      gstPercent: 5,
      quantity: 50,
      freeQuantity: 10,
      scheme: '50+10',
    });
  });

  it('applies ONLY explicitly accepted & edited Medicine Research fields without touching unaccepted fields', async () => {
    const mockResearchResponse: MedicineResearchApiResponse = {
      provider: 'gemini',
      model: 'gemini-3.5-flash-lite',
      promptVersion: '1.0.0',
      durationMs: 420,
      attempts: 1,
      privacyNotice: 'Identity only.',
      research: {
        retrievedAt: '2026-12-10T06:00:00.000Z',
        groundedWithWebSearch: true,
        searchQueries: ['Primeclav-625 LB'],
        identityVerification: {
          matchedProductSummary: 'Amoxicillin 500 mg + Clavulanic Acid 125 mg Tablets',
          formulationMatchStatus: 'COMPOSITION_ONLY_MATCH',
          verificationNote: 'Matched active composition.',
        },
        sources: [
          {
            id: 'src-1',
            title: 'DailyMed Amoxicillin Clavulanate',
            url: 'https://dailymed.nlm.nih.gov/amox',
            domain: 'dailymed.nlm.nih.gov',
            publisher: 'dailymed.nlm.nih.gov',
            authorityTier: 'REGULATORY',
            isAuthoritative: true,
            retrievedAt: '2026-12-10T06:00:00.000Z',
          },
        ],
        authoritativeSourceCount: 1,
        unverifiedSourceCount: 0,
        fields: {
          shortDescription: {
            value: 'Beta-lactam antibiotic with probiotic.',
            status: 'FOUND',
            sourceCategory: 'REGULATORY',
            citations: [],
            hasAuthoritativeSource: true,
            conflictNote: null,
            safetyNote: null,
          },
          uses: {
            value: 'Bacterial infections.',
            status: 'FOUND',
            sourceCategory: 'REGULATORY',
            citations: [],
            hasAuthoritativeSource: true,
            conflictNote: null,
            safetyNote: null,
          },
          recommendedAgeGroup: {
            value: 'Adults',
            status: 'FOUND',
            sourceCategory: 'REGULATORY',
            citations: [],
            hasAuthoritativeSource: true,
            conflictNote: null,
            safetyNote: null,
          },
          routeOfAdministration: {
            value: 'Oral',
            status: 'FOUND',
            sourceCategory: 'REGULATORY',
            citations: [],
            hasAuthoritativeSource: true,
            conflictNote: null,
            safetyNote: null,
          },
          dosageInformation: {
            value: 'As directed by physician.',
            status: 'FOUND',
            sourceCategory: 'REGULATORY',
            citations: [],
            hasAuthoritativeSource: true,
            conflictNote: null,
            safetyNote: 'Reference only.',
          },
          precautions: {
            value: null,
            status: 'UNAVAILABLE',
            sourceCategory: 'UNKNOWN',
            citations: [],
            hasAuthoritativeSource: false,
            conflictNote: null,
            safetyNote: null,
          },
          warnings: {
            value: 'Penicillin allergy warning.',
            status: 'FOUND',
            sourceCategory: 'REGULATORY',
            citations: [],
            hasAuthoritativeSource: true,
            conflictNote: null,
            safetyNote: null,
          },
          contraindications: {
            value: null,
            status: 'UNAVAILABLE',
            sourceCategory: 'UNKNOWN',
            citations: [],
            hasAuthoritativeSource: false,
            conflictNote: null,
            safetyNote: null,
          },
          commonAdverseEffects: {
            value: null,
            status: 'UNAVAILABLE',
            sourceCategory: 'UNKNOWN',
            citations: [],
            hasAuthoritativeSource: false,
            conflictNote: null,
            safetyNote: null,
          },
          dosAndDonts: {
            value: null,
            status: 'UNAVAILABLE',
            sourceCategory: 'UNKNOWN',
            citations: [],
            hasAuthoritativeSource: false,
            conflictNote: null,
            safetyNote: null,
          },
          storageInstructions: {
            value: 'Store below 30°C protected from moisture.',
            status: 'FOUND',
            sourceCategory: 'REGULATORY',
            citations: [],
            hasAuthoritativeSource: true,
            conflictNote: null,
            safetyNote: null,
          },
          prescriptionStatus: {
            value: 'RX_REQUIRED',
            status: 'FOUND',
            sourceCategory: 'REGULATORY',
            citations: [],
            hasAuthoritativeSource: true,
            conflictNote: null,
            safetyNote: null,
          },
        },
        formProposals: {
          shortDescription: 'Beta-lactam antibiotic with probiotic.',
          uses: 'Bacterial infections.',
          recommendedAgeGroup: 'Adults',
          directions: 'Route: Oral\n\nGeneral Reference Dosage: As directed by physician.',
          warnings: 'Warnings: Penicillin allergy warning.',
          storageInstructions: 'Store below 30°C protected from moisture.',
          prescriptionRequired: true,
        },
        sourceDisagreements: [],
        safetyWarnings: [],
        overallDisclaimer: 'Reference only.',
      },
    };

    const lookupSpy = jest
      .spyOn(medicineResearchService, 'lookupMedicineInfo')
      .mockResolvedValue(mockResearchResponse);

    const onApplyAccepted = jest.fn();
    const onClose = jest.fn();

    const { getByTestId } = await render(
      <MedicineResearchModal
        visible={true}
        identityPayload={{ brandName: 'Primeclav-625 LB', dosageForm: 'TABLET' }}
        existingFormValues={{
          shortDescription: 'Existing description',
          uses: '',
          recommendedAgeGroup: 'Adults',
          directions: '',
          warnings: '',
          storageInstructions: '',
          prescriptionRequired: false,
        }}
        onApplyAccepted={onApplyAccepted}
        onClose={onClose}
      />,
    );

    await fireEvent.press(getByTestId('btn-start-medicine-research'));
    await waitFor(() => expect(getByTestId('research-sources-list')).toBeTruthy());

    // Edit storage instructions inline and accept ONLY storageInstructions (leave shortDescription rejected!)
    await fireEvent.changeText(
      getByTestId('research-edit-storageInstructions'),
      'Store in a cool, dry place below 30°C.',
    );
    await fireEvent.press(getByTestId('btn-accept-research-storageInstructions'));
    await fireEvent.press(getByTestId('btn-apply-accepted-research'));

    expect(onApplyAccepted).toHaveBeenCalledWith({
      storageInstructions: 'Store in a cool, dry place below 30°C.',
    });
    expect(onApplyAccepted.mock.calls[0][0].shortDescription).toBeUndefined();
    lookupSpy.mockRestore();
  });

  it('pure buildAcceptedResearchPatch preserves only explicitly accepted fields', () => {
    const patch = buildAcceptedResearchPatch({
      acceptedFields: { uses: true, warnings: false, prescriptionRequired: true },
      editedValues: { uses: 'Antibiotic use', warnings: 'Should not apply' },
      prescriptionValue: true,
    });
    expect(patch).toEqual({
      uses: 'Antibiotic use',
      prescriptionRequired: true,
    });
  });

  it('maps backend resolvedComposition canonical Salt IDs and biological units into MedicineForm saltRows', () => {
    const emptyField = (field: string) => ({
      field,
      isCritical: false,
      value: null,
      originalValue: null,
      originalStatus: 'NOT_EXTRACTED',
      resolution: 'EXTRACTED',
      isManuallyEdited: false,
      verifiedByPharmacist: true,
      local: { value: null, supportingText: null, sourceImageIndex: null },
      ai: { value: null, supportingText: null, sourceImageIndex: null },
      conflictReason: null,
      ambiguityReason: null,
    });

    const confirmed = {
      sessionId: 'sess-1',
      confirmedAt: '2026-12-10T06:00:00.000Z',
      reviewStatus: 'REVIEW_COMPLETED',
      clinicallyVerified: false,
      extractionSource: 'AI_ASSISTED',
      fallbackUsed: false,
      fallbackReason: null,
      originalExecution: {} as ConfirmedOcrReviewResult['originalExecution'],
      fields: {
        medicineName: { ...emptyField('medicineName'), value: 'Primeclav-625 LB' },
        compositionText: {
          ...emptyField('compositionText'),
          value: 'Amoxycillin 500 mg + Clavulanic Acid 125 mg + Lactic Acid Bacillus 60 million spores',
        },
        strength: emptyField('strength'),
        dosageForm: emptyField('dosageForm'),
        packQuantity: emptyField('packQuantity'),
        packUnit: emptyField('packUnit'),
        batchNumber: emptyField('batchNumber'),
        manufacturingDate: emptyField('manufacturingDate'),
        expiryDate: emptyField('expiryDate'),
        mrp: emptyField('mrp'),
        manufacturer: emptyField('manufacturer'),
        marketer: emptyField('marketer'),
      },
      ingredients: [],
      resolvedComposition: {
        ingredients: [
          {
            printedName: 'Amoxycillin Trihydrate',
            rawText: 'Amoxycillin Trihydrate I.P. Eq. to Amoxycillin 500 mg',
            activeExpressionName: 'Amoxycillin',
            amount: 500,
            unit: 'MG',
            rawUnit: 'mg',
            strengthText: '500 mg',
            perAmount: null,
            perUnit: null,
            isEquivalentExpression: true,
            sourceImageIndex: 1,
            evidence: 'Amoxycillin Trihydrate I.P. Eq. to Amoxycillin 500 mg',
            resolutionStatus: 'RESOLVED_SYNONYM',
            resolvedSaltId: 'salt-amox-id',
            resolvedSaltName: 'Amoxicillin',
            candidates: [],
            reason: null,
          },
          {
            printedName: 'Lactic Acid Bacillus',
            rawText: 'Lactic Acid Bacillus 60 million spores',
            activeExpressionName: 'Lactic Acid Bacillus',
            amount: 60,
            unit: 'OTHER',
            rawUnit: 'million spores',
            strengthText: '60 million spores',
            perAmount: null,
            perUnit: null,
            isEquivalentExpression: false,
            sourceImageIndex: 1,
            evidence: 'Lactic Acid Bacillus 60 million spores',
            resolutionStatus: 'RESOLVED_EXACT',
            resolvedSaltId: 'salt-lab-id',
            resolvedSaltName: 'Lactic Acid Bacillus',
            candidates: [],
            reason: null,
          },
        ],
        matchedComposition: null,
        canonicalDisplayText: 'Amoxicillin 500 MG + Lactic Acid Bacillus 60 OTHER',
        canonicalKey: null,
        allSaltsResolved: true,
        allStrengthsPresent: true,
        unresolvedCount: 0,
        ambiguousCount: 0,
        missingStrengthCount: 0,
        requiresManualResolution: false,
        catalogueLookupPerformed: true,
      },
      manuallyEditedFields: [],
      resolvedConflictFields: [],
      selectedCatalogueCandidate: null,
      catalogueMatchResult: null,
    } as unknown as ConfirmedOcrReviewResult;

    const mapped = mapConfirmedReviewToMedicineFormValues(confirmed, {
      existingSalts: [],
      existingManufacturers: [],
      isAdmin: true,
    });

    expect(mapped.saltRows).toEqual([
      {
        id: 'ocr-salt-row-1',
        saltId: 'salt-amox-id',
        name: 'Amoxicillin',
        amount: '500',
        unit: 'MG',
      },
      {
        id: 'ocr-salt-row-2',
        saltId: 'salt-lab-id',
        name: 'Lactic Acid Bacillus',
        amount: '60',
        unit: 'OTHER',
      },
    ]);
  });
});
