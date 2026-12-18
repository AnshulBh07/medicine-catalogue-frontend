import React, { useEffect, useRef, useState } from 'react';
import {
  AccessibilityInfo,
  Animated,
  Easing,
  Image,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  useWindowDimensions,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Icon, LoadingIndicator } from '../../components';
import { borderRadius, colors, fontSizes, fontWeights, spacing } from '../../theme';
import type {
  AssistedOcrExecutionResult,
  OcrRecognitionResult,
} from '../../types/ocr';

export interface ScannedPhoto {
  uri: string;
  base64?: string | null;
  label: string;
  mimeType?: string | null;
  fileName?: string | null;
  isTemporary?: boolean;
}

export interface MedicineScannerModalProps {
  visible: boolean;
  onClose: () => void;
  scannedPhotos: ScannedPhoto[];
  isScanningOcr: boolean;
  onCapturePhoto: (source: 'camera' | 'library') => void;
  onRemovePhoto: (index: number) => void;
  onProcessPhotos: () => void;
  onCancelScan?: () => void;
  onRetryScan?: () => void;
  recognitionResult?: OcrRecognitionResult | null;
  extractionResult?: AssistedOcrExecutionResult | null;
  aiExtractionEnabled?: boolean;
  aiConsentGranted?: boolean;
  onToggleAiConsent?: (granted: boolean) => void;
  isRunningAiExtraction?: boolean;
  errorMessage?: string | null;
  testID?: string;
}

export const MedicineScannerModal: React.FC<MedicineScannerModalProps> = ({
  visible,
  onClose,
  scannedPhotos,
  isScanningOcr,
  onCapturePhoto,
  onRemovePhoto,
  onProcessPhotos,
  onCancelScan,
  onRetryScan,
  recognitionResult = null,
  extractionResult = null,
  aiExtractionEnabled = false,
  aiConsentGranted = false,
  onToggleAiConsent,
  isRunningAiExtraction = false,
  errorMessage,
  testID = 'medicine-scanner-modal',
}) => {
  const { height: windowHeight } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const screenHeight = windowHeight || 800;
  const [reduceMotion, setReduceMotion] = useState(false);

  useEffect(() => {
    let mounted = true;
    AccessibilityInfo.isReduceMotionEnabled()
      .then((enabled) => {
        if (mounted) setReduceMotion(enabled);
      })
      .catch(() => undefined);
    return () => {
      mounted = false;
    };
  }, []);

  const [modalVisible, setModalVisible] = useState(visible);
  const backdropAnim = useRef(new Animated.Value(0)).current;
  const panelAnim = useRef(new Animated.Value(0)).current;
  const isClosingRef = useRef(false);
  const isMountedRef = useRef(true);
  const activeAnimationRef = useRef<Animated.CompositeAnimation | null>(null);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      if (activeAnimationRef.current) {
        activeAnimationRef.current.stop();
      }
    };
  }, []);

  useEffect(() => {
    if (visible) {
      isClosingRef.current = false;
      setModalVisible(true);
      if (activeAnimationRef.current) {
        activeAnimationRef.current.stop();
      }

      // Reset values to start of opening sequence
      backdropAnim.setValue(0);
      panelAnim.setValue(0);

      // Opening animation:
      // 1. Dark backdrop fades in in-place (opacity 0 -> 1)
      // 2. Scanner modal panel slides vertically upward from bottom (translateY SCREEN_HEIGHT -> 0)
      const openAnim = Animated.parallel([
        Animated.timing(backdropAnim, {
          toValue: 1,
          duration: reduceMotion ? 0 : 200,
          easing: Easing.out(Easing.ease),
          useNativeDriver: true,
        }),
        Animated.timing(panelAnim, {
          toValue: 1,
          duration: reduceMotion ? 0 : 260,
          easing: Easing.out(Easing.cubic),
          useNativeDriver: true,
        }),
      ]);

      activeAnimationRef.current = openAnim;
      openAnim.start(({ finished }) => {
        if (finished) {
          activeAnimationRef.current = null;
        }
      });
    } else if (modalVisible && !isClosingRef.current) {
      isClosingRef.current = true;
      if (activeAnimationRef.current) {
        activeAnimationRef.current.stop();
      }

      // Closing animation:
      // 1. Scanner modal panel slides downward (translateY 0 -> SCREEN_HEIGHT)
      // 2. Dark backdrop fades out in-place (opacity 1 -> 0)
      const closeAnim = Animated.parallel([
        Animated.timing(panelAnim, {
          toValue: 0,
          duration: 220,
          easing: Easing.in(Easing.cubic),
          useNativeDriver: true,
        }),
        Animated.timing(backdropAnim, {
          toValue: 0,
          duration: 180,
          easing: Easing.in(Easing.ease),
          useNativeDriver: true,
        }),
      ]);

      activeAnimationRef.current = closeAnim;
      closeAnim.start(({ finished }) => {
        isClosingRef.current = false;
        activeAnimationRef.current = null;
        if (isMountedRef.current && finished) {
          setModalVisible(false);
        }
      });
    }
  }, [visible, modalVisible, backdropAnim, panelAnim]);

  const shouldRender = visible || modalVisible;
  if (!shouldRender) {
    return null;
  }

  // Panel translates vertically from screenHeight (0) to 0 (1)
  const panelTranslateY = panelAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [screenHeight, 0],
  });

  const handleDismiss = () => {
    if (!isScanningOcr) {
      onClose();
    }
  };

  return (
    <Modal
      visible={shouldRender}
      transparent
      animationType="none"
      onRequestClose={handleDismiss}
      statusBarTranslucent
      testID={testID}
    >
      <View style={styles.modalOverlay}>
        {/* Layer 1: Dark Backdrop - completely stationary, edge-to-edge, opacity animation ONLY */}
        <Animated.View
          style={[
            styles.backdrop,
            {
              opacity: backdropAnim,
            },
          ]}
          renderToHardwareTextureAndroid={true}
          needsOffscreenAlphaCompositing={true}
          testID={`${testID}-backdrop-container`}
        >
          <Pressable
            style={StyleSheet.absoluteFill}
            onPress={handleDismiss}
            accessibilityRole="button"
            accessibilityLabel="Close scanner modal"
            testID="scanner-modal-backdrop"
          />
        </Animated.View>

        {/* Layer 2: Scanner Modal Panel - bottom sheet with translateY animation ONLY */}
        <Animated.View
          style={[
            styles.scannerModalCard,
            {
              paddingBottom: Math.max(spacing.lg, insets.bottom + spacing.sm),
              transform: [{ translateY: panelTranslateY }],
            },
          ]}
          renderToHardwareTextureAndroid={true}
          testID={`${testID}-content`}
        >
          {/* Header */}
          <View style={styles.scannerModalHeader}>
            <View style={styles.scannerModalTitleCol}>
              <Text style={styles.scannerModalTitle} accessibilityRole="header">
                Scan Medicine Packaging
              </Text>
              <Text style={styles.scannerModalSubtitle}>
                Capture photos of front, back, or side packaging
              </Text>
            </View>
            <TouchableOpacity
              onPress={handleDismiss}
              disabled={isScanningOcr}
              hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
              accessibilityRole="button"
              accessibilityLabel="Close scanner modal"
              style={styles.scannerModalCloseBtn}
              testID="btn-close-scanner-modal"
            >
              <Icon name="close" size={20} color={colors.textSecondary} />
            </TouchableOpacity>
          </View>

          {/* Inline Scanner Error Banner */}
          {errorMessage ? (
            <View style={styles.scannerErrorBanner} testID="scanner-modal-error">
              <Icon name="warning" size={16} color="#B91C1C" />
              <Text style={styles.scannerErrorText}>{errorMessage}</Text>
            </View>
          ) : null}

          {recognitionResult && (isRunningAiExtraction || !isScanningOcr) ? (
            <View style={styles.scannerResultContainer} testID="scanner-ocr-result">
              <View style={styles.scannerResultMetaRow}>
                <View style={styles.scannerOfflineBadge} testID="scanner-extraction-badge">
                  <Icon name="checkmark-circle" size={14} color="#059669" />
                  <Text style={styles.scannerOfflineBadgeText}>
                    {extractionResult?.source === 'AI_ASSISTED'
                      ? 'AI-Assisted Extraction'
                      : extractionResult?.fallbackUsed
                        ? 'Local OCR Fallback'
                        : 'Recognized On-Device (Offline)'}
                  </Text>
                </View>
                <Text style={styles.scannerResultStats} testID="scanner-ocr-stats">
                  {recognitionResult.photosProcessed}{' '}
                  {recognitionResult.photosProcessed === 1 ? 'photo' : 'photos'} •{' '}
                  {recognitionResult.totalBlocks}{' '}
                  {recognitionResult.totalBlocks === 1 ? 'block' : 'blocks'} •{' '}
                  {recognitionResult.totalLines}{' '}
                  {recognitionResult.totalLines === 1 ? 'line' : 'lines'}
                </Text>
              </View>

              {isRunningAiExtraction ? (
                <View style={styles.scannerInfoBanner} testID="scanner-ai-pending-notice">
                  <LoadingIndicator size="small" color={colors.primary} />
                  <Text style={styles.scannerInfoBannerText}>
                    Running AI extraction — local OCR result preserved below...
                  </Text>
                </View>
              ) : null}

              {extractionResult?.fallbackUsed && extractionResult.fallbackMessage ? (
                <View style={styles.scannerInfoBanner} testID="scanner-fallback-notice">
                  <Icon name="info" size={14} color="#1D4ED8" />
                  <Text style={styles.scannerInfoBannerText}>
                    {extractionResult.fallbackMessage}
                  </Text>
                </View>
              ) : null}

              <ScrollView
                style={styles.scannerResultScroll}
                contentContainerStyle={styles.scannerResultScrollContent}
                testID="scanner-ocr-text-scroll"
              >
                {recognitionResult.images.length > 1 ? (
                  recognitionResult.images.map((img, idx) => (
                    <View
                      key={`${img.imageUri}-${idx}`}
                      style={styles.scannerResultImageSection}
                      testID={`scanner-ocr-image-result-${idx}`}
                    >
                      <Text style={styles.scannerResultImageLabel}>
                        {img.label || `Photo ${idx + 1}`}
                      </Text>
                      <Text
                        selectable
                        style={styles.scannerRecognizedText}
                        testID={idx === 0 ? 'scanner-recognized-text' : `scanner-recognized-text-${idx}`}
                      >
                        {img.text || 'No printed text detected in this photo.'}
                      </Text>
                    </View>
                  ))
                ) : (
                  <Text
                    selectable
                    style={styles.scannerRecognizedText}
                    testID="scanner-recognized-text"
                  >
                    {recognitionResult.text}
                  </Text>
                )}
              </ScrollView>

              <View style={styles.scannerResultActionsRow}>
                {onRetryScan ? (
                  <TouchableOpacity
                    style={styles.scannerRetryBtn}
                    onPress={onRetryScan}
                    accessibilityRole="button"
                    accessibilityLabel="Scan again"
                    testID="btn-retry-scan"
                  >
                    <Icon name="camera" size={16} color="#059669" />
                    <Text style={styles.scannerRetryBtnText}>Scan Again</Text>
                  </TouchableOpacity>
                ) : null}

                <TouchableOpacity
                  style={styles.scannerDoneBtn}
                  onPress={handleDismiss}
                  accessibilityRole="button"
                  accessibilityLabel="Close scanner"
                  testID="btn-close-result"
                >
                  <Text style={styles.scannerDoneBtnText}>Close</Text>
                </TouchableOpacity>
              </View>
            </View>
          ) : (
            <>
              {/* Photos Preview Horizontal Gallery */}
              <View style={styles.scannerPhotosContainer}>
                {scannedPhotos.length === 0 ? (
                  <View style={styles.scannerEmptyPhotos}>
                    <Icon name="camera" size={36} color="#9CA3AF" />
                    <Text style={styles.scannerEmptyText}>No packaging photos captured yet</Text>
                    <Text style={styles.scannerEmptySubtext}>
                      Start by taking a clear photo of the front of the box or strip.
                    </Text>
                  </View>
                ) : (
                  <ScrollView
                    horizontal
                    showsHorizontalScrollIndicator={false}
                    style={styles.scannerThumbnailsScroll}
                  >
                    {scannedPhotos.map((photo, idx) => (
                      <View
                        key={`${photo.uri}-${idx}`}
                        style={styles.scannerThumbnailItem}
                        testID={`scanned-photo-card-${idx}`}
                      >
                        <Image source={{ uri: photo.uri }} style={styles.scannerThumbnailImage} />
                        <View style={styles.scannerThumbnailLabelRow}>
                          <Text style={styles.scannerThumbnailLabel} numberOfLines={1}>
                            {photo.label}
                          </Text>
                          <TouchableOpacity
                            onPress={() => onRemovePhoto(idx)}
                            disabled={isScanningOcr}
                            hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
                            style={[
                              styles.scannerRemovePhotoBtn,
                              isScanningOcr && styles.scannerRemovePhotoBtnDisabled,
                            ]}
                            accessibilityRole="button"
                            accessibilityLabel={`Remove photo ${idx + 1}`}
                            testID={`remove-photo-${idx}`}
                          >
                            <Icon name="delete" size={14} color={isScanningOcr ? '#9CA3AF' : '#EF4444'} />
                          </TouchableOpacity>
                        </View>
                      </View>
                    ))}
                  </ScrollView>
                )}
              </View>

              {/* Capture Action Buttons */}
              <View style={styles.scannerCaptureRow}>
                <TouchableOpacity
                  style={styles.scannerCaptureBtn}
                  onPress={() => onCapturePhoto('camera')}
                  disabled={isScanningOcr}
                  testID="btn-capture-camera"
                >
                  <Icon name="camera" size={18} color="#FFFFFF" />
                  <Text style={styles.scannerCaptureBtnText}>
                    {scannedPhotos.length === 0 ? 'Take Photo (Camera)' : '+ Add Another Photo'}
                  </Text>
                </TouchableOpacity>

                <TouchableOpacity
                  style={styles.scannerGalleryBtn}
                  onPress={() => onCapturePhoto('library')}
                  disabled={isScanningOcr}
                  testID="btn-capture-gallery"
                >
                  <Icon name="image" size={18} color="#374151" />
                  <Text style={styles.scannerGalleryBtnText}>Choose from Gallery</Text>
                </TouchableOpacity>
              </View>

              {/* Opt-In AI Extraction Consent (shown only when feature flag is enabled) */}
              {aiExtractionEnabled && onToggleAiConsent ? (
                <TouchableOpacity
                  style={styles.scannerConsentRow}
                  onPress={() => onToggleAiConsent(!aiConsentGranted)}
                  disabled={isScanningOcr}
                  accessibilityRole="checkbox"
                  accessibilityState={{ checked: aiConsentGranted, disabled: isScanningOcr }}
                  testID="toggle-ai-ocr-consent"
                >
                  <View
                    style={[
                      styles.scannerConsentBox,
                      aiConsentGranted && styles.scannerConsentBoxChecked,
                    ]}
                  >
                    {aiConsentGranted ? (
                      <Icon name="check" size={12} color="#FFFFFF" />
                    ) : null}
                  </View>
                  <View style={styles.scannerConsentTextCol}>
                    <Text style={styles.scannerConsentTitle}>
                      Use AI-assisted extraction (opt-in)
                    </Text>
                    <Text style={styles.scannerConsentSubtext}>
                      Consent to send medicine packaging photos only to Gemini AI. Do not capture prescriptions or patient documents.
                    </Text>
                  </View>
                </TouchableOpacity>
              ) : null}

              {/* Process Button */}
              <View style={styles.scannerFooterActions}>
                <TouchableOpacity
                  style={[
                    styles.scannerProcessBtn,
                    (scannedPhotos.length === 0 || isScanningOcr) && styles.scannerProcessBtnDisabled,
                  ]}
                  onPress={onProcessPhotos}
                  disabled={scannedPhotos.length === 0 || isScanningOcr}
                  testID="btn-process-photos"
                >
                  {isScanningOcr ? (
                    <View style={styles.scannerLoadingRow}>
                      <LoadingIndicator size="small" color="#FFFFFF" />
                      <Text style={styles.scannerProcessBtnText}>Extracting text & details...</Text>
                    </View>
                  ) : (
                    <Text style={styles.scannerProcessBtnText}>
                      Recognize Text ({scannedPhotos.length}{' '}
                      {scannedPhotos.length === 1 ? 'Photo' : 'Photos'})
                    </Text>
                  )}
                </TouchableOpacity>
                {isScanningOcr && onCancelScan ? (
                  <TouchableOpacity
                    style={styles.scannerCancelBtn}
                    onPress={onCancelScan}
                    accessibilityRole="button"
                    accessibilityLabel="Cancel scan"
                    testID="btn-cancel-scanner-ocr"
                  >
                    <Text style={styles.scannerCancelBtnText}>Cancel Scan</Text>
                  </TouchableOpacity>
                ) : null}
              </View>
            </>
          )}
        </Animated.View>
      </View>
    </Modal>
  );
};

const styles = StyleSheet.create({
  modalOverlay: {
    flex: 1,
    justifyContent: 'flex-end',
  },
  backdrop: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: 'rgba(0, 0, 0, 0.5)',
  },
  scannerModalCard: {
    backgroundColor: '#FFFFFF',
    borderTopLeftRadius: borderRadius.xl,
    borderTopRightRadius: borderRadius.xl,
    padding: spacing.lg,
    maxHeight: '90%',
    paddingBottom: Platform.OS === 'ios' ? 34 : spacing.lg,
  },
  scannerModalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: spacing.base,
  },
  scannerModalTitleCol: {
    flex: 1,
    marginRight: spacing.sm,
  },
  scannerModalTitle: {
    fontSize: fontSizes.lg,
    fontWeight: fontWeights.bold,
    color: '#111827',
  },
  scannerModalSubtitle: {
    fontSize: fontSizes.xs,
    color: '#6B7280',
    marginTop: 2,
  },
  scannerModalCloseBtn: {
    padding: spacing.xs,
  },
  scannerPhotosContainer: {
    marginBottom: spacing.base,
  },
  scannerEmptyPhotos: {
    height: 120,
    backgroundColor: '#F9FAFB',
    borderRadius: borderRadius.md,
    borderWidth: 1.5,
    borderColor: '#E5E7EB',
    borderStyle: 'dashed',
    alignItems: 'center',
    justifyContent: 'center',
    padding: spacing.base,
  },
  scannerEmptyText: {
    fontSize: fontSizes.sm,
    fontWeight: fontWeights.semibold,
    color: '#4B5563',
    marginTop: spacing.xs,
  },
  scannerEmptySubtext: {
    fontSize: fontSizes.xs,
    color: '#9CA3AF',
    textAlign: 'center',
    marginTop: 2,
  },
  scannerThumbnailsScroll: {
    flexDirection: 'row',
  },
  scannerThumbnailItem: {
    width: 110,
    marginRight: spacing.sm,
    borderRadius: borderRadius.md,
    backgroundColor: '#F3F4F6',
    borderWidth: 1,
    borderColor: '#E5E7EB',
    overflow: 'hidden',
  },
  scannerThumbnailImage: {
    width: '100%',
    height: 80,
    backgroundColor: '#E5E7EB',
  },
  scannerThumbnailLabelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 6,
    paddingVertical: 4,
    backgroundColor: '#FFFFFF',
  },
  scannerThumbnailLabel: {
    flex: 1,
    fontSize: 10,
    color: '#374151',
    fontWeight: fontWeights.semibold,
  },
  scannerRemovePhotoBtn: {
    padding: 2,
  },
  scannerCaptureRow: {
    flexDirection: 'row',
    gap: spacing.sm,
    marginBottom: spacing.base,
  },
  scannerCaptureBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.xs,
    backgroundColor: '#059669',
    paddingVertical: 12,
    borderRadius: borderRadius.md,
  },
  scannerCaptureBtnText: {
    color: '#FFFFFF',
    fontSize: fontSizes.xs,
    fontWeight: fontWeights.bold,
  },
  scannerGalleryBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.xs,
    backgroundColor: '#F3F4F6',
    borderWidth: 1,
    borderColor: '#D1D5DB',
    paddingVertical: 12,
    borderRadius: borderRadius.md,
  },
  scannerGalleryBtnText: {
    color: '#374151',
    fontSize: fontSizes.xs,
    fontWeight: fontWeights.semibold,
  },
  scannerErrorBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    backgroundColor: '#FEF2F2',
    borderWidth: 1,
    borderColor: '#FECACA',
    borderRadius: borderRadius.md,
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.xs + 2,
    marginBottom: spacing.sm,
  },
  scannerErrorText: {
    flex: 1,
    fontSize: fontSizes.xs,
    color: '#B91C1C',
    fontWeight: fontWeights.medium,
  },
  scannerRemovePhotoBtnDisabled: {
    opacity: 0.4,
  },
  scannerFooterActions: {
    marginTop: spacing.xs,
    gap: spacing.xs,
  },
  scannerCancelBtn: {
    paddingVertical: 10,
    borderRadius: borderRadius.md,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#FEF2F2',
    borderWidth: 1,
    borderColor: '#FECACA',
  },
  scannerCancelBtnText: {
    color: '#B91C1C',
    fontSize: fontSizes.xs,
    fontWeight: fontWeights.semibold,
  },
  scannerProcessBtn: {
    backgroundColor: colors.primary,
    paddingVertical: 14,
    borderRadius: borderRadius.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  scannerProcessBtnDisabled: {
    opacity: 0.5,
  },
  scannerProcessBtnText: {
    color: '#FFFFFF',
    fontSize: fontSizes.sm,
    fontWeight: fontWeights.bold,
  },
  scannerLoadingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
  },
  scannerResultContainer: {
    gap: spacing.sm,
  },
  scannerResultMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: spacing.xs,
  },
  scannerOfflineBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#A7F3D0',
    borderRadius: borderRadius.md,
    paddingHorizontal: spacing.sm,
    paddingVertical: 4,
  },
  scannerOfflineBadgeText: {
    fontSize: fontSizes.xs,
    fontWeight: fontWeights.semibold,
    color: '#047857',
  },
  scannerResultStats: {
    fontSize: fontSizes.xs,
    color: '#6B7280',
  },
  scannerResultScroll: {
    maxHeight: 260,
    backgroundColor: '#F9FAFB',
    borderWidth: 1,
    borderColor: '#E5E7EB',
    borderRadius: borderRadius.md,
  },
  scannerResultScrollContent: {
    padding: spacing.md,
    gap: spacing.md,
  },
  scannerResultImageSection: {
    gap: 4,
  },
  scannerResultImageLabel: {
    fontSize: fontSizes.xs,
    fontWeight: fontWeights.bold,
    color: '#374151',
    textTransform: 'uppercase',
  },
  scannerRecognizedText: {
    fontSize: fontSizes.sm,
    lineHeight: 20,
    color: '#111827',
  },
  scannerResultActionsRow: {
    flexDirection: 'row',
    gap: spacing.sm,
    marginTop: spacing.xs,
  },
  scannerRetryBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.xs,
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#A7F3D0',
    paddingVertical: 12,
    borderRadius: borderRadius.md,
  },
  scannerRetryBtnText: {
    color: '#047857',
    fontSize: fontSizes.sm,
    fontWeight: fontWeights.semibold,
  },
  scannerDoneBtn: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.primary,
    paddingVertical: 12,
    borderRadius: borderRadius.md,
  },
  scannerDoneBtnText: {
    color: '#FFFFFF',
    fontSize: fontSizes.sm,
    fontWeight: fontWeights.bold,
  },
  scannerConsentRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.sm,
    backgroundColor: '#F9FAFB',
    borderWidth: 1,
    borderColor: '#E5E7EB',
    borderRadius: borderRadius.md,
    padding: spacing.sm,
    marginBottom: spacing.sm,
  },
  scannerConsentBox: {
    width: 18,
    height: 18,
    borderRadius: 4,
    borderWidth: 1.5,
    borderColor: '#9CA3AF',
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 2,
    backgroundColor: '#FFFFFF',
  },
  scannerConsentBoxChecked: {
    backgroundColor: colors.primary,
    borderColor: colors.primary,
  },
  scannerConsentTextCol: {
    flex: 1,
    gap: 2,
  },
  scannerConsentTitle: {
    fontSize: fontSizes.xs,
    fontWeight: fontWeights.semibold,
    color: '#111827',
  },
  scannerConsentSubtext: {
    fontSize: 11,
    color: '#6B7280',
    lineHeight: 15,
  },
  scannerInfoBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    backgroundColor: '#EFF6FF',
    borderWidth: 1,
    borderColor: '#BFDBFE',
    borderRadius: borderRadius.md,
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.xs + 2,
  },
  scannerInfoBannerText: {
    flex: 1,
    fontSize: fontSizes.xs,
    color: '#1E40AF',
  },
});
