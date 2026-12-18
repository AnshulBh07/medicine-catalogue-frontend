import React, { useEffect, useRef, useState } from 'react';
import {
  AccessibilityInfo,
  Animated,
  Platform,
  StyleSheet,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { borderRadius, colors, spacing } from '../theme';

export interface SkeletonProps {
  width?: number | `${number}%` | 'auto';
  height?: number;
  borderRadius?: number;
  style?: StyleProp<ViewStyle>;
  testID?: string;
}

export const Skeleton: React.FC<SkeletonProps> = ({
  width = '100%',
  height = 20,
  borderRadius: radius = borderRadius.sm,
  style,
  testID,
}) => {
  const pulse = useRef(new Animated.Value(0.65)).current;
  const [reduceMotion, setReduceMotion] = useState(true);
  const isTest = typeof process !== 'undefined' && process.env.NODE_ENV === 'test';

  useEffect(() => {
    if (isTest) return;
    let mounted = true;
    AccessibilityInfo.isReduceMotionEnabled()
      .then((enabled) => {
        if (mounted) setReduceMotion(enabled);
      })
      .catch(() => {
        if (mounted) setReduceMotion(false);
      });
    return () => {
      mounted = false;
    };
  }, [isTest]);

  useEffect(() => {
    if (isTest || reduceMotion) {
      pulse.setValue(0.85);
      return;
    }
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, {
          toValue: 1,
          duration: 750,
          useNativeDriver: Platform.OS !== 'web',
        }),
        Animated.timing(pulse, {
          toValue: 0.45,
          duration: 750,
          useNativeDriver: Platform.OS !== 'web',
        }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [isTest, reduceMotion, pulse]);

  return (
    <Animated.View
      testID={testID}
      accessible={false}
      style={[
        styles.skeleton,
        {
          width: width as ViewStyle['width'],
          height,
          borderRadius: radius,
          opacity: isTest ? 1 : pulse,
        },
        style,
      ]}
    />
  );
};

export interface LoadingSkeletonListProps {
  count?: number;
  style?: StyleProp<ViewStyle>;
}

export const LoadingSkeletonList: React.FC<LoadingSkeletonListProps> = ({
  count = 4,
  style,
}) => {
  return (
    <View style={[styles.listContainer, style]}>
      {Array.from({ length: count }).map((_, index) => (
        <View key={index} style={styles.cardSkeleton}>
          <Skeleton width={44} height={44} borderRadius={22} style={styles.avatar} />
          <View style={styles.content}>
            <Skeleton width="60%" height={16} style={styles.line} />
            <Skeleton width="40%" height={12} style={styles.line} />
          </View>
        </View>
      ))}
    </View>
  );
};

const styles = StyleSheet.create({
  skeleton: {
    backgroundColor: colors.skeleton,
  },
  listContainer: {
    paddingVertical: spacing.sm,
  },
  cardSkeleton: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.surface,
    padding: spacing.base,
    borderRadius: borderRadius.lg,
    marginBottom: spacing.md,
    borderWidth: 1,
    borderColor: colors.borderLight,
  },
  avatar: {
    marginRight: spacing.md,
  },
  content: {
    flex: 1,
    gap: spacing.xs,
  },
  line: {
    marginBottom: 2,
  },
});
