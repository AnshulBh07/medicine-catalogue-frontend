import React, { useEffect, useRef, useState } from 'react';
import {
  AccessibilityInfo,
  Animated,
  Dimensions,
  Easing,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  useWindowDimensions,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { borderRadius, colors, spacing } from '../../theme';

export interface SelectionBottomSheetModalProps {
  visible: boolean;
  onClose: () => void;
  children: React.ReactNode;
  testID?: string;
}

export const SCREEN_HEIGHT = Dimensions.get('window').height || 800;

export const SelectionBottomSheetModal: React.FC<SelectionBottomSheetModalProps> = ({
  visible,
  onClose,
  children,
  testID = 'selection-bottom-sheet-modal',
}) => {
  const { height: windowHeight } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const effectiveHeight = windowHeight || SCREEN_HEIGHT;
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
  const modalVisibleRef = useRef(visible);
  modalVisibleRef.current = modalVisible;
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
      // 1. Dark backdrop fades in (opacity 0 -> 1)
      // 2. Modal panel slides upward from bottom (translateY SCREEN_HEIGHT -> 0)
      const openAnim = Animated.sequence([
        Animated.timing(backdropAnim, {
          toValue: 1,
          duration: reduceMotion ? 0 : 140,
          easing: Easing.out(Easing.ease),
          useNativeDriver: true,
        }),
        Animated.timing(panelAnim, {
          toValue: 1,
          duration: reduceMotion ? 0 : 210,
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
    } else if (modalVisibleRef.current && !isClosingRef.current) {
      isClosingRef.current = true;
      if (activeAnimationRef.current) {
        activeAnimationRef.current.stop();
      }

      // Closing animation:
      // 1. Modal panel slides downward (translateY 0 -> SCREEN_HEIGHT)
      // 2. Dark backdrop fades out (opacity 1 -> 0)
      const closeAnim = Animated.sequence([
        Animated.timing(panelAnim, {
          toValue: 0,
          duration: reduceMotion ? 0 : 180,
          easing: Easing.in(Easing.cubic),
          useNativeDriver: true,
        }),
        Animated.timing(backdropAnim, {
          toValue: 0,
          duration: reduceMotion ? 0 : 130,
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
  }, [visible, backdropAnim, panelAnim]);

  const shouldRender = visible || modalVisible;
  if (!shouldRender) {
    return null;
  }

  // Panel translates vertically from effectiveHeight (0) to 0 (1)
  const panelTranslateY = panelAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [effectiveHeight, 0],
  });

  return (
    <Modal
      visible={shouldRender}
      transparent
      animationType="none"
      onRequestClose={onClose}
      statusBarTranslucent
      testID={testID}
    >
      <KeyboardAvoidingView
        style={styles.modalContainer}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        enabled={Platform.OS === 'ios'}
      >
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
            onPress={onClose}
            accessibilityRole="button"
            accessibilityLabel="Close modal"
            testID={`${testID}-backdrop`}
          />
        </Animated.View>

        {/* Layer 2: Modal Panel - bottom sheet with translateY animation ONLY */}
        <Animated.View
          style={[
            styles.modalContent,
            {
              paddingBottom: Math.max(spacing.md, insets.bottom + spacing.sm),
              transform: [{ translateY: panelTranslateY }],
            },
          ]}
          renderToHardwareTextureAndroid={true}
          testID={`${testID}-content`}
        >
          {children}
        </Animated.View>
      </KeyboardAvoidingView>
    </Modal>
  );
};

const styles = StyleSheet.create({
  modalContainer: {
    flex: 1,
    justifyContent: 'flex-end',
  },
  backdrop: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: colors.backdrop,
  },
  modalContent: {
    backgroundColor: colors.surface,
    borderTopLeftRadius: borderRadius.xl,
    borderTopRightRadius: borderRadius.xl,
    maxHeight: '80%',
    padding: spacing.md,
  },
});
