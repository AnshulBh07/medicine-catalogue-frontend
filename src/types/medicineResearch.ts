import type { MedicineForm } from './models';

export type ResearchFieldStatus =
  | 'FOUND'
  | 'NOT_FOUND'
  | 'UNCERTAIN'
  | 'CONFLICT'
  | 'UNAVAILABLE';

export type SourceAuthorityTier =
  | 'REGULATORY'
  | 'MANUFACTURER_OFFICIAL'
  | 'MEDICAL_REFERENCE'
  | 'RETAIL_OR_UNVERIFIED';

export interface GroundedSourceCitation {
  id: string;
  title: string;
  url: string;
  domain: string;
  publisher: string;
  authorityTier: SourceAuthorityTier;
  isAuthoritative: boolean;
  retrievedAt: string;
}

export interface ValidatedResearchField<T> {
  value: T | null;
  status: ResearchFieldStatus;
  sourceCategory: string;
  citations: GroundedSourceCitation[];
  hasAuthoritativeSource: boolean;
  conflictNote: string | null;
  safetyNote: string | null;
}

export interface MedicineResearchRequestPayload {
  brandName: string;
  manufacturerName?: string | null;
  dosageForm?: MedicineForm | null;
  packSizeText?: string | null;
  strengthText?: string | null;
  salts?: Array<{
    name: string;
    amount?: number | null;
    unit?: string | null;
  }>;
}

export interface MedicineResearchFormProposals {
  shortDescription: string | null;
  uses: string | null;
  recommendedAgeGroup: string | null;
  directions: string | null;
  warnings: string | null;
  storageInstructions: string | null;
  prescriptionRequired: boolean | null;
}

export interface MedicineResearchApiResponse {
  provider: 'gemini';
  model: string;
  promptVersion: string;
  durationMs: number;
  attempts: number;
  research: {
    retrievedAt: string;
    groundedWithWebSearch: boolean;
    searchQueries: string[];
    identityVerification: {
      matchedProductSummary: string | null;
      formulationMatchStatus:
        | 'EXACT_MATCH'
        | 'COMPOSITION_ONLY_MATCH'
        | 'UNCERTAIN'
        | 'MISMATCH';
      verificationNote: string | null;
    };
    sources: GroundedSourceCitation[];
    authoritativeSourceCount: number;
    unverifiedSourceCount: number;
    fields: {
      shortDescription: ValidatedResearchField<string>;
      uses: ValidatedResearchField<string>;
      recommendedAgeGroup: ValidatedResearchField<string>;
      routeOfAdministration: ValidatedResearchField<string>;
      dosageInformation: ValidatedResearchField<string>;
      precautions: ValidatedResearchField<string>;
      warnings: ValidatedResearchField<string>;
      contraindications: ValidatedResearchField<string>;
      commonAdverseEffects: ValidatedResearchField<string>;
      dosAndDonts: ValidatedResearchField<string>;
      storageInstructions: ValidatedResearchField<string>;
      prescriptionStatus: ValidatedResearchField<'RX_REQUIRED' | 'OTC' | 'UNCERTAIN'>;
    };
    formProposals: MedicineResearchFormProposals;
    sourceDisagreements: Array<{ field: string; summary: string }>;
    safetyWarnings: string[];
    overallDisclaimer: string;
  };
  privacyNotice: string;
}

export type ResearchApplicableFormField =
  | 'shortDescription'
  | 'uses'
  | 'recommendedAgeGroup'
  | 'directions'
  | 'warnings'
  | 'storageInstructions'
  | 'prescriptionRequired';

export interface AcceptedMedicineResearchPatch {
  shortDescription?: string;
  uses?: string;
  recommendedAgeGroup?: string;
  directions?: string;
  warnings?: string;
  storageInstructions?: string;
  prescriptionRequired?: boolean;
}
