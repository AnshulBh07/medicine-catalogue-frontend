import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Image,
  KeyboardAvoidingView,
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
import * as ImagePicker from 'expo-image-picker';
import { useNavigation, useRoute, type RouteProp } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import {
  AppScreen,
  Badge,
  Button,
  Card,
  ErrorState,
  FormField,
  Icon,
  LoadingIndicator,
  MedicinePickerModal,
  PrimaryButton,
  SectionHeader,
  TextInput,
  type BadgeVariant,
} from '../../components';
import { useAuth } from '../../features/auth';
import {
  classifyAiUiError,
  type ClassifiedAiUiError,
} from '../../services/aiErrorClassifier';
import { ApiError } from '../../services/api-client';
import {
  buildConfirmPurchaseInvoicePayload,
  buildInitialInvoiceReviewDraft,
  buildMatchedOnlyDraftForConfirmation,
  purchaseInvoiceService,
  summarizeInvoiceLineSelection,
  validateInvoiceReviewDraft,
  type InvoiceImageSelection,
} from '../../services/purchaseInvoiceService';
import {
  consumePendingInvoiceCreatedMedicines,
  createInvoiceFormPrefillSession,
} from '../../services/invoiceToFormSessionStore';
import { borderRadius, colors, fontSizes, fontWeights, spacing } from '../../theme';
import type { PublicMedicine } from '../../types/models';
import type { RootStackParamList } from '../../types/navigation';
import type {
  ConfirmPurchaseInvoiceResponse,
  EditableInvoiceLineDraft,
  EditableInvoiceReviewDraft,
  InvoiceFieldStatus,
  PublicDistributor,
  PurchaseInvoiceExtractionResponse,
} from '../../types/purchaseInvoice';
import { calculateCommercialMetrics, formatScheme } from '../../utils/commercial.utils';

type NavigationProp = NativeStackNavigationProp<RootStackParamList>;
type PurchaseInvoiceRouteProp = RouteProp<RootStackParamList, 'PurchaseInvoice'>;

function statusBadgeVariant(status: InvoiceFieldStatus): BadgeVariant {
  switch (status) {
    case 'FOUND':
      return 'success';
    case 'AMBIGUOUS':
      return 'warning';
    case 'UNREADABLE':
    case 'CONFLICT':
      return 'error';
    case 'NOT_FOUND':
    default:
      return 'secondary';
  }
}

export const PurchaseInvoiceScreen: React.FC = () => {
  const navigation = useNavigation<NavigationProp>();
  const route = useRoute<PurchaseInvoiceRouteProp>();
  const insets = useSafeAreaInsets();
  const importForMedicineForm = route.params?.importForMedicineForm;
  const { isAdmin } = useAuth();

  // Stage 1: Capture & Consent
  const [selectedImages, setSelectedImages] = useState<InvoiceImageSelection[]>([]);
  const [consentGranted, setConsentGranted] = useState(false);
  const [isExtracting, setIsExtracting] = useState(false);
  const [isRetryingExtract, setIsRetryingExtract] = useState(false);
  const [extractError, setExtractError] = useState<string | null>(null);
  const [extractErrorState, setExtractErrorState] = useState<ClassifiedAiUiError | null>(null);
  const isExtractingRef = useRef(false);
  const extractAbortControllerRef = useRef<AbortController | null>(null);

  // Stage 2: Review & Edit
  const [extractionResponse, setExtractionResponse] =
    useState<PurchaseInvoiceExtractionResponse | null>(null);
  const [draft, setDraft] = useState<EditableInvoiceReviewDraft | null>(null);
  const [previewUri, setPreviewUri] = useState<string | null>(null);

  // Distributor picker / creation
  const [allDistributors, setAllDistributors] = useState<PublicDistributor[]>([]);
  const [showDistributorModal, setShowDistributorModal] = useState(false);
  const [newDistName, setNewDistName] = useState('');
  const [newDistGstin, setNewDistGstin] = useState('');
  const [newDistPhone, setNewDistPhone] = useState('');
  const [newDistAddress, setNewDistAddress] = useState('');
  const [isSavingDistributor, setIsSavingDistributor] = useState(false);
  const [distributorModalError, setDistributorModalError] = useState<string | null>(null);

  // Medicine picker for manual line-item resolution
  const [pickingLineIndex, setPickingLineIndex] = useState<number | null>(null);

  // Stage 3: Final Confirmation
  const [isConfirming, setIsConfirming] = useState(false);
  const [confirmError, setConfirmError] = useState<string | null>(null);
  const [confirmResult, setConfirmResult] = useState<ConfirmPurchaseInvoiceResponse | null>(null);
  const idempotencyKeyRef = useRef<string | null>(null);

  const isDuplicateInvoice = Boolean(
    extractionResponse?.catalogueMatch.duplicateCheck.isDuplicate,
  );

  const draftValidation = useMemo(() => {
    if (!draft) return null;
    return validateInvoiceReviewDraft(draft, isDuplicateInvoice);
  }, [draft, isDuplicateInvoice]);

  useEffect(() => {
    return () => {
      extractAbortControllerRef.current?.abort();
      extractAbortControllerRef.current = null;
      isExtractingRef.current = false;
    };
  }, []);

  if (!isAdmin) {
    return (
      <AppScreen
        headerProps={{
          title: 'Purchase Invoice AI',
          showBack: true,
          onBack: () => navigation.goBack(),
        }}
      >
        <ErrorState
          title="Access Restricted"
          message="Purchase invoice extraction and commercial purchase entry are restricted to ADMIN accounts only."
          testID="purchase-invoice-access-restricted"
        />
      </AppScreen>
    );
  }

  const handlePickImage = async (source: 'camera' | 'library') => {
    setExtractError(null);
    setExtractErrorState(null);
    try {
      let result: ImagePicker.ImagePickerResult;
      if (source === 'camera') {
        const perm = await ImagePicker.requestCameraPermissionsAsync();
        if (!perm.granted && Platform.OS !== 'web') {
          setExtractError('Camera permission is required to photograph a purchase invoice.');
          return;
        }
        result = await ImagePicker.launchCameraAsync({
          quality: 0.85,
          base64: true,
          allowsEditing: false,
        });
      } else {
        const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
        if (!perm.granted && Platform.OS !== 'web') {
          setExtractError('Gallery permission is required to select an invoice image.');
          return;
        }
        result = await ImagePicker.launchImageLibraryAsync({
          mediaTypes: ['images'],
          quality: 0.85,
          base64: true,
          allowsEditing: false,
        });
      }

      if (!result.canceled && result.assets && result.assets.length > 0) {
        const asset = result.assets[0]!;
        setSelectedImages((prev) => {
          if (prev.length >= 4) return prev;
          return [
            ...prev,
            {
              uri: asset.uri,
              base64: asset.base64 ?? null,
              mimeType: asset.mimeType ?? 'image/jpeg',
              fileName: asset.fileName ?? null,
              label: `Invoice Page ${prev.length + 1}`,
            },
          ];
        });
      }
    } catch {
      setExtractError('Unable to capture or select invoice image. Please try again.');
    }
  };

  const handleRemoveImage = (index: number) => {
    setSelectedImages((prev) => prev.filter((_, idx) => idx !== index));
  };

  const handleExtract = async (options?: { isRetry?: boolean }) => {
    if (selectedImages.length === 0 || !consentGranted || isExtracting || isExtractingRef.current) {
      return;
    }
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    extractAbortControllerRef.current = controller;
    isExtractingRef.current = true;
    setExtractError(null);
    setExtractErrorState(null);
    setConfirmError(null);
    setConfirmResult(null);
    setIsExtracting(true);
    setIsRetryingExtract(Boolean(options?.isRetry));
    try {
      const response = await purchaseInvoiceService.extractInvoice(
        selectedImages,
        consentGranted,
        controller ? { signal: controller.signal } : undefined,
      );
      if (controller?.signal.aborted) return;
      setExtractionResponse(response);
      setDraft(buildInitialInvoiceReviewDraft(response));
      idempotencyKeyRef.current = `inv-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
      // Require explicit consent again for any subsequent extraction
      setConsentGranted(false);
    } catch (err) {
      if (
        controller?.signal.aborted ||
        (err instanceof ApiError && err.code === 'REQUEST_CANCELLED')
      ) {
        return;
      }
      const classified = classifyAiUiError(err, 'invoice');
      setExtractErrorState(classified);
      setExtractError(classified.message);
    } finally {
      if (extractAbortControllerRef.current === controller) {
        extractAbortControllerRef.current = null;
      }
      isExtractingRef.current = false;
      setIsExtracting(false);
      setIsRetryingExtract(false);
    }
  };

  const handleOpenDistributorModal = async () => {
    setDistributorModalError(null);
    const hdr = extractionResponse?.extraction.header;
    setNewDistName(draft?.distributorName || hdr?.supplierName.value || '');
    setNewDistGstin(draft?.distributorGstin || hdr?.supplierGstin.value || '');
    setNewDistPhone(hdr?.supplierPhone.value || '');
    setNewDistAddress(hdr?.supplierAddress.value || '');
    setShowDistributorModal(true);
    try {
      const list = await purchaseInvoiceService.listDistributors();
      setAllDistributors(list);
    } catch {
      // Allow manual creation even if list fails
    }
  };

  const handleCreateDistributor = async () => {
    if (!newDistName.trim() || isSavingDistributor) return;
    setDistributorModalError(null);
    setIsSavingDistributor(true);
    try {
      const created = await purchaseInvoiceService.createDistributor({
        name: newDistName.trim(),
        gstin: newDistGstin.trim() || null,
        phone: newDistPhone.trim() || null,
        address: newDistAddress.trim() || null,
      });
      setAllDistributors((prev) => [...prev, created]);
      setDraft((prev) =>
        prev
          ? {
              ...prev,
              distributorId: created.id,
              distributorName: created.name,
              distributorGstin: created.gstin ?? prev.distributorGstin,
            }
          : prev,
      );
      setShowDistributorModal(false);
    } catch (err) {
      setDistributorModalError(
        err instanceof Error ? err.message : 'Failed to create distributor.',
      );
    } finally {
      setIsSavingDistributor(false);
    }
  };

  const updateLine = (
    lineIndex: number,
    patch: Partial<EditableInvoiceLineDraft>,
  ) => {
    setConfirmError(null);
    setDraft((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        lines: prev.lines.map((line) =>
          line.lineIndex === lineIndex ? { ...line, ...patch } : line,
        ),
      };
    });
  };

  const handleMedicinePicked = (selected: PublicMedicine[]) => {
    if (pickingLineIndex === null || selected.length === 0) {
      setPickingLineIndex(null);
      return;
    }
    const med = selected[0]!;
    updateLine(pickingLineIndex, {
      selectedMedicineId: med.id,
      selectedMedicineName: med.name,
      existingBatch: null,
      existingBatchAction: 'CREATE_ONLY',
    });
    setPickingLineIndex(null);
  };

  // Consume any newly created medicine handoffs returned from AddMedicine so returning here
  // links the medicine ID automatically and skips duplicate batch creation (prevents 409).
  useEffect(() => {
    const applyPendingHandoffs = () => {
      const pending = consumePendingInvoiceCreatedMedicines();
      if (pending.length === 0) return;
      setDraft((prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          lines: prev.lines.map((line) => {
            const match = pending.find((h) => h.lineIndex === line.lineIndex);
            if (!match) return line;
            return {
              ...line,
              selectedMedicineId: match.medicineId,
              selectedMedicineName: match.medicineName,
              existingBatchAction: 'SKIP',
              includeInSave: false,
              privateNotes: line.privateNotes
                ? line.privateNotes
                : `Batch ${match.batchNumber} already created via Medicine Form.`,
            };
          }),
        };
      });
    };

    applyPendingHandoffs();
    const unsubscribe = navigation.addListener?.('focus', applyPendingHandoffs);
    return () => {
      unsubscribe?.();
    };
  }, [navigation]);

  const lineSelectionSummary = useMemo(
    () => (draft ? summarizeInvoiceLineSelection(draft) : null),
    [draft],
  );

  const handleConfirmPurchase = async (overrideDraft?: EditableInvoiceReviewDraft) => {
    const targetDraft = overrideDraft ?? draft;
    if (!targetDraft || isConfirming) return;
    const validation = overrideDraft
      ? validateInvoiceReviewDraft(
          overrideDraft,
          Boolean(extractionResponse?.catalogueMatch.duplicateCheck.isDuplicate),
        )
      : draftValidation;
    if (!validation?.valid) return;
    setConfirmError(null);
    setIsConfirming(true);
    try {
      const payload = buildConfirmPurchaseInvoicePayload(
        targetDraft,
        idempotencyKeyRef.current ?? undefined,
      );
      const result = await purchaseInvoiceService.confirmInvoice(payload);
      setConfirmResult(result);
    } catch (err) {
      setConfirmError(
        err instanceof Error
          ? err.message
          : 'Failed to save purchase invoice batches. Please check values and try again.',
      );
    } finally {
      setIsConfirming(false);
    }
  };

  const handleReset = () => {
    extractAbortControllerRef.current?.abort();
    extractAbortControllerRef.current = null;
    isExtractingRef.current = false;
    setSelectedImages([]);
    setConsentGranted(false);
    setExtractionResponse(null);
    setDraft(null);
    setExtractError(null);
    setExtractErrorState(null);
    setConfirmError(null);
    setConfirmResult(null);
    idempotencyKeyRef.current = null;
  };

  return (
    <AppScreen
      headerProps={{
        title: 'AI Purchase Invoice',
        subtitle: draft ? 'Review & Confirm Extracted Purchase' : 'Scan Distributor Bill',
        showBack: true,
        onBack: () => navigation.goBack(),
        rightAction: <Badge label="Admin Only" variant="admin" />,
      }}
      scrollable={true}
      contentContainerStyle={styles.scrollContent}
      testID="purchase-invoice-screen"
    >
      {/* Confirmation Success View */}
      {confirmResult ? (
        <Card style={styles.card} testID="purchase-invoice-confirmed-card">
          <View style={styles.rowBetween}>
            <Text style={styles.sectionTitle}>Purchase Saved Successfully</Text>
            <Badge label="Confirmed" variant="success" />
          </View>
          <Text style={styles.bodyText}>
            Invoice {confirmResult.invoiceNumber} ({confirmResult.invoiceDate}) from{' '}
            {confirmResult.distributorName} was persisted to the existing Batch & Commercial Details records.
          </Text>
          <Text style={styles.metaText}>
            Created: {confirmResult.summary.createdCount} • Updated:{' '}
            {confirmResult.summary.updatedCount} • Skipped: {confirmResult.summary.skippedCount}
          </Text>
          {confirmResult.results.map((r, idx) => (
            <View key={`${r.medicineId}-${idx}`} style={styles.resultRow}>
              <View style={styles.flex1}>
                <Text style={styles.resultMedText}>
                  {r.medicineName} — Batch {r.batchNumber}
                </Text>
                <TouchableOpacity
                  onPress={() => navigation.navigate('EditMedicine', { id: r.medicineId })}
                  testID={`btn-open-confirmed-medicine-${idx}`}
                >
                  <Text style={styles.evidenceText}>Open in Medicine Form →</Text>
                </TouchableOpacity>
              </View>
              <Badge
                label={r.action}
                variant={r.action === 'SKIPPED' ? 'secondary' : 'success'}
              />
            </View>
          ))}
          <View style={styles.actionsRow}>
            <Button title="Scan Another Invoice" variant="secondary" onPress={handleReset} />
            <PrimaryButton
              title="View Batches"
              onPress={() => navigation.navigate('Batches')}
              testID="btn-go-to-batches"
            />
          </View>
        </Card>
      ) : !extractionResponse || !draft ? (
        /* Step 1: Invoice Capture & Explicit AI Consent */
        <>
          <SectionHeader title="1. Capture or Select Purchase Invoice" />
          <Card style={styles.card}>
            <Text style={styles.bodyText}>
              Photograph or select a distributor GST invoice (up to 4 pages). Images are processed
              in memory only and are never uploaded to cloud storage.
            </Text>

            <View style={styles.captureActionsRow}>
              <Button
                title="Take Photo"
                variant="secondary"
                onPress={() => void handlePickImage('camera')}
                disabled={isExtracting || selectedImages.length >= 4}
                testID="btn-invoice-camera"
              />
              <Button
                title="Select from Gallery"
                variant="secondary"
                onPress={() => void handlePickImage('library')}
                disabled={isExtracting || selectedImages.length >= 4}
                testID="btn-invoice-gallery"
              />
            </View>

            {selectedImages.length > 0 ? (
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.thumbRow}
              >
                {selectedImages.map((img, idx) => (
                  <View key={`${img.uri}-${idx}`} style={styles.thumbCard}>
                    <TouchableOpacity onPress={() => setPreviewUri(img.uri)}>
                      <Image
                        source={{ uri: img.uri }}
                        style={styles.thumbImage}
                        resizeMode="cover"
                      />
                    </TouchableOpacity>
                    <View style={styles.thumbFooter}>
                      <Text style={styles.thumbLabel}>{img.label}</Text>
                      <TouchableOpacity
                        onPress={() => handleRemoveImage(idx)}
                        testID={`btn-remove-invoice-img-${idx}`}
                      >
                        <Icon name="delete" size={14} color={colors.error} />
                      </TouchableOpacity>
                    </View>
                  </View>
                ))}
              </ScrollView>
            ) : null}

            {/* Explicit Consent Toggle */}
            <TouchableOpacity
              style={styles.consentBox}
              onPress={() => setConsentGranted((prev) => !prev)}
              disabled={isExtracting}
              accessibilityRole="checkbox"
              accessibilityState={{ checked: consentGranted }}
              testID="invoice-ai-consent-checkbox"
            >
              <View style={[styles.checkbox, consentGranted && styles.checkboxChecked]}>
                {consentGranted ? <Icon name="check" size={14} color="#FFFFFF" /> : null}
              </View>
              <Text style={styles.consentText}>
                I consent to sending the selected invoice image(s) to Google Gemini for structured
                extraction. No database changes occur until I review and explicitly confirm.
              </Text>
            </TouchableOpacity>

            {extractErrorState || extractError ? (
              <View
                style={
                  extractErrorState?.severity === 'warning'
                    ? styles.warningBanner
                    : styles.errorBox
                }
                testID="invoice-extract-error"
              >
                <Icon
                  name="warning"
                  size={16}
                  color={extractErrorState?.severity === 'warning' ? '#92400E' : colors.error}
                />
                <View style={styles.flex1}>
                  {extractErrorState?.title ? (
                    <Text
                      style={[
                        extractErrorState.severity === 'warning'
                          ? styles.warningBannerText
                          : styles.errorText,
                        { fontWeight: fontWeights.bold },
                      ]}
                      testID="invoice-extract-error-title"
                    >
                      {extractErrorState.title}
                    </Text>
                  ) : null}
                  <Text
                    style={
                      extractErrorState?.severity === 'warning'
                        ? styles.warningBannerText
                        : styles.errorText
                    }
                  >
                    {extractErrorState?.message ?? extractError}
                  </Text>
                  {extractErrorState?.canRetry && !isExtracting && selectedImages.length > 0 && consentGranted ? (
                    <View style={{ flexDirection: 'row', marginTop: spacing.xs }}>
                      <TouchableOpacity
                        style={styles.retryInlineBtn}
                        onPress={() => void handleExtract({ isRetry: true })}
                        disabled={isExtracting}
                        testID="btn-retry-invoice-extract"
                      >
                        <Text style={styles.retryInlineBtnText}>Retry Extraction</Text>
                      </TouchableOpacity>
                    </View>
                  ) : null}
                </View>
              </View>
            ) : null}

            {isExtracting ? (
              <LoadingIndicator
                message={
                  isRetryingExtract
                    ? 'Retrying invoice extraction with Gemini AI...'
                    : 'Extracting invoice details with Gemini AI...'
                }
              />
            ) : (
              <PrimaryButton
                title="Extract Purchase Invoice"
                onPress={() => void handleExtract()}
                disabled={selectedImages.length === 0 || !consentGranted || isExtracting}
                testID="btn-submit-invoice-extract"
              />
            )}
          </Card>
        </>
      ) : (
        /* Step 2: Review Extracted Invoice & Resolve Matches */
        <>
          <Card style={styles.card} testID="invoice-review-summary-card">
            <View style={styles.rowBetween}>
              <Text style={styles.sectionTitle}>Invoice Review Required</Text>
              <Badge
                label={`${draft.lines.length} line item${draft.lines.length === 1 ? '' : 's'}`}
                variant="primary"
              />
            </View>
            <Text style={styles.metaText}>{extractionResponse.privacyNotice}</Text>

            {selectedImages.length > 0 ? (
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.thumbRow}
              >
                {selectedImages.map((img, idx) => (
                  <TouchableOpacity
                    key={`rev-${img.uri}-${idx}`}
                    onPress={() => setPreviewUri(img.uri)}
                    style={styles.miniThumbWrap}
                  >
                    <Image source={{ uri: img.uri }} style={styles.miniThumb} />
                    <Text style={styles.thumbLabel}>Tap to zoom</Text>
                  </TouchableOpacity>
                ))}
              </ScrollView>
            ) : null}

            {/* Document Classification Gate Banner */}
            {(() => {
              const docClass =
                extractionResponse.documentClassification ??
                extractionResponse.extraction.documentClassification;
              if (!docClass) return null;
              if (docClass.documentType !== 'PURCHASE_INVOICE' || docClass.requiresDocumentReview) {
                return (
                  <View style={styles.errorBox} testID="invoice-document-classification-warning">
                    <Icon name="alert-triangle" size={16} color={colors.error} />
                    <View style={styles.flex1}>
                      <Text style={styles.errorText}>
                        Document Check: {docClass.documentType.replace(/_/g, ' ')} ({docClass.confidence} confidence)
                      </Text>
                      <Text style={styles.metaText}>{docClass.reason}</Text>
                      {docClass.documentType === 'MEDICINE_PACKAGING' ||
                      docClass.documentType === 'MEDICINE_LABEL' ? (
                        <View style={styles.actionsRow}>
                          <Button
                            title="Open Add Medicine Scanner"
                            variant="secondary"
                            onPress={() => navigation.navigate('AddMedicine')}
                            testID="btn-switch-to-packaging-scanner"
                          />
                          <Button
                            title="Retake Invoice Photo"
                            variant="secondary"
                            onPress={handleReset}
                            testID="btn-retake-invoice-photo"
                          />
                        </View>
                      ) : null}
                    </View>
                  </View>
                );
              }
              return null;
            })()}

            {isDuplicateInvoice ? (
              <View style={styles.warningBanner} testID="duplicate-invoice-banner">
                <Icon name="alert-triangle" size={16} color={colors.errorDark} />
                <View style={styles.flex1}>
                  <Text style={styles.warningBannerText}>
                    {extractionResponse.catalogueMatch.duplicateCheck.message}
                  </Text>
                  <TouchableOpacity
                    style={styles.inlineCheckRow}
                    onPress={() =>
                      setDraft((prev) =>
                        prev ? { ...prev, allowDuplicateInvoice: !prev.allowDuplicateInvoice } : prev,
                      )
                    }
                    testID="toggle-allow-duplicate-invoice"
                  >
                    <View
                      style={[
                        styles.checkbox,
                        draft.allowDuplicateInvoice && styles.checkboxChecked,
                      ]}
                    >
                      {draft.allowDuplicateInvoice ? (
                        <Icon name="check" size={12} color="#FFFFFF" />
                      ) : null}
                    </View>
                    <Text style={styles.metaText}>
                      I have verified this is not an accidental duplicate submission
                    </Text>
                  </TouchableOpacity>
                </View>
              </View>
            ) : null}

            {extractionResponse.extraction.validationIssues.length > 0 ? (
              <View style={styles.warningBanner} testID="invoice-validation-issues">
                <Icon name="warning" size={16} color={colors.warningDark} />
                <View style={styles.flex1}>
                  {extractionResponse.extraction.validationIssues.map((issue, idx) => (
                    <Text key={`${issue.code}-${idx}`} style={styles.warningBannerText}>
                      • {issue.message}
                    </Text>
                  ))}
                </View>
              </View>
            ) : null}
          </Card>

          {/* Supplier & Invoice Header */}
          <SectionHeader title="Supplier & Invoice Details" />
          <Card style={styles.card} testID="invoice-header-card">
            <View style={styles.rowBetween}>
              <Text style={styles.subTitle}>Distributor Matching</Text>
              <Badge
                label={extractionResponse.catalogueMatch.distributorMatch.outcome}
                variant={
                  extractionResponse.catalogueMatch.distributorMatch.outcome === 'EXACT_MATCH'
                    ? 'success'
                    : 'warning'
                }
              />
            </View>
            {extractionResponse.catalogueMatch.distributorMatch.notes.map((n, i) => (
              <Text key={i} style={styles.metaText}>
                {n}
              </Text>
            ))}

            {extractionResponse.catalogueMatch.distributorMatch.candidates.map((cand) => {
              const selected = draft.distributorId === cand.distributorId;
              return (
                <TouchableOpacity
                  key={cand.distributorId}
                  style={[styles.candidateCard, selected && styles.candidateCardSelected]}
                  onPress={() =>
                    setDraft((prev) =>
                      prev
                        ? {
                            ...prev,
                            distributorId: cand.distributorId,
                            distributorName: cand.name,
                            distributorGstin: cand.gstin ?? prev.distributorGstin,
                          }
                        : prev,
                    )
                  }
                  testID={`dist-candidate-${cand.distributorId}`}
                >
                  <View style={styles.rowBetween}>
                    <Text style={styles.candidateTitle}>{cand.name}</Text>
                    <Badge label={cand.matchType} variant={selected ? 'success' : 'secondary'} />
                  </View>
                  {cand.gstin ? <Text style={styles.metaText}>GSTIN: {cand.gstin}</Text> : null}
                  {cand.reasons.map((r, rIdx) => (
                    <Text key={rIdx} style={styles.evidenceText}>
                      {r}
                    </Text>
                  ))}
                </TouchableOpacity>
              );
            })}

            <Button
              title="Select or Create Distributor"
              variant="secondary"
              onPress={() => void handleOpenDistributorModal()}
              testID="btn-manage-distributor"
            />

            <FormField label="Distributor Name *">
              <TextInput
                value={draft.distributorName}
                onChangeText={(val) =>
                  setDraft((p) => (p ? { ...p, distributorName: val } : p))
                }
                testID="input-invoice-distributor-name"
              />
              <View style={styles.evidenceRow}>
                <Badge
                  label={extractionResponse.extraction.header.supplierName.status}
                  variant={statusBadgeVariant(
                    extractionResponse.extraction.header.supplierName.status,
                  )}
                />
                {extractionResponse.extraction.header.supplierName.evidenceText ? (
                  <Text style={styles.evidenceText}>
                    Printed: “{extractionResponse.extraction.header.supplierName.evidenceText}”
                  </Text>
                ) : null}
              </View>
            </FormField>

            <View style={styles.twoCol}>
              <View style={styles.flex1}>
                <FormField label="Invoice Number *">
                  <TextInput
                    value={draft.invoiceNumber}
                    onChangeText={(val) =>
                      setDraft((p) => (p ? { ...p, invoiceNumber: val } : p))
                    }
                    testID="input-invoice-number"
                  />
                </FormField>
              </View>
              <View style={styles.flex1}>
                <FormField label="Invoice Date (YYYY-MM-DD) *">
                  <TextInput
                    value={draft.invoiceDate}
                    onChangeText={(val) =>
                      setDraft((p) => (p ? { ...p, invoiceDate: val } : p))
                    }
                    placeholder="YYYY-MM-DD"
                    testID="input-invoice-date"
                  />
                </FormField>
              </View>
            </View>

            <View style={styles.twoCol}>
              <View style={styles.flex1}>
                <FormField label="Supplier GSTIN">
                  <TextInput
                    value={draft.distributorGstin}
                    onChangeText={(val) =>
                      setDraft((p) => (p ? { ...p, distributorGstin: val } : p))
                    }
                    autoCapitalize="characters"
                    testID="input-invoice-gstin"
                  />
                </FormField>
              </View>
              <View style={styles.flex1}>
                <FormField label="Invoice Total (₹)">
                  <TextInput
                    value={draft.invoiceTotal}
                    onChangeText={(val) =>
                      setDraft((p) => (p ? { ...p, invoiceTotal: val } : p))
                    }
                    keyboardType="decimal-pad"
                    testID="input-invoice-total"
                  />
                </FormField>
              </View>
            </View>

            {/* Printed Totals Summary */}
            <View style={styles.totalsBox}>
              <Text style={styles.metaText}>
                Printed Taxable: ₹{extractionResponse.extraction.header.taxableAmount.value ?? '—'}{' '}
                | Discount: ₹{extractionResponse.extraction.header.totalDiscountAmount.value ?? '—'}{' '}
                | SGST: ₹{extractionResponse.extraction.header.sgstAmount.value ?? '—'} | CGST: ₹
                {extractionResponse.extraction.header.cgstAmount.value ?? '—'}
              </Text>
              {extractionResponse.extraction.calculatedTotals.calculatedGstSum !== null ? (
                <Text style={styles.metaText}>
                  Total GST ({extractionResponse.extraction.calculatedTotals.calculatedGstSource}):
                  ₹{extractionResponse.extraction.calculatedTotals.calculatedGstSum.toFixed(2)}
                </Text>
              ) : null}
              {extractionResponse.extraction.calculatedTotals.impliedHeaderDiscountPercent ? (
                <Text style={styles.metaText}>
                  Derived Invoice Trade Discount:{' '}
                  {extractionResponse.extraction.calculatedTotals.impliedHeaderDiscountPercent}%
                  (from printed header DISC. / Sub-Total)
                </Text>
              ) : null}
              {extractionResponse.extraction.calculatedTotals.roundingExplanation ? (
                <Text style={styles.evidenceText}>
                  {extractionResponse.extraction.calculatedTotals.roundingExplanation}
                </Text>
              ) : null}
            </View>
          </Card>

          {/* Medicine Line Items */}
          <SectionHeader title="Extracted Medicine Line Items" />
          {draft.lines.map((line) => {
            const extractedLine = extractionResponse.extraction.lineItems.find(
              (li) => li.lineIndex === line.lineIndex,
            );
            const medMatch = extractionResponse.catalogueMatch.lineMatches.find(
              (m) => m.lineIndex === line.lineIndex,
            );
            const lineErrs = draftValidation?.lineErrors[line.lineIndex] ?? [];

            const mrpNum = Number(line.mrp);
            const rateNum = Number(line.purchaseRate);
            const previewMetrics =
              Number.isFinite(mrpNum) &&
              mrpNum > 0 &&
              Number.isFinite(rateNum) &&
              rateNum >= 0
                ? calculateCommercialMetrics(
                    rateNum,
                    mrpNum,
                    Number(line.discountPercent || 0),
                    line.scheme || null,
                    Number(line.gstPercent || 0),
                  )
                : null;

            return (
              <Card
                key={line.lineIndex}
                style={styles.card}
                testID={`invoice-line-card-${line.lineIndex}`}
              >
                <View style={styles.rowBetween}>
                  <Text style={styles.sectionTitle}>
                    Line #{line.lineIndex + 1}:{' '}
                    {extractedLine?.printed.brandName.value ||
                      extractedLine?.printed.productDescription.value ||
                      'Unidentified Item'}
                  </Text>
                  <TouchableOpacity
                    onPress={() =>
                      updateLine(line.lineIndex, { includeInSave: !line.includeInSave })
                    }
                    testID={`toggle-include-line-${line.lineIndex}`}
                  >
                    <Badge
                      label={line.includeInSave ? 'Included' : 'Excluded'}
                      variant={line.includeInSave ? 'primary' : 'secondary'}
                    />
                  </TouchableOpacity>
                </View>

                {extractedLine?.printed.productDescription.evidenceText ? (
                  <Text style={styles.evidenceText}>
                    Printed row: “{extractedLine.printed.productDescription.evidenceText}”
                    {extractedLine.printed.packSizeText.value
                      ? ` • Pack: ${extractedLine.printed.packSizeText.value}`
                      : ''}
                    {extractedLine.printed.hsnCode.value
                      ? ` • HSN: ${extractedLine.printed.hsnCode.value}`
                      : ''}
                  </Text>
                ) : null}

                {/* Medicine Resolution Section */}
                <View style={styles.matchBox}>
                  <View style={styles.rowBetween}>
                    <Text style={styles.subTitle}>
                      Catalogue Medicine:{' '}
                      {line.selectedMedicineName || 'Unresolved — selection required'}
                    </Text>
                    <Badge
                      label={line.selectedMedicineId ? 'Matched' : medMatch?.outcome ?? 'UNRESOLVED'}
                      variant={line.selectedMedicineId ? 'success' : 'error'}
                    />
                  </View>

                  {medMatch?.candidates.map((cand) => {
                    const isSelected = line.selectedMedicineId === cand.medicineId;
                    return (
                      <TouchableOpacity
                        key={cand.medicineId}
                        style={[styles.candidateCard, isSelected && styles.candidateCardSelected]}
                        onPress={() =>
                          updateLine(line.lineIndex, {
                            selectedMedicineId: cand.medicineId,
                            selectedMedicineName: cand.name,
                            existingBatch: cand.existingBatch,
                            existingBatchAction: 'CREATE_ONLY',
                          })
                        }
                        testID={`med-candidate-${line.lineIndex}-${cand.medicineId}`}
                      >
                        <View style={styles.rowBetween}>
                          <Text style={styles.candidateTitle}>
                            {cand.name} ({cand.packQuantity} {cand.packUnit})
                          </Text>
                          <Badge
                            label={cand.confidenceLabel}
                            variant={
                              cand.confidenceLabel === 'HIGH'
                                ? 'success'
                                : cand.confidenceLabel === 'MEDIUM'
                                  ? 'warning'
                                  : 'error'
                            }
                          />
                        </View>
                        <Text style={styles.metaText}>
                          {cand.manufacturerName} • {cand.compositionDisplayText}
                        </Text>
                        {cand.matchReasons.map((r, rIdx) => (
                          <Text key={rIdx} style={styles.evidenceText}>
                            ✓ {r}
                          </Text>
                        ))}
                        {cand.warnings.map((w, wIdx) => (
                          <Text key={wIdx} style={styles.warningTextSmall}>
                            ⚠ {w}
                          </Text>
                        ))}
                      </TouchableOpacity>
                    );
                  })}

                  <Button
                    title={
                      line.selectedMedicineId
                        ? 'Change Catalogue Medicine'
                        : 'Search & Select Catalogue Medicine'
                    }
                    variant="secondary"
                    onPress={() => setPickingLineIndex(line.lineIndex)}
                    testID={`btn-pick-medicine-${line.lineIndex}`}
                  />

                  {importForMedicineForm ? (
                    <Button
                      title="Import Commercials into Medicine Form"
                      variant="primary"
                      onPress={() => {
                        const printedName =
                          extractedLine?.printed.brandName.value ||
                          extractedLine?.printed.productDescription.value ||
                          '';
                        const sessionId = createInvoiceFormPrefillSession({
                          draft,
                          line,
                          printedName,
                          packSizeText: extractedLine?.printed.packSizeText.value,
                        });
                        if (
                          importForMedicineForm.mode === 'edit' &&
                          importForMedicineForm.medicineId
                        ) {
                          navigation.navigate('EditMedicine', {
                            id: importForMedicineForm.medicineId,
                            invoicePrefillSessionId: sessionId,
                          });
                        } else {
                          navigation.navigate('AddMedicine', {
                            invoicePrefillSessionId: sessionId,
                          });
                        }
                      }}
                      testID={`btn-import-line-to-form-${line.lineIndex}`}
                    />
                  ) : null}

                  {!line.selectedMedicineId ? (
                    <Button
                      title="Create New Medicine with Invoice Commercials"
                      variant="secondary"
                      onPress={() => {
                        const printedName =
                          extractedLine?.printed.brandName.value ||
                          extractedLine?.printed.productDescription.value ||
                          '';
                        const sessionId = createInvoiceFormPrefillSession({
                          draft,
                          line,
                          printedName,
                          packSizeText: extractedLine?.printed.packSizeText.value,
                        });
                        navigation.navigate('AddMedicine', {
                          invoicePrefillSessionId: sessionId,
                        });
                      }}
                      testID={`btn-create-medicine-from-invoice-${line.lineIndex}`}
                    />
                  ) : null}
                </View>

                {/* Existing Batch Overwrite Guard */}
                {line.existingBatch ? (
                  <View style={styles.warningBanner} testID={`existing-batch-guard-${line.lineIndex}`}>
                    <Icon name="alert-triangle" size={16} color={colors.errorDark} />
                    <View style={styles.flex1}>
                      <Text style={styles.warningBannerText}>
                        Batch {line.existingBatch.batchNumber} already exists (Exp:{' '}
                        {line.existingBatch.expiryDate}
                        {line.existingBatch.commercialDetails
                          ? `, MRP ₹${line.existingBatch.commercialDetails.mrp}, Rate ₹${line.existingBatch.commercialDetails.purchaseRate}, Disc ${line.existingBatch.commercialDetails.discountPercent}%, GST ${line.existingBatch.commercialDetails.gstPercent}%, Scheme ${formatScheme(line.existingBatch.commercialDetails.scheme)}`
                          : ''}
                        ). Choose explicit action:
                      </Text>
                      <View style={styles.actionsRow}>
                        <Button
                          title="Update Existing"
                          variant={
                            line.existingBatchAction === 'UPDATE_EXISTING' ? 'primary' : 'secondary'
                          }
                          onPress={() =>
                            updateLine(line.lineIndex, { existingBatchAction: 'UPDATE_EXISTING' })
                          }
                          testID={`btn-update-existing-batch-${line.lineIndex}`}
                        />
                        <Button
                          title="Skip Batch"
                          variant={line.existingBatchAction === 'SKIP' ? 'primary' : 'secondary'}
                          onPress={() =>
                            updateLine(line.lineIndex, { existingBatchAction: 'SKIP' })
                          }
                          testID={`btn-skip-existing-batch-${line.lineIndex}`}
                        />
                      </View>
                    </View>
                  </View>
                ) : null}

                {/* Editable Batch & Commercial Values */}
                <View style={styles.twoCol}>
                  <View style={styles.flex1}>
                    <FormField label="Batch Number *">
                      <TextInput
                        value={line.batchNumber}
                        onChangeText={(val) =>
                          updateLine(line.lineIndex, { batchNumber: val })
                        }
                        testID={`input-line-batch-${line.lineIndex}`}
                      />
                    </FormField>
                  </View>
                  <View style={styles.flex1}>
                    <FormField label="Expiry Date (YYYY-MM-DD) *">
                      <TextInput
                        value={line.expiryDate}
                        onChangeText={(val) =>
                          updateLine(line.lineIndex, { expiryDate: val })
                        }
                        placeholder="YYYY-MM-DD"
                        testID={`input-line-expiry-${line.lineIndex}`}
                      />
                    </FormField>
                  </View>
                </View>

                <View style={styles.twoCol}>
                  <View style={styles.flex1}>
                    <FormField label="Printed MRP (₹) *">
                      <TextInput
                        value={line.mrp}
                        onChangeText={(val) => updateLine(line.lineIndex, { mrp: val })}
                        keyboardType="decimal-pad"
                        testID={`input-line-mrp-${line.lineIndex}`}
                      />
                    </FormField>
                  </View>
                  <View style={styles.flex1}>
                    <FormField label="Purchase Rate (₹) *">
                      <TextInput
                        value={line.purchaseRate}
                        onChangeText={(val) =>
                          updateLine(line.lineIndex, { purchaseRate: val })
                        }
                        keyboardType="decimal-pad"
                        testID={`input-line-rate-${line.lineIndex}`}
                      />
                    </FormField>
                  </View>
                </View>

                <View style={styles.twoCol}>
                  <View style={styles.flex1}>
                    <FormField
                      label={`Discount (%) ${
                        extractedLine?.calculated.effectiveDiscountSource ===
                        'CALCULATED_FROM_HEADER_DISCOUNT'
                          ? '(Derived from Bill Disc.)'
                          : ''
                      }`}
                    >
                      <TextInput
                        value={line.discountPercent}
                        onChangeText={(val) =>
                          updateLine(line.lineIndex, { discountPercent: val })
                        }
                        keyboardType="decimal-pad"
                        testID={`input-line-discount-${line.lineIndex}`}
                      />
                    </FormField>
                  </View>
                  <View style={styles.flex1}>
                    <FormField
                      label={`GST (%) ${
                        extractedLine?.calculated.effectiveGstSource ===
                        'CALCULATED_SGST_PLUS_CGST'
                          ? '(Calc SGST+CGST)'
                          : ''
                      }`}
                    >
                      <TextInput
                        value={line.gstPercent}
                        onChangeText={(val) =>
                          updateLine(line.lineIndex, { gstPercent: val })
                        }
                        keyboardType="decimal-pad"
                        testID={`input-line-gst-${line.lineIndex}`}
                      />
                    </FormField>
                  </View>
                </View>

                <View style={styles.twoCol}>
                  <View style={styles.flex1}>
                    <FormField label="Paid Qty">
                      <TextInput
                        value={line.quantity}
                        onChangeText={(val) => updateLine(line.lineIndex, { quantity: val })}
                        keyboardType="decimal-pad"
                        testID={`input-line-qty-${line.lineIndex}`}
                      />
                    </FormField>
                  </View>
                  <View style={styles.flex1}>
                    <FormField label="Free / Scheme Qty">
                      <TextInput
                        value={line.freeQuantity}
                        onChangeText={(val) =>
                          updateLine(line.lineIndex, { freeQuantity: val })
                        }
                        keyboardType="decimal-pad"
                        testID={`input-line-free-qty-${line.lineIndex}`}
                      />
                    </FormField>
                  </View>
                </View>

                <FormField label="Scheme (stored in CommercialDetails.scheme)">
                  <TextInput
                    value={line.scheme}
                    onChangeText={(val) => updateLine(line.lineIndex, { scheme: val })}
                    placeholder="e.g. 50+10"
                    testID={`input-line-scheme-${line.lineIndex}`}
                  />
                </FormField>

                {previewMetrics ? (
                  <View style={styles.totalsBox}>
                    <Text style={styles.metaText}>
                      Calculated Preview: Effective Purchase Rate{' '}
                      {previewMetrics.formattedEffectivePurchaseRate} • Margin{' '}
                      {previewMetrics.formattedMargin} • Profit/unit {previewMetrics.formattedProfit}
                    </Text>
                  </View>
                ) : null}

                {lineErrs.length > 0 ? (
                  <View style={styles.errorBox} testID={`invoice-line-errors-${line.lineIndex}`}>
                    <Icon name="warning" size={14} color={colors.error} />
                    <View style={styles.flex1}>
                      {lineErrs.map((e, eIdx) => (
                        <Text key={eIdx} style={styles.errorText}>
                          • {e}
                        </Text>
                      ))}
                    </View>
                  </View>
                ) : null}
              </Card>
            );
          })}

          {/* Validation Summary & Confirm Action */}
          {draftValidation && !draftValidation.valid && draftValidation.errors.length > 0 ? (
            <View style={styles.errorBox} testID="invoice-confirm-validation-errors">
              <Icon name="warning" size={16} color={colors.error} />
              <View style={styles.flex1}>
                {draftValidation.errors.map((e, idx) => (
                  <Text key={idx} style={styles.errorText}>
                    • {e}
                  </Text>
                ))}
              </View>
            </View>
          ) : null}

          {confirmError ? (
            <View style={styles.errorBox} testID="invoice-confirm-error">
              <Icon name="warning" size={16} color={colors.error} />
              <Text style={styles.errorText}>{confirmError}</Text>
            </View>
          ) : null}

          {lineSelectionSummary &&
          lineSelectionSummary.includedMatchedCount > 0 &&
          lineSelectionSummary.includedUnmatchedCount > 0 ? (
            <View style={styles.warningBanner} testID="invoice-partial-confirm-banner">
              <Icon name="alert-triangle" size={16} color={colors.errorDark} />
              <View style={styles.flex1}>
                <Text style={styles.warningBannerText}>
                  {lineSelectionSummary.includedMatchedCount} matched line(s) ready to save •{' '}
                  {lineSelectionSummary.includedUnmatchedCount} unmatched line(s) still pending.
                  You can confirm matched lines now while keeping unmatched lines visible for review.
                </Text>
                <Button
                  title={`Confirm ${lineSelectionSummary.includedMatchedCount} Matched Line(s) Only`}
                  variant="secondary"
                  onPress={() => {
                    if (!draft) return;
                    const matchedOnlyDraft = buildMatchedOnlyDraftForConfirmation(draft);
                    setDraft(matchedOnlyDraft);
                    void handleConfirmPurchase(matchedOnlyDraft);
                  }}
                  disabled={isConfirming}
                  testID="btn-confirm-matched-lines-only"
                />
              </View>
            </View>
          ) : null}

          <View style={styles.actionsRow}>
            <Button title="Start Over" variant="secondary" onPress={handleReset} disabled={isConfirming} />
            <PrimaryButton
              title={isConfirming ? 'Saving...' : 'Confirm & Save Purchase'}
              onPress={() => void handleConfirmPurchase()}
              disabled={!draftValidation?.valid || isConfirming}
              testID="btn-confirm-purchase-invoice"
            />
          </View>
        </>
      )}

      {/* Fullscreen Image Zoom Preview Modal */}
      <Modal
        visible={Boolean(previewUri)}
        transparent
        statusBarTranslucent
        animationType="fade"
        onRequestClose={() => setPreviewUri(null)}
      >
        <View style={styles.modalBackdrop}>
          <Pressable
            style={StyleSheet.absoluteFill}
            onPress={() => setPreviewUri(null)}
            accessibilityRole="button"
            accessibilityLabel="Close invoice image preview"
          />
          <View style={styles.zoomModalCard}>
            <TouchableOpacity
              style={[styles.closeZoomBtn, { top: Math.max(spacing.lg, insets.top + spacing.sm) }]}
              onPress={() => setPreviewUri(null)}
              accessibilityRole="button"
              accessibilityLabel="Close image zoom"
            >
              <Icon name="close" size={22} color={colors.textInverse} />
            </TouchableOpacity>
            {previewUri ? (
              <Image
                source={{ uri: previewUri }}
                style={styles.zoomImage}
                resizeMode="contain"
              />
            ) : null}
          </View>
        </View>
      </Modal>

      {/* Distributor Selection / Creation Modal */}
      <Modal
        visible={showDistributorModal}
        transparent
        statusBarTranslucent
        animationType="fade"
        onRequestClose={() => setShowDistributorModal(false)}
      >
        <KeyboardAvoidingView
          style={styles.modalBackdrop}
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          enabled={Platform.OS === 'ios'}
        >
          <Pressable
            style={StyleSheet.absoluteFill}
            onPress={() => setShowDistributorModal(false)}
            accessibilityRole="button"
            accessibilityLabel="Close distributor modal"
          />
          <View style={styles.modalCard}>
            <View style={styles.rowBetween}>
              <Text style={styles.sectionTitle} accessibilityRole="header">
                Select or Create Distributor
              </Text>
              <TouchableOpacity
                onPress={() => setShowDistributorModal(false)}
                hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                accessibilityRole="button"
                accessibilityLabel="Close distributor modal"
              >
                <Icon name="close" size={20} color={colors.textSecondary} />
              </TouchableOpacity>
            </View>
            <ScrollView
              style={styles.modalScroll}
              keyboardShouldPersistTaps="handled"
              keyboardDismissMode="on-drag"
            >
              {allDistributors.length > 0 ? (
                <>
                  <Text style={styles.subTitle}>Existing Distributors</Text>
                  {allDistributors.map((d) => (
                    <TouchableOpacity
                      key={d.id}
                      style={styles.candidateCard}
                      accessibilityRole="button"
                      accessibilityLabel={`Select distributor ${d.name}`}
                      onPress={() => {
                        setDraft((prev) =>
                          prev
                            ? {
                                ...prev,
                                distributorId: d.id,
                                distributorName: d.name,
                                distributorGstin: d.gstin ?? prev.distributorGstin,
                              }
                            : prev,
                        );
                        setShowDistributorModal(false);
                      }}
                    >
                      <Text style={styles.candidateTitle}>{d.name}</Text>
                      {d.gstin ? <Text style={styles.metaText}>GSTIN: {d.gstin}</Text> : null}
                    </TouchableOpacity>
                  ))}
                </>
              ) : null}

              <Text style={[styles.subTitle, { marginTop: spacing.md }]}>
                Create New Distributor
              </Text>
              {distributorModalError ? (
                <Text style={styles.errorText} accessibilityRole="alert">
                  {distributorModalError}
                </Text>
              ) : null}
              <FormField label="Distributor Name *">
                <TextInput value={newDistName} onChangeText={setNewDistName} />
              </FormField>
              <FormField label="GSTIN">
                <TextInput
                  value={newDistGstin}
                  onChangeText={setNewDistGstin}
                  autoCapitalize="characters"
                />
              </FormField>
              <FormField label="Phone">
                <TextInput
                  value={newDistPhone}
                  onChangeText={setNewDistPhone}
                  keyboardType="phone-pad"
                />
              </FormField>
              <FormField label="Address">
                <TextInput value={newDistAddress} onChangeText={setNewDistAddress} multiline />
              </FormField>
              <PrimaryButton
                title={isSavingDistributor ? 'Creating...' : 'Create & Select Distributor'}
                onPress={() => void handleCreateDistributor()}
                disabled={!newDistName.trim() || isSavingDistributor}
                testID="btn-create-distributor"
              />
            </ScrollView>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      {/* Existing Catalogue Medicine Picker Modal */}
      <MedicinePickerModal
        visible={pickingLineIndex !== null}
        title="Select Catalogue Medicine"
        subtitle="Match this invoice line item to an active medicine in your catalogue"
        onApply={handleMedicinePicked}
        onClose={() => setPickingLineIndex(null)}
      />
    </AppScreen>
  );
};

const styles = StyleSheet.create({
  scrollContent: {
    paddingBottom: spacing.xxl * 2,
    gap: spacing.md,
  },
  card: {
    gap: spacing.sm,
  },
  rowBetween: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
  },
  flex1: {
    flex: 1,
  },
  twoCol: {
    flexDirection: 'row',
    gap: spacing.sm,
  },
  sectionTitle: {
    fontSize: fontSizes.base,
    fontWeight: fontWeights.bold,
    color: colors.textPrimary,
    flex: 1,
  },
  subTitle: {
    fontSize: fontSizes.sm,
    fontWeight: fontWeights.semibold,
    color: colors.textPrimary,
  },
  bodyText: {
    fontSize: fontSizes.sm,
    color: colors.textSecondary,
    lineHeight: 20,
  },
  metaText: {
    fontSize: fontSizes.xs,
    color: colors.textMuted,
    lineHeight: 16,
  },
  evidenceRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    marginTop: 4,
    flexWrap: 'wrap',
  },
  evidenceText: {
    fontSize: 11,
    color: colors.textSecondary,
    flexShrink: 1,
  },
  warningTextSmall: {
    fontSize: 11,
    color: colors.warningDark,
  },
  captureActionsRow: {
    flexDirection: 'row',
    gap: spacing.sm,
    flexWrap: 'wrap',
  },
  thumbRow: {
    gap: spacing.sm,
    paddingVertical: spacing.xs,
  },
  thumbCard: {
    width: 120,
    borderRadius: borderRadius.md,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    overflow: 'hidden',
    backgroundColor: '#FFFFFF',
  },
  thumbImage: {
    width: 120,
    height: 120,
  },
  thumbFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: 6,
  },
  thumbLabel: {
    fontSize: 10,
    color: colors.textSecondary,
  },
  miniThumbWrap: {
    alignItems: 'center',
    gap: 2,
  },
  miniThumb: {
    width: 72,
    height: 72,
    borderRadius: borderRadius.sm,
  },
  consentBox: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.sm,
    padding: spacing.sm,
    borderRadius: borderRadius.md,
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#CBD5E1',
  },
  checkbox: {
    width: 20,
    height: 20,
    borderRadius: 4,
    borderWidth: 1.5,
    borderColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 2,
  },
  checkboxChecked: {
    backgroundColor: colors.primary,
  },
  consentText: {
    flex: 1,
    fontSize: fontSizes.xs,
    color: colors.textPrimary,
    lineHeight: 18,
  },
  inlineCheckRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    marginTop: spacing.xs,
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
  errorText: {
    fontSize: fontSizes.xs,
    color: colors.error,
    flexShrink: 1,
  },
  warningBanner: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.xs,
    padding: spacing.sm,
    borderRadius: borderRadius.md,
    backgroundColor: '#FFFBEB',
    borderWidth: 1,
    borderColor: '#FDE68A',
  },
  warningBannerText: {
    fontSize: fontSizes.xs,
    color: '#92400E',
    lineHeight: 17,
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
  candidateCard: {
    padding: spacing.sm,
    borderRadius: borderRadius.md,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    backgroundColor: '#F8FAFC',
    gap: 3,
  },
  candidateCardSelected: {
    borderColor: colors.primary,
    backgroundColor: colors.primaryLighter,
  },
  candidateTitle: {
    fontSize: fontSizes.sm,
    fontWeight: fontWeights.semibold,
    color: colors.textPrimary,
    flex: 1,
  },
  matchBox: {
    gap: spacing.xs,
    padding: spacing.sm,
    borderRadius: borderRadius.md,
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  totalsBox: {
    padding: spacing.sm,
    borderRadius: borderRadius.md,
    backgroundColor: '#F1F5F9',
    gap: 2,
  },
  actionsRow: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: spacing.sm,
    flexWrap: 'wrap',
  },
  resultRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 6,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: '#E2E8F0',
  },
  resultMedText: {
    fontSize: fontSizes.sm,
    color: colors.textPrimary,
    flex: 1,
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.7)',
    justifyContent: 'center',
    padding: spacing.md,
  },
  modalCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: borderRadius.lg,
    padding: spacing.md,
    maxHeight: '85%',
    gap: spacing.sm,
  },
  modalScroll: {
    maxHeight: 460,
  },
  zoomModalCard: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  closeZoomBtn: {
    position: 'absolute',
    top: 24,
    right: 12,
    zIndex: 10,
    minWidth: 44,
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(15, 23, 42, 0.72)',
    borderRadius: borderRadius.full,
  },
  zoomImage: {
    width: '100%',
    height: '80%',
  },
});
