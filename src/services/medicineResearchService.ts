import type {
  AcceptedMedicineResearchPatch,
  MedicineResearchApiResponse,
  MedicineResearchRequestPayload,
  ResearchApplicableFormField,
} from '../types/medicineResearch';
import { apiClient } from './api-client';

export const medicineResearchService = {
  async lookupMedicineInfo(
    payload: MedicineResearchRequestPayload,
    options?: { signal?: AbortSignal },
  ): Promise<MedicineResearchApiResponse> {
    return apiClient.post<MedicineResearchApiResponse>(
      '/medicine-research/lookup',
      payload,
      { signal: options?.signal },
    );
  },
};

/**
 * Pure helper that extracts ONLY explicitly accepted fields from a reviewed medicine research
 * session, honoring any inline pharmacist edits and never overwriting non-accepted fields.
 */
export function buildAcceptedResearchPatch(params: {
  acceptedFields: Partial<Record<ResearchApplicableFormField, boolean>>;
  editedValues: Partial<Record<Exclude<ResearchApplicableFormField, 'prescriptionRequired'>, string>>;
  prescriptionValue: boolean | null;
}): AcceptedMedicineResearchPatch {
  const patch: AcceptedMedicineResearchPatch = {};

  const textFields: Array<Exclude<ResearchApplicableFormField, 'prescriptionRequired'>> = [
    'shortDescription',
    'uses',
    'recommendedAgeGroup',
    'directions',
    'warnings',
    'storageInstructions',
  ];

  for (const field of textFields) {
    if (params.acceptedFields[field]) {
      const value = params.editedValues[field]?.trim();
      if (value) {
        patch[field] = value;
      }
    }
  }

  if (params.acceptedFields.prescriptionRequired && params.prescriptionValue !== null) {
    patch.prescriptionRequired = params.prescriptionValue;
  }

  return patch;
}
