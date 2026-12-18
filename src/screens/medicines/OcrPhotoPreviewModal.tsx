import React, { useEffect, useState } from 'react';
import {
  Image,
  Modal,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Icon } from '../../components';
import { borderRadius, colors, fontSizes, fontWeights, spacing } from '../../theme';
import type { OcrImageInput } from '../../types/ocr';

export interface OcrPhotoPreviewModalProps {
  visible: boolean;
  photos: readonly OcrImageInput[];
  initialIndex?: number;
  onClose: () => void;
  testID?: string;
}

export const OcrPhotoPreviewModal: React.FC<OcrPhotoPreviewModalProps> = ({
  visible,
  photos,
  initialIndex = 0,
  onClose,
  testID = 'ocr-photo-preview-modal',
}) => {
  const insets = useSafeAreaInsets();
  const safeInitial =
    photos.length > 0 ? Math.max(0, Math.min(initialIndex, photos.length - 1)) : 0;
  const [activeIndex, setActiveIndex] = useState(safeInitial);
  const [imageLoadFailed, setImageLoadFailed] = useState(false);

  useEffect(() => {
    setImageLoadFailed(false);
  }, [activeIndex, visible]);

  useEffect(() => {
    if (visible) {
      const clamped =
        photos.length > 0 ? Math.max(0, Math.min(initialIndex, photos.length - 1)) : 0;
      setActiveIndex(clamped);
    }
  }, [visible, initialIndex, photos.length]);

  if (!visible) {
    return null;
  }

  const currentPhoto = photos[activeIndex] ?? null;
  const hasMultiple = photos.length > 1;

  const handlePrev = () => {
    if (!hasMultiple) return;
    setActiveIndex((prev) => (prev <= 0 ? photos.length - 1 : prev - 1));
  };

  const handleNext = () => {
    if (!hasMultiple) return;
    setActiveIndex((prev) => (prev >= photos.length - 1 ? 0 : prev + 1));
  };

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      onRequestClose={onClose}
      statusBarTranslucent
      testID={testID}
    >
      <View
        style={[
          styles.overlay,
          {
            paddingTop: Math.max(spacing.xl, insets.top + spacing.sm),
            paddingBottom: Math.max(spacing.lg, insets.bottom + spacing.sm),
          },
        ]}
      >
        {/* Top Bar */}
        <View style={styles.header}>
          <View style={styles.headerTitleCol}>
            <Text
              style={styles.photoLabel}
              numberOfLines={1}
              accessibilityRole="header"
              testID="photo-preview-label"
            >
              {currentPhoto?.label || `Packaging Photo ${activeIndex + 1}`}
            </Text>
            {photos.length > 0 ? (
              <Text style={styles.photoCounter} testID="photo-preview-counter">
                Photo {activeIndex + 1} of {photos.length}
              </Text>
            ) : null}
          </View>

          <TouchableOpacity
            style={styles.closeBtn}
            onPress={onClose}
            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
            accessibilityRole="button"
            accessibilityLabel="Back to review"
            testID="btn-close-photo-preview"
          >
            <Icon name="close" size={18} color={colors.textInverse} />
            <Text style={styles.closeBtnText}>Back to Review</Text>
          </TouchableOpacity>
        </View>

        {/* Main Image Area */}
        <View style={styles.imageStage}>
          {currentPhoto?.uri && !imageLoadFailed ? (
            <Image
              source={{ uri: currentPhoto.uri }}
              style={styles.largeImage}
              resizeMode="contain"
              onError={() => setImageLoadFailed(true)}
              accessibilityRole="image"
              accessibilityLabel={currentPhoto.label || `Packaging photograph ${activeIndex + 1}`}
              testID="photo-preview-large-image"
            />
          ) : (
            <View style={styles.missingBox} testID="photo-preview-missing">
              <Icon name="image" size={40} color={colors.textMuted} />
              <Text style={styles.missingText}>Packaging photograph unavailable</Text>
            </View>
          )}
        </View>

        {/* Multi-photo Navigation Controls */}
        {hasMultiple ? (
          <View style={styles.navControlsRow}>
            <TouchableOpacity
              style={styles.navBtn}
              onPress={handlePrev}
              accessibilityRole="button"
              accessibilityLabel="Previous photograph"
              testID="btn-photo-prev"
            >
              <Icon name="chevron-left" size={18} color="#FFFFFF" />
              <Text style={styles.navBtnText}>Previous</Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.navBtn}
              onPress={handleNext}
              accessibilityRole="button"
              accessibilityLabel="Next photograph"
              testID="btn-photo-next"
            >
              <Text style={styles.navBtnText}>Next</Text>
              <Icon name="chevron-right" size={18} color="#FFFFFF" />
            </TouchableOpacity>
          </View>
        ) : null}

        {/* Thumbnail Strip */}
        {hasMultiple ? (
          <View style={styles.thumbStripContainer}>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.thumbStripContent}
            >
              {photos.map((photo, idx) => {
                const isSelected = idx === activeIndex;
                return (
                  <TouchableOpacity
                    key={`${photo.uri}-${idx}`}
                    style={[
                      styles.thumbItem,
                      isSelected && styles.thumbItemSelected,
                    ]}
                    onPress={() => setActiveIndex(idx)}
                    accessibilityRole="button"
                    accessibilityLabel={`View ${photo.label || `photo ${idx + 1}`}`}
                    accessibilityState={{ selected: isSelected }}
                    testID={`photo-preview-thumb-${idx}`}
                  >
                    <Image source={{ uri: photo.uri }} style={styles.thumbImage} />
                    <Text style={styles.thumbLabel} numberOfLines={1}>
                      {photo.label || `Photo ${idx + 1}`}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </ScrollView>
          </View>
        ) : null}
      </View>
    </Modal>
  );
};

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.94)',
    paddingHorizontal: spacing.base,
    justifyContent: 'space-between',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
    paddingBottom: spacing.md,
  },
  headerTitleCol: {
    flex: 1,
  },
  photoLabel: {
    fontSize: fontSizes.base,
    fontWeight: fontWeights.bold,
    color: '#FFFFFF',
  },
  photoCounter: {
    fontSize: fontSizes.xs,
    color: '#CBD5E1',
    marginTop: 2,
  },
  closeBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: 'rgba(255, 255, 255, 0.14)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.24)',
    borderRadius: borderRadius.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.xs + 2,
  },
  closeBtnText: {
    fontSize: fontSizes.xs,
    fontWeight: fontWeights.semibold,
    color: '#FFFFFF',
  },
  imageStage: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    marginVertical: spacing.sm,
  },
  largeImage: {
    width: '100%',
    height: '100%',
    borderRadius: borderRadius.md,
  },
  missingBox: {
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
    padding: spacing.xl,
  },
  missingText: {
    fontSize: fontSizes.sm,
    color: '#CBD5E1',
  },
  navControlsRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: spacing.md,
    marginBottom: spacing.md,
  },
  navBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: 'rgba(255, 255, 255, 0.14)',
    borderRadius: borderRadius.md,
    paddingVertical: 10,
  },
  navBtnText: {
    fontSize: fontSizes.sm,
    fontWeight: fontWeights.semibold,
    color: '#FFFFFF',
  },
  thumbStripContainer: {
    paddingTop: spacing.xs,
  },
  thumbStripContent: {
    gap: spacing.sm,
  },
  thumbItem: {
    width: 84,
    borderRadius: borderRadius.md,
    borderWidth: 1.5,
    borderColor: 'rgba(255, 255, 255, 0.22)',
    overflow: 'hidden',
    backgroundColor: 'rgba(255, 255, 255, 0.08)',
  },
  thumbItemSelected: {
    borderColor: colors.primary,
    borderWidth: 2,
  },
  thumbImage: {
    width: '100%',
    height: 54,
    backgroundColor: '#1E293B',
  },
  thumbLabel: {
    fontSize: 10,
    color: '#E2E8F0',
    paddingHorizontal: 4,
    paddingVertical: 3,
    textAlign: 'center',
  },
});
