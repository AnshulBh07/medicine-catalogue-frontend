import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  KeyboardAvoidingView,
  Linking,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  Badge,
  Button,
  Icon,
  LoadingIndicator,
  PrimaryButton,
  TextInput,
  type BadgeVariant,
} from '../../components';
import {
  classifyAiUiError,
  type ClassifiedAiUiError,
} from '../../services/aiErrorClassifier';
import { ApiError } from '../../services/api-client';
import {
  buildAcceptedResearchPatch,
  medicineResearchService,
} from '../../services/medicineResearchService';
import { borderRadius, colors, fontSizes, fontWeights, spacing } from '../../theme';
import type {
  AcceptedMedicineResearchPatch,
  GroundedSourceCitation,
  MedicineResearchApiResponse,
  MedicineResearchRequestPayload,
  ResearchApplicableFormField,
  ResearchFieldStatus,
  SourceAuthorityTier,
} from '../../types/medicineResearch';

export interface MedicineResearchModalProps {
  visible: boolean;
  identityPayload: MedicineResearchRequestPayload;
  existingFormValues: {
    shortDescription: string;
    uses: string;
    recommendedAgeGroup: string;
    directions: string;
    warnings: string;
    storageInstructions: string;
    prescriptionRequired: boolean;
  };
  onApplyAccepted: (patch: AcceptedMedicineResearchPatch) => void;
  onApplyAcceptedMeta?: (meta: {
    fromCache: boolean;
    researchScope: 'PRODUCT_SPECIFIC' | 'INGREDIENT_LEVEL';
    cachedAt: string | null;
  }) => void;
  onClose: () => void;
}

interface ReviewableRowConfig {
  key: ResearchApplicableFormField;
  label: string;
  multiline: boolean;
  getStatus: (res: MedicineResearchApiResponse['research']) => ResearchFieldStatus;
  getCitations: (res: MedicineResearchApiResponse['research']) => GroundedSourceCitation[];
  getSafetyNote: (res: MedicineResearchApiResponse['research']) => string | null;
  getConflictNote: (res: MedicineResearchApiResponse['research']) => string | null;
}

const REVIEW_ROWS: ReviewableRowConfig[] = [
  {
    key: 'shortDescription',
    label: 'Short Description / Class',
    multiline: true,
    getStatus: (r) => r.fields.shortDescription.status,
    getCitations: (r) => r.fields.shortDescription.citations,
    getSafetyNote: (r) => r.fields.shortDescription.safetyNote,
    getConflictNote: (r) => r.fields.shortDescription.conflictNote,
  },
  {
    key: 'uses',
    label: 'Therapeutic Uses / Indications',
    multiline: true,
    getStatus: (r) => r.fields.uses.status,
    getCitations: (r) => r.fields.uses.citations,
    getSafetyNote: (r) => r.fields.uses.safetyNote,
    getConflictNote: (r) => r.fields.uses.conflictNote,
  },
  {
    key: 'recommendedAgeGroup',
    label: 'Recommended Age Group',
    multiline: false,
    getStatus: (r) => r.fields.recommendedAgeGroup.status,
    getCitations: (r) => r.fields.recommendedAgeGroup.citations,
    getSafetyNote: (r) => r.fields.recommendedAgeGroup.safetyNote,
    getConflictNote: (r) => r.fields.recommendedAgeGroup.conflictNote,
  },
  {
    key: 'directions',
    label: 'Directions, Route, General Dosage & Do\'s/Don\'ts',
    multiline: true,
    getStatus: (r) =>
      r.fields.dosageInformation.status === 'CONFLICT'
        ? 'CONFLICT'
        : r.fields.dosageInformation.value
          ? r.fields.dosageInformation.status
          : r.fields.dosAndDonts.status,
    getCitations: (r) => [
      ...r.fields.dosageInformation.citations,
      ...r.fields.routeOfAdministration.citations,
      ...r.fields.dosAndDonts.citations,
    ],
    getSafetyNote: (r) => r.fields.dosageInformation.safetyNote,
    getConflictNote: (r) => r.fields.dosageInformation.conflictNote,
  },
  {
    key: 'warnings',
    label: 'Warnings, Precautions, Contraindications & Adverse Effects',
    multiline: true,
    getStatus: (r) =>
      r.fields.warnings.status === 'CONFLICT' || r.fields.contraindications.status === 'CONFLICT'
        ? 'CONFLICT'
        : r.fields.warnings.value
          ? r.fields.warnings.status
          : r.fields.precautions.status,
    getCitations: (r) => [
      ...r.fields.warnings.citations,
      ...r.fields.precautions.citations,
      ...r.fields.contraindications.citations,
      ...r.fields.commonAdverseEffects.citations,
    ],
    getSafetyNote: (r) => r.fields.warnings.safetyNote ?? r.fields.contraindications.safetyNote,
    getConflictNote: (r) =>
      r.fields.warnings.conflictNote ?? r.fields.contraindications.conflictNote,
  },
  {
    key: 'storageInstructions',
    label: 'Storage & Handling Instructions',
    multiline: true,
    getStatus: (r) => r.fields.storageInstructions.status,
    getCitations: (r) => r.fields.storageInstructions.citations,
    getSafetyNote: (r) => r.fields.storageInstructions.safetyNote,
    getConflictNote: (r) => r.fields.storageInstructions.conflictNote,
  },
  {
    key: 'prescriptionRequired',
    label: 'Prescription Requirement (Rx / OTC)',
    multiline: false,
    getStatus: (r) => r.fields.prescriptionStatus.status,
    getCitations: (r) => r.fields.prescriptionStatus.citations,
    getSafetyNote: (r) => r.fields.prescriptionStatus.safetyNote,
    getConflictNote: (r) => r.fields.prescriptionStatus.conflictNote,
  },
];

function statusVariant(status: ResearchFieldStatus): BadgeVariant {
  switch (status) {
    case 'FOUND':
      return 'success';
    case 'UNCERTAIN':
      return 'warning';
    case 'CONFLICT':
      return 'error';
    case 'NOT_FOUND':
    case 'UNAVAILABLE':
    default:
      return 'secondary';
  }
}

function authorityLabel(tier: SourceAuthorityTier): string {
  switch (tier) {
    case 'REGULATORY':
      return 'Regulatory';
    case 'MANUFACTURER_OFFICIAL':
      return 'Official Mfg';
    case 'MEDICAL_REFERENCE':
      return 'Medical Ref';
    case 'RETAIL_OR_UNVERIFIED':
    default:
      return 'Unverified Web';
  }
}

function dedupeCitations(list: GroundedSourceCitation[]): GroundedSourceCitation[] {
  const seen = new Set<string>();
  return list.filter((c) => {
    if (seen.has(c.id)) return false;
    seen.add(c.id);
    return true;
  });
}

const ALLOWED_AGE_GROUP_OPTIONS = [
  'Adults',
  'Adults and children over 12',
  'Adults and children over 6',
  'Children',
  'Pediatric',
  'Elderly',
  'All Ages',
] as const;

export const MedicineResearchModal: React.FC<MedicineResearchModalProps> = ({
  visible,
  identityPayload,
  existingFormValues,
  onApplyAccepted,
  onApplyAcceptedMeta,
  onClose,
}) => {
  const insets = useSafeAreaInsets();
  const [isLoading, setIsLoading] = useState(false);
  const [isRetrying, setIsRetrying] = useState(false);
  const [errorState, setErrorState] = useState<ClassifiedAiUiError | null>(null);
  const [result, setResult] = useState<MedicineResearchApiResponse | null>(null);
  const [acceptedFields, setAcceptedFields] = useState<
    Partial<Record<ResearchApplicableFormField, boolean>>
  >({});
  const [editedValues, setEditedValues] = useState<
    Partial<Record<Exclude<ResearchApplicableFormField, 'prescriptionRequired'>, string>>
  >({});
  const autoStartedForOpenRef = useRef(false);
  const inFlightRef = useRef(false);
  const abortControllerRef = useRef<AbortController | null>(null);
  const lastBypassCacheRef = useRef(false);
  const identityPayloadRef = useRef(identityPayload);
  identityPayloadRef.current = identityPayload;

  const hasConfirmedComposition = Boolean(
    identityPayload.salts && identityPayload.salts.some((s) => s.name.trim().length > 0),
  );
  const hasQueryableIdentity = Boolean(
    identityPayload.brandName?.trim() || hasConfirmedComposition,
  );
  const hasQueryableIdentityRef = useRef(hasQueryableIdentity);
  hasQueryableIdentityRef.current = hasQueryableIdentity;

  const handleRunResearch = useCallback(
    async (options?: { bypassCache?: boolean; isRetry?: boolean }) => {
      if (!hasQueryableIdentityRef.current || inFlightRef.current) return;

      const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
      abortControllerRef.current = controller;
      inFlightRef.current = true;
      lastBypassCacheRef.current = Boolean(options?.bypassCache);

      setErrorState(null);
      setIsLoading(true);
      setIsRetrying(Boolean(options?.isRetry));
      if (!options?.bypassCache) {
        setAcceptedFields({});
      }

      try {
        const response = await medicineResearchService.lookupMedicineInfo(
          {
            ...identityPayloadRef.current,
            ...(options?.bypassCache ? { bypassCache: true } : {}),
          },
          controller ? { signal: controller.signal } : undefined,
        );
        if (controller?.signal.aborted) return;
        setResult(response);
        setAcceptedFields({});
        const proposals = response.research.formProposals;
        setEditedValues({
          shortDescription: proposals.shortDescription ?? '',
          uses: proposals.uses ?? '',
          recommendedAgeGroup: proposals.recommendedAgeGroup ?? '',
          directions: proposals.directions ?? '',
          warnings: proposals.warnings ?? '',
          storageInstructions: proposals.storageInstructions ?? '',
        });
      } catch (err) {
        if (
          controller?.signal.aborted ||
          (err instanceof ApiError && err.code === 'REQUEST_CANCELLED')
        ) {
          return;
        }
        setErrorState(classifyAiUiError(err, 'research'));
      } finally {
        if (abortControllerRef.current === controller) {
          abortControllerRef.current = null;
          inFlightRef.current = false;
          setIsLoading(false);
          setIsRetrying(false);
        }
      }
    },
    [],
  );

  useEffect(() => {
    return () => {
      abortControllerRef.current?.abort();
      abortControllerRef.current = null;
      inFlightRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (!visible) {
      abortControllerRef.current?.abort();
      abortControllerRef.current = null;
      inFlightRef.current = false;
      autoStartedForOpenRef.current = false;
      setIsLoading(false);
      setIsRetrying(false);
      return;
    }
    setErrorState(null);
    setResult(null);
    setAcceptedFields({});
    setEditedValues({});
    // Automatically start research on modal open ONLY when a confirmed composition (salts) is present
    if (hasConfirmedComposition && !autoStartedForOpenRef.current) {
      autoStartedForOpenRef.current = true;
      void handleRunResearch();
    }
  }, [visible, hasConfirmedComposition, handleRunResearch]);

  const toggleAccept = (field: ResearchApplicableFormField) => {
    setAcceptedFields((prev) => ({
      ...prev,
      [field]: !prev[field],
    }));
  };

  const populatedFieldKeys = result
    ? REVIEW_ROWS.filter((row) => {
        if (row.key === 'prescriptionRequired') {
          return result.research.formProposals.prescriptionRequired !== null;
        }
        const val =
          editedValues[row.key as Exclude<ResearchApplicableFormField, 'prescriptionRequired'>] ?? '';
        return val.trim().length > 0;
      }).map((row) => row.key)
    : [];

  const handleAcceptAllPopulated = () => {
    if (populatedFieldKeys.length === 0) return;
    const next: Partial<Record<ResearchApplicableFormField, boolean>> = {};
    for (const key of populatedFieldKeys) {
      next[key] = true;
    }
    setAcceptedFields(next);
  };

  const acceptedCount = Object.values(acceptedFields).filter(Boolean).length;

  const handleApply = () => {
    if (!result || acceptedCount === 0) return;
    const patch = buildAcceptedResearchPatch({
      acceptedFields,
      editedValues,
      prescriptionValue: result.research.formProposals.prescriptionRequired,
    });
    const scope =
      result.research.researchScope ??
      result.cache?.scope ??
      (result.research.identityVerification.formulationMatchStatus === 'EXACT_MATCH'
        ? 'PRODUCT_SPECIFIC'
        : 'INGREDIENT_LEVEL');
    onApplyAcceptedMeta?.({
      fromCache: Boolean(result.cache?.hit),
      researchScope: scope,
      cachedAt: result.cache?.cachedAt ?? null,
    });
    onApplyAccepted(patch);
    onClose();
  };

  return (
    <Modal
      visible={visible}
      transparent
      statusBarTranslucent
      animationType="slide"
      onRequestClose={onClose}
      testID="medicine-research-modal"
    >
      <KeyboardAvoidingView
        style={styles.overlay}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        enabled={Platform.OS === 'ios'}
      >
        <Pressable
          style={StyleSheet.absoluteFill}
          onPress={onClose}
          accessibilityRole="button"
          accessibilityLabel="Close research modal"
        />
        <View
          style={[styles.sheet, { paddingBottom: Math.max(spacing.md, insets.bottom) }]}
        >
          {/* Header */}
          <View style={styles.header}>
            <View style={styles.flex1}>
              <Text style={styles.title} accessibilityRole="header">
                Medicine Reference Research (AI)
              </Text>
              <Text style={styles.subtitle}>
                Grounded online lookup • Pharmacist review required per field
              </Text>
            </View>
            <TouchableOpacity
              onPress={onClose}
              hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
              style={styles.closeBtn}
              accessibilityRole="button"
              accessibilityLabel="Close research modal"
              testID="btn-close-research-modal"
            >
              <Icon name="close" size={22} color={colors.textSecondary} />
            </TouchableOpacity>
          </View>

          <ScrollView
            contentContainerStyle={styles.scrollContent}
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="on-drag"
          >
            {/* Identity Summary */}
            <View style={styles.identityBox} testID="research-identity-summary">
              <Text style={styles.subHeading}>Canonical Formulation Identity</Text>
              {identityPayload.salts && identityPayload.salts.length > 0 ? (
                <Text style={styles.metaText}>
                  Active Salts:{' '}
                  {identityPayload.salts
                    .map((s) => {
                      const base = s.amount && s.unit ? `${s.name} ${s.amount} ${s.unit}` : s.name;
                      return s.perAmount && s.perUnit ? `${base}/${s.perAmount} ${s.perUnit}` : base;
                    })
                    .join(' + ')}
                </Text>
              ) : null}
              {identityPayload.dosageForm ? (
                <Text style={styles.metaText}>Dosage Form: {identityPayload.dosageForm}</Text>
              ) : null}
              {identityPayload.routeOfAdministration ? (
                <Text style={styles.metaText}>Route: {identityPayload.routeOfAdministration}</Text>
              ) : null}
              {identityPayload.concentrationBasis ? (
                <Text style={styles.metaText}>
                  Concentration Basis: {identityPayload.concentrationBasis}
                </Text>
              ) : null}
              {identityPayload.brandName?.trim() ? (
                <Text style={styles.metaText}>
                  Brand (Secondary Signal): {identityPayload.brandName.trim()}
                </Text>
              ) : null}
              {identityPayload.manufacturerName ? (
                <Text style={styles.metaText}>
                  Manufacturer: {identityPayload.manufacturerName}
                </Text>
              ) : null}
              <Text style={styles.privacyHint}>
                Primary lookup uses canonical salt combination & formulation against FDA / NIH DailyMed monographs — no user or pricing data is transmitted.
              </Text>
            </View>

            {!result && !isLoading && !errorState ? (
              <PrimaryButton
                title="Search Authoritative Medicine Sources"
                onPress={() => void handleRunResearch()}
                disabled={!hasQueryableIdentity || isLoading}
                testID="btn-start-medicine-research"
              />
            ) : null}

            {isLoading ? (
              <LoadingIndicator
                message={
                  isRetrying
                    ? 'Retrying authoritative medicine lookup...'
                    : 'Searching authoritative clinical & regulatory sources...'
                }
              />
            ) : null}

            {errorState ? (
              <View
                style={
                  errorState.severity === 'warning' ? styles.warningBannerBox : styles.errorBox
                }
                testID="research-error-banner"
              >
                <Icon
                  name="warning"
                  size={16}
                  color={errorState.severity === 'warning' ? '#92400E' : colors.error}
                />
                <View style={styles.flex1}>
                  <Text
                    style={
                      errorState.severity === 'warning'
                        ? styles.warningHeading
                        : styles.errorHeading
                    }
                    testID="research-error-title"
                  >
                    {errorState.title}
                  </Text>
                  <Text
                    style={
                      errorState.severity === 'warning'
                        ? styles.warningText
                        : styles.errorText
                    }
                  >
                    {errorState.message}
                  </Text>
                  {errorState.canRetry && !isLoading ? (
                    <View style={styles.retryActionRow}>
                      <TouchableOpacity
                        style={styles.retryInlineBtn}
                        onPress={() =>
                          void handleRunResearch({
                            bypassCache: lastBypassCacheRef.current,
                            isRetry: true,
                          })
                        }
                        disabled={isLoading}
                        testID="btn-retry-medicine-research"
                      >
                        <Text style={styles.retryInlineBtnText}>Retry Research</Text>
                      </TouchableOpacity>
                    </View>
                  ) : null}
                </View>
              </View>
            ) : null}

            {result ? (
              <>
                {/* Identity Match & Safety Warnings */}
                <View style={styles.cardBox} testID="research-verification-card">
                  <View style={styles.rowBetween}>
                    <Text style={styles.subHeading}>Formulation & Source Verification</Text>
                    <Badge
                      label={result.research.identityVerification.formulationMatchStatus}
                      variant={
                        result.research.identityVerification.formulationMatchStatus ===
                        'EXACT_MATCH'
                          ? 'success'
                          : result.research.identityVerification.formulationMatchStatus ===
                              'MISMATCH'
                            ? 'error'
                            : 'warning'
                      }
                    />
                  </View>
                  <View style={styles.citationsWrap}>
                    <Badge
                      label={
                        (result.research.researchScope ?? result.cache?.scope) ===
                        'PRODUCT_SPECIFIC'
                          ? 'Product-Specific Source'
                          : 'Ingredient-Level (Salt Match)'
                      }
                      variant={
                        (result.research.researchScope ?? result.cache?.scope) ===
                        'PRODUCT_SPECIFIC'
                          ? 'success'
                          : 'warning'
                      }
                    />
                    <Badge
                      label={
                        result.cache?.hit
                          ? `Cached Result (${result.cache.cachedAt?.slice(0, 10) ?? 'reused'})`
                          : 'Fresh Lookup'
                      }
                      variant={result.cache?.hit ? 'secondary' : 'primary'}
                    />
                    {result.cache?.hit ? (
                      <TouchableOpacity
                        style={styles.citationChip}
                        onPress={() => void handleRunResearch({ bypassCache: true })}
                        disabled={isLoading}
                        testID="btn-refresh-research-live"
                      >
                        <Text style={styles.citationText}>
                          {isLoading ? 'Refreshing...' : 'Refresh Live'}
                        </Text>
                      </TouchableOpacity>
                    ) : null}
                  </View>
                  {result.research.canonicalIdentitySummary ? (
                    <Text style={styles.metaText}>
                      Canonical Identity: {result.research.canonicalIdentitySummary}
                    </Text>
                  ) : null}
                  {result.research.identityVerification.matchedProductSummary ? (
                    <Text style={styles.bodyText}>
                      {result.research.identityVerification.matchedProductSummary}
                    </Text>
                  ) : null}
                  {result.research.identityVerification.verificationNote ? (
                    <Text style={styles.metaText}>
                      {result.research.identityVerification.verificationNote}
                    </Text>
                  ) : null}
                  <Text style={styles.metaText}>
                    Authoritative sources: {result.research.authoritativeSourceCount} • Retrieved:{' '}
                    {result.research.retrievedAt.slice(0, 10)}
                  </Text>
                </View>

                {result.research.safetyWarnings.length > 0 ? (
                  <View style={styles.warningBox} testID="research-safety-warnings">
                    {result.research.safetyWarnings.map((w, idx) => (
                      <Text key={idx} style={styles.warningText}>
                        ⚠ {w}
                      </Text>
                    ))}
                  </View>
                ) : null}

                {result.research.sourceDisagreements.length > 0 ? (
                  <View style={styles.errorBox} testID="research-source-disagreements">
                    <View style={styles.flex1}>
                      <Text style={styles.errorHeading}>Source Disagreements Detected</Text>
                      {result.research.sourceDisagreements.map((d, idx) => (
                        <Text key={idx} style={styles.errorText}>
                          • {d.field}: {d.summary}
                        </Text>
                      ))}
                    </View>
                  </View>
                ) : null}

                {/* Review Each Proposed Field Individually or Accept All Populated */}
                <View style={styles.rowBetween}>
                  <Text style={styles.sectionHeading}>
                    Review Proposed Fields
                  </Text>
                  {populatedFieldKeys.length > 0 ? (
                    <TouchableOpacity
                      onPress={handleAcceptAllPopulated}
                      testID="btn-accept-all-research"
                      style={[styles.toggleBtn, styles.toggleBtnAccepted]}
                    >
                      <Icon name="checkmark-circle" size={14} color="#15803D" />
                      <Text style={[styles.toggleBtnText, { color: '#15803D' }]}>
                        Accept All Populated ({populatedFieldKeys.length})
                      </Text>
                    </TouchableOpacity>
                  ) : null}
                </View>

                {REVIEW_ROWS.map((row) => {
                  const status = row.getStatus(result.research);
                  const citations = dedupeCitations(row.getCitations(result.research));
                  const safetyNote = row.getSafetyNote(result.research);
                  const conflictNote = row.getConflictNote(result.research);

                  const isPrescriptionRow = row.key === 'prescriptionRequired';
                  const proposedRx = result.research.formProposals.prescriptionRequired;
                  const textVal = isPrescriptionRow
                    ? ''
                    : (editedValues[row.key as Exclude<ResearchApplicableFormField, 'prescriptionRequired'>] ?? '');
                  const hasProposedValue = isPrescriptionRow
                    ? proposedRx !== null
                    : textVal.trim().length > 0;
                  const existingVal = isPrescriptionRow
                    ? existingFormValues.prescriptionRequired
                      ? 'Rx'
                      : 'OTC'
                    : existingFormValues[row.key as Exclude<ResearchApplicableFormField, 'prescriptionRequired'>];
                  const accepted = Boolean(acceptedFields[row.key]);

                  return (
                    <View
                      key={row.key}
                      style={[styles.fieldCard, accepted && styles.fieldCardAccepted]}
                      testID={`research-field-card-${row.key}`}
                    >
                      <View style={styles.rowBetween}>
                        <Text style={styles.subHeading}>{row.label}</Text>
                        <Badge label={status} variant={statusVariant(status)} />
                      </View>

                      {!hasProposedValue ? (
                        <Text style={styles.metaText}>
                          Authoritative information unavailable for this field.
                        </Text>
                      ) : isPrescriptionRow ? (
                        <Text style={styles.bodyText}>
                          Proposed: {proposedRx ? 'Rx (Prescription Required)' : 'OTC (Over-the-Counter)'}
                        </Text>
                      ) : row.key === 'recommendedAgeGroup' ? (
                        <View style={{ gap: 6 }}>
                          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                            {ALLOWED_AGE_GROUP_OPTIONS.map((opt) => {
                              const isSelected = textVal === opt;
                              return (
                                <TouchableOpacity
                                  key={opt}
                                  onPress={() =>
                                    setEditedValues((prev) => ({
                                      ...prev,
                                      recommendedAgeGroup: opt,
                                    }))
                                  }
                                  testID={`research-age-option-${opt}`}
                                  style={[
                                    styles.toggleBtn,
                                    isSelected ? styles.toggleBtnAccepted : styles.toggleBtnRejected,
                                  ]}
                                >
                                  <Text
                                    style={[
                                      styles.toggleBtnText,
                                      isSelected && { color: '#15803D' },
                                    ]}
                                  >
                                    {opt}
                                  </Text>
                                </TouchableOpacity>
                              );
                            })}
                          </View>
                        </View>
                      ) : (
                        <TextInput
                          value={textVal}
                          onChangeText={(val) =>
                            setEditedValues((prev) => ({
                              ...prev,
                              [row.key]: val,
                            }))
                          }
                          multiline={row.multiline}
                          numberOfLines={row.multiline ? 3 : 1}
                          testID={`research-edit-${row.key}`}
                        />
                      )}

                      {existingVal && hasProposedValue ? (
                        <Text style={styles.warningText}>
                          Existing form value present — will only be replaced if you tap Accept.
                        </Text>
                      ) : null}

                      {conflictNote ? (
                        <Text style={styles.errorText}>Conflict: {conflictNote}</Text>
                      ) : null}

                      {safetyNote ? (
                        <Text style={styles.metaText}>Safety note: {safetyNote}</Text>
                      ) : null}

                      {/* Per-field Citations */}
                      {citations.length > 0 ? (
                        <View style={styles.citationsWrap}>
                          {citations.map((cit) => (
                            <TouchableOpacity
                              key={cit.id}
                              style={styles.citationChip}
                              onPress={() => void Linking.openURL(cit.url)}
                            >
                              <Text style={styles.citationText} numberOfLines={1}>
                                [{authorityLabel(cit.authorityTier)}] {cit.publisher}
                              </Text>
                            </TouchableOpacity>
                          ))}
                        </View>
                      ) : null}

                      {hasProposedValue ? (
                        <View style={styles.acceptRow}>
                          <TouchableOpacity
                            style={[
                              styles.toggleBtn,
                              accepted ? styles.toggleBtnAccepted : styles.toggleBtnRejected,
                            ]}
                            onPress={() => toggleAccept(row.key)}
                            testID={`btn-accept-research-${row.key}`}
                          >
                            <Icon
                              name={accepted ? 'checkmark-circle' : 'add'}
                              size={14}
                              color={accepted ? '#15803D' : colors.primary}
                            />
                            <Text
                              style={[
                                styles.toggleBtnText,
                                accepted && { color: '#15803D' },
                              ]}
                            >
                              {accepted ? 'Accepted (Tap to Reject)' : 'Accept Field'}
                            </Text>
                          </TouchableOpacity>
                        </View>
                      ) : null}
                    </View>
                  );
                })}

                {/* Full Grounded Sources List */}
                {result.research.sources.length > 0 ? (
                  <View style={styles.cardBox} testID="research-sources-list">
                    <Text style={styles.subHeading}>
                      Retrieved Grounded Sources ({result.research.sources.length})
                    </Text>
                    {result.research.sources.map((src) => (
                      <TouchableOpacity
                        key={src.id}
                        style={styles.sourceRow}
                        onPress={() => void Linking.openURL(src.url)}
                      >
                        <View style={styles.flex1}>
                          <Text style={styles.sourceTitle} numberOfLines={1}>
                            {src.title}
                          </Text>
                          <Text style={styles.metaText} numberOfLines={1}>
                            {src.publisher} • {src.url}
                          </Text>
                        </View>
                        <Badge
                          label={authorityLabel(src.authorityTier)}
                          variant={src.isAuthoritative ? 'success' : 'warning'}
                        />
                      </TouchableOpacity>
                    ))}
                  </View>
                ) : null}

                <Text style={styles.disclaimerText}>{result.research.overallDisclaimer}</Text>
              </>
            ) : null}
          </ScrollView>

          {/* Footer */}
          <View style={styles.footer}>
            <Button title="Cancel" variant="ghost" onPress={onClose} />
            {result ? (
              <PrimaryButton
                title={`Apply ${acceptedCount} Accepted Field${acceptedCount === 1 ? '' : 's'}`}
                onPress={handleApply}
                disabled={acceptedCount === 0}
                testID="btn-apply-accepted-research"
              />
            ) : null}
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
};

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.65)',
    justifyContent: 'flex-end',
  },
  sheet: {
    backgroundColor: '#FFFFFF',
    borderTopLeftRadius: borderRadius.xl,
    borderTopRightRadius: borderRadius.xl,
    maxHeight: '90%',
    padding: spacing.md,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
    paddingBottom: spacing.sm,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  closeBtn: {
    minWidth: 36,
    minHeight: 36,
    alignItems: 'center',
    justifyContent: 'center',
  },
  flex1: { flex: 1 },
  title: {
    fontSize: fontSizes.lg,
    fontWeight: fontWeights.bold,
    color: colors.textPrimary,
  },
  subtitle: {
    fontSize: fontSizes.xs,
    color: colors.textSecondary,
  },
  scrollContent: {
    paddingVertical: spacing.md,
    gap: spacing.sm,
  },
  identityBox: {
    padding: spacing.sm,
    borderRadius: borderRadius.md,
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    gap: 2,
  },
  cardBox: {
    padding: spacing.sm,
    borderRadius: borderRadius.md,
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    gap: spacing.xs,
  },
  fieldCard: {
    padding: spacing.sm,
    borderRadius: borderRadius.md,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    backgroundColor: '#FFFFFF',
    gap: spacing.xs,
  },
  fieldCardAccepted: {
    borderColor: '#15803D',
    backgroundColor: '#F0FDF4',
  },
  rowBetween: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.xs,
  },
  sectionHeading: {
    fontSize: fontSizes.sm,
    fontWeight: fontWeights.bold,
    color: colors.textPrimary,
    marginTop: spacing.xs,
  },
  subHeading: {
    fontSize: fontSizes.sm,
    fontWeight: fontWeights.semibold,
    color: colors.textPrimary,
    flexShrink: 1,
  },
  bodyText: {
    fontSize: fontSizes.sm,
    color: colors.textPrimary,
    lineHeight: 20,
  },
  metaText: {
    fontSize: fontSizes.xs,
    color: colors.textSecondary,
    lineHeight: 16,
  },
  privacyHint: {
    fontSize: 11,
    color: colors.textMuted,
    marginTop: 4,
  },
  warningBox: {
    padding: spacing.sm,
    borderRadius: borderRadius.md,
    backgroundColor: '#FFFBEB',
    borderWidth: 1,
    borderColor: '#FDE68A',
    gap: 4,
  },
  warningBannerBox: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.xs,
    padding: spacing.sm,
    borderRadius: borderRadius.md,
    backgroundColor: '#FFFBEB',
    borderWidth: 1,
    borderColor: '#FDE68A',
  },
  warningHeading: {
    fontSize: fontSizes.xs,
    fontWeight: fontWeights.bold,
    color: '#92400E',
    marginBottom: 2,
  },
  warningText: {
    fontSize: fontSizes.xs,
    color: '#92400E',
    lineHeight: 16,
  },
  retryActionRow: {
    flexDirection: 'row',
    marginTop: spacing.xs,
  },
  retryInlineBtn: {
    backgroundColor: colors.primary,
    paddingHorizontal: spacing.sm,
    paddingVertical: 6,
    borderRadius: borderRadius.md,
  },
  retryInlineBtnText: {
    fontSize: fontSizes.xs,
    fontWeight: fontWeights.semibold,
    color: '#FFFFFF',
  },
  errorBox: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.xs,
    padding: spacing.sm,
    borderRadius: borderRadius.md,
    backgroundColor: '#FEF2F2',
    borderWidth: 1,
    borderColor: '#FECACA',
  },
  errorHeading: {
    fontSize: fontSizes.xs,
    fontWeight: fontWeights.bold,
    color: colors.error,
    marginBottom: 2,
  },
  errorText: {
    fontSize: fontSizes.xs,
    color: colors.error,
    flexShrink: 1,
  },
  citationsWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  citationChip: {
    backgroundColor: '#EFF6FF',
    borderColor: '#BFDBFE',
    borderWidth: 1,
    borderRadius: borderRadius.full,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  citationText: {
    fontSize: 11,
    color: '#1D4ED8',
  },
  acceptRow: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    marginTop: 4,
  },
  toggleBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: borderRadius.full,
    borderWidth: 1,
  },
  toggleBtnAccepted: {
    backgroundColor: '#DCFCE7',
    borderColor: '#15803D',
  },
  toggleBtnRejected: {
    backgroundColor: '#EFF6FF',
    borderColor: colors.primary,
  },
  toggleBtnText: {
    fontSize: fontSizes.xs,
    fontWeight: fontWeights.semibold,
    color: colors.primary,
  },
  sourceRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.xs,
    paddingVertical: 6,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: '#E2E8F0',
  },
  sourceTitle: {
    fontSize: fontSizes.xs,
    fontWeight: fontWeights.medium,
    color: colors.primary,
  },
  disclaimerText: {
    fontSize: 11,
    color: colors.textMuted,
    fontStyle: 'italic',
    marginTop: spacing.xs,
  },
  footer: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    alignItems: 'center',
    gap: spacing.sm,
    paddingTop: spacing.sm,
    borderTopWidth: 1,
    borderTopColor: '#E2E8F0',
  },
});
