import React from 'react';
import {
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { colors, fontSizes, fontWeights, spacing } from '../theme';

import { Icon, type IconName } from './Icon';

export interface SectionHeaderProps {
  title: string;
  actionTitle?: string;
  onAction?: () => void;
  style?: StyleProp<ViewStyle>;
  testID?: string;
  icon?: IconName;
  iconColor?: string;
  actionIcon?: IconName;
}

export const SectionHeader: React.FC<SectionHeaderProps> = ({
  title,
  actionTitle,
  onAction,
  style,
  testID,
  icon,
  iconColor = colors.textPrimary,
  actionIcon,
}) => {
  return (
    <View style={[styles.container, style]} testID={testID}>
      <View style={styles.titleRow}>
        {icon ? (
          <View style={styles.iconContainer}>
            <Icon name={icon} size={18} color={iconColor} />
          </View>
        ) : null}
        <Text style={styles.title} accessibilityRole="header">
          {title}
        </Text>
      </View>
      {actionTitle && onAction ? (
        <TouchableOpacity
          onPress={onAction}
          accessibilityRole="button"
          accessibilityLabel={actionTitle}
          hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
          style={styles.actionButton}
        >
          <Text style={styles.actionText}>{actionTitle}</Text>
          {actionIcon ? (
            <Icon name={actionIcon} size={13} color={colors.primary} />
          ) : null}
        </TouchableOpacity>
      ) : null}
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
    paddingVertical: 6,
    marginBottom: spacing.xs,
  },
  titleRow: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
  },
  iconContainer: {
    marginRight: spacing.sm,
    justifyContent: 'center',
    alignItems: 'center',
  },
  title: {
    flexShrink: 1,
    fontSize: fontSizes.md,
    fontWeight: fontWeights.bold,
    color: colors.textPrimary,
    letterSpacing: -0.2,
  },
  actionButton: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 36,
    gap: spacing.xs,
  },
  actionText: {
    fontSize: fontSizes.sm,
    fontWeight: fontWeights.semibold,
    color: colors.primary,
  },
});
