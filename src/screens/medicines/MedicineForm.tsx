import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  Image,
  Linking,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
  type ScrollView,
} from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import { useNavigation } from '@react-navigation/native';
import {
  ocrService,
  OcrServiceError,
  type AssistedOcrExecutionResult,
  type OcrRecognitionResult,
} from '../../services/ocrService';
import { mapConfirmedReviewToMedicineFormValues } from '../../services/ocrReviewHelper';
import {
  createOcrReviewSession,
  deleteOcrReviewSession,
  getOcrReviewSession,
  markOcrReviewSessionApplied,
} from '../../services/ocrReviewSessionStore';
import {
  getInvoiceFormPrefillSession,
  markInvoiceFormPrefillSessionApplied,
  recordInvoicePrefillMedicineCreated,
} from '../../services/invoiceToFormSessionStore';
import {
  isValidIsoCalendarDate,
  parseStrictDecimal,
} from '../../utils/validation.utils';
import {
  calculateTotalUnits,
  formatPackagingNotation,
  getStripUnitPluralLabel,
  isStripBasedForm,
  parsePositiveInteger,
} from '../../utils/packaging.utils';
import { isAiOcrEnabled } from '../../config/env';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import {
  AppScreen,
  AutocompleteInput,
  Card,
  ConfirmDialog,
  DropdownSelect,
  ErrorState,
  FormField,
  Icon,
  LoadingIndicator,
  MonthYearSelector,
  PrimaryButton,
  SectionHeader,
  TextInput,
  type DropdownOption,
} from '../../components';
import { useAuth } from '../../features/auth';
import { storage, type MedicineDraft } from '../../lib/storage';
import { apiClient, ApiError } from '../../services/api-client';
import {
  cleanupMedicinePackagingImage,
  uploadMedicinePackagingImage,
  type SelectedMedicineImage,
} from '../../services/image-upload.service';
import {
  borderRadius,
  colors,
  fontSizes,
  fontWeights,
  spacing,
} from '../../theme';
import type {
  CompositionSaltUnit,
  MedicineForm as MedicineFormType,
  MedicinePackUnit,
  PublicCommercialDetails,
  PublicComposition,
  PublicManufacturer,
  PublicMedicine,
  PublicMr,
  PublicSalt,
} from '../../types/models';
import type { RootStackParamList } from '../../types/navigation';
import type { AcceptedMedicineResearchPatch } from '../../types/medicineResearch';
import { MedicineResearchModal } from './MedicineResearchModal';
import { MedicineScannerModal, type ScannedPhoto } from './MedicineScannerModal';

type NavigationProp = NativeStackNavigationProp<RootStackParamList>;

const createEmptySaltRow = (id = 'salt-row-1'): FormSaltRow => ({
  id,
  saltId: '',
  name: '',
  amount: '',
  unit: 'MG',
});

// Form Options
const MEDICINE_FORM_OPTIONS: DropdownOption<MedicineFormType>[] = [
  { label: 'Tablet', value: 'TABLET' },
  { label: 'Capsule', value: 'CAPSULE' },
  { label: 'Syrup', value: 'SYRUP' },
  { label: 'Liquid', value: 'LIQUID' },
  { label: 'Suspension', value: 'SUSPENSION' },
  { label: 'Ointment', value: 'OINTMENT' },
  { label: 'Cream', value: 'CREAM' },
  { label: 'Gel', value: 'GEL' },
  { label: 'Powder', value: 'POWDER' },
  { label: 'Injection', value: 'INJECTION' },
  { label: 'Drops', value: 'DROPS' },
  { label: 'Spray', value: 'SPRAY' },
  { label: 'Inhaler', value: 'INHALER' },
  { label: 'Lotion', value: 'LOTION' },
  { label: 'Solution', value: 'SOLUTION' },
  { label: 'Other', value: 'OTHER' },
];

const PACK_UNIT_OPTIONS: DropdownOption<MedicinePackUnit>[] = [
  { label: 'Tablet', value: 'TABLET' },
  { label: 'Capsule', value: 'CAPSULE' },
  { label: 'Bottle', value: 'BOTTLE' },
  { label: 'Tube', value: 'TUBE' },
  { label: 'Sachet', value: 'SACHET' },
  { label: 'Vial', value: 'VIAL' },
  { label: 'Ampoule', value: 'AMPULE' },
  { label: 'ML', value: 'ML' },
  { label: 'MG', value: 'MG' },
  { label: 'G', value: 'G' },
  { label: 'Piece', value: 'PIECE' },
  { label: 'Other', value: 'OTHER' },
];

const SALT_UNIT_OPTIONS: DropdownOption<CompositionSaltUnit>[] = [
  { label: 'mg (Milligram)', value: 'MG' },
  { label: 'mcg (Microgram)', value: 'MCG' },
  { label: 'g (Gram)', value: 'G' },
  { label: 'ml (Milliliter)', value: 'ML' },
  { label: 'IU (International Unit)', value: 'IU' },
  { label: '% (Percentage)', value: 'PERCENT' },
  { label: 'Other', value: 'OTHER' },
];

const AGE_GROUP_OPTIONS: DropdownOption<string>[] = [
  { label: 'Adults', value: 'Adults' },
  { label: 'Adults and children over 12', value: 'Adults and children over 12' },
  { label: 'Adults and children over 6', value: 'Adults and children over 6' },
  { label: 'Children', value: 'Children' },
  { label: 'Pediatric (under 6)', value: 'Pediatric' },
  { label: 'Elderly', value: 'Elderly' },
  { label: 'All Ages', value: 'All Ages' },
];

export interface FormSaltRow {
  id: string;
  saltId: string;
  name: string;
  amount: string;
  unit: CompositionSaltUnit;
  perAmount?: number | null;
  perUnit?: string | null;
}

export type FieldProvenanceSource =
  | 'OCR'
  | 'INVOICE'
  | 'RESEARCH'
  | 'EXISTING_BATCH'
  | 'MANUAL';

export interface FieldProvenanceEntry {
  source: FieldProvenanceSource;
  label: string;
}

function formatCommercialSchemeForForm(scheme: unknown): string | null {
  if (typeof scheme === 'string') {
    const trimmed = scheme.trim();
    return trimmed || null;
  }
  if (scheme && typeof scheme === 'object') {
    const rec = scheme as Record<string, unknown>;
    if (typeof rec.description === 'string' && rec.description.trim()) {
      return rec.description.trim();
    }
    const buy = typeof rec.buy === 'number' && Number.isFinite(rec.buy) ? rec.buy : null;
    const free = typeof rec.free === 'number' && Number.isFinite(rec.free) ? rec.free : null;
    if (buy !== null && free !== null && (buy > 0 || free > 0)) {
      return `${buy} + ${free} Free`;
    }
  }
  return null;
}

/**
 * Serializes the MedicineForm scheme input back to the structured JSON format
 * `{ description, buy?, free? }`, preserving existing numeric `buy` and `free`
 * quantities whenever the description still matches or can be parsed cleanly.
 */
function buildSchemePayloadForSave(
  schemeText: string,
  existingScheme: unknown,
): { description: string; buy?: number; free?: number } | null {
  const trimmed = schemeText.trim();
  if (!trimmed) return null;

  const plusMatch = trimmed.match(/(\d+(?:\.\d+)?)\s*\+\s*(\d+(?:\.\d+)?)/);
  if (plusMatch?.[1] && plusMatch?.[2]) {
    const buy = Number(plusMatch[1]);
    const free = Number(plusMatch[2]);
    if (Number.isFinite(buy) && buy > 0 && Number.isFinite(free) && free >= 0) {
      return { description: trimmed, buy, free };
    }
  }

  if (existingScheme && typeof existingScheme === 'object') {
    const rec = existingScheme as Record<string, unknown>;
    const existingFormatted = formatCommercialSchemeForForm(existingScheme);
    const buy = typeof rec.buy === 'number' && Number.isFinite(rec.buy) && rec.buy > 0 ? rec.buy : undefined;
    const free = typeof rec.free === 'number' && Number.isFinite(rec.free) && rec.free >= 0 ? rec.free : undefined;
    if (existingFormatted === trimmed && (buy !== undefined || free !== undefined)) {
      return {
        description: trimmed,
        ...(buy !== undefined ? { buy } : {}),
        ...(free !== undefined ? { free } : {}),
      };
    }
  }

  return { description: trimmed };
}

export type { SelectedMedicineImage };

export interface MedicineFormProps {
  mode: 'create' | 'edit';
  medicineId?: string;
  ocrReviewSessionId?: string;
  invoicePrefillSessionId?: string;
  returnDealParams?: boolean;
  onSuccess?: (medicine: PublicMedicine) => void;
  onDeleteSuccess?: () => void;
  onCancel?: () => void;
}

export const MedicineForm: React.FC<MedicineFormProps> = ({
  mode,
  medicineId,
  ocrReviewSessionId,
  invoicePrefillSessionId,
  returnDealParams,
  onSuccess,
  onDeleteSuccess,
  onCancel,
}) => {
  const navigation = useNavigation<NavigationProp>();

  // Reference Metadata State (populated from backend, never hardcoded fake IDs)
  const [manufacturers, setManufacturers] = useState<PublicManufacturer[]>([]);
  const [mrs, setMrs] = useState<PublicMr[]>([]);
  const [salts, setSalts] = useState<PublicSalt[]>([]);

  // Form Initial Fetch State (for Edit mode)
  const [isLoadingInitial, setIsLoadingInitial] = useState(mode === 'edit');
  const [initialFetchError, setInitialFetchError] = useState<string | null>(null);

  // Form Fields State
  const [name, setName] = useState('');
  const [form, setForm] = useState<MedicineFormType | null>('TABLET');
  const [shortDescription, setShortDescription] = useState('');
  const [barcode, setBarcode] = useState('');

  // Selected Packaging Image State (Kept in local frontend form state)
  const [selectedImage, setSelectedImage] = useState<SelectedMedicineImage | null>(null);
  const [existingImageUrl, setExistingImageUrl] = useState<string | null>(null);

  // Multi-Salt Composition State
  const [saltRows, setSaltRows] = useState<FormSaltRow[]>([createEmptySaltRow('salt-row-1')]);

  // Packaging State
  const [packQuantity, setPackQuantity] = useState('10');
  const [packUnit, setPackUnit] = useState<MedicinePackUnit | null>('TABLET');
  const [stripsPerPack, setStripsPerPack] = useState('1');
  const [unitsPerStrip, setUnitsPerStrip] = useState('10');

  // Medical Information State
  const [uses, setUses] = useState('');
  const [recommendedAgeGroup, setRecommendedAgeGroup] = useState('Adults');
  const [directions, setDirections] = useState('');
  const [warnings, setWarnings] = useState('');
  const [storageInstructions, setStorageInstructions] = useState('');
  const [prescriptionRequired, setPrescriptionRequired] = useState(false);

  // Manufacturer & MR State
  const [manufacturerName, setManufacturerName] = useState('');
  const [manufacturerId, setManufacturerId] = useState<string | null>(null);
  const [mrId, setMrId] = useState<string | null>(null);

  // First Batch State (For initial medicine creation)
  const [batchNumber, setBatchNumber] = useState('');
  const [manufacturingDate, setManufacturingDate] = useState('');
  const [expiryDate, setExpiryDate] = useState('');

  // Commercial Details State
  const [activeCommercialBatchId, setActiveCommercialBatchId] = useState<string | null>(null);
  const [activeCommercialBatchNumber, setActiveCommercialBatchNumber] = useState<string | null>(null);
  const [commercialLoadError, setCommercialLoadError] = useState<string | null>(null);
  const loadedSchemeObjectRef = useRef<unknown>(null);
  const hasAppliedInvoicePrefillRef = useRef(false);
  const activeInvoicePrefillIdRef = useRef<string | null>(invoicePrefillSessionId ?? null);
  const [mrp, setMrp] = useState('');
  const [purchaseRate, setPurchaseRate] = useState('');
  const [discountPercent, setDiscountPercent] = useState('');
  const [gstPercent, setGstPercent] = useState('');
  const [scheme, setScheme] = useState('');
  const [privateNotes, setPrivateNotes] = useState('');
  const commercialDetailsLoadedRef = useRef(false);
  const commercialDetailsDirtyRef = useRef(false);

  // Per-field source provenance & manual edit protection (prevents OCR/research/invoice from overwriting user edits)
  const [fieldProvenance, setFieldProvenance] = useState<Record<string, FieldProvenanceEntry>>({});
  const manuallyEditedFieldsRef = useRef<Set<string>>(new Set());
  const [ocrRouteOfAdministration, setOcrRouteOfAdministration] = useState<string | null>(null);
  const [ocrConcentrationBasis, setOcrConcentrationBasis] = useState<string | null>(null);
  const lastResearchMetaRef = useRef<{
    fromCache: boolean;
    researchScope: 'PRODUCT_SPECIFIC' | 'INGREDIENT_LEVEL';
    cachedAt: string | null;
  } | null>(null);

  // Feature 3: Medicine Photo Scanner State
  const [showScannerModal, setShowScannerModal] = useState(false);
  const [showResearchModal, setShowResearchModal] = useState(false);
  const [scannedPhotos, setScannedPhotos] = useState<ScannedPhoto[]>([]);
  const [isScanningOcr, setIsScanningOcr] = useState(false);
  const [ocrRecognitionResult, setOcrRecognitionResult] =
    useState<OcrRecognitionResult | null>(null);
  const [activeOcrSessionId, setActiveOcrSessionId] = useState<string | null>(
    ocrReviewSessionId ?? null,
  );
  const activeOcrSessionIdRef = useRef<string | null>(ocrReviewSessionId ?? null);
  const [isOcrOriginatedDraft, setIsOcrOriginatedDraft] = useState(Boolean(ocrReviewSessionId));
  const isOcrOriginatedRef = useRef(Boolean(ocrReviewSessionId));
  const [scanFeedback, setScanFeedback] = useState<{
    type: 'success' | 'warning';
    message: string;
    conflicts?: string[];
  } | null>(null);

  // Dynamic Autocomplete Recommendations & Loading states
  const [saltRecommendations, setSaltRecommendations] = useState<Record<string, PublicSalt[]>>({});
  const [isLoadingSalts, setIsLoadingSalts] = useState<Record<string, boolean>>({});
  const [mfgRecommendations, setMfgRecommendations] = useState<PublicManufacturer[]>([]);
  const [isLoadingMfg, setIsLoadingMfg] = useState(false);

  // Field focus refs for seamless form navigation
  const saltAmountRefs = useRef<Record<string, { focus: () => void } | null>>({});
  const formScrollRef = useRef<ScrollView | null>(null);

  // Auth check for permissions
  const { isAdmin, isLoading: isAuthLoading } = useAuth();

  // Draft State (for Add Medicine mode)
  const [isDraftRestored, setIsDraftRestored] = useState(false);
  const isDraftRestoredRef = useRef(false);
  const [showDiscardDraftDialog, setShowDiscardDraftDialog] = useState(false);
  const draftSaveTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const navTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const initialDraftCheckedRef = useRef(false);
  const isMountedRef = useRef(true);
  const isDirtyRef = useRef(false);
  const isSubmittingRef = useRef(false);
  const saltSearchSeqRef = useRef<Record<string, number>>({});
  const mfgSearchSeqRef = useRef(0);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      if (draftSaveTimeoutRef.current) {
        clearTimeout(draftSaveTimeoutRef.current);
      }
      if (navTimeoutRef.current) {
        clearTimeout(navTimeoutRef.current);
      }
    };
  }, []);

  // Restore Draft on Mount (Create Mode & Admin)
  // Never allow a stale saved draft to overwrite confirmed OCR review or invoice prefill values.
  useEffect(() => {
    if (mode !== 'create' || !isAdmin || isAuthLoading) return;
    if (ocrReviewSessionId || activeOcrSessionIdRef.current || invoicePrefillSessionId) {
      initialDraftCheckedRef.current = true;
      return;
    }

    let isMounted = true;

    async function restoreDraft() {
      try {
        const draft = await storage.getMedicineDraft();
        if (
          !draft ||
          !isMounted ||
          ocrReviewSessionId ||
          activeOcrSessionIdRef.current ||
          invoicePrefillSessionId
        ) {
          return;
        }

        if (draft.name) setName(draft.name);
        if (draft.form) setForm(draft.form as MedicineFormType);
        if (draft.shortDescription) setShortDescription(draft.shortDescription);
        if (draft.barcode) setBarcode(draft.barcode);
        if (draft.saltRows && Array.isArray(draft.saltRows) && draft.saltRows.length > 0) {
          setSaltRows(draft.saltRows as FormSaltRow[]);
        }
        if (draft.packQuantity) setPackQuantity(draft.packQuantity);
        if (draft.packUnit) setPackUnit(draft.packUnit as MedicinePackUnit);
        if (draft.stripsPerPack) setStripsPerPack(draft.stripsPerPack);
        if (draft.unitsPerStrip) setUnitsPerStrip(draft.unitsPerStrip);
        if (draft.uses) setUses(draft.uses);
        if (draft.recommendedAgeGroup) setRecommendedAgeGroup(draft.recommendedAgeGroup);
        if (draft.directions) setDirections(draft.directions);
        if (draft.warnings) setWarnings(draft.warnings);
        if (draft.storageInstructions) setStorageInstructions(draft.storageInstructions);
        if (draft.prescriptionRequired !== undefined) setPrescriptionRequired(draft.prescriptionRequired);
        if (draft.manufacturerName) setManufacturerName(draft.manufacturerName);
        if (draft.manufacturerId) setManufacturerId(draft.manufacturerId);
        if (draft.mrId) setMrId(draft.mrId);
        if (draft.batchNumber) setBatchNumber(draft.batchNumber);
        if (draft.manufacturingDate) setManufacturingDate(draft.manufacturingDate);
        if (draft.expiryDate) setExpiryDate(draft.expiryDate);
        if (draft.mrp) setMrp(draft.mrp);
        if (draft.purchaseRate) setPurchaseRate(draft.purchaseRate);
        if (draft.discountPercent) setDiscountPercent(draft.discountPercent);
        if (draft.gstPercent) setGstPercent(draft.gstPercent);
        if (draft.scheme) setScheme(draft.scheme);
        if (draft.privateNotes) setPrivateNotes(draft.privateNotes);
        if (draft.ocrRouteOfAdministration) {
          setOcrRouteOfAdministration(draft.ocrRouteOfAdministration);
        }
        if (draft.ocrConcentrationBasis) {
          setOcrConcentrationBasis(draft.ocrConcentrationBasis);
        }
        if (draft.invoicePrefillSessionId) {
          activeInvoicePrefillIdRef.current = draft.invoicePrefillSessionId;
          hasAppliedInvoicePrefillRef.current = true;
        }
        if (draft.fieldProvenance && typeof draft.fieldProvenance === 'object') {
          const restoredProv: Record<string, FieldProvenanceEntry> = {};
          for (const [k, label] of Object.entries(draft.fieldProvenance)) {
            if (typeof label === 'string' && label.trim()) {
              restoredProv[k] = {
                source: label.includes('Invoice')
                  ? 'INVOICE'
                  : label.includes('Research')
                    ? 'RESEARCH'
                    : label.includes('OCR')
                      ? 'OCR'
                      : 'MANUAL',
                label,
              };
            }
          }
          if (Object.keys(restoredProv).length > 0) {
            setFieldProvenance((prev) => ({ ...prev, ...restoredProv }));
          }
        }

        if (draft.selectedImage && draft.selectedImage.uri) {
          setSelectedImage(draft.selectedImage);
        }
        if (draft.isOcrOriginated) {
          setIsOcrOriginatedDraft(true);
          isOcrOriginatedRef.current = true;
        }

        isDraftRestoredRef.current = true;
        setIsDraftRestored(true);
      } catch (err) {
        console.warn('Unable to load medicine draft:', err);
      } finally {
        if (isMounted) {
          initialDraftCheckedRef.current = true;
        }
      }
    }

    void restoreDraft();

    return () => {
      isMounted = false;
    };
  }, [mode, isAdmin, isAuthLoading]);

  // Dropdown overlay & UI State
  const [openDropdown, setOpenDropdown] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [generalError, setGeneralError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [isDirty, setIsDirty] = useState(false);
  const [showDiscardDialog, setShowDiscardDialog] = useState(false);
  const [persistedMedicine, setPersistedMedicine] = useState<PublicMedicine | null>(null);
  const [showDeleteDialog, setShowDeleteDialog] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);

  const toggleDropdown = (dropdownName: string) => {
    setOpenDropdown((prev) => (prev === dropdownName ? null : dropdownName));
  };

  const markDirty = () => {
    isDirtyRef.current = true;
    if (!isDirty) setIsDirty(true);
  };

  const markCommercialDirty = () => {
    commercialDetailsDirtyRef.current = true;
    markDirty();
  };

  const recordManualEdit = (fieldKey: string, isCommercial = false) => {
    manuallyEditedFieldsRef.current.add(fieldKey);
    setFieldProvenance((prev) => ({
      ...prev,
      [fieldKey]: { source: 'MANUAL', label: 'Manually edited' },
    }));
    if (isCommercial) {
      markCommercialDirty();
    } else {
      markDirty();
    }
  };

  const getProvenanceHint = (fieldKey: string, baseHelper?: string): string | undefined => {
    const prov = fieldProvenance[fieldKey];
    if (!prov) return baseHelper;
    return baseHelper ? `${baseHelper} • Source: ${prov.label}` : `Source: ${prov.label}`;
  };

  // Auto-Save Draft on Change (Create Mode)
  const saveDraft = useCallback(() => {
    if (
      mode !== 'create' ||
      !isAdmin ||
      isAuthLoading ||
      !initialDraftCheckedRef.current ||
      !isMountedRef.current ||
      (!isDirty && !isDraftRestored)
    ) {
      return;
    }

    const hasContent = Boolean(
      name.trim() ||
      shortDescription.trim() ||
      barcode.trim() ||
      selectedImage ||
      mrp.trim() ||
      purchaseRate.trim() ||
      discountPercent.trim() ||
      gstPercent.trim() ||
      batchNumber.trim() ||
      manufacturingDate.trim() ||
      expiryDate.trim() ||
      uses.trim() ||
      directions.trim() ||
      warnings.trim() ||
      storageInstructions.trim() ||
      privateNotes.trim() ||
      scheme.trim() ||
      manufacturerName.trim() ||
      saltRows.some((r) => r.name.trim() || r.amount.trim())
    );

    if (!hasContent) return;

    const draft: MedicineDraft = {
      name,
      form,
      shortDescription,
      barcode,
      selectedImage: selectedImage
        ? {
            uri: selectedImage.uri,
            mimeType: selectedImage.mimeType,
            fileName: selectedImage.fileName,
            fileSize: selectedImage.fileSize,
            width: selectedImage.width,
            height: selectedImage.height,
          }
        : null,
      saltRows,
      packQuantity,
      packUnit,
      stripsPerPack,
      unitsPerStrip,
      uses,
      recommendedAgeGroup,
      directions,
      warnings,
      storageInstructions,
      prescriptionRequired,
      manufacturerName,
      manufacturerId,
      mrId,
      batchNumber,
      manufacturingDate,
      expiryDate,
      mrp,
      purchaseRate,
      discountPercent,
      gstPercent,
      scheme,
      privateNotes,
      isOcrOriginated: Boolean(activeOcrSessionId || ocrReviewSessionId || isOcrOriginatedDraft),
      ocrRouteOfAdministration,
      ocrConcentrationBasis,
      invoicePrefillSessionId: activeInvoicePrefillIdRef.current,
      fieldProvenance: Object.fromEntries(
        Object.entries(fieldProvenance).map(([k, v]) => [k, v.label]),
      ),
      savedAt: new Date().toISOString(),
    };

    void storage.saveMedicineDraft(draft);
  }, [
    mode,
    isAdmin,
    isAuthLoading,
    isDirty,
    isDraftRestored,
    activeOcrSessionId,
    ocrReviewSessionId,
    isOcrOriginatedDraft,
    ocrRouteOfAdministration,
    ocrConcentrationBasis,
    fieldProvenance,
    name,
    form,
    shortDescription,
    barcode,
    selectedImage,
    saltRows,
    packQuantity,
    packUnit,
    stripsPerPack,
    unitsPerStrip,
    uses,
    recommendedAgeGroup,
    directions,
    warnings,
    storageInstructions,
    prescriptionRequired,
    manufacturerName,
    manufacturerId,
    mrId,
    batchNumber,
    manufacturingDate,
    expiryDate,
    mrp,
    purchaseRate,
    discountPercent,
    gstPercent,
    scheme,
    privateNotes,
  ]);

  useEffect(() => {
    if (mode !== 'create') return;

    if (draftSaveTimeoutRef.current) {
      clearTimeout(draftSaveTimeoutRef.current);
    }

    draftSaveTimeoutRef.current = setTimeout(() => {
      saveDraft();
    }, 300);

    return () => {
      if (draftSaveTimeoutRef.current) {
        clearTimeout(draftSaveTimeoutRef.current);
      }
    };
  }, [mode, saveDraft]);

  const handleConfirmDiscardDraft = () => {
    setShowDiscardDraftDialog(true);
  };

  const handleExecuteDiscardDraft = async () => {
    await storage.clearMedicineDraft();
    if (activeOcrSessionIdRef.current) {
      deleteOcrReviewSession(activeOcrSessionIdRef.current);
      activeOcrSessionIdRef.current = null;
      setActiveOcrSessionId(null);
    }
    isDraftRestoredRef.current = false;
    setIsDraftRestored(false);
    isOcrOriginatedRef.current = false;
    setIsOcrOriginatedDraft(false);
    setShowDiscardDraftDialog(false);
    setName('');
    setForm('TABLET');
    setShortDescription('');
    setBarcode('');
    setSelectedImage(null);
    setExistingImageUrl(null);
    setSaltRows([createEmptySaltRow('salt-row-1')]);
    setPackQuantity('10');
    setPackUnit('TABLET');
    setStripsPerPack('1');
    setUnitsPerStrip('10');
    setUses('');
    setRecommendedAgeGroup('Adults');
    setDirections('');
    setWarnings('');
    setStorageInstructions('');
    setPrescriptionRequired(false);
    setManufacturerName('');
    setManufacturerId(null);
    setOcrRouteOfAdministration(null);
    setOcrConcentrationBasis(null);
    activeInvoicePrefillIdRef.current = null;
    hasAppliedInvoicePrefillRef.current = false;
    setMrId(null);
    setBatchNumber('');
    setManufacturingDate('');
    setExpiryDate('');
    setMrp('');
    setPurchaseRate('');
    setDiscountPercent('');
    setGstPercent('');
    setScheme('');
    setPrivateNotes('');
    setFieldErrors({});
    setGeneralError(null);
    isDirtyRef.current = false;
    setIsDirty(false);
    commercialDetailsDirtyRef.current = false;
  };

  // Debounced search for salts per row
  const saltSearchTimers = useRef<Record<string, ReturnType<typeof setTimeout>>>({});
  const mfgSearchTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      Object.values(saltSearchTimers.current).forEach((t) => clearTimeout(t));
      if (mfgSearchTimer.current) clearTimeout(mfgSearchTimer.current);
    };
  }, []);

  const searchSaltsForRow = useCallback((rowId: string, query: string) => {
    if (saltSearchTimers.current[rowId]) {
      clearTimeout(saltSearchTimers.current[rowId]);
    }

    const trimmed = query.trim();
    const seq = (saltSearchSeqRef.current[rowId] ?? 0) + 1;
    saltSearchSeqRef.current[rowId] = seq;

    if (!trimmed) {
      setSaltRecommendations((prev) => ({ ...prev, [rowId]: salts.slice(0, 10) }));
      setIsLoadingSalts((prev) => ({ ...prev, [rowId]: false }));
      return;
    }

    setIsLoadingSalts((prev) => ({ ...prev, [rowId]: true }));
    saltSearchTimers.current[rowId] = setTimeout(async () => {
      try {
        const res = await apiClient.get<{ salts: PublicSalt[] }>(
          `/salts?search=${encodeURIComponent(trimmed)}`,
        );
        if (!isMountedRef.current || saltSearchSeqRef.current[rowId] !== seq) return;
        if (res && Array.isArray(res.salts)) {
          setSaltRecommendations((prev) => ({ ...prev, [rowId]: res.salts }));
        } else {
          const filtered = salts.filter((s) => s.name.toLowerCase().includes(trimmed.toLowerCase()));
          setSaltRecommendations((prev) => ({ ...prev, [rowId]: filtered }));
        }
      } catch {
        if (!isMountedRef.current || saltSearchSeqRef.current[rowId] !== seq) return;
        const filtered = salts.filter((s) => s.name.toLowerCase().includes(trimmed.toLowerCase()));
        setSaltRecommendations((prev) => ({ ...prev, [rowId]: filtered }));
      } finally {
        if (isMountedRef.current && saltSearchSeqRef.current[rowId] === seq) {
          setIsLoadingSalts((prev) => ({ ...prev, [rowId]: false }));
        }
      }
    }, 150);
  }, [salts]);

  const searchManufacturers = useCallback((query: string) => {
    if (mfgSearchTimer.current) {
      clearTimeout(mfgSearchTimer.current);
    }

    const trimmed = query.trim();
    const seq = mfgSearchSeqRef.current + 1;
    mfgSearchSeqRef.current = seq;

    if (!trimmed) {
      setMfgRecommendations(manufacturers.slice(0, 10));
      setIsLoadingMfg(false);
      return;
    }

    setIsLoadingMfg(true);
    mfgSearchTimer.current = setTimeout(async () => {
      try {
        const res = await apiClient.get<{ manufacturers: PublicManufacturer[] }>(
          `/manufacturers?search=${encodeURIComponent(trimmed)}`,
        );
        if (!isMountedRef.current || mfgSearchSeqRef.current !== seq) return;
        if (res && Array.isArray(res.manufacturers)) {
          setMfgRecommendations(res.manufacturers);
        } else {
          const filtered = manufacturers.filter((m) => m.name.toLowerCase().includes(trimmed.toLowerCase()));
          setMfgRecommendations(filtered);
        }
      } catch {
        if (!isMountedRef.current || mfgSearchSeqRef.current !== seq) return;
        const filtered = manufacturers.filter((m) => m.name.toLowerCase().includes(trimmed.toLowerCase()));
        setMfgRecommendations(filtered);
      } finally {
        if (isMountedRef.current && mfgSearchSeqRef.current === seq) {
          setIsLoadingMfg(false);
        }
      }
    }, 150);
  }, [manufacturers]);

  // Fetch reference metadata and existing medicine (if in edit mode)
  const loadData = async () => {
    try {
      if (mode === 'edit') {
        setIsLoadingInitial(true);
        setInitialFetchError(null);
        commercialDetailsLoadedRef.current = false;
        commercialDetailsDirtyRef.current = false;
      }

      const isEditWithId = mode === 'edit' && Boolean(medicineId);

      // Fire independent reference, medicine detail, and commercial detail requests in parallel
      const [mfgRes, mrRes, saltRes, medicineResult, commercialResult] = await Promise.allSettled([
        apiClient.get<{ manufacturers: PublicManufacturer[] }>('/manufacturers'),
        apiClient.get<{ mrs: PublicMr[] }>('/mrs'),
        apiClient.get<{ salts: PublicSalt[] }>('/salts'),
        isEditWithId
          ? apiClient.get<{ medicine: PublicMedicine }>(`/medicines/${medicineId}`)
          : Promise.resolve(null),
        isEditWithId
          ? apiClient.get<{ commercialDetails: PublicCommercialDetails }>(
              `/medicines/${medicineId}/commercial-details`,
            )
          : Promise.resolve(null),
      ]);

      if (!isMountedRef.current) return;

      const isCreatePristine =
        mode === 'create' &&
        !ocrReviewSessionId &&
        !invoicePrefillSessionId &&
        !activeOcrSessionIdRef.current &&
        !isDirtyRef.current &&
        !isDraftRestoredRef.current &&
        !isOcrOriginatedRef.current;

      if (mfgRes.status === 'fulfilled' && Array.isArray(mfgRes.value?.manufacturers) && mfgRes.value.manufacturers.length > 0) {
        const loadedMfgs = mfgRes.value.manufacturers;
        setManufacturers(loadedMfgs);
        setMfgRecommendations(loadedMfgs);
        if (!isCreatePristine) {
          // Reconcile any OCR/draft manufacturer name that lacks a real server ID
          setManufacturerName((currentName) => {
            if (currentName.trim()) {
              const matched = loadedMfgs.find(
                (m) => m.name.trim().toLowerCase() === currentName.trim().toLowerCase(),
              );
              if (matched) {
                setManufacturerId((prevId) => prevId ?? matched.id);
              }
            }
            return currentName;
          });
        }
      }
      if (mrRes.status === 'fulfilled' && Array.isArray(mrRes.value?.mrs) && mrRes.value.mrs.length > 0) {
        setMrs(mrRes.value.mrs);
      }
      if (saltRes.status === 'fulfilled' && Array.isArray(saltRes.value?.salts) && saltRes.value.salts.length > 0) {
        const loadedSalts = saltRes.value.salts;
        setSalts(loadedSalts);
        if (!isCreatePristine) {
          // Reconcile any OCR/draft salt rows that lack a real server saltId
          setSaltRows((prev) =>
            prev.map((row) => {
              if (row.saltId || !row.name.trim()) return row;
              const matched = loadedSalts.find(
                (s) => s.name.trim().toLowerCase() === row.name.trim().toLowerCase(),
              );
              return matched ? { ...row, saltId: matched.id } : row;
            }),
          );
        }
      }

      if (isEditWithId) {
        if (medicineResult.status === 'rejected') {
          throw medicineResult.reason;
        }
        const med = medicineResult.value?.medicine ?? null;

        if (!med) {
          throw new Error('Medicine record not found');
        }
        setPersistedMedicine(med);
        setName(med.name || '');
        setForm(med.form || 'TABLET');
        setShortDescription(med.shortDescription || '');
        setBarcode(med.barcode || '');
        setExistingImageUrl(med.imageUrl || null);
        setPackQuantity(med.packQuantity ? String(med.packQuantity) : '10');
        setPackUnit(med.packUnit || 'TABLET');
        if (
          typeof med.stripsPerPack === 'number' &&
          med.stripsPerPack > 0 &&
          typeof med.unitsPerStrip === 'number' &&
          med.unitsPerStrip > 0
        ) {
          setStripsPerPack(String(med.stripsPerPack));
          setUnitsPerStrip(String(med.unitsPerStrip));
        } else if (
          isStripBasedForm(med.form) &&
          typeof med.packQuantity === 'number' &&
          Number.isInteger(med.packQuantity) &&
          med.packQuantity > 0
        ) {
          // Legacy strip-based medicine: preserve total count as 1 strip × packQuantity
          setStripsPerPack('1');
          setUnitsPerStrip(String(med.packQuantity));
        } else {
          setStripsPerPack('');
          setUnitsPerStrip('');
        }
        setUses(med.uses || '');
        setRecommendedAgeGroup(med.recommendedAgeGroup || 'Adults');
        setDirections(med.directions || '');
        setWarnings(med.warnings || '');
        setStorageInstructions(med.storageInstructions || '');
        setPrescriptionRequired(Boolean(med.prescriptionRequired));
        setManufacturerName(med.manufacturer?.name || '');
        setManufacturerId(med.manufacturer?.id || null);
        setMrId(med.mr?.id || null);
        setMrp(med.mrp !== null && med.mrp !== undefined ? String(med.mrp) : '');

        // Apply commercial details result fetched in parallel above
        if (commercialResult.status === 'fulfilled') {
          const commRes = commercialResult.value;
          if (isMountedRef.current && commRes && commRes.commercialDetails) {
            const cd = commRes.commercialDetails;
            commercialDetailsLoadedRef.current = true;
            setCommercialLoadError(null);
            setActiveCommercialBatchId(cd.batchId ?? cd.batch?.id ?? null);
            setActiveCommercialBatchNumber(cd.batch?.batchNumber ?? null);
            loadedSchemeObjectRef.current = cd.scheme ?? null;
            const batchProv: Record<string, FieldProvenanceEntry> = {};
            if (cd.purchaseRate !== undefined && cd.purchaseRate !== null) {
              setPurchaseRate(String(cd.purchaseRate));
              batchProv.purchaseRate = { source: 'EXISTING_BATCH', label: 'Existing batch' };
            }
            if (cd.mrp !== undefined && cd.mrp !== null) {
              setMrp(String(cd.mrp));
              batchProv.mrp = { source: 'EXISTING_BATCH', label: 'Existing batch' };
            }
            if (cd.discountPercent !== undefined && cd.discountPercent !== null) {
              setDiscountPercent(String(cd.discountPercent));
              batchProv.discountPercent = { source: 'EXISTING_BATCH', label: 'Existing batch' };
            }
            if (cd.gstPercent !== undefined && cd.gstPercent !== null) {
              setGstPercent(String(cd.gstPercent));
              batchProv.gstPercent = { source: 'EXISTING_BATCH', label: 'Existing batch' };
            }
            const formattedScheme = formatCommercialSchemeForForm(cd.scheme);
            if (formattedScheme) {
              setScheme(formattedScheme);
              batchProv.scheme = { source: 'EXISTING_BATCH', label: 'Existing batch' };
            }
            if (cd.privateNotes) {
              setPrivateNotes(cd.privateNotes);
              batchProv.privateNotes = { source: 'EXISTING_BATCH', label: 'Existing batch' };
            }
            if (Object.keys(batchProv).length > 0) {
              setFieldProvenance((prev) => ({ ...prev, ...batchProv }));
            }
          }
        } else {
          const commErr: unknown = commercialResult.reason;
          const isNotFound =
            (commErr instanceof ApiError && commErr.statusCode === 404) ||
            (typeof commErr === 'object' &&
              commErr !== null &&
              'statusCode' in commErr &&
              (commErr as { statusCode?: number }).statusCode === 404);
          if (!isNotFound && isMountedRef.current) {
            const msg =
              commErr instanceof Error && commErr.message
                ? commErr.message
                : 'Failed to load commercial details for this medicine.';
            setCommercialLoadError(msg);
          }
        }

        // Fetch detailed composition if available (depends on med.composition.id)
        if (med.composition?.id) {
          try {
            const compRes = await apiClient.get<{ composition: PublicComposition }>(
              `/compositions/${med.composition.id}`,
            );
            if (
              isMountedRef.current &&
              compRes &&
              compRes.composition &&
              Array.isArray(compRes.composition.compositionSalts) &&
              compRes.composition.compositionSalts.length > 0
            ) {
              setSaltRows(
                compRes.composition.compositionSalts.map((cs, idx) => ({
                  id: `salt-row-${idx + 1}`,
                  saltId: cs.salt.id,
                  name: cs.salt.name,
                  amount: String(cs.amount),
                  unit: cs.unit,
                })),
              );
            }
          } catch {
            // Keep default salt row if composition detail not available
          }
        }
      }
    } catch (err) {
      if (mode === 'edit') {
        const msg = err instanceof Error ? err.message : 'Failed to load medicine details.';
        setInitialFetchError(msg);
      }
    } finally {
      if (mode === 'edit') {
        setIsLoadingInitial(false);
      }
    }
  };

  useEffect(() => {
    loadData();
  }, [mode, medicineId]);

  const saltCounterRef = useRef(1);

  // Multi-Salt Row Handlers
  const handleAddSaltRow = () => {
    saltCounterRef.current += 1;
    const newRowId = `salt-row-${saltCounterRef.current}`;
    setSaltRows((prev) => [
      ...prev,
      {
        id: newRowId,
        saltId: '',
        name: '',
        amount: '',
        unit: 'MG',
      },
    ]);
  };

  const handleRemoveSaltRow = (index: number) => {
    if (saltRows.length <= 1) {
      // Clear current row instead of removing last
      setSaltRows([{ id: 'salt-row-1', saltId: '', name: '', amount: '', unit: 'MG' }]);
      return;
    }
    setSaltRows((prev) => prev.filter((_, i) => i !== index));
    setOpenDropdown(null);
  };

  const handleUpdateSaltName = (index: number, val: string) => {
    recordManualEdit('salts');
    const row = saltRows[index];
    if (!row) return;

    const match = salts.find((s) => s.name.toLowerCase() === val.trim().toLowerCase());
    const newSaltId = match ? match.id : (row.saltId && val.trim() === row.name.trim() ? row.saltId : '');

    setSaltRows((prev) => {
      const updated = [...prev];
      updated[index] = { ...updated[index], name: val, saltId: newSaltId };
      return updated;
    });

    if (fieldErrors[`salt-${index}`]) {
      setFieldErrors((prev) => ({ ...prev, [`salt-${index}`]: '' }));
    }
    if (fieldErrors.salts) {
      setFieldErrors((prev) => ({ ...prev, salts: '' }));
    }

    searchSaltsForRow(row.id, val);
  };

  const handleSelectSaltRecommendation = (index: number, item: { id: string; name: string }) => {
    recordManualEdit('salts');
    setSaltRows((prev) => {
      const updated = [...prev];
      updated[index] = { ...updated[index], name: item.name, saltId: item.id };
      return updated;
    });
    if (fieldErrors[`salt-${index}`]) {
      setFieldErrors((prev) => ({ ...prev, [`salt-${index}`]: '' }));
    }
    if (fieldErrors.salts) {
      setFieldErrors((prev) => ({ ...prev, salts: '' }));
    }
  };

  const handleUpdateSaltAmount = (index: number, val: string) => {
    recordManualEdit('salts');
    setSaltRows((prev) => {
      const updated = [...prev];
      updated[index] = { ...updated[index], amount: val };
      return updated;
    });
    if (fieldErrors[`salt-amount-${index}`]) {
      setFieldErrors((prev) => ({ ...prev, [`salt-amount-${index}`]: '' }));
    }
    if (fieldErrors.salts) {
      setFieldErrors((prev) => ({ ...prev, salts: '' }));
    }
  };

  const handleUpdateSaltUnit = (index: number, unit: CompositionSaltUnit) => {
    recordManualEdit('salts');
    setSaltRows((prev) => {
      const updated = [...prev];
      updated[index] = { ...updated[index], unit };
      return updated;
    });
  };

  const handleUpdateManufacturerName = (val: string) => {
    recordManualEdit('manufacturer');
    const match = manufacturers.find((m) => m.name.toLowerCase() === val.trim().toLowerCase());
    setManufacturerName(val);
    setManufacturerId(match ? match.id : null);
    if (fieldErrors.manufacturer) {
      setFieldErrors((prev) => ({ ...prev, manufacturer: '' }));
    }
    if (fieldErrors.manufacturerId) {
      setFieldErrors((prev) => ({ ...prev, manufacturerId: '' }));
    }
    searchManufacturers(val);
  };

  const handleSelectManufacturerRecommendation = (item: { id: string; name: string }) => {
    recordManualEdit('manufacturer');
    setManufacturerName(item.name);
    setManufacturerId(item.id);
    if (fieldErrors.manufacturer) {
      setFieldErrors((prev) => ({ ...prev, manufacturer: '' }));
    }
    if (fieldErrors.manufacturerId) {
      setFieldErrors((prev) => ({ ...prev, manufacturerId: '' }));
    }
  };

  // Image Picker Handlers
  const [scannerError, setScannerError] = useState<string | null>(null);
  const [aiConsentGranted, setAiConsentGranted] = useState(false);
  const [isRunningAiExtraction, setIsRunningAiExtraction] = useState(false);
  const [assistedExtractionResult, setAssistedExtractionResult] =
    useState<AssistedOcrExecutionResult | null>(null);
  const aiOcrEnabled = isAiOcrEnabled();
  const ocrAbortControllerRef = useRef<AbortController | null>(null);
  const isScanningOcrRef = useRef(false);
  const scannedPhotosRef = useRef<ScannedPhoto[]>([]);
  const selectedImageUriRef = useRef<string | null>(null);

  useEffect(() => {
    scannedPhotosRef.current = scannedPhotos;
  }, [scannedPhotos]);

  useEffect(() => {
    selectedImageUriRef.current = selectedImage?.uri ?? null;
  }, [selectedImage]);

  useEffect(() => {
    return () => {
      ocrAbortControllerRef.current?.abort();
      const preserved = new Set<string>();
      if (selectedImageUriRef.current) {
        preserved.add(selectedImageUriRef.current);
      }
      ocrService.cleanupTemporaryOcrFiles(scannedPhotosRef.current, preserved);
    };
  }, []);

  const promptOpenSettings = (title: string, message: string) => {
    Alert.alert(title, message, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Open Settings',
        onPress: () => {
          void Linking.openSettings();
        },
      },
    ]);
  };

  const handlePickImage = async () => {
    try {
      setGeneralError(null);
      const permissionResult = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!permissionResult.granted && Platform.OS !== 'web') {
        if (permissionResult.canAskAgain === false) {
          const msg =
            'Photo gallery permission is disabled in device settings. Open Settings to allow access, or continue entering medicine details manually.';
          setGeneralError(msg);
          promptOpenSettings('Gallery Permission Needed', msg);
        } else {
          setGeneralError(
            'Permission to access photo gallery was denied. You can try again or continue entering medicine details manually.',
          );
        }
        return;
      }

      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        allowsEditing: true,
        aspect: [4, 3],
        quality: 0.8,
        base64: true,
      });

      if (result.canceled) {
        return;
      }

      if (result.assets && result.assets.length > 0) {
        const asset = result.assets[0];
        const mime = (asset.mimeType || 'image/jpeg').toLowerCase();
        const allowedMimes = ['image/jpeg', 'image/jpg', 'image/png', 'image/webp'];
        if (!allowedMimes.includes(mime)) {
          setFieldErrors((prev) => ({
            ...prev,
            image: 'Unsupported image format. Please select a JPG, PNG, or WEBP image.',
          }));
          return;
        }
        if (typeof asset.fileSize === 'number' && asset.fileSize > 10 * 1024 * 1024) {
          setFieldErrors((prev) => ({
            ...prev,
            image: 'Image exceeds the maximum allowed size of 10 MB.',
          }));
          return;
        }
        markDirty();
        setSelectedImage({
          uri: asset.uri,
          base64: asset.base64 || null,
          mimeType: asset.mimeType || 'image/jpeg',
          fileName: asset.fileName || null,
          fileSize: asset.fileSize || null,
          width: asset.width || null,
          height: asset.height || null,
        });
        if (fieldErrors.image) {
          setFieldErrors((prev) => ({ ...prev, image: '' }));
        }
      }
    } catch (err) {
      console.warn('Image picker error:', err);
      setGeneralError('Failed to open image gallery. Please try again.');
    }
  };

  const handleRemoveImage = () => {
    markDirty();
    setSelectedImage(null);
    setExistingImageUrl(null);
  };

  // Feature 3: Photo Scanner Handlers (Phase 1: On-Device ML Kit Text Recognition)
  const cleanupScannerTempFiles = (photos: readonly ScannedPhoto[]) => {
    const preserved = new Set<string>();
    if (selectedImage?.uri) {
      preserved.add(selectedImage.uri);
    }
    ocrService.cleanupTemporaryOcrFiles(photos, preserved);
  };

  const handleOpenScanner = () => {
    cleanupScannerTempFiles(scannedPhotosRef.current);
    setScannerError(null);
    setOcrRecognitionResult(null);
    setAssistedExtractionResult(null);
    setAiConsentGranted(false);
    setIsRunningAiExtraction(false);
    setScannedPhotos([]);
    setShowScannerModal(true);
  };

  const handleCloseScanner = () => {
    if (isScanningOcr || isScanningOcrRef.current) return;
    cleanupScannerTempFiles(scannedPhotosRef.current);
    setScannerError(null);
    setOcrRecognitionResult(null);
    setAssistedExtractionResult(null);
    setAiConsentGranted(false);
    setIsRunningAiExtraction(false);
    setScannedPhotos([]);
    setShowScannerModal(false);
  };

  const handleRetryOcrScan = () => {
    if (isScanningOcr || isScanningOcrRef.current) return;
    cleanupScannerTempFiles(scannedPhotosRef.current);
    setScannerError(null);
    setOcrRecognitionResult(null);
    setAssistedExtractionResult(null);
    setAiConsentGranted(false);
    setIsRunningAiExtraction(false);
    setScannedPhotos([]);
  };

  const handleCancelOcrScan = () => {
    ocrAbortControllerRef.current?.abort();
    ocrAbortControllerRef.current = null;
    isScanningOcrRef.current = false;
    cleanupScannerTempFiles(scannedPhotosRef.current);
    setIsScanningOcr(false);
    setIsRunningAiExtraction(false);
    setScannerError(null);
    setOcrRecognitionResult(null);
    setAssistedExtractionResult(null);
    setAiConsentGranted(false);
    setScannedPhotos([]);
    setShowScannerModal(false);
  };

  const handleCaptureScannerPhoto = async (source: 'camera' | 'library') => {
    if (isScanningOcr || isScanningOcrRef.current) return;
    try {
      setScannerError(null);
      let result: ImagePicker.ImagePickerResult;
      if (source === 'camera') {
        const perm = await ImagePicker.requestCameraPermissionsAsync();
        if (!perm.granted && Platform.OS !== 'web') {
          if (perm.canAskAgain === false) {
            const msg =
              'Camera permission is disabled in device settings. Open Settings to enable camera access, or enter details manually.';
            setScannerError(msg);
            promptOpenSettings('Camera Permission Needed', msg);
          } else {
            setScannerError(
              'Camera permission is required to photograph medicine packaging. You can allow access or enter details manually.',
            );
          }
          return;
        }
        result = await ImagePicker.launchCameraAsync({
          quality: 0.8,
          base64: false,
          allowsEditing: false,
        });
      } else {
        const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
        if (!perm.granted && Platform.OS !== 'web') {
          if (perm.canAskAgain === false) {
            const msg =
              'Gallery permission is disabled in device settings. Open Settings to allow access, or enter details manually.';
            setScannerError(msg);
            promptOpenSettings('Gallery Permission Needed', msg);
          } else {
            setScannerError(
              'Gallery permission is required to select packaging photos. You can allow access or enter details manually.',
            );
          }
          return;
        }
        result = await ImagePicker.launchImageLibraryAsync({
          quality: 0.8,
          base64: false,
          allowsEditing: false,
        });
      }

      if (!result.canceled && result.assets && result.assets.length > 0) {
        const asset = result.assets[0];
        setOcrRecognitionResult(null);
        setScannedPhotos((prev) => {
          const count = prev.length;
          const label =
            count === 0
              ? 'Front Packaging'
              : count === 1
                ? 'Back / Composition'
                : 'Side Flap / MRP & Batch';
          return [
            ...prev,
            {
              uri: asset.uri,
              label,
              mimeType: asset.mimeType ?? null,
              fileName: asset.fileName ?? null,
              isTemporary: source === 'camera',
            },
          ];
        });
      }
    } catch (err) {
      console.warn('Scanner capture error:', err);
      setScannerError('Failed to capture photo. Please try again or enter details manually.');
    }
  };

  const handleRemoveScannedPhoto = (index: number) => {
    if (isScanningOcr || isScanningOcrRef.current) return;
    setScannedPhotos((prev) => {
      const removed = prev[index];
      if (removed) {
        cleanupScannerTempFiles([removed]);
      }
      return prev.filter((_, idx) => idx !== index);
    });
  };

  const handleProcessScannedPhotos = async () => {
    if (scannedPhotos.length === 0 || isScanningOcr || isScanningOcrRef.current) return;

    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    ocrAbortControllerRef.current = controller;
    isScanningOcrRef.current = true;
    const photosSnapshot = [...scannedPhotos];
    const consentSnapshot = aiConsentGranted;

    try {
      setScannerError(null);
      setOcrRecognitionResult(null);
      setAssistedExtractionResult(null);
      setIsScanningOcr(true);

      const recognition = await ocrService.recognizeTextFromImages(
        photosSnapshot,
        controller ? { signal: controller.signal } : undefined,
      );

      // Ignore result if user cancelled while in flight
      if (controller?.signal.aborted) {
        return;
      }

      const localParsed = ocrService.parseRecognitionResult(recognition);

      // Preserve local OCR output immediately before any opt-in AI request begins
      const initialFallbackReason = aiOcrEnabled
        ? consentSnapshot
          ? null
          : 'CONSENT_NOT_GRANTED'
        : 'AI_DISABLED';
      const initialReconciled = ocrService.reconcileResults(localParsed, null, {
        aiStatus: 'SKIPPED',
        aiUnavailableReason: initialFallbackReason,
      });

      let finalExecutionResult: AssistedOcrExecutionResult = {
        source: 'ON_DEVICE_OCR',
        fallbackUsed: false,
        fallbackReason: initialFallbackReason,
        fallbackMessage: null,
        photos: photosSnapshot,
        recognition,
        localParsed,
        aiResponse: null,
        effectiveParsed: localParsed,
        reconciled: initialReconciled,
        aiAttempts: 0,
      };

      setOcrRecognitionResult(recognition);
      setAssistedExtractionResult(finalExecutionResult);

      if (aiOcrEnabled && consentSnapshot) {
        setIsRunningAiExtraction(true);
        try {
          const assistedResult = await ocrService.extractAssistedWithFallback(
            photosSnapshot,
            recognition,
            localParsed,
            {
              aiEnabled: true,
              consentGranted: true,
              signal: controller?.signal,
            },
          );

          if (controller?.signal.aborted) {
            return;
          }

          finalExecutionResult = assistedResult;
          setAssistedExtractionResult(assistedResult);
        } finally {
          setIsRunningAiExtraction(false);
          // Require explicit consent again for each subsequent AI-assisted extraction operation
          setAiConsentGranted(false);
        }
      }

      if (controller?.signal.aborted) {
        return;
      }

      // Mandatory Phase E workflow: transition immediately to the dedicated OCR Review Screen.
      // Never populate MedicineForm directly with unreviewed extraction values.
      const sessionId = createOcrReviewSession(finalExecutionResult);
      setActiveOcrSessionId(sessionId);
      activeOcrSessionIdRef.current = sessionId;
      setShowScannerModal(false);
      const preservedInvoiceId = invoicePrefillSessionId ?? activeInvoicePrefillIdRef.current ?? undefined;
      navigation.navigate('OcrReview', {
        sessionId,
        ...(returnDealParams ? { returnDealParams: true } : {}),
        ...(preservedInvoiceId ? { invoicePrefillSessionId: preservedInvoiceId } : {}),
      });
    } catch (err) {
      if (
        controller?.signal.aborted ||
        (err instanceof OcrServiceError && err.code === 'SCAN_CANCELLED')
      ) {
        return;
      }
      console.warn('On-device OCR recognition error:', err);
      const errMessage =
        err instanceof OcrServiceError
          ? err.userMessage
          : 'Failed to recognize text from the selected photos. Please try again or enter details manually.';
      setScannerError(errMessage);
    } finally {
      if (ocrAbortControllerRef.current === controller) {
        ocrAbortControllerRef.current = null;
      }
      isScanningOcrRef.current = false;
      setIsScanningOcr(false);
      setIsRunningAiExtraction(false);
    }
  };

  // Apply pharmacist-confirmed OCR review values when returning via Confirm & Continue
  const applyConfirmedReviewSession = useCallback(
    (sessionIdToApply: string | null | undefined) => {
      if (mode !== 'create' || !sessionIdToApply) return;
      const session = getOcrReviewSession(sessionIdToApply);
      if (!session?.confirmedResult) return;
      if (session.lastAppliedConfirmedAt === session.confirmedResult.confirmedAt) {
        return;
      }

      const mapped = mapConfirmedReviewToMedicineFormValues(session.confirmedResult, {
        existingSalts: salts,
        existingManufacturers: manufacturers,
        isAdmin,
      });

      const manual = manuallyEditedFieldsRef.current;
      const nextProv: Record<string, FieldProvenanceEntry> = {};
      const ocrEntry: FieldProvenanceEntry = { source: 'OCR', label: 'Packaging OCR' };

      if (!manual.has('name')) {
        setName(mapped.name ?? '');
        if (mapped.name) nextProv.name = ocrEntry;
      }
      if (!manual.has('form') && mapped.form !== undefined) {
        setForm(mapped.form);
        nextProv.form = ocrEntry;
      }
      if (!manual.has('salts')) {
        if (mapped.saltRows && mapped.saltRows.length > 0) {
          setSaltRows(mapped.saltRows);
          nextProv.salts = ocrEntry;
        } else {
          setSaltRows([createEmptySaltRow('salt-row-1')]);
        }
      }
      if (!manual.has('packQuantity')) {
        if (mapped.packQuantity !== undefined) {
          setPackQuantity(mapped.packQuantity);
          nextProv.packQuantity = ocrEntry;
          const parsedInt = parsePositiveInteger(mapped.packQuantity);
          if (parsedInt && isStripBasedForm(mapped.form ?? form)) {
            if (!manual.has('stripsPerPack')) setStripsPerPack('1');
            if (!manual.has('unitsPerStrip')) {
              setUnitsPerStrip(String(parsedInt));
              nextProv.unitsPerStrip = ocrEntry;
            }
          }
        } else if (mapped.form && mapped.form !== 'TABLET') {
          // Never leave stale default '10' tablets behind for non-tablet formulations
          setPackQuantity((prev) => (prev === '10' ? '' : prev));
        }
      }
      if (!manual.has('packUnit')) {
        if (mapped.packUnit !== undefined) {
          setPackUnit(mapped.packUnit);
          nextProv.packUnit = ocrEntry;
        } else if (mapped.form && mapped.form !== 'TABLET') {
          // Never leave stale default 'TABLET' packUnit behind for syrups/liquids/injections
          setPackUnit((prev) => (prev === 'TABLET' ? null : prev));
        }
      }
      if (!manual.has('manufacturer') && mapped.manufacturerName) {
        setManufacturerName(mapped.manufacturerName);
        setManufacturerId(mapped.manufacturerId ?? null);
        nextProv.manufacturer = ocrEntry;
      }
      const hasInvoiceContext = Boolean(
        invoicePrefillSessionId || activeInvoicePrefillIdRef.current || hasAppliedInvoicePrefillRef.current,
      );
      if (!manual.has('batchNumber')) {
        setBatchNumber((prev) => {
          if (mapped.batchNumber) return mapped.batchNumber;
          return hasInvoiceContext || prev.trim() ? prev : '';
        });
        if (mapped.batchNumber) nextProv.batchNumber = ocrEntry;
      }
      if (!manual.has('manufacturingDate') && mapped.manufacturingDate) {
        setManufacturingDate(mapped.manufacturingDate);
        nextProv.manufacturingDate = ocrEntry;
      }
      if (!manual.has('expiryDate')) {
        setExpiryDate((prev) => {
          if (mapped.expiryDate) return mapped.expiryDate;
          return hasInvoiceContext || prev.trim() ? prev : '';
        });
        if (mapped.expiryDate) nextProv.expiryDate = ocrEntry;
      }
      if (isAdmin && !manual.has('mrp')) {
        setMrp((prev) => {
          if (mapped.mrp) return mapped.mrp;
          return hasInvoiceContext || prev.trim() ? prev : '';
        });
        if (mapped.mrp) nextProv.mrp = ocrEntry;
      }

      // Apply extended printed packaging fields without overwriting manual edits or erasing existing values
      if (mapped.shortDescription && !manual.has('shortDescription')) {
        setShortDescription((prev) => prev.trim() ? prev : mapped.shortDescription!);
        nextProv.shortDescription = ocrEntry;
      }
      if (mapped.storageInstructions && !manual.has('storageInstructions')) {
        setStorageInstructions((prev) => (prev.trim() ? prev : mapped.storageInstructions!));
        nextProv.storageInstructions = ocrEntry;
      }
      if (mapped.prescriptionRequired !== undefined && !manual.has('prescriptionRequired')) {
        setPrescriptionRequired(mapped.prescriptionRequired);
        nextProv.prescriptionRequired = ocrEntry;
      }
      if (mapped.directions && !manual.has('directions')) {
        setDirections((prev) => prev.trim() ? prev : mapped.directions!);
        nextProv.directions = ocrEntry;
      }
      if (mapped.warnings && !manual.has('warnings')) {
        setWarnings((prev) => prev.trim() ? prev : mapped.warnings!);
        nextProv.warnings = ocrEntry;
      }
      if (isAdmin && mapped.privateNotes && !manual.has('privateNotes')) {
        setPrivateNotes((prev) =>
          prev.trim()
            ? prev.includes(mapped.privateNotes!)
              ? prev
              : `${prev}\n${mapped.privateNotes!}`
            : mapped.privateNotes!,
        );
        nextProv.privateNotes = ocrEntry;
      }
      if (mapped.routeOfAdministration) {
        setOcrRouteOfAdministration(mapped.routeOfAdministration);
      }
      if (mapped.concentrationBasis) {
        setOcrConcentrationBasis(mapped.concentrationBasis);
      }

      if (Object.keys(nextProv).length > 0) {
        setFieldProvenance((prev) => ({ ...prev, ...nextProv }));
      }

      setActiveOcrSessionId(sessionIdToApply);
      activeOcrSessionIdRef.current = sessionIdToApply;
      isOcrOriginatedRef.current = true;
      setIsOcrOriginatedDraft(true);
      isDirtyRef.current = true;
      setIsDirty(true);
      setFieldErrors({});
      setScanFeedback({
        type: 'success',
        message:
          mapped.populatedFieldLabels.length > 0
            ? `Reviewed OCR values applied (${mapped.populatedFieldLabels.join(', ')}). Verify and save when ready.`
            : 'OCR review completed. Enter remaining fields below and save when ready.',
      });

      markOcrReviewSessionApplied(sessionIdToApply, session.confirmedResult.confirmedAt);
    },
    [mode, salts, manufacturers, isAdmin, invoicePrefillSessionId],
  );

  // Apply Purchase Invoice commercial & batch prefill (supports both Create mode handoff and Edit mode import)
  const applyInvoicePrefillSession = useCallback(
    (prefillId: string | null | undefined) => {
      if (!prefillId) return;
      const session = getInvoiceFormPrefillSession(prefillId);
      if (!session || session.lastAppliedAt) return;

      activeInvoicePrefillIdRef.current = prefillId;
      hasAppliedInvoicePrefillRef.current = true;

      const manual = manuallyEditedFieldsRef.current;
      const invEntry: FieldProvenanceEntry = {
        source: 'INVOICE',
        label: session.invoiceNumber
          ? `Purchase Invoice #${session.invoiceNumber}`
          : 'Purchase Invoice',
      };
      const nextProv: Record<string, FieldProvenanceEntry> = {};
      const appliedLabels: string[] = [];

      if (mode === 'create') {
        if (session.medicineName && !manual.has('name')) {
          setName((prev) => (prev.trim() ? prev : session.medicineName));
          nextProv.name = invEntry;
          appliedLabels.push('Medicine Name');
        }
        if (session.form && !manual.has('form')) {
          setForm(session.form);
          nextProv.form = invEntry;
          appliedLabels.push('Dosage Form');
        }
        if (session.packQuantity && !manual.has('packQuantity')) {
          setPackQuantity(session.packQuantity);
          nextProv.packQuantity = invEntry;
          const parsedInt = parsePositiveInteger(session.packQuantity);
          if (parsedInt && isStripBasedForm(session.form ?? form)) {
            if (!manual.has('stripsPerPack')) setStripsPerPack('1');
            if (!manual.has('unitsPerStrip')) {
              setUnitsPerStrip(String(parsedInt));
              nextProv.unitsPerStrip = invEntry;
            }
          }
          appliedLabels.push('Pack Quantity');
        }
        if (session.packUnit && !manual.has('packUnit')) {
          setPackUnit(session.packUnit);
          nextProv.packUnit = invEntry;
          appliedLabels.push('Pack Unit');
        }
        if (session.batchNumber && !manual.has('batchNumber')) {
          setBatchNumber(session.batchNumber);
          nextProv.batchNumber = invEntry;
          appliedLabels.push('Batch');
        }
        if (session.expiryDate && !manual.has('expiryDate')) {
          setExpiryDate(session.expiryDate);
          nextProv.expiryDate = invEntry;
          appliedLabels.push('Expiry');
        }
      }
      if (isAdmin) {
        if (session.mrp && !manual.has('mrp')) {
          setMrp(session.mrp);
          nextProv.mrp = invEntry;
          appliedLabels.push('MRP');
        }
        if (session.purchaseRate && !manual.has('purchaseRate')) {
          setPurchaseRate(session.purchaseRate);
          nextProv.purchaseRate = invEntry;
          appliedLabels.push('Purchase Rate');
        }
        if (session.discountPercent && !manual.has('discountPercent')) {
          setDiscountPercent(session.discountPercent);
          nextProv.discountPercent = invEntry;
          appliedLabels.push('Discount %');
        }
        if (session.gstPercent && !manual.has('gstPercent')) {
          setGstPercent(session.gstPercent);
          nextProv.gstPercent = invEntry;
          appliedLabels.push('GST %');
        }
        if (session.scheme && !manual.has('scheme')) {
          setScheme(session.scheme);
          nextProv.scheme = invEntry;
          appliedLabels.push('Scheme');
        }
        if (session.privateNotes && !manual.has('privateNotes')) {
          setPrivateNotes((prev) =>
            prev.trim()
              ? prev.includes(session.privateNotes)
                ? prev
                : `${prev}\n${session.privateNotes}`
              : session.privateNotes,
          );
          nextProv.privateNotes = invEntry;
          appliedLabels.push('Invoice Notes');
        }
      }

      if (Object.keys(nextProv).length > 0) {
        setFieldProvenance((prev) => ({ ...prev, ...nextProv }));
      }
      isDirtyRef.current = true;
      setIsDirty(true);
      commercialDetailsDirtyRef.current = true;
      setScanFeedback({
        type: 'success',
        message:
          appliedLabels.length > 0
            ? `Commercial & batch values loaded from Purchase Invoice (${appliedLabels.join(', ')}). Complete composition & packaging details or scan packaging before saving.`
            : 'Purchase invoice context loaded. Complete medicine details below before saving.',
      });
      markInvoiceFormPrefillSessionApplied(prefillId);
    },
    [mode, isAdmin],
  );

  useEffect(() => {
    if (invoicePrefillSessionId) {
      applyInvoicePrefillSession(invoicePrefillSessionId);
    }
  }, [invoicePrefillSessionId, applyInvoicePrefillSession]);

  useEffect(() => {
    const candidateSessionId = ocrReviewSessionId ?? activeOcrSessionId;
    if (candidateSessionId) {
      applyConfirmedReviewSession(candidateSessionId);
    }
  }, [ocrReviewSessionId, activeOcrSessionId, applyConfirmedReviewSession]);

  useEffect(() => {
    const unsubscribe = navigation.addListener?.('focus', () => {
      const candidateSessionId = ocrReviewSessionId ?? activeOcrSessionIdRef.current;
      if (candidateSessionId) {
        applyConfirmedReviewSession(candidateSessionId);
      }
      if (invoicePrefillSessionId) {
        applyInvoicePrefillSession(invoicePrefillSessionId);
      }
      // Refresh latest commercial details in edit mode when returning from PurchaseInvoice confirmation
      if (mode === 'edit' && medicineId && !commercialDetailsDirtyRef.current) {
        void (async () => {
          try {
            const commRes = await apiClient.get<{ commercialDetails: PublicCommercialDetails }>(
              `/medicines/${medicineId}/commercial-details`,
            );
            if (!isMountedRef.current || !commRes?.commercialDetails || commercialDetailsDirtyRef.current) {
              return;
            }
            const cd = commRes.commercialDetails;
            commercialDetailsLoadedRef.current = true;
            setCommercialLoadError(null);
            setActiveCommercialBatchId(cd.batchId ?? cd.batch?.id ?? null);
            setActiveCommercialBatchNumber(cd.batch?.batchNumber ?? null);
            loadedSchemeObjectRef.current = cd.scheme ?? null;
            const batchProv: Record<string, FieldProvenanceEntry> = {};
            if (cd.purchaseRate !== undefined && cd.purchaseRate !== null) {
              setPurchaseRate(String(cd.purchaseRate));
              batchProv.purchaseRate = { source: 'EXISTING_BATCH', label: 'Existing batch' };
            }
            if (cd.mrp !== undefined && cd.mrp !== null) {
              setMrp(String(cd.mrp));
              batchProv.mrp = { source: 'EXISTING_BATCH', label: 'Existing batch' };
            }
            if (cd.discountPercent !== undefined && cd.discountPercent !== null) {
              setDiscountPercent(String(cd.discountPercent));
              batchProv.discountPercent = { source: 'EXISTING_BATCH', label: 'Existing batch' };
            }
            if (cd.gstPercent !== undefined && cd.gstPercent !== null) {
              setGstPercent(String(cd.gstPercent));
              batchProv.gstPercent = { source: 'EXISTING_BATCH', label: 'Existing batch' };
            }
            const formattedScheme = formatCommercialSchemeForForm(cd.scheme);
            if (formattedScheme) {
              setScheme(formattedScheme);
              batchProv.scheme = { source: 'EXISTING_BATCH', label: 'Existing batch' };
            }
            if (cd.privateNotes) {
              setPrivateNotes(cd.privateNotes);
              batchProv.privateNotes = { source: 'EXISTING_BATCH', label: 'Existing batch' };
            }
            if (Object.keys(batchProv).length > 0) {
              setFieldProvenance((prev) => ({ ...prev, ...batchProv }));
            }
          } catch {
            // Keep existing form values if refresh fails
          }
        })();
      }
    });
    return unsubscribe;
  }, [
    navigation,
    mode,
    medicineId,
    ocrReviewSessionId,
    invoicePrefillSessionId,
    applyConfirmedReviewSession,
    applyInvoicePrefillSession,
  ]);

  const handleApplyAcceptedResearch = (patch: AcceptedMedicineResearchPatch) => {
    const meta = lastResearchMetaRef.current;
    const appliedLabels: string[] = [];
    const nextProv: Record<string, FieldProvenanceEntry> = {};
    const scopeLabel =
      meta?.researchScope === 'PRODUCT_SPECIFIC' ? 'Product-specific' : 'Ingredient-level';
    const cacheLabel = meta?.fromCache ? 'Cached' : 'Fresh';
    const researchEntry: FieldProvenanceEntry = {
      source: 'RESEARCH',
      label: `Research (${cacheLabel} • ${scopeLabel})`,
    };

    if (patch.shortDescription !== undefined && patch.shortDescription.trim()) {
      setShortDescription(patch.shortDescription);
      manuallyEditedFieldsRef.current.add('shortDescription');
      nextProv.shortDescription = researchEntry;
      appliedLabels.push('Short Description');
    }
    if (patch.uses !== undefined && patch.uses.trim()) {
      setUses(patch.uses);
      manuallyEditedFieldsRef.current.add('uses');
      nextProv.uses = researchEntry;
      appliedLabels.push('Uses');
    }
    if (patch.recommendedAgeGroup !== undefined && patch.recommendedAgeGroup.trim()) {
      setRecommendedAgeGroup(patch.recommendedAgeGroup);
      manuallyEditedFieldsRef.current.add('recommendedAgeGroup');
      nextProv.recommendedAgeGroup = researchEntry;
      appliedLabels.push('Age Group');
    }
    if (patch.directions !== undefined && patch.directions.trim()) {
      setDirections(patch.directions);
      manuallyEditedFieldsRef.current.add('directions');
      nextProv.directions = researchEntry;
      appliedLabels.push('Directions');
    }
    if (patch.warnings !== undefined && patch.warnings.trim()) {
      setWarnings(patch.warnings);
      manuallyEditedFieldsRef.current.add('warnings');
      nextProv.warnings = researchEntry;
      appliedLabels.push('Warnings');
    }
    if (patch.storageInstructions !== undefined && patch.storageInstructions.trim()) {
      setStorageInstructions(patch.storageInstructions);
      manuallyEditedFieldsRef.current.add('storageInstructions');
      nextProv.storageInstructions = researchEntry;
      appliedLabels.push('Storage Instructions');
    }
    if (patch.prescriptionRequired !== undefined) {
      setPrescriptionRequired(patch.prescriptionRequired);
      manuallyEditedFieldsRef.current.add('prescriptionRequired');
      nextProv.prescriptionRequired = researchEntry;
      appliedLabels.push('Prescription Status');
    }
    if (appliedLabels.length > 0) {
      setFieldProvenance((prev) => ({ ...prev, ...nextProv }));
      markDirty();
      setScanFeedback({
        type: 'success',
        message: `Applied reviewed medicine reference fields (${appliedLabels.join(', ')}). Save the form when ready.`,
      });
    }
  };

  const handleReturnToOcrReview = () => {
    const sessionId = activeOcrSessionId ?? ocrReviewSessionId;
    if (!sessionId) return;
    const preservedInvoiceId = invoicePrefillSessionId ?? activeInvoicePrefillIdRef.current ?? undefined;
    navigation.navigate('OcrReview', {
      sessionId,
      ...(returnDealParams ? { returnDealParams: true } : {}),
      ...(preservedInvoiceId ? { invoicePrefillSessionId: preservedInvoiceId } : {}),
    });
  };

  // Dynamic Composition Summary Preview
  const compositionSummary = useMemo(() => {
    const valid = saltRows.filter((r) => r.name.trim() && r.amount.trim());
    if (valid.length === 0) return null;
    return valid
      .map((r) => `${r.name.trim()} (${r.amount} ${r.unit})`)
      .join(' + ');
  }, [saltRows]);

  // Client Validation
  const validateForm = (): boolean => {
    const errors: Record<string, string> = {};

    const nameStr = String(name || '').trim();
    if (!nameStr) {
      errors.name = 'Medicine Name is required';
    } else if (nameStr.length > 255) {
      errors.name = 'Name must be 255 characters or less';
    }

    if (!form) {
      errors.form = 'Dosage form is required';
    }

    const mfgStr = String(manufacturerName || '').trim();
    if (!mfgStr) {
      errors.manufacturer = 'Manufacturer is required';
      errors.manufacturerId = 'Manufacturer is required';
    } else if (mfgStr.length > 255) {
      errors.manufacturer = 'Manufacturer name must be 255 characters or less';
    }

    const stripBased = isStripBasedForm(form);
    if (stripBased) {
      const parsedStrips = parsePositiveInteger(stripsPerPack);
      const parsedUnits = parsePositiveInteger(unitsPerStrip);
      if (!parsedStrips || parsedStrips > 10000) {
        errors.stripsPerPack = 'Strips per pack must be a positive whole number (1–10000)';
      }
      if (!parsedUnits || parsedUnits > 10000) {
        errors.unitsPerStrip =
          form === 'CAPSULE'
            ? 'Capsules per strip must be a positive whole number (1–10000)'
            : 'Tablets per strip must be a positive whole number (1–10000)';
      }
    } else {
      const qtyStr = String(packQuantity || '').trim();
      const qtyResult = parseStrictDecimal(qtyStr, { allowZero: false, max: 99999999.99, maxDecimals: 2 });
      if (!qtyResult.valid) {
        errors.packQuantity = 'Pack quantity must be a positive number (max 2 decimals)';
      }
    }

    if (!packUnit) {
      errors.packUnit = 'Pack unit is required';
    }

    // Validate Salt Rows
    if (saltRows.length === 0) {
      errors.salts = 'At least one active salt with strength is required';
    } else {
      let hasAtLeastOneComplete = false;
      for (let i = 0; i < saltRows.length; i++) {
        const row = saltRows[i];
        const hasName = Boolean(String(row.name || '').trim());
        const amtStr = String(row.amount || '').trim();
        const amtResult = parseStrictDecimal(amtStr, { min: 0.001, max: 9999999.999, maxDecimals: 3 });
        const hasValidAmt = amtResult.valid;

        if (!hasName) {
          errors[`salt-${i}`] = 'Salt name is required';
        }
        if (!hasValidAmt) {
          errors[`salt-amount-${i}`] = 'Enter a valid strength amount';
        }

        if (hasName && hasValidAmt) {
          hasAtLeastOneComplete = true;
        }
      }

      if (!hasAtLeastOneComplete && !errors.salts) {
        errors.salts = 'At least one active salt with strength is required';
      }

      // Check for duplicate salts by entered name
      const enteredSaltNames = saltRows
        .map((r) => r.name.trim().replace(/\s+/g, ' ').toLowerCase())
        .filter(Boolean);
      if (new Set(enteredSaltNames).size !== enteredSaltNames.length) {
        errors.salts = 'Duplicate salts entered. Each salt in the composition must be unique.';
      }
    }

    // Validate Commercial Details
    const shouldValidateCommercial =
      mode === 'create' || commercialDetailsLoadedRef.current || commercialDetailsDirtyRef.current;

    if (shouldValidateCommercial) {
      const mrpStr = String(mrp || '').trim();
      const mrpResult = parseStrictDecimal(mrpStr, { min: 0, max: 9999999999.99, maxDecimals: 2 });
      if (!mrpResult.valid) {
        errors.mrp = mrpStr
          ? `MRP must be 0 or greater with at most 2 decimal places`
          : 'MRP is required and must be 0 or greater';
      }

      const prStr = String(purchaseRate || '').trim();
      if (prStr) {
        const prResult = parseStrictDecimal(prStr, { min: 0, max: 9999999999.99, maxDecimals: 2 });
        if (!prResult.valid) {
          errors.purchaseRate = 'Purchase rate must be 0 or greater (max 2 decimals)';
        }
      }

      const discStr = String(discountPercent || '').trim();
      if (discStr) {
        const discResult = parseStrictDecimal(discStr, { min: 0, max: 100, maxDecimals: 2 });
        if (!discResult.valid) {
          errors.discountPercent = 'Discount must be between 0% and 100% (max 2 decimals)';
        }
      }

      const gstStr = String(gstPercent || '').trim();
      if (gstStr) {
        const gstResult = parseStrictDecimal(gstStr, { min: 0, max: 100, maxDecimals: 2 });
        if (!gstResult.valid) {
          errors.gstPercent = 'GST must be between 0% and 100% (max 2 decimals)';
        }
      }
    }

    // Validate First Batch in Create Mode
    if (mode === 'create') {
      const batchStr = String(batchNumber || '').trim();
      const expStr = String(expiryDate || '').trim();
      const mfgStrDate = String(manufacturingDate || '').trim();
      const isOcrOriginated = Boolean(
        activeOcrSessionId || ocrReviewSessionId || isOcrOriginatedDraft || isOcrOriginatedRef.current,
      );
      const hasAnyBatchInput = Boolean(batchStr || expStr || mfgStrDate);

      // Phase G safety guard: never allow unreadable/missing OCR fields to silently fall back
      // to fabricated default placeholders ('BATCH-2026-001' / '2028-12-31').
      if (isOcrOriginated && !batchStr) {
        errors.batchNumber =
          'Batch number is required for scanned medicines; enter it manually before saving';
      }
      if (isOcrOriginated && !expStr) {
        errors.expiryDate =
          'Expiry date is required for scanned medicines; unreadable dates cannot use a default placeholder';
      }

      // If user starts entering batch details manually, require both batchNumber and expiryDate
      if (!isOcrOriginated && hasAnyBatchInput) {
        if (!batchStr) {
          errors.batchNumber = 'Batch number is required when entering batch dates';
        }
        if (!expStr) {
          errors.expiryDate = 'Expiry date is required when entering batch details';
        }
      }

      if (expStr && !isValidIsoCalendarDate(expStr)) {
        errors.expiryDate = 'Expiry date must be a valid YYYY-MM-DD calendar date';
      }
      if (mfgStrDate && !isValidIsoCalendarDate(mfgStrDate)) {
        errors.manufacturingDate = 'Manufacturing date must be a valid YYYY-MM-DD calendar date';
      }
      if (expStr && mfgStrDate && isValidIsoCalendarDate(expStr) && isValidIsoCalendarDate(mfgStrDate) && expStr <= mfgStrDate) {
        errors.expiryDate = 'Expiry date must be after manufacturing date';
      }
    }

    setFieldErrors(errors);
    return Object.keys(errors).length === 0;
  };

  // Submission Handler
  const handleSubmit = async () => {
    if (isSubmittingRef.current) return;

    setGeneralError(null);
    setSuccessMessage(null);

    if (!validateForm()) {
      setGeneralError('Please resolve the highlighted validation errors above.');
      formScrollRef.current?.scrollTo({ y: 0, animated: true });
      return;
    }

    isSubmittingRef.current = true;
    setIsSubmitting(true);

    let newlyUploadedKey: string | undefined;
    let newlyUploadedPublicUrl: string | undefined;

    try {
      let finalImageUrl: string | null = existingImageUrl;

      if (selectedImage) {
        try {
          const uploadRes = await uploadMedicinePackagingImage(selectedImage);
          finalImageUrl = uploadRes.publicUrl;
          newlyUploadedKey = uploadRes.objectKey;
          newlyUploadedPublicUrl = uploadRes.publicUrl;
        } catch (uploadErr) {
          const uploadErrMsg =
            uploadErr instanceof Error ? uploadErr.message : 'Image upload failed';
          setGeneralError(`Image Upload Failed: ${uploadErrMsg}. Please try again.`);
          setIsSubmitting(false);
          return;
        }
      } else if (!existingImageUrl) {
        finalImageUrl = null;
      }

      const hasExplicitFirstBatch =
        mode === 'create' && Boolean(batchNumber.trim() && expiryDate.trim());

      const createCommercialPayload = {
        mrp: Number(mrp.trim()),
        purchaseRate: purchaseRate.trim() ? Number(purchaseRate.trim()) : 0,
        discountPercent: discountPercent.trim() ? Number(discountPercent.trim()) : 0,
        gstPercent: gstPercent.trim() ? Number(gstPercent.trim()) : 0,
        scheme: buildSchemePayloadForSave(scheme, loadedSchemeObjectRef.current),
        privateNotes: privateNotes.trim() || null,
      };

      const firstBatchObj = hasExplicitFirstBatch
        ? {
            batchNumber: batchNumber.trim(),
            manufacturingDate: manufacturingDate.trim() || null,
            expiryDate: expiryDate.trim(),
            commercialDetails: createCommercialPayload,
          }
        : undefined;

      const shouldIncludeCommercialInEdit =
        mode === 'edit' &&
        !commercialLoadError &&
        (commercialDetailsLoadedRef.current || commercialDetailsDirtyRef.current);

      const editCommercialPayload = shouldIncludeCommercialInEdit
        ? {
            ...(mrp.trim() ? { mrp: Number(mrp.trim()) } : {}),
            ...(purchaseRate.trim()
              ? { purchaseRate: Number(purchaseRate.trim()) }
              : commercialDetailsLoadedRef.current
                ? { purchaseRate: 0 }
                : {}),
            ...(discountPercent.trim()
              ? { discountPercent: Number(discountPercent.trim()) }
              : commercialDetailsLoadedRef.current
                ? { discountPercent: 0 }
                : {}),
            ...(gstPercent.trim()
              ? { gstPercent: Number(gstPercent.trim()) }
              : commercialDetailsLoadedRef.current
                ? { gstPercent: 0 }
                : {}),
            ...(commercialDetailsLoadedRef.current || scheme.trim()
              ? { scheme: buildSchemePayloadForSave(scheme, loadedSchemeObjectRef.current) }
              : {}),
            ...(commercialDetailsLoadedRef.current || privateNotes.trim()
              ? { privateNotes: privateNotes.trim() || null }
              : {}),
          }
        : undefined;

      const stripBased = isStripBasedForm(form);
      const parsedStrips = stripBased ? parsePositiveInteger(stripsPerPack) : null;
      const parsedUnits = stripBased ? parsePositiveInteger(unitsPerStrip) : null;
      const derivedTotal = stripBased ? calculateTotalUnits(parsedStrips, parsedUnits) : null;

      const payload = {
        name: name.trim(),
        form: form!,
        packQuantity:
          stripBased && derivedTotal !== null ? derivedTotal : Number(packQuantity.trim()),
        packUnit: packUnit!,
        stripsPerPack: stripBased ? parsedStrips : null,
        unitsPerStrip: stripBased ? parsedUnits : null,
        shortDescription: shortDescription.trim() || null,
        imageUrl: finalImageUrl,
        uses: uses.trim() || null,
        recommendedAgeGroup: recommendedAgeGroup.trim() || null,
        directions: directions.trim() || null,
        warnings: warnings.trim() || null,
        storageInstructions: storageInstructions.trim() || null,
        barcode: barcode.trim() || null,
        prescriptionRequired,
        manufacturerId: manufacturerId || undefined,
        manufacturerName: manufacturerName.trim(),
        mrId: mrId || null,
        salts: saltRows.map((s) => ({
          saltId: s.saltId || undefined,
          name: s.name.trim(),
          amount: Number(s.amount.trim()),
          unit: s.unit,
        })),
        ...(firstBatchObj ? { firstBatch: firstBatchObj } : {}),
        ...(mode === 'create'
          ? { commercialDetails: createCommercialPayload }
          : editCommercialPayload && Object.keys(editCommercialPayload).length > 0
            ? {
                ...(activeCommercialBatchId
                  ? { commercialDetailsBatchId: activeCommercialBatchId }
                  : {}),
                commercialDetails: editCommercialPayload,
              }
            : {}),
      };

      let resultMedicine: PublicMedicine;

      if (mode === 'create') {
        const response = await apiClient.post<{ medicine: PublicMedicine }>('/medicines', payload);
        resultMedicine = response.medicine;
        const originatingSessionId = invoicePrefillSessionId ?? activeInvoicePrefillIdRef.current;
        if (originatingSessionId) {
          recordInvoicePrefillMedicineCreated({
            sessionId: originatingSessionId,
            medicineId: resultMedicine.id,
            medicineName: resultMedicine.name,
            batchNumber: batchNumber.trim() || 'BATCH-001',
          });
        }
        setSuccessMessage(`"${resultMedicine.name}" created successfully!`);
        await storage.clearMedicineDraft();
        if (activeOcrSessionIdRef.current) {
          deleteOcrReviewSession(activeOcrSessionIdRef.current);
          activeOcrSessionIdRef.current = null;
          setActiveOcrSessionId(null);
        }
        isDraftRestoredRef.current = false;
        setIsDraftRestored(false);
        isOcrOriginatedRef.current = false;
        setIsOcrOriginatedDraft(false);
      } else {
        const response = await apiClient.patch<{ medicine: PublicMedicine }>(
          `/medicines/${medicineId}`,
          payload,
        );
        resultMedicine = response.medicine;
        setSuccessMessage(`"${resultMedicine.name}" updated successfully!`);
      }

      isDirtyRef.current = false;
      setIsDirty(false);
      commercialDetailsDirtyRef.current = false;

      if (onSuccess) {
        onSuccess(resultMedicine);
      }

      navTimeoutRef.current = setTimeout(() => {
        if (onCancel) {
          onCancel();
        } else {
          navigation.goBack();
        }
      }, 500);
    } catch (err: unknown) {
      if (newlyUploadedKey || newlyUploadedPublicUrl) {
        await cleanupMedicinePackagingImage({
          objectKey: newlyUploadedKey,
          publicUrl: newlyUploadedPublicUrl,
        });
      }

      const apiCode = (err as { code?: string })?.code;
      const apiMsg = (err as { message?: string })?.message;

      if (err instanceof ApiError || apiCode) {
        if (apiCode === 'DUPLICATE_BARCODE') {
          setFieldErrors((prev) => ({
            ...prev,
            barcode: 'A medicine with this barcode already exists.',
          }));
          setGeneralError('Barcode already in use. Please provide a unique barcode.');
        } else if (apiCode === 'VALIDATION_ERROR') {
          setGeneralError(apiMsg || 'Validation error from server. Please review your entries.');
        } else {
          setGeneralError(apiMsg || `Failed to ${mode} medicine. Please try again.`);
        }
      } else {
        const msg = err instanceof Error ? err.message : 'An unexpected error occurred.';
        setGeneralError(msg);
      }
    } finally {
      isSubmittingRef.current = false;
      if (isMountedRef.current) {
        setIsSubmitting(false);
      }
    }
  };

  const handleDeleteMedicine = async () => {
    if (!medicineId || isDeleting) return;

    setIsDeleting(true);
    setGeneralError(null);

    try {
      await apiClient.delete(`/medicines/${medicineId}`);

      setShowDeleteDialog(false);
      setIsDirty(false);

      if (onDeleteSuccess) {
        onDeleteSuccess();
      } else {
        navigation.navigate('Medicines');
      }
    } catch (err: unknown) {
      setShowDeleteDialog(false);
      const apiCode = (err as { code?: string })?.code;
      const apiMsg = (err as { message?: string })?.message;

      if (err instanceof ApiError || apiCode) {
        if (apiCode === 'MEDICINE_NOT_FOUND' || (err as ApiError).statusCode === 404) {
          setGeneralError('Medicine was not found or has already been deleted.');
          navTimeoutRef.current = setTimeout(() => {
            if (isMountedRef.current) {
              navigation.navigate('Medicines');
            }
          }, 1200);
        } else if (apiCode === 'FORBIDDEN' || (err as ApiError).statusCode === 403) {
          setGeneralError('You do not have permission to delete this medicine.');
        } else {
          setGeneralError(apiMsg || 'Failed to delete medicine. Please try again.');
        }
      } else {
        const msg = err instanceof Error ? err.message : 'An unexpected error occurred while deleting.';
        setGeneralError(msg);
      }
    } finally {
      if (isMountedRef.current) {
        setIsDeleting(false);
      }
    }
  };

  const handleBackPress = () => {
    if (isDirty && !isSubmitting && !successMessage) {
      setShowDiscardDialog(true);
    } else if (onCancel) {
      onCancel();
    } else {
      navigation.goBack();
    }
  };

  const researchIdentityPayload = useMemo(
    () => ({
      brandName: name.trim() || null,
      manufacturerName: manufacturerName.trim() || null,
      dosageForm: form,
      routeOfAdministration: ocrRouteOfAdministration,
      concentrationBasis: ocrConcentrationBasis,
      packSizeText:
        packQuantity.trim() && packUnit ? `${packQuantity.trim()} ${packUnit}` : null,
      salts: saltRows
        .filter((r) => r.name.trim().length > 0)
        .map((r) => ({
          ...(r.saltId ? { saltId: r.saltId } : {}),
          name: r.name.trim(),
          amount:
            r.amount.trim() &&
            Number.isFinite(Number(r.amount.trim())) &&
            Number(r.amount.trim()) > 0
              ? Number(r.amount.trim())
              : null,
          unit: r.unit,
          ...(r.perAmount ? { perAmount: r.perAmount } : {}),
          ...(r.perUnit ? { perUnit: r.perUnit } : {}),
        })),
    }),
    [
      name,
      manufacturerName,
      form,
      ocrRouteOfAdministration,
      ocrConcentrationBasis,
      packQuantity,
      packUnit,
      saltRows,
    ],
  );

  if (isLoadingInitial || isAuthLoading) {
    return (
      <AppScreen
        headerProps={{
          title: mode === 'create' ? 'Add Medicine' : 'Edit Medicine',
          showBack: true,
          onBack: handleBackPress,
        }}
      >
        <LoadingIndicator message={isLoadingInitial ? 'Loading medicine details...' : 'Checking access permissions...'} />
      </AppScreen>
    );
  }

  if (initialFetchError) {
    return (
      <AppScreen
        headerProps={{
          title: mode === 'create' ? 'Add Medicine' : 'Edit Medicine',
          showBack: true,
          onBack: handleBackPress,
        }}
      >
        <ErrorState
          title="Failed to Load Medicine"
          message={initialFetchError}
          onRetry={loadData}
        />
      </AppScreen>
    );
  }

  if (!isAdmin) {
    return (
      <AppScreen
        headerProps={{
          title: mode === 'create' ? 'Add Medicine' : 'Edit Medicine',
          showBack: true,
          onBack: handleBackPress,
        }}
      >
        <ErrorState
          title="Access Restricted"
          message={
            mode === 'create'
              ? 'Adding new medicines is restricted to ADMIN accounts only.'
              : 'Editing medicines is restricted to ADMIN accounts only.'
          }
        />
      </AppScreen>
    );
  }

  const currentPreviewUri = selectedImage?.uri || existingImageUrl;

  return (
    <AppScreen
      scrollRef={formScrollRef}
      headerProps={{
        title: mode === 'create' ? 'Add Medicine' : 'Edit Medicine',
        subtitle: mode === 'create' ? 'New Catalogue Product' : 'Update Catalogue Product',
        showBack: true,
        onBack: handleBackPress,
      }}
      scrollable={true}
      contentContainerStyle={styles.scrollContent}
    >
      {/* Draft Restored Banner (Create Mode) */}
      {isDraftRestored ? (
        <View style={styles.draftBanner} testID="draft-restored-banner">
          <View style={styles.draftBannerLeft}>
            <Icon name="document-text" size={18} color={colors.primary} />
            <Text style={styles.draftBannerText}>Draft restored from previous session</Text>
          </View>
          <TouchableOpacity
            onPress={handleConfirmDiscardDraft}
            style={styles.discardDraftButton}
            testID="discard-draft-button"
            accessibilityRole="button"
            accessibilityLabel="Discard Draft"
          >
            <Text style={styles.discardDraftButtonText}>Discard Draft</Text>
          </TouchableOpacity>
        </View>
      ) : null}

      {/* Error / Success Feedback Banner */}
      {generalError ? (
        <View style={styles.errorBanner} testID="form-error-banner">
          <Icon name="warning" size={20} color={colors.error} />
          <Text style={styles.errorBannerText}>{generalError}</Text>
        </View>
      ) : null}

      {successMessage ? (
        <View style={styles.successBanner} testID="form-success-banner">
          <Icon name="check" size={20} color="#15803D" />
          <Text style={styles.successBannerText}>{successMessage}</Text>
        </View>
      ) : null}

      {/* Feature 3: Scan Medicine / Fill Using Photo Card (Create Mode Only) */}
      {mode === 'create' ? (
        <Card style={styles.scanHeroCard} testID="scan-medicine-hero-card">
          <View style={styles.scanHeroContent}>
            <View style={styles.scanHeroIconContainer}>
              <Icon name="camera" size={24} color="#059669" />
            </View>
            <View style={styles.scanHeroTextCol}>
              <Text style={styles.scanHeroTitle}>Scan Medicine / Fill Using Photo</Text>
              <Text style={styles.scanHeroSubtitle}>
                Photograph packaging (front, back, side) to autofill name, manufacturer, salts, MRP, batch & dates.
              </Text>
            </View>
          </View>
          <TouchableOpacity
            style={styles.scanHeroButton}
            onPress={handleOpenScanner}
            testID="btn-scan-medicine"
            accessibilityRole="button"
            accessibilityLabel="Scan Medicine / Fill Using Photo"
          >
            <Icon name="camera" size={18} color="#FFFFFF" />
            <Text style={styles.scanHeroButtonText}>Scan Medicine / Fill Using Photo</Text>
          </TouchableOpacity>
        </Card>
      ) : null}

      {/* Scan Feedback Banner (Success / Warnings) */}
      {scanFeedback ? (
        <View
          style={
            scanFeedback.type === 'warning'
              ? styles.scanWarningBanner
              : styles.scanSuccessBanner
          }
          testID="scan-feedback-banner"
        >
          <Icon
            name={scanFeedback.type === 'warning' ? 'warning' : 'checkmark-circle'}
            size={20}
            color={scanFeedback.type === 'warning' ? '#D97706' : '#059669'}
          />
          <View style={styles.scanFeedbackTextCol}>
            <Text
              style={
                scanFeedback.type === 'warning'
                  ? styles.scanWarningBannerText
                  : styles.scanSuccessBannerText
              }
            >
              {scanFeedback.message}
            </Text>
            {scanFeedback.conflicts && scanFeedback.conflicts.length > 0 ? (
              <View style={styles.conflictsList}>
                {scanFeedback.conflicts.map((conflict, cIdx) => (
                  <Text key={cIdx} style={styles.conflictItemText}>
                    • {conflict}
                  </Text>
                ))}
              </View>
            ) : null}
            {activeOcrSessionId ? (
              <TouchableOpacity
                onPress={handleReturnToOcrReview}
                style={styles.returnToReviewBtn}
                testID="btn-return-to-ocr-review"
              >
                <Icon name="edit" size={13} color={colors.primaryDark} />
                <Text style={styles.returnToReviewBtnText}>Return to OCR Review</Text>
              </TouchableOpacity>
            ) : null}
          </View>
          <TouchableOpacity
            onPress={() => setScanFeedback(null)}
            style={styles.dismissScanFeedbackBtn}
            testID="btn-dismiss-scan-feedback"
          >
            <Icon name="close" size={16} color="#6B7280" />
          </TouchableOpacity>
        </View>
      ) : null}

        {/* 1. Basic Information */}
        <SectionHeader title="1. Basic Information" />
        <Card style={[styles.card, { zIndex: openDropdown === 'form' ? 100 : 10 }]}>
          <FormField
            label="Medicine Name"
            required
            error={fieldErrors.name}
            helperText={getProvenanceHint('name')}
          >
            <TextInput
              placeholder="e.g. Paracetamol 500mg Tablet"
              value={name}
              onChangeText={(val) => {
                recordManualEdit('name');
                setName(val);
                if (fieldErrors.name) setFieldErrors((p) => ({ ...p, name: '' }));
              }}
              testID="input-medicine-name"
              editable={!isSubmitting}
            />
          </FormField>

          <View style={[styles.fieldWrapper, { zIndex: openDropdown === 'form' ? 100 : 5 }]}>
            <DropdownSelect
              label="Dosage Form *"
              placeholder="Select Medicine Form"
              options={MEDICINE_FORM_OPTIONS}
              selectedValue={form}
              onSelect={(val) => {
                recordManualEdit('form');
                setForm(val);
                if (val === 'TABLET') {
                  if (!packUnit) setPackUnit('TABLET');
                  if (!stripsPerPack.trim()) setStripsPerPack('1');
                  if (!unitsPerStrip.trim()) {
                    const parsedInt = parsePositiveInteger(packQuantity);
                    setUnitsPerStrip(parsedInt ? String(parsedInt) : '10');
                  }
                } else if (val === 'CAPSULE') {
                  if (!packUnit) setPackUnit('CAPSULE');
                  if (!stripsPerPack.trim()) setStripsPerPack('1');
                  if (!unitsPerStrip.trim()) {
                    const parsedInt = parsePositiveInteger(packQuantity);
                    setUnitsPerStrip(parsedInt ? String(parsedInt) : '10');
                  }
                }
                setOpenDropdown(null);
                if (fieldErrors.form) setFieldErrors((p) => ({ ...p, form: '' }));
              }}
              isOpen={openDropdown === 'form'}
              onToggle={() => toggleDropdown('form')}
              testID="select-medicine-form"
              disabled={isSubmitting}
            />
            {fieldErrors.form ? (
              <Text style={styles.inlineErrorText}>{fieldErrors.form}</Text>
            ) : null}
          </View>

          {/* Medicine Packaging Image Picker (Interactive Gallery Picker) */}
          <View style={styles.imageSection}>
            <Text style={styles.subFieldLabel}>Medicine Packaging Image</Text>
            {currentPreviewUri ? (
              <View style={styles.selectedImageContainer} testID="image-preview-container">
                <Pressable
                  style={({ pressed }) => [
                    styles.selectedImageWrapper,
                    pressed && styles.selectedImageWrapperPressed,
                  ]}
                  onPress={handlePickImage}
                  accessibilityRole="button"
                  accessibilityLabel="Tap to change image"
                  testID="image-picker-box"
                  disabled={isSubmitting}
                >
                  <Image
                    source={{ uri: currentPreviewUri }}
                    style={styles.previewImage}
                    resizeMode="contain"
                    accessibilityLabel="Selected medicine packaging preview"
                    testID="image-preview"
                  />
                  <View style={styles.changeImageBanner}>
                    <Icon name="camera" size={14} color="#FFFFFF" />
                    <Text style={styles.changeImageText}>Tap to change image</Text>
                  </View>
                </Pressable>

                <TouchableOpacity
                  style={styles.removeImageButton}
                  onPress={handleRemoveImage}
                  accessibilityRole="button"
                  accessibilityLabel="Remove image"
                  testID="remove-image-button"
                  disabled={isSubmitting}
                >
                  <Icon name="delete" size={14} color="#EF4444" />
                  <Text style={styles.removeImageText}>Remove</Text>
                </TouchableOpacity>
              </View>
            ) : (
              <Pressable
                style={({ pressed }) => [
                  styles.imagePickerBox,
                  pressed && styles.imagePickerBoxPressed,
                  fieldErrors.image && styles.imagePickerBoxError,
                ]}
                onPress={handlePickImage}
                accessibilityRole="button"
                accessibilityLabel="Tap to select image from gallery"
                testID="image-picker-box"
                disabled={isSubmitting}
              >
                <View style={styles.pickerEmptyContent}>
                  <View style={styles.cameraIconCircle}>
                    <Icon name="camera" size={28} color={colors.primary} />
                  </View>
                  <Text style={styles.pickerPromptText}>Tap to select image</Text>
                  <Text style={styles.pickerSubPromptText}>from gallery</Text>
                  <Text style={styles.pickerFormatHint}>JPG, PNG or WEBP (Optional)</Text>
                </View>
              </Pressable>
            )}
            {fieldErrors.image ? (
              <Text style={styles.inlineErrorText}>{fieldErrors.image}</Text>
            ) : null}
          </View>

          <FormField
            label="Short Description / Category"
            helperText={getProvenanceHint(
              'shortDescription',
              'e.g. Analgesic / Antipyretic, Broad-spectrum antibiotic',
            )}
          >
            <TextInput
              placeholder="e.g. Analgesic / Antipyretic"
              value={shortDescription}
              onChangeText={(val) => {
                recordManualEdit('shortDescription');
                setShortDescription(val);
              }}
              testID="input-short-description"
              editable={!isSubmitting}
            />
          </FormField>

          <FormField label="Barcode" error={fieldErrors.barcode} helperText="Scan or enter unique product barcode / GTIN">
            <TextInput
              placeholder="e.g. 8901234567890"
              value={barcode}
              onChangeText={(val) => {
                recordManualEdit('barcode');
                setBarcode(val);
                if (fieldErrors.barcode) setFieldErrors((p) => ({ ...p, barcode: '' }));
              }}
              testID="input-barcode"
              editable={!isSubmitting}
              autoCapitalize="none"
            />
          </FormField>
        </Card>

        {/* 2. Composition (Salts & Strength) */}
        <View style={styles.sectionHeaderRow}>
          <SectionHeader title="2. Composition (Salts & Strength)" />
          <Text style={styles.saltCountBadge}>
            {saltRows.length} {saltRows.length === 1 ? 'Salt' : 'Salts'}
          </Text>
        </View>
        <Card style={[styles.card, { zIndex: openDropdown?.startsWith('salt') ? 100 : 9 }]}>
          <Text style={styles.cardHelpText}>
            Define active pharmaceutical ingredients (APIs) and their respective strength.
          </Text>

          {/* Dynamic Composition Summary */}
          {compositionSummary ? (
            <View style={styles.compositionSummaryBox} testID="composition-summary-preview">
              <Text style={styles.compositionSummaryLabel}>Combined Formula:</Text>
              <Text style={styles.compositionSummaryText}>{compositionSummary}</Text>
            </View>
          ) : null}

          {fieldErrors.salts ? (
            <Text style={[styles.inlineErrorText, { marginBottom: spacing.md }]}>
              {fieldErrors.salts}
            </Text>
          ) : null}

          {saltRows.map((row, index) => {
            const isRowDropdownOpen =
              openDropdown === `salt-${index}` || openDropdown === `unit-${index}`;
            return (
              <View
                key={row.id}
                style={[
                  styles.saltRowCard,
                  { zIndex: isRowDropdownOpen ? 100 : Math.max(1, 20 - index) },
                ]}
                testID={`salt-row-${index}`}
              >
                <View style={styles.saltRowHeader}>
                  <View style={styles.saltNumberBadge}>
                    <Text style={styles.saltNumberText}>Salt #{index + 1}</Text>
                  </View>
                  {saltRows.length > 1 ? (
                    <TouchableOpacity
                      onPress={() => handleRemoveSaltRow(index)}
                      style={styles.removeSaltButton}
                      hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                      accessibilityRole="button"
                      accessibilityLabel={`Remove Salt ${index + 1}`}
                      testID={`remove-salt-${index}`}
                      disabled={isSubmitting}
                    >
                      <Icon name="delete" size={16} color={colors.error} />
                      <Text style={styles.removeSaltText}>Remove</Text>
                    </TouchableOpacity>
                  ) : null}
                </View>

                {/* Salt Autocomplete Text Input */}
                <View style={[styles.fieldWrapper, { zIndex: openDropdown === `salt-${index}` ? 100 : 5 }]}>
                  <AutocompleteInput
                    label="Salt Name *"
                    placeholder="e.g. Paracetamol"
                    value={row.name}
                    onChangeText={(val) => handleUpdateSaltName(index, val)}
                    recommendations={(saltRecommendations[row.id] || salts).map((s) => ({
                      id: s.id,
                      name: s.name,
                      subtitle: s.description || undefined,
                    }))}
                    onSelectRecommendation={(item) => {
                      handleSelectSaltRecommendation(index, item);
                      setOpenDropdown(null);
                    }}
                    isOpen={openDropdown === `salt-${index}`}
                    onOpenChange={(isOpen) => {
                      if (isOpen) {
                        setOpenDropdown(`salt-${index}`);
                        searchSaltsForRow(row.id, row.name);
                      } else if (openDropdown === `salt-${index}`) {
                        setOpenDropdown(null);
                      }
                    }}
                    onClose={() => {
                      if (openDropdown === `salt-${index}`) setOpenDropdown(null);
                    }}
                    isLoading={Boolean(isLoadingSalts[row.id]) && openDropdown === `salt-${index}`}
                    error={fieldErrors[`salt-${index}`]}
                    testID={`select-salt-${index}`}
                    disabled={isSubmitting}
                    maxHeight={180}
                    nextInputRef={{
                      get current() {
                        return saltAmountRefs.current[row.id] || null;
                      },
                    }}
                  />
                </View>

                {/* Strength & Unit in Row */}
                <View style={styles.saltStrengthRow}>
                  <View style={styles.saltAmountCol}>
                    <FormField label="Strength Amount *" error={fieldErrors[`salt-amount-${index}`]}>
                      <TextInput
                        ref={(el) => {
                          saltAmountRefs.current[row.id] = el;
                        }}
                        placeholder="e.g. 500"
                        value={row.amount}
                        onChangeText={(val) => handleUpdateSaltAmount(index, val)}
                        keyboardType="decimal-pad"
                        testID={`input-salt-amount-${index}`}
                        editable={!isSubmitting}
                      />
                    </FormField>
                  </View>

                  <View style={[styles.saltUnitCol, { zIndex: openDropdown === `unit-${index}` ? 100 : 4 }]}>
                    <DropdownSelect
                      label="Unit *"
                      placeholder="Unit"
                      options={SALT_UNIT_OPTIONS}
                      selectedValue={row.unit}
                      onSelect={(val) => {
                        handleUpdateSaltUnit(index, (val as CompositionSaltUnit) || 'MG');
                        setOpenDropdown(null);
                      }}
                      isOpen={openDropdown === `unit-${index}`}
                      onToggle={() => toggleDropdown(`unit-${index}`)}
                      testID={`select-salt-unit-${index}`}
                      disabled={isSubmitting}
                      maxHeight={160}
                    />
                  </View>
                </View>
              </View>
            );
          })}

          {/* Add Another Salt Action */}
          <TouchableOpacity
            style={styles.addSaltButton}
            onPress={handleAddSaltRow}
            accessibilityRole="button"
            accessibilityLabel="Add another active salt"
            testID="add-salt-button"
            disabled={isSubmitting}
          >
            <Icon name="add" size={16} color={colors.primary} />
            <Text style={styles.addSaltButtonText}>Add Another Salt</Text>
          </TouchableOpacity>
        </Card>

        {/* 3. Packaging Information */}
        <SectionHeader title="3. Packaging Information" />
        <Card style={[styles.card, { zIndex: openDropdown === 'packUnit' ? 100 : 8 }]}>
          {isStripBasedForm(form) ? (
            <>
              <View style={styles.rowTwoCols}>
                <View style={styles.colHalf}>
                  <FormField
                    label="Strips per Pack *"
                    error={fieldErrors.stripsPerPack}
                    helperText={getProvenanceHint('stripsPerPack', 'e.g. 1, 10')}
                  >
                    <TextInput
                      placeholder="e.g. 10"
                      value={stripsPerPack}
                      onChangeText={(val) => {
                        recordManualEdit('stripsPerPack');
                        setStripsPerPack(val);
                        if (fieldErrors.stripsPerPack) {
                          setFieldErrors((p) => ({ ...p, stripsPerPack: '' }));
                        }
                      }}
                      keyboardType="number-pad"
                      testID="input-strips-per-pack"
                      editable={!isSubmitting}
                    />
                  </FormField>
                </View>

                <View style={styles.colHalf}>
                  <FormField
                    label={form === 'CAPSULE' ? 'Capsules per Strip *' : 'Tablets per Strip *'}
                    error={fieldErrors.unitsPerStrip}
                    helperText={getProvenanceHint('unitsPerStrip', 'e.g. 10, 15')}
                  >
                    <TextInput
                      placeholder="e.g. 10"
                      value={unitsPerStrip}
                      onChangeText={(val) => {
                        recordManualEdit('unitsPerStrip');
                        setUnitsPerStrip(val);
                        if (fieldErrors.unitsPerStrip) {
                          setFieldErrors((p) => ({ ...p, unitsPerStrip: '' }));
                        }
                      }}
                      keyboardType="number-pad"
                      testID="input-units-per-strip"
                      editable={!isSubmitting}
                    />
                  </FormField>
                </View>
              </View>

              {(() => {
                const parsedStrips = parsePositiveInteger(stripsPerPack);
                const parsedUnits = parsePositiveInteger(unitsPerStrip);
                const notation = formatPackagingNotation(parsedStrips, parsedUnits);
                const total = calculateTotalUnits(parsedStrips, parsedUnits);
                if (!notation || total === null) return null;
                const unitLabel = getStripUnitPluralLabel(form, packUnit, total);
                return (
                  <View style={styles.stripPackagingSummary} testID="strip-packaging-summary">
                    <View style={styles.stripPackagingNotationBadge}>
                      <Text style={styles.stripPackagingNotationText} testID="strip-packaging-notation">
                        {notation}
                      </Text>
                    </View>
                    <Text style={styles.stripPackagingTotalText} testID="strip-packaging-total">
                      Total: {total} {unitLabel}
                    </Text>
                  </View>
                );
              })()}

              <View style={[styles.fieldWrapper, { zIndex: openDropdown === 'packUnit' ? 100 : 5, marginTop: spacing.sm }]}>
                <DropdownSelect
                  label="Pack Unit *"
                  placeholder="Select Unit"
                  options={PACK_UNIT_OPTIONS}
                  selectedValue={packUnit}
                  onSelect={(val) => {
                    recordManualEdit('packUnit');
                    setPackUnit(val);
                    setOpenDropdown(null);
                    if (fieldErrors.packUnit) setFieldErrors((p) => ({ ...p, packUnit: '' }));
                  }}
                  isOpen={openDropdown === 'packUnit'}
                  onToggle={() => toggleDropdown('packUnit')}
                  testID="select-pack-unit"
                  disabled={isSubmitting}
                  maxHeight={180}
                />
                {fieldErrors.packUnit ? (
                  <Text style={styles.inlineErrorText}>{fieldErrors.packUnit}</Text>
                ) : null}
              </View>
            </>
          ) : (
            <View style={styles.rowTwoCols}>
              <View style={styles.colHalf}>
                <FormField
                  label="Pack Quantity *"
                  error={fieldErrors.packQuantity}
                  helperText={getProvenanceHint('packQuantity', 'e.g. 10, 100, 1')}
                >
                  <TextInput
                    placeholder="e.g. 10"
                    value={packQuantity}
                    onChangeText={(val) => {
                      recordManualEdit('packQuantity');
                      setPackQuantity(val);
                      if (fieldErrors.packQuantity) setFieldErrors((p) => ({ ...p, packQuantity: '' }));
                    }}
                    keyboardType="decimal-pad"
                    testID="input-pack-quantity"
                    editable={!isSubmitting}
                  />
                </FormField>
              </View>

              <View style={[styles.colHalf, { zIndex: openDropdown === 'packUnit' ? 100 : 5 }]}>
                <DropdownSelect
                  label="Pack Unit *"
                  placeholder="Select Unit"
                  options={PACK_UNIT_OPTIONS}
                  selectedValue={packUnit}
                  onSelect={(val) => {
                    recordManualEdit('packUnit');
                    setPackUnit(val);
                    setOpenDropdown(null);
                    if (fieldErrors.packUnit) setFieldErrors((p) => ({ ...p, packUnit: '' }));
                  }}
                  isOpen={openDropdown === 'packUnit'}
                  onToggle={() => toggleDropdown('packUnit')}
                  testID="select-pack-unit"
                  disabled={isSubmitting}
                  maxHeight={180}
                />
                {fieldErrors.packUnit ? (
                  <Text style={styles.inlineErrorText}>{fieldErrors.packUnit}</Text>
                ) : null}
              </View>
            </View>
          )}
        </Card>

        {/* 4. Medical & Safety Information */}
        <SectionHeader title="4. Medical & Safety Information" />
        <Card style={[styles.card, { zIndex: openDropdown === 'ageGroup' ? 100 : 7 }]}>
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'space-between',
              padding: spacing.sm,
              borderRadius: borderRadius.md,
              backgroundColor: '#EFF6FF',
              borderWidth: 1,
              borderColor: '#BFDBFE',
              marginBottom: spacing.sm,
              gap: spacing.sm,
            }}
          >
            <View style={{ flex: 1 }}>
              <Text
                style={{
                  fontSize: fontSizes.xs,
                  fontWeight: fontWeights.semibold,
                  color: '#1E40AF',
                }}
              >
                Grounded Online Reference Lookup
              </Text>
              <Text style={{ fontSize: 11, color: '#3B82F6' }}>
                Retrieve sourced uses, storage, precautions & warnings for pharmacist review.
              </Text>
            </View>
            <TouchableOpacity
              onPress={() => setShowResearchModal(true)}
              disabled={
                (!name.trim() && !saltRows.some((r) => r.name.trim().length > 0)) ||
                isSubmitting
              }
              style={{
                paddingHorizontal: 12,
                paddingVertical: 8,
                borderRadius: borderRadius.md,
                backgroundColor:
                  (!name.trim() && !saltRows.some((r) => r.name.trim().length > 0)) ||
                  isSubmitting
                    ? '#94A3B8'
                    : colors.primary,
              }}
              testID="btn-research-medicine-online"
            >
              <Text style={{ color: '#FFFFFF', fontSize: fontSizes.xs, fontWeight: fontWeights.semibold }}>
                Research Online
              </Text>
            </TouchableOpacity>
          </View>

          <FormField
            label="Therapeutic Uses / Indications"
            helperText={getProvenanceHint('uses', 'Conditions or symptoms treated')}
          >
            <TextInput
              placeholder="e.g. Pain relief, fever reduction, arthritis symptom management"
              value={uses}
              onChangeText={(val) => {
                recordManualEdit('uses');
                setUses(val);
              }}
              multiline
              numberOfLines={2}
              testID="input-uses"
              editable={!isSubmitting}
            />
          </FormField>

          <View style={[styles.fieldWrapper, { zIndex: openDropdown === 'ageGroup' ? 100 : 5 }]}>
            <DropdownSelect
              label="Recommended Age Group"
              placeholder="Select Target Age Group"
              options={AGE_GROUP_OPTIONS}
              selectedValue={recommendedAgeGroup}
              onSelect={(val) => {
                recordManualEdit('recommendedAgeGroup');
                setRecommendedAgeGroup(val || 'Adults');
                setOpenDropdown(null);
              }}
              isOpen={openDropdown === 'ageGroup'}
              onToggle={() => toggleDropdown('ageGroup')}
              testID="select-age-group"
              disabled={isSubmitting}
              maxHeight={180}
            />
          </View>

          <FormField
            label="Directions for Use / Dosage"
            helperText={getProvenanceHint('directions')}
          >
            <TextInput
              placeholder="e.g. 1 tablet twice daily after meals or as directed by physician"
              value={directions}
              onChangeText={(val) => {
                recordManualEdit('directions');
                setDirections(val);
              }}
              multiline
              numberOfLines={2}
              testID="input-directions"
              editable={!isSubmitting}
            />
          </FormField>

          <FormField
            label="Warnings & Precautions"
            helperText={getProvenanceHint('warnings')}
          >
            <TextInput
              placeholder="e.g. Do not exceed recommended dose. Consult physician if pregnant."
              value={warnings}
              onChangeText={(val) => {
                recordManualEdit('warnings');
                setWarnings(val);
              }}
              multiline
              numberOfLines={2}
              testID="input-warnings"
              editable={!isSubmitting}
            />
          </FormField>

          <FormField
            label="Storage Instructions"
            helperText={getProvenanceHint('storageInstructions')}
          >
            <TextInput
              placeholder="e.g. Store below 25°C in a dry place protected from light"
              value={storageInstructions}
              onChangeText={(val) => {
                recordManualEdit('storageInstructions');
                setStorageInstructions(val);
              }}
              testID="input-storage"
              editable={!isSubmitting}
            />
          </FormField>

          {/* Prescription Required Toggle */}
          <View style={styles.prescriptionSection}>
            <Text style={styles.subFieldLabel}>
              Prescription Requirement *
              {fieldProvenance.prescriptionRequired
                ? ` (${fieldProvenance.prescriptionRequired.label})`
                : ''}
            </Text>
            <View style={styles.prescriptionToggleRow} testID="prescription-toggle">
              <TouchableOpacity
                style={[
                  styles.rxOption,
                  !prescriptionRequired && styles.rxOptionActiveOTC,
                ]}
                onPress={() => {
                  recordManualEdit('prescriptionRequired');
                  setPrescriptionRequired(false);
                }}
                disabled={isSubmitting}
                testID="rx-option-otc"
              >
                <Icon
                  name="check"
                  size={16}
                  color={!prescriptionRequired ? '#15803D' : '#64748B'}
                />
                <Text
                  style={[
                    styles.rxOptionText,
                    !prescriptionRequired && styles.rxOptionTextActiveOTC,
                  ]}
                >
                  OTC (Over-the-Counter)
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={[
                  styles.rxOption,
                  prescriptionRequired && styles.rxOptionActiveRx,
                ]}
                onPress={() => {
                  recordManualEdit('prescriptionRequired');
                  setPrescriptionRequired(true);
                }}
                disabled={isSubmitting}
                testID="rx-option-rx"
              >
                <Icon
                  name="medicines"
                  size={16}
                  color={prescriptionRequired ? '#DC2626' : '#64748B'}
                />
                <Text
                  style={[
                    styles.rxOptionText,
                    prescriptionRequired && styles.rxOptionTextActiveRx,
                  ]}
                >
                  Rx (Prescription Required)
                </Text>
              </TouchableOpacity>
            </View>
          </View>
        </Card>

        {/* 5. Manufacturer & 6. Medical Representative */}
        <SectionHeader title="5 & 6. Production & Representation" />
        <Card
          style={[
            styles.card,
            {
              zIndex:
                openDropdown === 'mfg' || openDropdown === 'mr' ? 100 : 6,
            },
          ]}
        >
          {/* Manufacturer Autocomplete Text Input */}
          <View style={[styles.fieldWrapper, { zIndex: openDropdown === 'mfg' ? 100 : 6 }]}>
            <AutocompleteInput
              label="Manufacturer *"
              placeholder="e.g. Torrent Pharmaceuticals Ltd."
              value={manufacturerName}
              onChangeText={handleUpdateManufacturerName}
              recommendations={mfgRecommendations.map((m) => ({
                id: m.id,
                name: m.name,
              }))}
              onSelectRecommendation={(item) => {
                handleSelectManufacturerRecommendation(item);
                setOpenDropdown(null);
              }}
              isOpen={openDropdown === 'mfg'}
              onOpenChange={(isOpen) => {
                if (isOpen) {
                  setOpenDropdown('mfg');
                  searchManufacturers(manufacturerName);
                } else if (openDropdown === 'mfg') {
                  setOpenDropdown(null);
                }
              }}
              onClose={() => {
                if (openDropdown === 'mfg') setOpenDropdown(null);
              }}
              isLoading={isLoadingMfg && openDropdown === 'mfg'}
              error={fieldErrors.manufacturer || fieldErrors.manufacturerId}
              testID="select-manufacturer"
              disabled={isSubmitting}
              maxHeight={200}
            />
          </View>

          {/* Medical Representative (MR) Selector */}
          <View style={[styles.fieldWrapper, { zIndex: openDropdown === 'mr' ? 100 : 5 }]}>
            <DropdownSelect
              label="Medical Representative (MR)"
              placeholder="Select MR (Optional)"
              options={[
                { label: 'None (Unassigned)', value: null },
                ...mrs.map((mr) => ({
                  label: `${mr.name}${mr.company ? ` (${mr.company})` : ''}`,
                  value: mr.id,
                })),
              ]}
              selectedValue={mrId}
              onSelect={(val) => {
                recordManualEdit('mrId');
                setMrId(val);
                setOpenDropdown(null);
              }}
              isOpen={openDropdown === 'mr'}
              onToggle={() => toggleDropdown('mr')}
              testID="select-mr"
              disabled={isSubmitting}
              maxHeight={200}
            />
          </View>
        </Card>

        {/* 7. First Batch Information (Create Mode Only) */}
        {mode === 'create' ? (
          <>
            <SectionHeader title="7. First Batch Information" />
            <Card style={[styles.card, { zIndex: 5 }]}>
              <FormField
                label="Batch Number"
                error={fieldErrors.batchNumber}
                helperText={getProvenanceHint(
                  'batchNumber',
                  'e.g. BATCH-2026-001 (Optional unless adding an initial batch)',
                )}
              >
                <TextInput
                  placeholder="e.g. BATCH-2026-001"
                  value={batchNumber}
                  onChangeText={(val) => {
                    recordManualEdit('batchNumber');
                    setBatchNumber(val);
                    if (fieldErrors.batchNumber) setFieldErrors((p) => ({ ...p, batchNumber: '' }));
                  }}
                  testID="input-batch-number"
                  editable={!isSubmitting}
                />
              </FormField>

              <View style={styles.rowTwoCols}>
                <View style={styles.colHalf}>
                  <MonthYearSelector
                    label="Mfg Date (Month / Year)"
                    value={manufacturingDate}
                    onChange={(val) => {
                      recordManualEdit('manufacturingDate');
                      setManufacturingDate(val || '');
                      if (fieldErrors.manufacturingDate) setFieldErrors((p) => ({ ...p, manufacturingDate: '' }));
                    }}
                    placeholder="Select Month & Year"
                    error={fieldErrors.manufacturingDate}
                    helperText={getProvenanceHint('manufacturingDate', 'e.g. Jan 2026 (Optional)')}
                    disabled={isSubmitting}
                    testID="input-manufacturing-date"
                    modalTestID="mfg-month-picker-modal"
                  />
                </View>

                <View style={styles.colHalf}>
                  <MonthYearSelector
                    label="Expiry Date (Month / Year)"
                    value={expiryDate}
                    dayStrategy="last"
                    onChange={(val) => {
                      recordManualEdit('expiryDate');
                      setExpiryDate(val || '');
                      if (fieldErrors.expiryDate) setFieldErrors((p) => ({ ...p, expiryDate: '' }));
                    }}
                    placeholder="Select Month & Year"
                    error={fieldErrors.expiryDate}
                    helperText={getProvenanceHint('expiryDate', 'e.g. Dec 2028')}
                    disabled={isSubmitting}
                    testID="input-expiry-date"
                    modalTestID="exp-month-picker-modal"
                  />
                </View>
              </View>
            </Card>
          </>
        ) : null}

        {/* Commercial Details */}
        <View style={[styles.sectionHeaderRow, { flexWrap: 'wrap', gap: spacing.xs }]}>
          <SectionHeader title={mode === 'create' ? '8. Commercial Details (First Batch)' : '7. Commercial Details'} />
          <TouchableOpacity
            onPress={() =>
              navigation.navigate('PurchaseInvoice', {
                importForMedicineForm: {
                  mode,
                  ...(medicineId ? { medicineId } : {}),
                  ...(name.trim() ? { medicineName: name.trim() } : {}),
                },
              })
            }
            disabled={isSubmitting}
            accessibilityRole="button"
            accessibilityLabel="Import commercial details from Purchase Invoice"
            hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
            testID="btn-import-from-purchase-invoice"
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              gap: 6,
              paddingHorizontal: 12,
              paddingVertical: 8,
              minHeight: 36,
              borderRadius: 8,
              backgroundColor: colors.primaryLight,
            }}
          >
            <Icon name="commercial" size={14} color={colors.primary} />
            <Text style={{ fontSize: 12, fontWeight: '600', color: colors.primary }}>
              Import from Purchase Invoice
            </Text>
          </TouchableOpacity>
        </View>
        <Card style={[styles.card, { zIndex: 5 }]}>
          {mode === 'edit' && activeCommercialBatchNumber ? (
            <View
              testID="active-commercial-batch-banner"
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: 6,
                marginBottom: 10,
                paddingHorizontal: 10,
                paddingVertical: 6,
                borderRadius: 8,
                backgroundColor: '#F3F4F6',
              }}
            >
              <Icon name="batches" size={14} color={colors.textSecondary} />
              <Text style={{ fontSize: 12, color: colors.textSecondary }}>
                Editing active batch: <Text style={{ fontWeight: '700', color: colors.textPrimary }}>{activeCommercialBatchNumber}</Text>
              </Text>
            </View>
          ) : null}

          {mode === 'edit' && commercialLoadError ? (
            <View
              testID="commercial-load-error-banner"
              style={{
                marginBottom: 12,
                padding: 10,
                borderRadius: 8,
                backgroundColor: '#FEF2F2',
                borderWidth: 1,
                borderColor: '#FECACA',
                gap: 8,
              }}
            >
              <Text style={{ fontSize: 12, color: '#B91C1C' }}>
                Could not load existing commercial details ({commercialLoadError}). Existing batch pricing will not be overwritten until loaded.
              </Text>
              <TouchableOpacity
                onPress={() => {
                  setCommercialLoadError(null);
                  void loadData();
                }}
                testID="btn-retry-commercial-load"
                style={{
                  alignSelf: 'flex-start',
                  paddingHorizontal: 10,
                  paddingVertical: 6,
                  borderRadius: 6,
                  backgroundColor: '#DC2626',
                }}
              >
                <Text style={{ fontSize: 12, fontWeight: '600', color: '#FFFFFF' }}>
                  Retry Commercial Load
                </Text>
              </TouchableOpacity>
            </View>
          ) : null}
          <View style={styles.rowTwoCols}>
            <View style={styles.colHalf}>
              <FormField
                label="MRP (₹) *"
                error={fieldErrors.mrp}
                helperText={getProvenanceHint('mrp', 'Maximum Retail Price')}
              >
                <TextInput
                  placeholder="e.g. 150.00"
                  value={mrp}
                  onChangeText={(val) => {
                    recordManualEdit('mrp', true);
                    setMrp(val);
                    if (fieldErrors.mrp) setFieldErrors((p) => ({ ...p, mrp: '' }));
                  }}
                  keyboardType="decimal-pad"
                  testID="input-mrp"
                  editable={!isSubmitting}
                />
              </FormField>
            </View>

            <View style={styles.colHalf}>
              <FormField
                label="Purchase Rate (₹)"
                error={fieldErrors.purchaseRate}
                helperText={getProvenanceHint('purchaseRate', 'Cost from distributor')}
              >
                <TextInput
                  placeholder="e.g. 110.00"
                  value={purchaseRate}
                  onChangeText={(val) => {
                    recordManualEdit('purchaseRate', true);
                    setPurchaseRate(val);
                    if (fieldErrors.purchaseRate) setFieldErrors((p) => ({ ...p, purchaseRate: '' }));
                  }}
                  keyboardType="decimal-pad"
                  testID="input-purchase-rate"
                  editable={!isSubmitting}
                />
              </FormField>
            </View>
          </View>

          <View style={styles.rowTwoCols}>
            <View style={styles.colHalf}>
              <FormField
                label="Trade Discount (%)"
                error={fieldErrors.discountPercent}
                helperText={getProvenanceHint('discountPercent')}
              >
                <TextInput
                  placeholder="e.g. 10.0"
                  value={discountPercent}
                  onChangeText={(val) => {
                    recordManualEdit('discountPercent', true);
                    setDiscountPercent(val);
                    if (fieldErrors.discountPercent) setFieldErrors((p) => ({ ...p, discountPercent: '' }));
                  }}
                  keyboardType="decimal-pad"
                  testID="input-discount-percent"
                  editable={!isSubmitting}
                />
              </FormField>
            </View>

            <View style={styles.colHalf}>
              <FormField
                label="GST (%)"
                error={fieldErrors.gstPercent}
                helperText={getProvenanceHint('gstPercent', 'GST rate')}
              >
                <TextInput
                  placeholder="e.g. 12.0"
                  value={gstPercent}
                  onChangeText={(val) => {
                    recordManualEdit('gstPercent', true);
                    setGstPercent(val);
                    if (fieldErrors.gstPercent) setFieldErrors((p) => ({ ...p, gstPercent: '' }));
                  }}
                  keyboardType="decimal-pad"
                  testID="input-gst-percent"
                  editable={!isSubmitting}
                />
              </FormField>
            </View>
          </View>

          <FormField label="Scheme / Bonus" helperText={getProvenanceHint('scheme')}>
            <TextInput
              placeholder="e.g. 10 + 1 Free"
              value={scheme}
              onChangeText={(val) => {
                recordManualEdit('scheme', true);
                setScheme(val);
              }}
              testID="input-scheme"
              editable={!isSubmitting}
            />
          </FormField>

          <FormField
            label="Commercial Private Notes"
            helperText={getProvenanceHint('privateNotes', 'Confidential dealer terms and notes')}
          >
            <TextInput
              placeholder="e.g. Special distributor credit term 30 days"
              value={privateNotes}
              onChangeText={(val) => {
                recordManualEdit('privateNotes', true);
                setPrivateNotes(val);
              }}
              multiline
              numberOfLines={2}
              testID="input-private-notes"
              editable={!isSubmitting}
            />
          </FormField>
        </Card>

        {/* Submit Action */}
        <View style={styles.footer}>
          <PrimaryButton
            title={
              isSubmitting
                ? mode === 'create'
                  ? 'Adding Medicine...'
                  : 'Saving Changes...'
                : mode === 'create'
                ? 'Add Medicine'
                : 'Save Changes'
            }
            onPress={handleSubmit}
            loading={isSubmitting}
            disabled={isDeleting}
            size="lg"
            testID={mode === 'create' ? 'submit-add-medicine-button' : 'submit-edit-medicine-button'}
          />
        </View>

        {/* Destructive Delete Action (Edit Mode Only) */}
        {mode === 'edit' && medicineId ? (
          <View style={styles.deleteSection}>
            <TouchableOpacity
              style={[styles.deleteButton, (isSubmitting || isDeleting) && styles.deleteButtonDisabled]}
              onPress={() => setShowDeleteDialog(true)}
              accessibilityRole="button"
              accessibilityLabel="Delete Medicine"
              disabled={isSubmitting || isDeleting}
              testID="delete-medicine-button"
            >
              <Icon name="delete" size={18} color="#DC2626" />
              <Text style={styles.deleteButtonText}>Delete Medicine</Text>
            </TouchableOpacity>
          </View>
        ) : null}

        {/* Discard Changes Confirmation Dialog */}
        <ConfirmDialog
          visible={showDiscardDialog}
          title="Discard Changes?"
          message="You have unsaved modifications on this medicine. Are you sure you want to discard them and leave?"
          confirmText="Discard Changes"
          cancelText="Keep Editing"
          isDestructive={true}
          onConfirm={() => {
            setShowDiscardDialog(false);
            if (onCancel) onCancel();
            else navigation.goBack();
          }}
          onCancel={() => setShowDiscardDialog(false)}
        />

        {/* Discard Draft Confirmation Dialog (Create Mode) */}
        <ConfirmDialog
          visible={showDiscardDraftDialog}
          title="Discard Draft?"
          message="Are you sure you want to discard your saved draft? All filled medicine details will be reset."
          confirmText="Discard Draft"
          cancelText="Keep Draft"
          isDestructive={true}
          onConfirm={handleExecuteDiscardDraft}
          onCancel={() => setShowDiscardDraftDialog(false)}
          testID="discard-draft-dialog"
          confirmTestID="confirm-discard-draft-button"
          cancelTestID="cancel-discard-draft-button"
        />

        {/* Delete Medicine Confirmation Dialog */}
        <ConfirmDialog
          visible={showDeleteDialog}
          title="Delete Medicine"
          message={`Do you want to delete ${persistedMedicine?.name || name || 'this medicine'}?`}
          confirmText="Delete"
          cancelText="Cancel"
          isDestructive={true}
          loading={isDeleting}
          onConfirm={handleDeleteMedicine}
          onCancel={() => {
            if (!isDeleting) setShowDeleteDialog(false);
          }}
          testID="delete-medicine-dialog"
          confirmTestID="confirm-delete-button"
          cancelTestID="cancel-delete-button"
        />
        {/* Feature B: Grounded Online Medicine Reference Research Modal */}
        <MedicineResearchModal
          visible={showResearchModal}
          identityPayload={researchIdentityPayload}
          existingFormValues={{
            shortDescription,
            uses,
            recommendedAgeGroup,
            directions,
            warnings,
            storageInstructions,
            prescriptionRequired,
          }}
          onApplyAcceptedMeta={(meta) => {
            lastResearchMetaRef.current = meta;
          }}
          onApplyAccepted={handleApplyAcceptedResearch}
          onClose={() => setShowResearchModal(false)}
        />
        {/* Feature 3: Photo Scanner Modal */}
        <MedicineScannerModal
          visible={showScannerModal}
          onClose={handleCloseScanner}
          scannedPhotos={scannedPhotos}
          isScanningOcr={isScanningOcr}
          onCapturePhoto={handleCaptureScannerPhoto}
          onRemovePhoto={handleRemoveScannedPhoto}
          onProcessPhotos={handleProcessScannedPhotos}
          onCancelScan={handleCancelOcrScan}
          onRetryScan={handleRetryOcrScan}
          recognitionResult={ocrRecognitionResult}
          extractionResult={assistedExtractionResult}
          aiExtractionEnabled={aiOcrEnabled}
          aiConsentGranted={aiConsentGranted}
          onToggleAiConsent={setAiConsentGranted}
          isRunningAiExtraction={isRunningAiExtraction}
          errorMessage={scannerError}
        />
      </AppScreen>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#F8FAFC',
  },
  scrollContent: {
    padding: spacing.base,
    paddingBottom: spacing.xxl * 2,
  },
  card: {
    padding: spacing.base,
    marginBottom: spacing.base,
    borderRadius: borderRadius.lg,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    overflow: 'visible',
  },
  cardHelpText: {
    fontSize: fontSizes.sm,
    color: colors.textSecondary,
    marginBottom: spacing.md,
    lineHeight: 18,
  },
  fieldWrapper: {
    marginBottom: spacing.md,
    position: 'relative',
  },
  inlineErrorText: {
    fontSize: fontSizes.xs,
    color: colors.error,
    fontWeight: fontWeights.medium,
    marginTop: 4,
  },
  rowTwoCols: {
    flexDirection: 'row',
    gap: spacing.md,
  },
  colHalf: {
    flex: 1,
  },
  saltCountBadge: {
    fontSize: fontSizes.xs,
    fontWeight: fontWeights.bold,
    color: colors.primary,
    backgroundColor: '#E6F4EA',
    paddingHorizontal: spacing.sm,
    paddingVertical: 2,
    borderRadius: borderRadius.full,
  },
  compositionSummaryBox: {
    backgroundColor: '#F0FDF4',
    borderWidth: 1,
    borderColor: '#BBF7D0',
    borderRadius: borderRadius.md,
    padding: spacing.sm,
    marginBottom: spacing.md,
  },
  compositionSummaryLabel: {
    fontSize: fontSizes.xs,
    fontWeight: fontWeights.bold,
    color: '#15803D',
    marginBottom: 2,
    textTransform: 'uppercase',
  },
  compositionSummaryText: {
    fontSize: fontSizes.sm,
    fontWeight: fontWeights.semibold,
    color: '#166534',
  },
  saltRowCard: {
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: borderRadius.md,
    padding: spacing.md,
    marginBottom: spacing.md,
  },
  saltRowHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: spacing.sm,
  },
  saltNumberBadge: {
    backgroundColor: '#E2E8F0',
    paddingHorizontal: spacing.sm,
    paddingVertical: 2,
    borderRadius: borderRadius.sm,
  },
  saltNumberText: {
    fontSize: fontSizes.xs,
    fontWeight: fontWeights.bold,
    color: colors.textSecondary,
  },
  removeSaltButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingVertical: 2,
    paddingHorizontal: spacing.xs,
  },
  removeSaltText: {
    fontSize: fontSizes.xs,
    fontWeight: fontWeights.semibold,
    color: colors.error,
  },
  saltStrengthRow: {
    flexDirection: 'row',
    gap: spacing.md,
    alignItems: 'flex-start',
  },
  saltAmountCol: {
    flex: 1.2,
  },
  saltUnitCol: {
    flex: 1,
  },
  addSaltButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.xs,
    paddingVertical: spacing.md,
    borderRadius: borderRadius.md,
    borderWidth: 1.5,
    borderColor: colors.primary,
    borderStyle: 'dashed',
    backgroundColor: '#F0FDF4',
    marginTop: spacing.xs,
  },
  addSaltButtonText: {
    fontSize: fontSizes.sm,
    fontWeight: fontWeights.bold,
    color: colors.primary,
  },
  imageSection: {
    marginBottom: spacing.base,
  },
  imagePickerBox: {
    borderWidth: 2,
    borderColor: '#CBD5E1',
    borderStyle: 'dashed',
    borderRadius: borderRadius.lg,
    backgroundColor: '#F8FAFC',
    paddingVertical: spacing.xl,
    paddingHorizontal: spacing.base,
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 160,
  },
  imagePickerBoxPressed: {
    backgroundColor: '#F1F5F9',
    borderColor: colors.primary,
  },
  imagePickerBoxError: {
    borderColor: colors.error,
    backgroundColor: '#FEF2F2',
  },
  pickerEmptyContent: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  cameraIconCircle: {
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: '#E6F4EA',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: spacing.sm,
  },
  pickerPromptText: {
    fontSize: fontSizes.base,
    fontWeight: fontWeights.semibold,
    color: colors.textPrimary,
    textAlign: 'center',
  },
  pickerSubPromptText: {
    fontSize: fontSizes.sm,
    fontWeight: fontWeights.medium,
    color: colors.textSecondary,
    textAlign: 'center',
    marginTop: 2,
  },
  pickerFormatHint: {
    fontSize: fontSizes.xs,
    color: colors.textMuted,
    textAlign: 'center',
    marginTop: spacing.xs,
  },
  selectedImageContainer: {
    alignItems: 'center',
    gap: spacing.sm,
  },
  selectedImageWrapper: {
    width: '100%',
    height: 180,
    borderRadius: borderRadius.lg,
    backgroundColor: '#F1F5F9',
    borderWidth: 1,
    borderColor: colors.border,
    overflow: 'hidden',
    position: 'relative',
    alignItems: 'center',
    justifyContent: 'center',
  },
  selectedImageWrapperPressed: {
    opacity: 0.9,
  },
  previewImage: {
    width: '100%',
    height: '100%',
    borderRadius: borderRadius.md,
  },
  changeImageBanner: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    backgroundColor: 'rgba(8, 84, 68, 0.82)',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: spacing.xs,
    gap: 6,
  },
  changeImageText: {
    color: '#FFFFFF',
    fontSize: fontSizes.xs,
    fontWeight: fontWeights.semibold,
  },
  removeImageButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: spacing.xs,
    paddingHorizontal: spacing.md,
    borderRadius: borderRadius.full,
    backgroundColor: '#FEE2E2',
    alignSelf: 'center',
  },
  removeImageText: {
    color: '#DC2626',
    fontSize: fontSizes.xs,
    fontWeight: fontWeights.semibold,
  },
  subFieldLabel: {
    fontSize: fontSizes.sm,
    fontWeight: fontWeights.semibold,
    color: colors.textPrimary,
    marginBottom: spacing.xs,
  },
  prescriptionSection: {
    marginTop: spacing.sm,
    marginBottom: spacing.xs,
  },
  prescriptionToggleRow: {
    flexDirection: 'row',
    gap: spacing.md,
    marginTop: spacing.xs,
  },
  rxOption: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.xs,
    paddingVertical: spacing.md,
    paddingHorizontal: spacing.sm,
    borderRadius: borderRadius.md,
    borderWidth: 1.5,
    borderColor: '#E2E8F0',
    backgroundColor: '#F8FAFC',
  },
  rxOptionActiveOTC: {
    borderColor: '#16A34A',
    backgroundColor: '#F0FDF4',
  },
  rxOptionActiveRx: {
    borderColor: '#DC2626',
    backgroundColor: '#FEF2F2',
  },
  rxOptionText: {
    fontSize: fontSizes.xs,
    fontWeight: fontWeights.medium,
    color: colors.textSecondary,
  },
  rxOptionTextActiveOTC: {
    color: '#15803D',
    fontWeight: fontWeights.bold,
  },
  rxOptionTextActiveRx: {
    color: '#DC2626',
    fontWeight: fontWeights.bold,
  },
  footer: {
    marginTop: spacing.base,
    marginBottom: spacing.xxl,
  },
  draftBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#A7F3D0',
    borderRadius: borderRadius.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm + 2,
    marginBottom: spacing.base,
  },
  draftBannerLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs + 2,
    flex: 1,
  },
  draftBannerText: {
    flex: 1,
    fontSize: fontSizes.xs + 1,
    color: '#065F46',
    fontWeight: fontWeights.semibold,
  },
  discardDraftButton: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#D1D5DB',
    borderRadius: borderRadius.sm,
    paddingHorizontal: spacing.sm + 2,
    paddingVertical: 4,
  },
  discardDraftButtonText: {
    fontSize: fontSizes.xs,
    color: '#DC2626',
    fontWeight: fontWeights.bold,
  },
  errorBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    backgroundColor: '#FEF2F2',
    borderWidth: 1,
    borderColor: '#FECACA',
    borderRadius: borderRadius.md,
    padding: spacing.md,
    marginBottom: spacing.base,
  },
  errorBannerText: {
    flex: 1,
    fontSize: fontSizes.sm,
    color: colors.error,
    fontWeight: fontWeights.medium,
  },
  successBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    backgroundColor: '#F0FDF4',
    borderWidth: 1,
    borderColor: '#BBF7D0',
    borderRadius: borderRadius.md,
    padding: spacing.md,
    marginBottom: spacing.base,
  },
  successBannerText: {
    flex: 1,
    fontSize: fontSizes.sm,
    color: '#15803D',
    fontWeight: fontWeights.semibold,
  },
  sectionHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingRight: spacing.xs,
  },
  submitButton: {
    backgroundColor: colors.primary,
    paddingVertical: spacing.md,
    borderRadius: borderRadius.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  submitButtonPressed: {
    opacity: 0.85,
  },
  submitButtonDisabled: {
    opacity: 0.6,
  },
  submitButtonText: {
    color: '#FFFFFF',
    fontSize: fontSizes.base,
    fontWeight: fontWeights.bold,
  },
  deleteSection: {
    marginTop: spacing.xl,
    alignItems: 'center',
    justifyContent: 'center',
    paddingBottom: spacing.lg,
  },
  deleteButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.xs,
    paddingVertical: 12,
    paddingHorizontal: 24,
    borderRadius: borderRadius.md,
    backgroundColor: '#FEF2F2',
    borderWidth: 1,
    borderColor: '#FECACA',
    minWidth: 200,
  },
  deleteButtonDisabled: {
    opacity: 0.5,
  },
  deleteButtonText: {
    fontSize: fontSizes.sm,
    fontWeight: fontWeights.semibold,
    color: '#DC2626',
  },
  // Feature 3: Scanner Styles
  scanHeroCard: {
    backgroundColor: '#ECFDF5',
    borderColor: '#A7F3D0',
    borderWidth: 1,
    borderRadius: borderRadius.lg,
    padding: spacing.base,
    marginBottom: spacing.base,
  },
  scanHeroContent: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    marginBottom: spacing.md,
  },
  scanHeroIconContainer: {
    width: 48,
    height: 48,
    borderRadius: 24,
    backgroundColor: '#D1FAE5',
    alignItems: 'center',
    justifyContent: 'center',
  },
  scanHeroTextCol: {
    flex: 1,
  },
  scanHeroTitle: {
    fontSize: fontSizes.base,
    fontWeight: fontWeights.bold,
    color: '#065F46',
    marginBottom: 2,
  },
  scanHeroSubtitle: {
    fontSize: fontSizes.xs,
    color: '#047857',
    lineHeight: 16,
  },
  scanHeroButton: {
    backgroundColor: '#059669',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.xs,
    paddingVertical: 12,
    paddingHorizontal: spacing.base,
    borderRadius: borderRadius.md,
  },
  scanHeroButtonText: {
    color: '#FFFFFF',
    fontSize: fontSizes.sm,
    fontWeight: fontWeights.bold,
  },
  scanSuccessBanner: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.sm,
    backgroundColor: '#F0FDF4',
    borderWidth: 1,
    borderColor: '#BBF7D0',
    borderRadius: borderRadius.md,
    padding: spacing.md,
    marginBottom: spacing.base,
  },
  scanSuccessBannerText: {
    fontSize: fontSizes.sm,
    color: '#15803D',
    fontWeight: fontWeights.semibold,
  },
  scanWarningBanner: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.sm,
    backgroundColor: '#FFFBEB',
    borderWidth: 1,
    borderColor: '#FDE68A',
    borderRadius: borderRadius.md,
    padding: spacing.md,
    marginBottom: spacing.base,
  },
  scanWarningBannerText: {
    fontSize: fontSizes.sm,
    color: '#B45309',
    fontWeight: fontWeights.bold,
  },
  scanFeedbackTextCol: {
    flex: 1,
  },
  dismissScanFeedbackBtn: {
    padding: 2,
  },
  returnToReviewBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: 5,
    marginTop: spacing.xs,
    paddingHorizontal: spacing.sm,
    paddingVertical: 5,
    borderRadius: borderRadius.sm,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#A7F3D0',
  },
  returnToReviewBtnText: {
    fontSize: fontSizes.xs,
    fontWeight: fontWeights.semibold,
    color: colors.primaryDark,
  },
  conflictsList: {
    marginTop: spacing.xs,
  },
  conflictItemText: {
    fontSize: fontSizes.xs,
    color: '#B45309',
    lineHeight: 16,
  },
  stripPackagingSummary: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.xs,
    backgroundColor: colors.primaryLighter,
    borderWidth: 1,
    borderColor: colors.primaryLight,
    borderRadius: borderRadius.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    marginTop: spacing.xs,
  },
  stripPackagingNotationBadge: {
    backgroundColor: '#085444',
    borderRadius: borderRadius.sm,
    paddingHorizontal: spacing.sm,
    paddingVertical: 3,
  },
  stripPackagingNotationText: {
    fontSize: fontSizes.xs,
    fontWeight: fontWeights.bold,
    color: '#FFFFFF',
  },
  stripPackagingTotalText: {
    fontSize: fontSizes.sm,
    fontWeight: fontWeights.semibold,
    color: '#065F46',
  },
});
