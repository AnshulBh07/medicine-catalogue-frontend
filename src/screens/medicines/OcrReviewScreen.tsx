import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Image,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { useNavigation, useRoute, type RouteProp } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import {
  AppScreen,
  Badge,
  Card,
  ErrorState,
  Icon,
  LoadingIndicator,
  PrimaryButton,
  SectionHeader,
  TextInput,
  type BadgeVariant,
} from '../../components';
import { useAuth } from '../../features/auth';
import { apiClient, ApiError } from '../../services/api-client';
import {
  buildConfirmedOcrReviewResult,
  buildSafeCatalogueMatchRequestFromReview,
  computeOcrReviewSummary,
  createInitialOcrReviewDraft,
  DOSAGE_FORM_LABELS,
  FIELD_DISPLAY_LABELS,
  formatFieldValueForDisplay,
  formatFieldValueForEditInput,
  formatOcrMrpDisplay,
  formatStructuredIngredients,
  getEffectiveFieldValue,
  getMrpPriceBasisDisplay,
  getPackagingHierarchyPresentation,
  getReconciliationStatusLabel,
  isDateFieldRejectedDueToUncertainty,
  isFieldConflictResolved,
  PACK_UNIT_LABELS,
  validateAndParseFieldEdit,
} from '../../services/ocrReviewHelper';
import { isFallbackReasonRetryable } from '../../services/ocrAssistedClient';
import { ocrService } from '../../services/ocrService';
import {
  confirmOcrReviewSession,
  getOcrReviewSession,
  updateOcrReviewSessionDraft,
  updateOcrReviewSessionExecution,
} from '../../services/ocrReviewSessionStore';
import {
  borderRadius,
  colors,
  fontSizes,
  fontWeights,
  spacing,
} from '../../theme';
import type { MedicineForm, MedicinePackUnit } from '../../types/models';
import type {
  AssistedOcrExecutionResult,
  CandidateClassification,
  CatalogueMatchCandidate,
  CatalogueMatchOutcome,
  CatalogueMatchResult,
  ConfirmedOcrReviewResult,
  OcrReviewDraftState,
  OcrReviewFieldValueMap,
  OcrReviewStatus,
  ReconciledField,
  ReconciledFieldName,
  ReconciliationFieldStatus,
} from '../../types/ocr';
import type { RootStackParamList } from '../../types/navigation';
import { OcrPhotoPreviewModal } from './OcrPhotoPreviewModal';

type NavigationProp = NativeStackNavigationProp<RootStackParamList>;
type OcrReviewRouteProp = RouteProp<RootStackParamList, 'OcrReview'>;

const DOSAGE_FORM_CHOICES = Object.keys(DOSAGE_FORM_LABELS) as MedicineForm[];
const PACK_UNIT_CHOICES = Object.keys(PACK_UNIT_LABELS) as MedicinePackUnit[];

const CATALOGUE_OUTCOME_LABELS: Record<CatalogueMatchOutcome, string> = {
  EXACT_MATCH: 'Exact catalogue match',
  STRONG_CANDIDATE: 'Strong catalogue candidate',
  POSSIBLE_MATCH: 'Possible catalogue match',
  AMBIGUOUS: 'Multiple possible matches',
  NO_MATCH: 'No existing catalogue match',
  INCOMPATIBLE: 'Incompatible with existing records',
};

const CANDIDATE_CLASS_LABELS: Record<CandidateClassification, string> = {
  EXACT_MATCH: 'Exact match',
  STRONG_CANDIDATE: 'Strong candidate',
  POSSIBLE_MATCH: 'Possible match',
  INCOMPATIBLE: 'Incompatible',
};

function getFieldStatusBadgeVariant(
  status: ReconciliationFieldStatus,
  isCritical: boolean,
): BadgeVariant {
  switch (status) {
    case 'AGREEMENT':
      return 'success';
    case 'LOCAL_ONLY':
      return 'secondary';
    case 'AI_ONLY':
      return 'warning';
    case 'CONFLICT':
      return isCritical ? 'error' : 'warning';
    case 'NOT_EXTRACTED':
    default:
      return 'secondary';
  }
}

function getReviewStatusBadgeVariant(status: OcrReviewStatus): BadgeVariant {
  switch (status) {
    case 'REVIEW_COMPLETED':
    case 'READY_FOR_CONFIRMATION':
      return 'success';
    case 'CONFLICT_REQUIRES_RESOLUTION':
      return 'error';
    case 'NEEDS_VERIFICATION':
      return 'warning';
    case 'AWAITING_REVIEW':
    default:
      return 'primary';
  }
}

function getFallbackBannerTitle(execution: AssistedOcrExecutionResult): string {
  switch (execution.fallbackReason) {
    case 'QUOTA_EXCEEDED':
      return 'AI Quota Exhausted — Local OCR Active';
    case 'AUTH_OR_CONFIG_ERROR':
      return 'AI Configuration Error — Local OCR Active';
    case 'AI_DISABLED':
      return 'AI Extraction Disabled — Local OCR Active';
    case 'RATE_LIMITED':
      return 'AI Service Busy — Local OCR Active';
    case 'TIMEOUT':
      return 'AI Request Timed Out — Local OCR Active';
    case 'NETWORK_ERROR':
      return 'Connection Issue — Local OCR Active';
    case 'SERVICE_UNAVAILABLE':
      return 'AI Model Temporarily Overloaded — Local OCR Active';
    case 'INVALID_RESPONSE':
    case 'SCHEMA_VALIDATION_FAILED':
      return 'Unexpected AI Response — Local OCR Active';
    default:
      return 'Local OCR Fallback Active';
  }
}

function getExtractionSourceSubtitle(execution: AssistedOcrExecutionResult): string {
  if (execution.source === 'AI_ASSISTED') {
    return 'Gemini AI Extraction • Reconciled';
  }
  if (execution.fallbackUsed) {
    return 'Local OCR Fallback • Gemini Unavailable';
  }
  return 'On-Device OCR Extraction';
}

function getFieldInputPlaceholder(field: ReconciledFieldName): string {
  switch (field) {
    case 'medicineName':
      return 'e.g. Primeclav-625 LB';
    case 'compositionText':
      return 'e.g. Amoxycillin 500 mg + Clavulanic Acid 125 mg';
    case 'strength':
      return 'e.g. 500 mg + 125 mg';
    case 'packQuantity':
      return 'e.g. 10';
    case 'batchNumber':
      return 'e.g. AB24091';
    case 'manufacturingDate':
      return 'e.g. Jul 2025 or 07/2025';
    case 'expiryDate':
      return 'e.g. Jul 2027 or 07/2027';
    case 'mrp':
      return 'e.g. 257.00';
    case 'manufacturer':
      return 'e.g. Micro Labs Limited';
    case 'marketer':
      return 'e.g. Marketing company name';
    default:
      return 'Enter value';
  }
}

export interface OcrReviewScreenProps {
  sessionId?: string;
  executionResult?: AssistedOcrExecutionResult;
  initialDraft?: OcrReviewDraftState;
  onConfirm?: (confirmed: ConfirmedOcrReviewResult) => void;
  onBack?: (draft: OcrReviewDraftState) => void;
}

export const OcrReviewScreen: React.FC<OcrReviewScreenProps> = ({
  sessionId: propSessionId,
  executionResult: propExecutionResult,
  initialDraft: propInitialDraft,
  onConfirm,
  onBack,
}) => {
  const { isAdmin } = useAuth();

  let navigation: NavigationProp | null = null;
  try {
    navigation = useNavigation<NavigationProp>();
  } catch {
    navigation = null;
  }

  let routeParams: RootStackParamList['OcrReview'] | undefined;
  try {
    const route = useRoute<OcrReviewRouteProp>();
    routeParams = route.params;
  } catch {
    routeParams = undefined;
  }

  const activeSessionId = propSessionId ?? routeParams?.sessionId ?? 'inline-ocr-review';
  const storedSession = propSessionId || routeParams?.sessionId
    ? getOcrReviewSession(activeSessionId)
    : null;

  const baseExecution = propExecutionResult ?? storedSession?.execution ?? null;
  const [executionOverride, setExecutionOverride] =
    useState<AssistedOcrExecutionResult | null>(null);
  const execution = executionOverride ?? baseExecution;

  const [isRetryingAi, setIsRetryingAi] = useState(false);
  const isRetryingAiRef = useRef(false);
  const retryAiAbortControllerRef = useRef<AbortController | null>(null);

  const [draft, setDraft] = useState<OcrReviewDraftState>(() => {
    if (propInitialDraft) return propInitialDraft;
    if (storedSession?.draft) return storedSession.draft;
    return createInitialOcrReviewDraft();
  });

  // Inline editor state (strictly one field at a time)
  const [editingField, setEditingField] = useState<ReconciledFieldName | null>(null);
  const [editingInput, setEditingInput] = useState('');
  const editingInputRef = useRef('');
  const [editingError, setEditingError] = useState<string | null>(null);

  // Expanded provenance/evidence toggles
  const [expandedEvidence, setExpandedEvidence] = useState<
    Partial<Record<ReconciledFieldName, boolean>>
  >({});

  // Photo preview modal state
  const [previewVisible, setPreviewVisible] = useState(false);
  const [previewIndex, setPreviewIndex] = useState(0);

  // Catalogue matching state
  const [isMatchingCatalogue, setIsMatchingCatalogue] = useState(false);
  const [confirmError, setConfirmError] = useState<string | null>(null);

  const isMountedRef = useRef(true);
  const matchAbortControllerRef = useRef<AbortController | null>(null);
  const prevSessionIdRef = useRef<string>(activeSessionId);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      matchAbortControllerRef.current?.abort();
      retryAiAbortControllerRef.current?.abort();
      isRetryingAiRef.current = false;
    };
  }, []);

  // Re-sync draft cleanly if activeSessionId changes while screen stays mounted (AUD-025)
  useEffect(() => {
    if (prevSessionIdRef.current !== activeSessionId) {
      prevSessionIdRef.current = activeSessionId;
      matchAbortControllerRef.current?.abort();
      retryAiAbortControllerRef.current?.abort();
      isRetryingAiRef.current = false;
      setIsRetryingAi(false);
      setExecutionOverride(null);
      setIsMatchingCatalogue(false);
      setEditingField(null);
      setConfirmError(null);
      const freshSession =
        propSessionId || routeParams?.sessionId
          ? getOcrReviewSession(activeSessionId)
          : null;
      setDraft(
        propInitialDraft ?? freshSession?.draft ?? createInitialOcrReviewDraft(),
      );
    }
  }, [activeSessionId, propInitialDraft, propSessionId, routeParams?.sessionId]);

  const updateDraft = useCallback(
    (updater: (prev: OcrReviewDraftState) => OcrReviewDraftState) => {
      setConfirmError(null);
      setDraft((prev) => {
        const next = updater(prev);
        if (propSessionId || routeParams?.sessionId) {
          updateOcrReviewSessionDraft(activeSessionId, next);
        }
        return next;
      });
    },
    [activeSessionId, propSessionId, routeParams?.sessionId],
  );

  const reconciled = execution?.reconciled ?? null;

  const reviewSummary = useMemo(() => {
    if (!reconciled) return null;
    return computeOcrReviewSummary(reconciled, draft);
  }, [reconciled, draft]);

  const packagingHierarchy = useMemo(() => {
    if (!reconciled) return null;
    return getPackagingHierarchyPresentation(reconciled);
  }, [reconciled]);

  const formattedIngredients = useMemo(() => {
    if (!reconciled || reconciled.ingredients.length === 0) return [];
    return formatStructuredIngredients(reconciled.ingredients);
  }, [reconciled]);

  const handleBack = () => {
    if (storedSession) {
      updateOcrReviewSessionDraft(activeSessionId, draft);
    }
    if (onBack) {
      onBack(draft);
    } else if (navigation) {
      navigation.goBack();
    }
  };

  if (!execution || !reconciled || !reviewSummary) {
    return (
      <AppScreen
        headerProps={{
          title: 'Review Extracted Medicine',
          showBack: true,
          onBack: handleBack,
        }}
      >
        <ErrorState
          title="Review Session Unavailable"
          message="No extracted medicine information was found for this review session. Please return to the scanner and capture packaging photos again."
          actionTitle="Return to Scanner"
          onRetry={handleBack}
        />
      </AppScreen>
    );
  }

  const startEditingField = <K extends ReconciledFieldName>(field: K) => {
    const currentValue = getEffectiveFieldValue(reconciled, draft, field);
    const initialInput = formatFieldValueForEditInput(field, currentValue);
    setEditingField(field);
    editingInputRef.current = initialInput;
    setEditingInput(initialInput);
    setEditingError(null);
  };

  const cancelEditingField = () => {
    setEditingField(null);
    editingInputRef.current = '';
    setEditingInput('');
    setEditingError(null);
  };

  const saveEditingField = <K extends ReconciledFieldName>(field: K) => {
    const currentMfg = getEffectiveFieldValue(reconciled, draft, 'manufacturingDate');
    const currentExp = getEffectiveFieldValue(reconciled, draft, 'expiryDate');
    const currentMrp = getEffectiveFieldValue(reconciled, draft, 'mrp');

    const validation = validateAndParseFieldEdit(field, editingInputRef.current, {
      manufacturingDate: field === 'expiryDate' ? currentMfg : undefined,
      expiryDate: field === 'manufacturingDate' ? currentExp : undefined,
      existingMrp: field === 'mrp' ? currentMrp : undefined,
    });

    if (!validation.valid) {
      setEditingError(validation.error || 'Please enter a valid value.');
      return;
    }

    updateDraft((prev) => {
      const nextValidationErrors = { ...prev.validationErrors };
      delete nextValidationErrors[field];
      return {
        ...prev,
        hasInteracted: true,
        isConfirmed: false,
        validationErrors: nextValidationErrors,
        verifiedFields: {
          ...prev.verifiedFields,
          [field]: true,
        },
        edits: {
          ...prev.edits,
          [field]: {
            value: validation.value as OcrReviewFieldValueMap[K],
            displayText: validation.displayText,
            resolution: 'MANUALLY_EDITED',
            editedAt: new Date().toISOString(),
          },
        },
      };
    });

    setEditingField(null);
    editingInputRef.current = '';
    setEditingInput('');
    setEditingError(null);
  };

  const resolveConflictWithSource = <K extends ReconciledFieldName>(
    field: K,
    source: 'LOCAL' | 'AI',
  ) => {
    const recField = reconciled.fields[field] as ReconciledField<OcrReviewFieldValueMap[K]>;
    const chosenValue = source === 'LOCAL' ? recField.local.value : recField.ai.value;
    const displayText = formatFieldValueForDisplay(field, chosenValue);

    updateDraft((prev) => {
      const nextValidationErrors = { ...prev.validationErrors };
      delete nextValidationErrors[field];
      return {
        ...prev,
        hasInteracted: true,
        isConfirmed: false,
        validationErrors: nextValidationErrors,
        verifiedFields: {
          ...prev.verifiedFields,
          [field]: true,
        },
        edits: {
          ...prev.edits,
          [field]: {
            value: chosenValue,
            displayText,
            resolution: source === 'LOCAL' ? 'RESOLVED_LOCAL' : 'RESOLVED_AI',
            editedAt: new Date().toISOString(),
          },
        },
      };
    });
  };

  const revertFieldEdit = (field: ReconciledFieldName) => {
    updateDraft((prev) => {
      const nextEdits = { ...prev.edits };
      delete nextEdits[field];
      const nextErrors = { ...prev.validationErrors };
      delete nextErrors[field];
      const nextVerified = { ...prev.verifiedFields };
      if (
        reconciled.fields[field].status === 'AI_ONLY' ||
        isDateFieldRejectedDueToUncertainty(reconciled, field)
      ) {
        delete nextVerified[field];
      }
      return {
        ...prev,
        hasInteracted: true,
        isConfirmed: false,
        edits: nextEdits,
        validationErrors: nextErrors,
        verifiedFields: nextVerified,
      };
    });
  };

  const toggleVerifyField = (field: ReconciledFieldName) => {
    updateDraft((prev) => ({
      ...prev,
      hasInteracted: true,
      isConfirmed: false,
      verifiedFields: {
        ...prev.verifiedFields,
        [field]: !prev.verifiedFields[field],
      },
    }));
  };

  const toggleEvidence = (field: ReconciledFieldName) => {
    setExpandedEvidence((prev) => ({
      ...prev,
      [field]: !prev[field],
    }));
  };

  const handleRetryAiExtraction = async () => {
    if (!execution || isRetryingAiRef.current || execution.photos.length === 0) return;

    retryAiAbortControllerRef.current?.abort();
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    retryAiAbortControllerRef.current = controller;
    isRetryingAiRef.current = true;
    setIsRetryingAi(true);

    try {
      const retried = await ocrService.extractAssistedWithFallback(
        execution.photos,
        execution.recognition,
        execution.localParsed,
        {
          aiEnabled: true,
          consentGranted: true,
          signal: controller?.signal,
        },
      );
      if (!isMountedRef.current || controller?.signal.aborted) return;
      setExecutionOverride(retried);
      if (propSessionId || routeParams?.sessionId) {
        updateOcrReviewSessionExecution(activeSessionId, retried);
      }
    } catch {
      // Cancelled or unexpected error — keep existing local OCR & pharmacist draft intact
    } finally {
      if (retryAiAbortControllerRef.current === controller) {
        retryAiAbortControllerRef.current = null;
      }
      isRetryingAiRef.current = false;
      if (isMountedRef.current) {
        setIsRetryingAi(false);
      }
    }
  };

  const handleCheckCatalogue = async () => {
    if (isMatchingCatalogue) return;

    const payload = buildSafeCatalogueMatchRequestFromReview(reconciled, draft);
    if (!payload) {
      updateDraft((prev) => ({
        ...prev,
        catalogueMatchResult: null,
        catalogueMatchUnavailableReason:
          'Resolve conflicting identity fields or enter a medicine name/composition before checking the catalogue.',
      }));
      return;
    }

    matchAbortControllerRef.current?.abort();
    const controller = new AbortController();
    matchAbortControllerRef.current = controller;

    setIsMatchingCatalogue(true);
    try {
      const matchResult = await apiClient.post<CatalogueMatchResult>(
        '/ocr/match-catalogue',
        payload,
        { signal: controller.signal },
      );
      if (!isMountedRef.current || controller.signal.aborted) return;
      updateDraft((prev) => ({
        ...prev,
        hasInteracted: true,
        catalogueMatchResult: matchResult,
        catalogueMatchUnavailableReason: null,
        // Never automatically select a candidate!
        selectedCatalogueCandidate: null,
      }));
    } catch (error) {
      if (!isMountedRef.current || controller.signal.aborted) return;
      const reason =
        error instanceof ApiError && error.statusCode === 401
          ? 'Sign in is required to check existing catalogue records. Your reviewed values remain preserved.'
          : 'Catalogue matching is currently unavailable. You can still continue with your reviewed packaging values.';
      updateDraft((prev) => ({
        ...prev,
        catalogueMatchResult: null,
        catalogueMatchUnavailableReason: reason,
        selectedCatalogueCandidate: null,
      }));
    } finally {
      if (isMountedRef.current && matchAbortControllerRef.current === controller) {
        setIsMatchingCatalogue(false);
      }
    }
  };

  const handleToggleSelectCandidate = (candidate: CatalogueMatchCandidate) => {
    updateDraft((prev) => ({
      ...prev,
      hasInteracted: true,
      isConfirmed: false,
      selectedCatalogueCandidate:
        prev.selectedCatalogueCandidate?.medicineId === candidate.medicineId
          ? null
          : candidate,
    }));
  };

  const handleConfirmAndContinue = () => {
    if (!isAdmin) {
      setConfirmError('Only ADMIN accounts can transfer reviewed records into the Medicine Form.');
      return;
    }
    if (!reviewSummary.canConfirm) {
      setConfirmError(
        reviewSummary.blockReason || 'Please resolve remaining review items before continuing.',
      );
      return;
    }

    try {
      const confirmed = buildConfirmedOcrReviewResult(activeSessionId, execution, draft);
      const completedDraft: OcrReviewDraftState = {
        ...draft,
        hasInteracted: true,
        isConfirmed: true,
      };
      setDraft(completedDraft);

      if (storedSession) {
        confirmOcrReviewSession(activeSessionId, confirmed, completedDraft);
      }

      if (onConfirm) {
        onConfirm(confirmed);
      } else if (navigation) {
        navigation.navigate('AddMedicine', {
          ocrReviewSessionId: activeSessionId,
          ...(routeParams?.returnDealParams ? { returnDealParams: true } : {}),
          ...(routeParams?.invoicePrefillSessionId
            ? { invoicePrefillSessionId: routeParams.invoicePrefillSessionId }
            : {}),
        });
      }
    } catch (err) {
      setConfirmError(
        err instanceof Error ? err.message : 'Unable to confirm review values. Please check your entries.',
      );
    }
  };

  const renderInlineEditor = <K extends ReconciledFieldName>(field: K) => {
    if (editingField !== field) return null;

    const isDosageChoice = field === 'dosageForm';
    const isPackUnitChoice = field === 'packUnit';

    return (
      <View style={styles.inlineEditorBox} testID={`inline-editor-${field}`}>
        <Text style={styles.inlineEditorLabel}>
          Edit {FIELD_DISPLAY_LABELS[field]}
        </Text>

        {isDosageChoice ? (
          <View style={styles.choiceChipGrid}>
            {DOSAGE_FORM_CHOICES.map((opt) => {
              const selected = editingInput === opt;
              return (
                <TouchableOpacity
                  key={opt}
                  style={[styles.choiceChip, selected && styles.choiceChipSelected]}
                  onPress={() => {
                    editingInputRef.current = opt;
                    setEditingInput(opt);
                    setEditingError(null);
                  }}
                  testID={`edit-option-dosageForm-${opt}`}
                >
                  <Text
                    style={[
                      styles.choiceChipText,
                      selected && styles.choiceChipTextSelected,
                    ]}
                  >
                    {DOSAGE_FORM_LABELS[opt]}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>
        ) : isPackUnitChoice ? (
          <View style={styles.choiceChipGrid}>
            {PACK_UNIT_CHOICES.map((opt) => {
              const selected = editingInput === opt;
              return (
                <TouchableOpacity
                  key={opt}
                  style={[styles.choiceChip, selected && styles.choiceChipSelected]}
                  onPress={() => {
                    editingInputRef.current = opt;
                    setEditingInput(opt);
                    setEditingError(null);
                  }}
                  testID={`edit-option-packUnit-${opt}`}
                >
                  <Text
                    style={[
                      styles.choiceChipText,
                      selected && styles.choiceChipTextSelected,
                    ]}
                  >
                    {PACK_UNIT_LABELS[opt]}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>
        ) : (
          <TextInput
            value={editingInput}
            onChangeText={(val) => {
              editingInputRef.current = val;
              setEditingInput(val);
              if (editingError) setEditingError(null);
            }}
            placeholder={getFieldInputPlaceholder(field)}
            keyboardType={
              field === 'packQuantity' || field === 'mrp' ? 'decimal-pad' : 'default'
            }
            multiline={field === 'compositionText'}
            numberOfLines={field === 'compositionText' ? 3 : 1}
            testID={`edit-input-${field}`}
          />
        )}

        {editingError ? (
          <Text style={styles.editorErrorText} testID={`edit-error-${field}`}>
            {editingError}
          </Text>
        ) : null}

        <View style={styles.editorActionsRow}>
          <TouchableOpacity
            style={styles.editorCancelBtn}
            onPress={cancelEditingField}
            testID={`btn-cancel-edit-${field}`}
          >
            <Text style={styles.editorCancelBtnText}>Cancel</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={styles.editorSaveBtn}
            onPress={() => saveEditingField(field)}
            testID={`btn-save-edit-${field}`}
          >
            <Text style={styles.editorSaveBtnText}>Save Field</Text>
          </TouchableOpacity>
        </View>
      </View>
    );
  };

  const renderEvidencePanel = <K extends ReconciledFieldName>(field: K) => {
    if (!expandedEvidence[field]) return null;
    const recField = reconciled.fields[field] as ReconciledField<OcrReviewFieldValueMap[K]>;
    const localFormatted = formatFieldValueForDisplay(field, recField.local.value);
    const aiFormatted = formatFieldValueForDisplay(field, recField.ai.value);
    const isDateRejected = isDateFieldRejectedDueToUncertainty(reconciled, field);

    return (
      <View style={styles.evidenceBox} testID={`evidence-panel-${field}`}>
        <Text style={styles.evidenceTitle}>Original Extraction Evidence</Text>

        <View style={styles.evidenceRow}>
          <Text style={styles.evidenceSourceLabel}>Local OCR:</Text>
          <Text style={styles.evidenceValueText}>
            {localFormatted || 'Not detected'}
            {recField.local.sourceImageIndex !== null
              ? ` (Photo ${recField.local.sourceImageIndex + 1})`
              : ''}
          </Text>
        </View>
        {recField.local.supportingText ? (
          <Text style={styles.evidenceQuoteText}>
            Printed text: “{recField.local.supportingText}”
          </Text>
        ) : null}

        <View style={styles.evidenceRow}>
          <Text style={styles.evidenceSourceLabel}>Gemini AI:</Text>
          <Text style={styles.evidenceValueText}>
            {aiFormatted ||
              (isDateRejected
                ? 'Rejected due to uncertainty (not used)'
                : recField.ai.certainty === 'UNREADABLE'
                  ? 'Unreadable on packaging'
                  : 'Not detected')}
            {recField.ai.sourceImageIndex !== null
              ? ` (Photo ${recField.ai.sourceImageIndex + 1})`
              : ''}
          </Text>
        </View>
        {recField.ai.supportingText ? (
          <Text style={styles.evidenceQuoteText}>
            Printed text: “{recField.ai.supportingText}”
          </Text>
        ) : null}

        {recField.conflictReason ? (
          <Text style={styles.evidenceNoteWarning}>
            Conflict note: {recField.conflictReason}
          </Text>
        ) : null}
        {recField.ambiguityReason ? (
          <Text style={styles.evidenceNoteWarning}>
            Verification note: {recField.ambiguityReason}
          </Text>
        ) : null}
      </View>
    );
  };

  const renderConflictResolutionBox = <K extends ReconciledFieldName>(field: K) => {
    const recField = reconciled.fields[field] as ReconciledField<OcrReviewFieldValueMap[K]>;
    if (recField.status !== 'CONFLICT') return null;

    const resolved = isFieldConflictResolved(reconciled, draft, field);
    const localFormatted = formatFieldValueForDisplay(field, recField.local.value);
    const aiFormatted = formatFieldValueForDisplay(field, recField.ai.value);

    return (
      <View
        style={[
          styles.conflictPanel,
          recField.isCritical && !resolved && styles.conflictPanelCritical,
          resolved && styles.conflictPanelResolved,
        ]}
        testID={`conflict-panel-${field}`}
      >
        <View style={styles.conflictHeaderRow}>
          <Icon
            name={resolved ? 'checkmark-circle' : 'alert-triangle'}
            size={15}
            color={resolved ? colors.successDark : colors.errorDark}
          />
          <Text
            style={[
              styles.conflictHeaderText,
              resolved && styles.conflictHeaderTextResolved,
            ]}
          >
            {resolved
              ? 'Conflict resolved (original sources preserved)'
              : recField.isCritical
                ? 'Critical conflict — manual resolution required'
                : 'Conflicting values — choose or edit'}
          </Text>
        </View>

        {recField.conflictReason ? (
          <Text style={styles.conflictReasonText}>{recField.conflictReason}</Text>
        ) : null}

        <View style={styles.conflictSourcesCol}>
          <View style={styles.conflictSourceCard}>
            <Text style={styles.conflictSourceTag}>Local OCR</Text>
            <Text style={styles.conflictSourceValue}>
              {localFormatted || 'Not detected'}
            </Text>
          </View>
          <View style={styles.conflictSourceCard}>
            <Text style={styles.conflictSourceTag}>Gemini AI</Text>
            <Text style={styles.conflictSourceValue}>
              {aiFormatted || 'Not detected'}
            </Text>
          </View>
        </View>

        <View style={styles.conflictActionsRow}>
          {recField.local.value !== null ? (
            <TouchableOpacity
              style={styles.conflictActionBtn}
              onPress={() => resolveConflictWithSource(field, 'LOCAL')}
              testID={`btn-resolve-local-${field}`}
            >
              <Text style={styles.conflictActionBtnText}>Use Local OCR</Text>
            </TouchableOpacity>
          ) : null}
          {recField.ai.value !== null ? (
            <TouchableOpacity
              style={styles.conflictActionBtn}
              onPress={() => resolveConflictWithSource(field, 'AI')}
              testID={`btn-resolve-ai-${field}`}
            >
              <Text style={styles.conflictActionBtnText}>Use AI Value</Text>
            </TouchableOpacity>
          ) : null}
          <TouchableOpacity
            style={styles.conflictManualBtn}
            onPress={() => startEditingField(field)}
            testID={`btn-resolve-manual-${field}`}
          >
            <Text style={styles.conflictManualBtnText}>Enter Manually</Text>
          </TouchableOpacity>
        </View>
      </View>
    );
  };

  const renderFieldRow = <K extends ReconciledFieldName>(
    field: K,
    options?: {
      isPrimaryHeading?: boolean;
      extraSubtext?: string | null;
      customValueContent?: React.ReactNode;
    },
  ) => {
    const recField = reconciled.fields[field] as ReconciledField<OcrReviewFieldValueMap[K]>;
    const edit = draft.edits[field];
    const effectiveValue = getEffectiveFieldValue(reconciled, draft, field);
    const formattedValue = formatFieldValueForDisplay(field, effectiveValue);
    const isDateRejected = isDateFieldRejectedDueToUncertainty(reconciled, field);
    const isUnreadable =
      effectiveValue === null && recField.ai.certainty === 'UNREADABLE';
    const isConflictUnresolved =
      recField.status === 'CONFLICT' && !isFieldConflictResolved(reconciled, draft, field);
    const needsRejectedDateVerification =
      isDateRejected && !isConflictUnresolved && !draft.verifiedFields[field] && !edit;
    const isVerifiedRejectedDate =
      isDateRejected && Boolean(draft.verifiedFields[field]) && !edit;
    const needsAiVerification =
      !isDateRejected &&
      recField.status === 'AI_ONLY' &&
      recField.value !== null &&
      !draft.verifiedFields[field] &&
      !edit;
    const isVerifiedAi =
      !isDateRejected &&
      recField.status === 'AI_ONLY' &&
      Boolean(draft.verifiedFields[field]) &&
      !edit;
    const needsVerification = needsAiVerification || needsRejectedDateVerification;
    const isVerifiedField = isVerifiedAi || isVerifiedRejectedDate;

    const statusLabel =
      isDateRejected && !edit
        ? effectiveValue !== null
          ? 'Local OCR — verify'
          : 'Date rejected — verify'
        : getReconciliationStatusLabel(recField.status);
    const statusVariant =
      isDateRejected && !edit
        ? 'warning'
        : getFieldStatusBadgeVariant(recField.status, recField.isCritical);

    return (
      <View
        key={field}
        style={[
          styles.fieldBlock,
          isConflictUnresolved && recField.isCritical && styles.fieldBlockCriticalConflict,
          needsRejectedDateVerification && styles.fieldBlockRejectedDate,
        ]}
        testID={`review-field-${field}`}
      >
        <View style={styles.fieldTopRow}>
          <Text style={styles.fieldLabel}>{FIELD_DISPLAY_LABELS[field]}</Text>
          <View style={styles.fieldActionRow}>
            <TouchableOpacity
              style={styles.fieldActionBtn}
              onPress={() => startEditingField(field)}
              accessibilityRole="button"
              accessibilityLabel={`Edit ${FIELD_DISPLAY_LABELS[field]}`}
              testID={`btn-edit-${field}`}
            >
              <Icon name="edit" size={13} color={colors.primary} />
              <Text style={styles.fieldActionText}>
                {formattedValue ? 'Edit' : 'Enter'}
              </Text>
            </TouchableOpacity>

            {edit ? (
              <TouchableOpacity
                style={styles.fieldRevertBtn}
                onPress={() => revertFieldEdit(field)}
                testID={`btn-revert-${field}`}
              >
                <Text style={styles.fieldRevertText}>Revert</Text>
              </TouchableOpacity>
            ) : null}
          </View>
        </View>

        {/* Formatted Field Value */}
        {options?.customValueContent ? (
          options.customValueContent
        ) : formattedValue ? (
          <Text
            style={
              options?.isPrimaryHeading ? styles.medicineNameHeading : styles.fieldValueText
            }
            testID={
              options?.isPrimaryHeading
                ? 'review-medicine-name-heading'
                : `review-value-${field}`
            }
          >
            {formattedValue}
          </Text>
        ) : (
          <Text
            style={[
              styles.fieldEmptyValue,
              isDateRejected && !edit && styles.fieldRejectedDateText,
            ]}
            testID={`review-value-${field}`}
          >
            {isConflictUnresolved
              ? 'Conflict — select or enter value'
              : isUnreadable && !edit
                ? 'Unreadable on packaging — enter manually'
                : isDateRejected && !edit
                  ? 'Date rejected due to uncertainty — enter manually'
                  : 'Not detected'}
          </Text>
        )}

        {options?.extraSubtext ? (
          <Text style={styles.fieldExtraSubtext} testID={`review-subtext-${field}`}>
            {options.extraSubtext}
          </Text>
        ) : null}

        {/* Status, Edit Indicator & Evidence Controls */}
        <View style={styles.fieldMetaRow}>
          <Badge
            label={statusLabel}
            variant={statusVariant}
            testID={`status-badge-${field}`}
          />

          {edit ? (
            <Badge
              label={
                edit.resolution === 'MANUALLY_EDITED'
                  ? 'Manually edited'
                  : edit.resolution === 'RESOLVED_LOCAL'
                    ? 'Resolved (Local OCR)'
                    : 'Resolved (AI)'
              }
              variant="primary"
              testID={`edited-badge-${field}`}
            />
          ) : null}

          {isVerifiedField ? (
            <Badge
              label="Verified"
              variant="success"
              testID={`verified-badge-${field}`}
            />
          ) : null}

          {needsVerification ? (
            <TouchableOpacity
              style={styles.verifyInlineBtn}
              onPress={() => toggleVerifyField(field)}
              testID={`btn-verify-${field}`}
            >
              <Icon name="check" size={12} color={colors.primaryDark} />
              <Text style={styles.verifyInlineBtnText}>Mark Verified</Text>
            </TouchableOpacity>
          ) : null}

          <TouchableOpacity
            style={styles.evidenceToggleBtn}
            onPress={() => toggleEvidence(field)}
            testID={`btn-evidence-${field}`}
          >
            <Text style={styles.evidenceToggleText}>
              {expandedEvidence[field] ? 'Hide evidence' : 'View evidence'}
            </Text>
          </TouchableOpacity>
        </View>

        {/* Ambiguity cue for dates or uncertain fields */}
        {recField.ambiguityReason && !edit ? (
          <Text style={styles.ambiguityCueText} testID={`ambiguity-note-${field}`}>
            Verify: {recField.ambiguityReason}
          </Text>
        ) : null}

        {renderConflictResolutionBox(field)}
        {renderInlineEditor(field)}
        {renderEvidencePanel(field)}
      </View>
    );
  };

  const effectiveCompositionEdited = Boolean(draft.edits.compositionText);
  const showStructuredIngredientTable =
    !effectiveCompositionEdited && formattedIngredients.length > 0;

  const effectiveMrp = getEffectiveFieldValue(reconciled, draft, 'mrp');
  const mrpPriceBasisText = getMrpPriceBasisDisplay(
    effectiveMrp,
    reconciled.originalAi?.extracted.mrp.value ?? null,
  );
  const effectiveDosageForm = getEffectiveFieldValue(reconciled, draft, 'dosageForm');

  return (
    <AppScreen
      headerProps={{
        title: 'Review Extracted Medicine',
        subtitle: getExtractionSourceSubtitle(execution),
        showBack: true,
        onBack: handleBack,
      }}
      scrollable={true}
      contentContainerStyle={styles.scrollContent}
      testID="ocr-review-screen"
    >
      {/* Review Status & Context Banner */}
      <Card style={styles.statusCard} testID="ocr-review-status-card">
        <View style={styles.statusHeaderRow}>
          <Text style={styles.statusTitle}>Extraction Review Status</Text>
          <Badge
            label={reviewSummary.statusLabel}
            variant={getReviewStatusBadgeVariant(reviewSummary.status)}
            testID="ocr-review-overall-status"
          />
        </View>

        <Text style={styles.disclaimerText} testID="ocr-review-disclaimer">
          Pharmacist verification is required before saving to the catalogue. Confirmed values will open in the Medicine Form for final review.
        </Text>

        {execution.fallbackUsed ? (() => {
          const canRetryAi =
            (execution.fallbackRetryable ?? isFallbackReasonRetryable(execution.fallbackReason)) &&
            execution.photos.length > 0;
          const isConfigOrQuotaIssue =
            execution.fallbackReason === 'QUOTA_EXCEEDED' ||
            execution.fallbackReason === 'AUTH_OR_CONFIG_ERROR';
          return (
            <View
              style={isConfigOrQuotaIssue ? styles.warningBanner : styles.infoBanner}
              testID="review-fallback-banner"
            >
              <Icon
                name={isConfigOrQuotaIssue ? 'warning' : 'info'}
                size={16}
                color={isConfigOrQuotaIssue ? colors.warningDark : colors.info}
              />
              <View style={{ flex: 1, gap: 4 }}>
                <Text
                  style={[
                    isConfigOrQuotaIssue ? styles.warningBannerText : styles.infoBannerText,
                    { fontWeight: fontWeights.bold },
                  ]}
                  testID="review-fallback-title"
                >
                  {getFallbackBannerTitle(execution)}
                </Text>
                <Text
                  style={isConfigOrQuotaIssue ? styles.warningBannerText : styles.infoBannerText}
                >
                  {execution.fallbackMessage ||
                    'AI extraction was unavailable. Showing local on-device OCR extraction for review.'}
                </Text>
                {isRetryingAi ? (
                  <LoadingIndicator size="small" message="Retrying AI extraction..." />
                ) : canRetryAi ? (
                  <View style={{ flexDirection: 'row', marginTop: 4 }}>
                    <TouchableOpacity
                      style={styles.retryAiBtn}
                      onPress={() => void handleRetryAiExtraction()}
                      disabled={isRetryingAi}
                      testID="btn-retry-ai-extraction"
                    >
                      <Text style={styles.retryAiBtnText}>Retry AI Extraction</Text>
                    </TouchableOpacity>
                  </View>
                ) : null}
              </View>
            </View>
          );
        })() : null}

        {reconciled.overallStatus === 'NO_DATA' ? (
          <View style={styles.warningBanner} testID="review-no-data-banner">
            <Icon name="warning" size={16} color={colors.warningDark} />
            <Text style={styles.warningBannerText}>
              No usable medicine details were detected from the photos. You may enter fields manually below or return to capture clearer packaging photographs.
            </Text>
          </View>
        ) : null}

        {reviewSummary.unresolvedCriticalConflicts.length > 0 ? (
          <View
            style={styles.criticalAlertBanner}
            testID="review-critical-conflict-banner"
            accessibilityRole="alert"
          >
            <Icon name="alert-triangle" size={16} color={colors.errorDark} />
            <Text style={styles.criticalAlertText}>
              {reviewSummary.unresolvedCriticalConflicts.length} critical{' '}
              {reviewSummary.unresolvedCriticalConflicts.length === 1
                ? 'conflict requires'
                : 'conflicts require'}{' '}
              manual resolution before continuing:{' '}
              {reviewSummary.unresolvedCriticalConflicts
                .map((fieldName) => FIELD_DISPLAY_LABELS[fieldName] ?? fieldName)
                .join(', ')}
              .
            </Text>
          </View>
        ) : null}
        {reconciled.validationWarnings.length > 0 ? (
          <View style={styles.criticalAlertBanner} testID="review-validation-warnings-card">
            <Icon name="warning" size={16} color={colors.errorDark} />
            <View style={{ flex: 1 }}>
              <Text style={styles.criticalAlertText}>
                Validation warnings detected ({reconciled.validationWarnings.length}) — verify carefully:
              </Text>
              {reconciled.validationWarnings.map((warning, idx) => (
                <Text
                  key={`${warning.code}-${warning.field}-${idx}`}
                  style={styles.criticalAlertText}
                  testID={`review-validation-warning-${warning.code}`}
                >
                  • {warning.message}
                </Text>
              ))}
            </View>
          </View>
        ) : null}

        {execution.aiResponse?.documentClassification &&
        (execution.aiResponse.documentClassification.documentType === 'PURCHASE_INVOICE' ||
          execution.aiResponse.documentClassification.documentType === 'UNRECOGNIZED') ? (
          <View style={styles.criticalAlertBanner} testID="review-document-mismatch-banner">
            <Icon name="warning" size={16} color={colors.errorDark} />
            <View style={{ flex: 1, gap: 4 }}>
              <Text style={styles.criticalAlertText}>
                {execution.aiResponse.documentClassification.documentType === 'PURCHASE_INVOICE'
                  ? 'This photo looks like a Purchase Invoice rather than medicine packaging.'
                  : 'Document type could not be verified as medicine packaging.'}{' '}
                {execution.aiResponse.documentClassification.reason ?? ''}
              </Text>
              {isAdmin &&
              execution.aiResponse.documentClassification.documentType === 'PURCHASE_INVOICE' &&
              navigation ? (
                <TouchableOpacity
                  onPress={() => navigation.navigate('PurchaseInvoice')}
                  testID="btn-switch-to-purchase-invoice"
                >
                  <Text style={[styles.criticalAlertText, { textDecorationLine: 'underline' }]}>
                    Open Purchase Invoice Scanner instead →
                  </Text>
                </TouchableOpacity>
              ) : null}
            </View>
          </View>
        ) : null}

        {execution.aiResponse?.privacyNotice ? (
          <View style={{ marginTop: spacing.xs }} testID="review-ai-privacy-notice">
            <Text style={styles.photoStripHint}>{execution.aiResponse.privacyNotice}</Text>
          </View>
        ) : null}
      </Card>
      <SectionHeader title="Packaging Photographs" />
      <Card style={styles.sectionCard} testID="ocr-review-photos-card">
        {execution.photos.length === 0 ? (
          <View style={styles.missingPhotosBox} testID="review-photos-empty">
            <Icon name="image" size={22} color={colors.textMuted} />
            <Text style={styles.missingPhotosText}>
              No packaging photograph attached to this review session.
            </Text>
          </View>
        ) : (
          <>
            <Text style={styles.photoStripHint}>
              Tap a photograph to enlarge and compare against extracted values.
            </Text>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.photoThumbRow}
            >
              {execution.photos.map((photo, idx) => (
                <TouchableOpacity
                  key={`${photo.uri}-${idx}`}
                  style={styles.photoThumbCard}
                  onPress={() => {
                    setPreviewIndex(idx);
                    setPreviewVisible(true);
                  }}
                  accessibilityRole="button"
                  accessibilityLabel={`Inspect ${photo.label || `photo ${idx + 1}`}`}
                  testID={`review-photo-thumb-${idx}`}
                >
                  <Image
                    source={{ uri: photo.uri }}
                    style={styles.photoThumbImage}
                    resizeMode="cover"
                  />
                  <Text style={styles.photoThumbLabel} numberOfLines={1}>
                    {photo.label || `Photo ${idx + 1}`}
                  </Text>
                </TouchableOpacity>
              ))}
            </ScrollView>
          </>
        )}
      </Card>

      {/* Section A: Medicine Identity */}
      <SectionHeader title="Medicine Identity" />
      <Card style={styles.sectionCard} testID="section-medicine-identity">
        {renderFieldRow('medicineName', { isPrimaryHeading: true })}

        <View style={styles.fieldDivider} />

        {renderFieldRow('compositionText', {
          customValueContent: showStructuredIngredientTable ? (
            <View style={styles.ingredientTable} testID="review-ingredients-table">
              <View style={styles.ingredientTableHeader}>
                <Text style={[styles.ingredientHeaderCell, styles.ingredientColName]}>
                  Ingredient
                </Text>
                <Text style={[styles.ingredientHeaderCell, styles.ingredientColStrength]}>
                  Strength
                </Text>
              </View>
              {formattedIngredients.map((row, idx) => {
                const resolvedIng = reconciled.resolvedComposition?.ingredients[idx];
                const resolutionBadgeLabel =
                  resolvedIng?.resolutionStatus === 'RESOLVED_EXACT' ||
                  resolvedIng?.resolutionStatus === 'RESOLVED_SYNONYM'
                    ? `Salt: ${resolvedIng.resolvedSaltName}`
                    : resolvedIng?.resolutionStatus === 'AMBIGUOUS'
                      ? 'Ambiguous salt — select manually'
                      : resolvedIng?.resolutionStatus === 'MISSING_STRENGTH'
                        ? 'Strength missing — enter manually'
                        : resolvedIng?.resolutionStatus === 'UNRESOLVED'
                          ? 'Unresolved salt — verify in form'
                          : null;
                return (
                  <View
                    key={row.key}
                    style={[
                      styles.ingredientTableRow,
                      idx === formattedIngredients.length - 1 && styles.ingredientTableRowLast,
                    ]}
                    testID={`review-ingredient-row-${idx}`}
                  >
                    <View style={styles.ingredientColName}>
                      <Text style={styles.ingredientCellText}>
                        {row.ingredientLabel}
                      </Text>
                      {resolutionBadgeLabel ? (
                        <Text
                          style={[
                            styles.ingredientCountFooter,
                            {
                              color:
                                resolvedIng?.resolutionStatus === 'RESOLVED_EXACT' ||
                                resolvedIng?.resolutionStatus === 'RESOLVED_SYNONYM'
                                  ? colors.successDark
                                  : colors.warningDark,
                              marginTop: 2,
                            },
                          ]}
                          testID={`review-ingredient-resolution-${idx}`}
                        >
                          {resolutionBadgeLabel}
                        </Text>
                      ) : null}
                    </View>
                    <Text
                      style={[
                        styles.ingredientStrengthText,
                        styles.ingredientColStrength,
                        row.hasMissingStrength && styles.ingredientMissingStrength,
                      ]}
                    >
                      {row.strengthLabel || 'Not printed'}
                    </Text>
                  </View>
                );
              })}
              {reconciled.resolvedComposition?.matchedComposition ? (
                <Text
                  style={[styles.ingredientCountFooter, { color: colors.successDark, marginTop: 4 }]}
                  testID="review-matched-composition-banner"
                >
                  Matches existing composition: {reconciled.resolvedComposition.matchedComposition.displayText}
                </Text>
              ) : null}
              {execution.aiResponse?.extracted.concentrationBasis?.value?.rawText ||
              execution.localParsed.concentrationBasis?.value?.rawText ? (
                <Text style={styles.ingredientCountFooter} testID="review-concentration-basis">
                  Concentration basis:{' '}
                  {execution.aiResponse?.extracted.concentrationBasis?.value?.rawText ??
                    execution.localParsed.concentrationBasis?.value?.rawText}
                </Text>
              ) : null}
              {execution.aiResponse?.extracted.containerType?.value?.container ||
              execution.localParsed.containerType?.value ? (
                <Text style={styles.ingredientCountFooter} testID="review-container-type">
                  Container:{' '}
                  {execution.aiResponse?.extracted.containerType?.value?.rawText ??
                    execution.aiResponse?.extracted.containerType?.value?.container ??
                    execution.localParsed.containerType?.value}
                </Text>
              ) : null}
              <Text style={styles.ingredientCountFooter} testID="review-ingredient-count">
                {formattedIngredients.length}{' '}
                {formattedIngredients.length === 1 ? 'ingredient' : 'ingredients'}
              </Text>
            </View>
          ) : undefined,
        })}

        <View style={styles.fieldDivider} />
        {renderFieldRow('strength')}

        <View style={styles.fieldDivider} />
        {renderFieldRow('dosageForm')}
      </Card>

      {/* Section B: Packaging Information */}
      <SectionHeader title="Packaging Information" />
      <Card style={styles.sectionCard} testID="section-packaging">
        {packagingHierarchy?.hasMultiTierHierarchy && packagingHierarchy.hierarchyDisplay ? (
          <View style={styles.hierarchyCallout} testID="review-packaging-hierarchy">
            <Text style={styles.hierarchyLabel}>Printed Packaging Hierarchy</Text>
            <Text style={styles.hierarchyValue} testID="review-packaging-hierarchy-value">
              {packagingHierarchy.hierarchyDisplay}
            </Text>
            {packagingHierarchy.outerCartonLabel ? (
              <Text style={styles.hierarchyDetail}>{packagingHierarchy.outerCartonLabel}</Text>
            ) : null}
            {packagingHierarchy.innerPackLabel ? (
              <Text style={styles.hierarchyDetail}>{packagingHierarchy.innerPackLabel}</Text>
            ) : null}
            {isAdmin && packagingHierarchy.mrpPriceBasisLabel ? (
              <Text style={styles.hierarchyDetail}>
                MRP price basis: {packagingHierarchy.mrpPriceBasisLabel}
              </Text>
            ) : null}
          </View>
        ) : null}

        {renderFieldRow('packQuantity')}
        <View style={styles.fieldDivider} />
        {renderFieldRow('packUnit')}
        <View style={styles.fieldDivider} />
        <View style={styles.packagingDosageSummary} testID="review-packaging-dosage-form">
          <Text style={styles.fieldLabel}>Dosage Form</Text>
          <Text style={styles.fieldValueText}>
            {effectiveDosageForm
              ? formatFieldValueForDisplay('dosageForm', effectiveDosageForm)
              : 'Not detected'}
          </Text>
        </View>
      </Card>

      {/* Section C: Batch & Shelf-Life */}
      <SectionHeader title="Batch & Shelf-Life" />
      <Card style={styles.sectionCard} testID="section-batch-shelf-life">
        {renderFieldRow('batchNumber')}
        <View style={styles.fieldDivider} />
        {renderFieldRow('manufacturingDate')}
        <View style={styles.fieldDivider} />
        {renderFieldRow('expiryDate')}
      </Card>

      {/* Section D: Commercial Information */}
      <SectionHeader title="Commercial Information" />
      <Card style={styles.sectionCard} testID="section-commercial">
        {isAdmin ? (
          <>
            {renderFieldRow('mrp', {
              extraSubtext:
                effectiveMrp && mrpPriceBasisText
                  ? `Price basis: ${mrpPriceBasisText}`
                  : effectiveMrp
                    ? formatOcrMrpDisplay(effectiveMrp)
                      ? 'Maximum Retail Price'
                      : null
                    : null,
            })}
            <View style={styles.fieldDivider} />
          </>
        ) : (
          <View
            style={styles.restrictedNotice}
            testID="employee-commercial-restricted-notice"
          >
            <Icon name="lock" size={15} color={colors.textSecondary} />
            <Text style={styles.restrictedNoticeText}>
              Commercial pricing details (MRP) and medicine creation are visible to ADMIN accounts only.
            </Text>
          </View>
        )}

        {renderFieldRow('manufacturer')}
        <View style={styles.fieldDivider} />
        {renderFieldRow('marketer')}
      </Card>

      {/* Phase 3.1 Catalogue Matching Section (Separate from Extraction) */}
      <SectionHeader title="Catalogue Matching" />
      <Card style={styles.sectionCard} testID="section-catalogue-matching">
        <Text style={styles.catalogueHelpText}>
          Optionally check if this medicine already exists in the pharmacy catalogue using your reviewed non-conflicting fields. Selection is always manual.
        </Text>

        <TouchableOpacity
          style={[
            styles.catalogueCheckBtn,
            isMatchingCatalogue && styles.catalogueCheckBtnDisabled,
          ]}
          onPress={handleCheckCatalogue}
          disabled={isMatchingCatalogue}
          testID="btn-check-catalogue"
        >
          {isMatchingCatalogue ? (
            <LoadingIndicator size="small" color={colors.primary} />
          ) : (
            <Icon name="search" size={16} color={colors.primary} />
          )}
          <Text style={styles.catalogueCheckBtnText}>
            {isMatchingCatalogue ? 'Checking Catalogue...' : 'Check Existing Catalogue'}
          </Text>
        </TouchableOpacity>

        {draft.catalogueMatchUnavailableReason ? (
          <View style={styles.infoBanner} testID="catalogue-match-unavailable">
            <Icon name="info" size={15} color={colors.info} />
            <Text style={styles.infoBannerText}>
              {draft.catalogueMatchUnavailableReason}
            </Text>
          </View>
        ) : null}

        {draft.catalogueMatchResult ? (
          <View style={styles.catalogueResultsBox} testID="catalogue-match-results">
            <View style={styles.catalogueOutcomeRow}>
              <Text style={styles.catalogueOutcomeLabel}>Match Outcome</Text>
              <Badge
                label={
                  CATALOGUE_OUTCOME_LABELS[draft.catalogueMatchResult.outcome] ??
                  draft.catalogueMatchResult.outcome
                }
                variant={
                  draft.catalogueMatchResult.outcome === 'EXACT_MATCH'
                    ? 'success'
                    : draft.catalogueMatchResult.outcome === 'NO_MATCH'
                      ? 'secondary'
                      : 'warning'
                }
                testID="catalogue-outcome-badge"
              />
            </View>

            {draft.catalogueMatchResult.candidates.length === 0 ? (
              <Text style={styles.catalogueEmptyText} testID="catalogue-no-candidates">
                No matching catalogue records found. You can continue to create a new medicine entry.
              </Text>
            ) : (
              draft.catalogueMatchResult.candidates.map((candidate, idx) => {
                const isSelected =
                  draft.selectedCatalogueCandidate?.medicineId === candidate.medicineId;
                return (
                  <View
                    key={candidate.medicineId}
                    style={[
                      styles.candidateCard,
                      isSelected && styles.candidateCardSelected,
                    ]}
                    testID={`catalogue-candidate-${idx}`}
                  >
                    <View style={styles.candidateHeaderRow}>
                      <Text style={styles.candidateName}>{candidate.name}</Text>
                      <Badge
                        label={CANDIDATE_CLASS_LABELS[candidate.classification]}
                        variant={
                          candidate.classification === 'EXACT_MATCH'
                            ? 'success'
                            : candidate.classification === 'INCOMPATIBLE'
                              ? 'error'
                              : 'warning'
                        }
                      />
                    </View>
                    <Text style={styles.candidateMeta}>
                      {candidate.composition.displayText}
                    </Text>
                    <Text style={styles.candidateSubMeta}>
                      {DOSAGE_FORM_LABELS[candidate.form] ?? candidate.form} •{' '}
                      {candidate.packQuantity}{' '}
                      {PACK_UNIT_LABELS[candidate.packUnit] ?? candidate.packUnit} •{' '}
                      {candidate.manufacturer.name}
                    </Text>

                    {candidate.lasaWarnings.length > 0 ? (
                      <View
                        style={styles.lasaWarningBox}
                        testID={`lasa-warning-${idx}`}
                      >
                        <Icon name="alert-triangle" size={14} color={colors.errorDark} />
                        <View style={styles.lasaTextCol}>
                          {candidate.lasaWarnings.map((warn, wIdx) => (
                            <Text key={wIdx} style={styles.lasaWarningText}>
                              LASA Safety Warning: {warn}
                            </Text>
                          ))}
                        </View>
                      </View>
                    ) : null}

                    {candidate.criticalMismatches.length > 0 ? (
                      <View style={styles.mismatchList}>
                        {candidate.criticalMismatches.map((mm, mIdx) => (
                          <Text key={mIdx} style={styles.mismatchText}>
                            • {mm.message}
                          </Text>
                        ))}
                      </View>
                    ) : null}

                    {candidate.classification !== 'INCOMPATIBLE' ? (
                      <TouchableOpacity
                        style={[
                          styles.selectCandidateBtn,
                          isSelected && styles.selectCandidateBtnSelected,
                        ]}
                        onPress={() => handleToggleSelectCandidate(candidate)}
                        testID={`btn-select-candidate-${idx}`}
                      >
                        <Text
                          style={[
                            styles.selectCandidateBtnText,
                            isSelected && styles.selectCandidateBtnTextSelected,
                          ]}
                        >
                          {isSelected ? 'Selected — Tap to Clear' : 'Select Candidate'}
                        </Text>
                      </TouchableOpacity>
                    ) : null}
                  </View>
                );
              })
            )}
          </View>
        ) : null}
      </Card>

      {/* Confirmation Footer */}
      <View style={styles.footerContainer}>
        {confirmError ? (
          <View style={styles.criticalAlertBanner} testID="review-confirm-error">
            <Icon name="warning" size={16} color={colors.errorDark} />
            <Text style={styles.criticalAlertText}>{confirmError}</Text>
          </View>
        ) : null}

        {reviewSummary.blockReason ? (
          <View style={styles.blockReasonBanner} testID="confirm-block-reason">
            <Icon name="info" size={16} color={colors.warningDark} />
            <Text style={styles.blockReasonText}>{reviewSummary.blockReason}</Text>
          </View>
        ) : null}

        {isAdmin ? (
          <PrimaryButton
            title="Confirm & Continue"
            onPress={handleConfirmAndContinue}
            disabled={!reviewSummary.canConfirm}
            size="lg"
            testID="btn-confirm-continue"
          />
        ) : (
          <View style={styles.restrictedNotice} testID="employee-confirm-restricted">
            <Icon name="lock" size={15} color={colors.textSecondary} />
            <Text style={styles.restrictedNoticeText}>
              Adding or updating medicines in the catalogue requires an ADMIN account.
            </Text>
          </View>
        )}

        <TouchableOpacity
          style={styles.secondaryBackBtn}
          onPress={handleBack}
          testID="btn-review-back"
        >
          <Text style={styles.secondaryBackBtnText}>Back (Keep Edits)</Text>
        </TouchableOpacity>
      </View>

      {/* Enlarged Multi-Photo Packaging Preview Modal */}
      <OcrPhotoPreviewModal
        visible={previewVisible}
        photos={execution.photos}
        initialIndex={previewIndex}
        onClose={() => setPreviewVisible(false)}
      />
    </AppScreen>
  );
};

const styles = StyleSheet.create({
  scrollContent: {
    padding: spacing.base,
    paddingBottom: spacing.xxl * 2,
  },
  statusCard: {
    padding: spacing.base,
    marginBottom: spacing.base,
    borderRadius: borderRadius.lg,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    gap: spacing.sm,
  },
  statusHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: spacing.xs,
  },
  statusTitle: {
    fontSize: fontSizes.sm,
    fontWeight: fontWeights.bold,
    color: colors.textPrimary,
  },
  disclaimerText: {
    fontSize: fontSizes.xs,
    color: colors.textSecondary,
    lineHeight: 17,
  },
  sectionCard: {
    padding: spacing.base,
    marginBottom: spacing.base,
    borderRadius: borderRadius.lg,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
  },
  infoBanner: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.xs + 2,
    backgroundColor: colors.infoLight,
    borderRadius: borderRadius.md,
    padding: spacing.sm,
    marginTop: spacing.xs,
  },
  infoBannerText: {
    flex: 1,
    fontSize: fontSizes.xs,
    color: '#075985',
    lineHeight: 17,
  },
  retryAiBtn: {
    backgroundColor: colors.primary,
    paddingHorizontal: spacing.sm,
    paddingVertical: 6,
    borderRadius: borderRadius.md,
  },
  retryAiBtnText: {
    fontSize: fontSizes.xs,
    fontWeight: fontWeights.semibold,
    color: '#FFFFFF',
  },
  warningBanner: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.xs + 2,
    backgroundColor: colors.warningLight,
    borderRadius: borderRadius.md,
    padding: spacing.sm,
    marginTop: spacing.xs,
  },
  warningBannerText: {
    flex: 1,
    fontSize: fontSizes.xs,
    color: colors.warningDark,
    lineHeight: 17,
  },
  criticalAlertBanner: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.xs + 2,
    backgroundColor: colors.errorLight,
    borderWidth: 1,
    borderColor: '#FECACA',
    borderRadius: borderRadius.md,
    padding: spacing.sm,
    marginTop: spacing.xs,
  },
  criticalAlertText: {
    flex: 1,
    fontSize: fontSizes.xs,
    fontWeight: fontWeights.semibold,
    color: colors.errorDark,
    lineHeight: 17,
  },
  photoStripHint: {
    fontSize: fontSizes.xs,
    color: colors.textSecondary,
    marginBottom: spacing.sm,
  },
  photoThumbRow: {
    gap: spacing.sm,
  },
  photoThumbCard: {
    width: 112,
    borderRadius: borderRadius.md,
    borderWidth: 1,
    borderColor: colors.border,
    overflow: 'hidden',
    backgroundColor: colors.surfaceMuted,
  },
  photoThumbImage: {
    width: '100%',
    height: 76,
    backgroundColor: colors.border,
  },
  photoThumbLabel: {
    fontSize: 11,
    fontWeight: fontWeights.medium,
    color: colors.textPrimary,
    paddingHorizontal: 6,
    paddingVertical: 5,
    backgroundColor: colors.surface,
  },
  missingPhotosBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingVertical: spacing.sm,
  },
  missingPhotosText: {
    flex: 1,
    fontSize: fontSizes.xs,
    color: colors.textSecondary,
  },
  fieldBlock: {
    paddingVertical: spacing.xs,
    gap: 6,
  },
  fieldBlockCriticalConflict: {
    borderLeftWidth: 3,
    borderLeftColor: colors.error,
    paddingLeft: spacing.sm,
  },
  fieldBlockRejectedDate: {
    borderLeftWidth: 3,
    borderLeftColor: colors.warning,
    paddingLeft: spacing.sm,
  },
  fieldRejectedDateText: {
    color: colors.warningDark,
    fontWeight: fontWeights.medium,
  },
  fieldDivider: {
    height: 1,
    backgroundColor: colors.borderLight,
    marginVertical: spacing.sm,
  },
  fieldTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
  },
  fieldLabel: {
    fontSize: fontSizes.xs,
    fontWeight: fontWeights.semibold,
    color: colors.textSecondary,
    textTransform: 'uppercase',
    letterSpacing: 0.4,
    flex: 1,
  },
  fieldActionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  fieldActionBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingVertical: 2,
    paddingHorizontal: 6,
  },
  fieldActionText: {
    fontSize: fontSizes.xs,
    fontWeight: fontWeights.semibold,
    color: colors.primary,
  },
  fieldRevertBtn: {
    paddingVertical: 2,
    paddingHorizontal: 6,
  },
  fieldRevertText: {
    fontSize: fontSizes.xs,
    fontWeight: fontWeights.medium,
    color: colors.textSecondary,
  },
  medicineNameHeading: {
    fontSize: fontSizes.xl,
    fontWeight: fontWeights.bold,
    color: colors.textPrimary,
    lineHeight: 28,
  },
  fieldValueText: {
    fontSize: fontSizes.base,
    fontWeight: fontWeights.semibold,
    color: colors.textPrimary,
    lineHeight: 22,
  },
  fieldEmptyValue: {
    fontSize: fontSizes.sm,
    color: colors.textMuted,
    fontStyle: 'italic',
  },
  fieldExtraSubtext: {
    fontSize: fontSizes.xs,
    color: colors.textSecondary,
  },
  fieldMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: spacing.xs + 2,
    marginTop: 2,
  },
  verifyInlineBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: colors.primaryLight,
    borderWidth: 1,
    borderColor: '#A7F3D0',
    borderRadius: borderRadius.full,
    paddingHorizontal: spacing.sm,
    paddingVertical: 3,
  },
  verifyInlineBtnText: {
    fontSize: fontSizes.xs,
    fontWeight: fontWeights.semibold,
    color: colors.primaryDark,
  },
  evidenceToggleBtn: {
    paddingVertical: 2,
    paddingHorizontal: 4,
  },
  evidenceToggleText: {
    fontSize: fontSizes.xs,
    fontWeight: fontWeights.medium,
    color: colors.textLink,
  },
  ambiguityCueText: {
    fontSize: fontSizes.xs,
    color: colors.warningDark,
    marginTop: 2,
  },
  ingredientTable: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: borderRadius.md,
    overflow: 'hidden',
    marginTop: 2,
  },
  ingredientTableHeader: {
    flexDirection: 'row',
    backgroundColor: colors.surfaceMuted,
    paddingHorizontal: spacing.sm + 2,
    paddingVertical: spacing.xs + 2,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  ingredientHeaderCell: {
    fontSize: fontSizes.xs,
    fontWeight: fontWeights.bold,
    color: colors.textSecondary,
    textTransform: 'uppercase',
    letterSpacing: 0.3,
  },
  ingredientTableRow: {
    flexDirection: 'row',
    paddingHorizontal: spacing.sm + 2,
    paddingVertical: spacing.sm,
    borderBottomWidth: 1,
    borderBottomColor: colors.borderLight,
    backgroundColor: colors.surface,
    gap: spacing.sm,
  },
  ingredientTableRowLast: {
    borderBottomWidth: 0,
  },
  ingredientColName: {
    flex: 1.7,
  },
  ingredientColStrength: {
    flex: 1,
    textAlign: 'right',
  },
  ingredientCellText: {
    fontSize: fontSizes.sm,
    fontWeight: fontWeights.medium,
    color: colors.textPrimary,
    lineHeight: 19,
  },
  ingredientStrengthText: {
    fontSize: fontSizes.sm,
    fontWeight: fontWeights.semibold,
    color: colors.textPrimary,
    lineHeight: 19,
  },
  ingredientMissingStrength: {
    color: colors.textMuted,
    fontWeight: fontWeights.regular,
    fontStyle: 'italic',
  },
  ingredientCountFooter: {
    fontSize: fontSizes.xs,
    color: colors.textSecondary,
    backgroundColor: '#F8FAFC',
    paddingHorizontal: spacing.sm + 2,
    paddingVertical: 5,
    borderTopWidth: 1,
    borderTopColor: colors.borderLight,
  },
  hierarchyCallout: {
    backgroundColor: colors.primaryLighter,
    borderWidth: 1,
    borderColor: '#BBF7D0',
    borderRadius: borderRadius.md,
    padding: spacing.sm + 2,
    marginBottom: spacing.md,
    gap: 3,
  },
  hierarchyLabel: {
    fontSize: fontSizes.xs,
    fontWeight: fontWeights.bold,
    color: colors.primaryDark,
    textTransform: 'uppercase',
    letterSpacing: 0.3,
  },
  hierarchyValue: {
    fontSize: fontSizes.base,
    fontWeight: fontWeights.bold,
    color: colors.textPrimary,
  },
  hierarchyDetail: {
    fontSize: fontSizes.xs,
    color: colors.textSecondary,
  },
  packagingDosageSummary: {
    paddingVertical: spacing.xs,
    gap: 4,
  },
  conflictPanel: {
    backgroundColor: '#FFFBEB',
    borderWidth: 1,
    borderColor: '#FDE68A',
    borderRadius: borderRadius.md,
    padding: spacing.sm + 2,
    marginTop: spacing.xs,
    gap: spacing.xs + 2,
  },
  conflictPanelCritical: {
    backgroundColor: '#FEF2F2',
    borderColor: '#FECACA',
  },
  conflictPanelResolved: {
    backgroundColor: '#F8FAFC',
    borderColor: colors.border,
  },
  conflictHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  conflictHeaderText: {
    flex: 1,
    fontSize: fontSizes.xs,
    fontWeight: fontWeights.bold,
    color: colors.errorDark,
  },
  conflictHeaderTextResolved: {
    color: colors.successDark,
  },
  conflictReasonText: {
    fontSize: fontSizes.xs,
    color: colors.textSecondary,
    lineHeight: 16,
  },
  conflictSourcesCol: {
    gap: 6,
  },
  conflictSourceCard: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: borderRadius.sm,
    paddingHorizontal: spacing.sm,
    paddingVertical: 6,
  },
  conflictSourceTag: {
    fontSize: 10,
    fontWeight: fontWeights.bold,
    color: colors.textSecondary,
    textTransform: 'uppercase',
  },
  conflictSourceValue: {
    fontSize: fontSizes.sm,
    fontWeight: fontWeights.semibold,
    color: colors.textPrimary,
    marginTop: 1,
  },
  conflictActionsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.xs,
    marginTop: 2,
  },
  conflictActionBtn: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.primary,
    borderRadius: borderRadius.sm,
    paddingHorizontal: spacing.sm + 2,
    paddingVertical: 6,
  },
  conflictActionBtnText: {
    fontSize: fontSizes.xs,
    fontWeight: fontWeights.semibold,
    color: colors.primaryDark,
  },
  conflictManualBtn: {
    backgroundColor: colors.surfaceMuted,
    borderWidth: 1,
    borderColor: colors.borderDark,
    borderRadius: borderRadius.sm,
    paddingHorizontal: spacing.sm + 2,
    paddingVertical: 6,
  },
  conflictManualBtnText: {
    fontSize: fontSizes.xs,
    fontWeight: fontWeights.semibold,
    color: colors.textPrimary,
  },
  inlineEditorBox: {
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: colors.borderDark,
    borderRadius: borderRadius.md,
    padding: spacing.sm + 2,
    marginTop: spacing.xs,
    gap: spacing.sm,
  },
  inlineEditorLabel: {
    fontSize: fontSizes.xs,
    fontWeight: fontWeights.bold,
    color: colors.textPrimary,
  },
  choiceChipGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  choiceChip: {
    paddingHorizontal: spacing.sm + 2,
    paddingVertical: 6,
    borderRadius: borderRadius.sm,
    borderWidth: 1,
    borderColor: colors.borderDark,
    backgroundColor: colors.surface,
  },
  choiceChipSelected: {
    borderColor: colors.primary,
    backgroundColor: colors.primaryLight,
  },
  choiceChipText: {
    fontSize: fontSizes.xs,
    color: colors.textSecondary,
    fontWeight: fontWeights.medium,
  },
  choiceChipTextSelected: {
    color: colors.primaryDark,
    fontWeight: fontWeights.bold,
  },
  editorErrorText: {
    fontSize: fontSizes.xs,
    color: colors.errorDark,
    fontWeight: fontWeights.medium,
  },
  editorActionsRow: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: spacing.sm,
  },
  editorCancelBtn: {
    paddingHorizontal: spacing.md,
    paddingVertical: 7,
    borderRadius: borderRadius.sm,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.borderDark,
  },
  editorCancelBtnText: {
    fontSize: fontSizes.xs,
    fontWeight: fontWeights.semibold,
    color: colors.textSecondary,
  },
  editorSaveBtn: {
    paddingHorizontal: spacing.md,
    paddingVertical: 7,
    borderRadius: borderRadius.sm,
    backgroundColor: colors.primary,
  },
  editorSaveBtnText: {
    fontSize: fontSizes.xs,
    fontWeight: fontWeights.bold,
    color: '#FFFFFF',
  },
  evidenceBox: {
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: borderRadius.md,
    padding: spacing.sm + 2,
    marginTop: spacing.xs,
    gap: 4,
  },
  evidenceTitle: {
    fontSize: fontSizes.xs,
    fontWeight: fontWeights.bold,
    color: colors.textPrimary,
    marginBottom: 2,
  },
  evidenceRow: {
    flexDirection: 'row',
    gap: 6,
    flexWrap: 'wrap',
  },
  evidenceSourceLabel: {
    fontSize: fontSizes.xs,
    fontWeight: fontWeights.semibold,
    color: colors.textSecondary,
  },
  evidenceValueText: {
    fontSize: fontSizes.xs,
    color: colors.textPrimary,
    flex: 1,
  },
  evidenceQuoteText: {
    fontSize: 11,
    color: colors.textSecondary,
    fontStyle: 'italic',
    paddingLeft: spacing.sm,
  },
  evidenceNoteWarning: {
    fontSize: 11,
    color: colors.warningDark,
    marginTop: 2,
  },
  restrictedNotice: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs + 2,
    backgroundColor: colors.surfaceMuted,
    borderRadius: borderRadius.md,
    padding: spacing.sm + 2,
    marginBottom: spacing.sm,
  },
  restrictedNoticeText: {
    flex: 1,
    fontSize: fontSizes.xs,
    color: colors.textSecondary,
    lineHeight: 17,
  },
  catalogueHelpText: {
    fontSize: fontSizes.xs,
    color: colors.textSecondary,
    lineHeight: 17,
    marginBottom: spacing.sm,
  },
  catalogueCheckBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.xs,
    borderWidth: 1,
    borderColor: colors.primary,
    backgroundColor: colors.primaryLighter,
    borderRadius: borderRadius.md,
    paddingVertical: 10,
    paddingHorizontal: spacing.md,
  },
  catalogueCheckBtnDisabled: {
    opacity: 0.6,
  },
  catalogueCheckBtnText: {
    fontSize: fontSizes.sm,
    fontWeight: fontWeights.semibold,
    color: colors.primaryDark,
  },
  catalogueResultsBox: {
    marginTop: spacing.md,
    gap: spacing.sm,
  },
  catalogueOutcomeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
  },
  catalogueOutcomeLabel: {
    fontSize: fontSizes.xs,
    fontWeight: fontWeights.bold,
    color: colors.textSecondary,
    textTransform: 'uppercase',
  },
  catalogueEmptyText: {
    fontSize: fontSizes.xs,
    color: colors.textSecondary,
    lineHeight: 17,
  },
  candidateCard: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: borderRadius.md,
    padding: spacing.sm + 2,
    backgroundColor: '#F8FAFC',
    gap: 5,
  },
  candidateCardSelected: {
    borderColor: colors.primary,
    backgroundColor: colors.primaryLighter,
  },
  candidateHeaderRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: spacing.xs,
  },
  candidateName: {
    flex: 1,
    fontSize: fontSizes.sm,
    fontWeight: fontWeights.bold,
    color: colors.textPrimary,
  },
  candidateMeta: {
    fontSize: fontSizes.xs,
    color: colors.textPrimary,
    fontWeight: fontWeights.medium,
  },
  candidateSubMeta: {
    fontSize: fontSizes.xs,
    color: colors.textSecondary,
  },
  lasaWarningBox: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 6,
    backgroundColor: colors.errorLight,
    borderWidth: 1,
    borderColor: '#FECACA',
    borderRadius: borderRadius.sm,
    padding: spacing.xs + 2,
    marginTop: 2,
  },
  lasaTextCol: {
    flex: 1,
    gap: 2,
  },
  lasaWarningText: {
    fontSize: fontSizes.xs,
    fontWeight: fontWeights.semibold,
    color: colors.errorDark,
    lineHeight: 16,
  },
  mismatchList: {
    gap: 2,
  },
  mismatchText: {
    fontSize: 11,
    color: colors.warningDark,
  },
  selectCandidateBtn: {
    alignSelf: 'flex-start',
    marginTop: 4,
    paddingHorizontal: spacing.sm + 4,
    paddingVertical: 6,
    borderRadius: borderRadius.sm,
    borderWidth: 1,
    borderColor: colors.primary,
    backgroundColor: colors.surface,
  },
  selectCandidateBtnSelected: {
    backgroundColor: colors.primary,
  },
  selectCandidateBtnText: {
    fontSize: fontSizes.xs,
    fontWeight: fontWeights.semibold,
    color: colors.primaryDark,
  },
  selectCandidateBtnTextSelected: {
    color: '#FFFFFF',
  },
  footerContainer: {
    marginTop: spacing.sm,
    gap: spacing.sm,
  },
  blockReasonBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs + 2,
    backgroundColor: colors.warningLight,
    borderRadius: borderRadius.md,
    padding: spacing.sm + 2,
  },
  blockReasonText: {
    flex: 1,
    fontSize: fontSizes.xs,
    fontWeight: fontWeights.semibold,
    color: colors.warningDark,
  },
  secondaryBackBtn: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 10,
    borderRadius: borderRadius.md,
    borderWidth: 1,
    borderColor: colors.borderDark,
    backgroundColor: colors.surface,
  },
  secondaryBackBtnText: {
    fontSize: fontSizes.sm,
    fontWeight: fontWeights.semibold,
    color: colors.textSecondary,
  },
});
