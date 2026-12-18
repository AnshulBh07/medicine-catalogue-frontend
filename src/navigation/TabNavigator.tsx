import React from 'react';
import { StyleSheet, View } from 'react-native';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Icon, type IconName } from '../components/Icon';
import { DashboardScreen } from '../screens/dashboard/DashboardScreen';
import { MedicinesScreen } from '../screens/medicines/MedicinesScreen';
import { MrsScreen } from '../screens/mrs/MrsScreen';
import { MoreScreen } from '../screens/more/MoreScreen';
import { borderRadius, colors, fontSizes, fontWeights, spacing } from '../theme';
import type { AppTabsParamList } from '../types/navigation';

const Tab = createBottomTabNavigator<AppTabsParamList>();

export const TabNavigator: React.FC = () => {
  const insets = useSafeAreaInsets();
  const bottomInset = Math.max(0, insets.bottom);

  return (
    <Tab.Navigator
      initialRouteName="DashboardTab"
      screenOptions={({ route }) => ({
        headerShown: false,
        tabBarActiveTintColor: colors.primaryDark,
        tabBarInactiveTintColor: colors.textSecondary,
        tabBarStyle: [
          styles.tabBar,
          {
            minHeight: 68 + bottomInset,
            paddingBottom: Math.max(spacing.sm, bottomInset),
          },
        ],
        tabBarLabelStyle: styles.tabLabel,
        tabBarIcon: ({ focused }) => {
          let iconName: IconName = 'dashboard';
          if (route.name === 'DashboardTab') {
            iconName = focused ? 'dashboard-active' : 'dashboard';
          } else if (route.name === 'MedicinesTab') {
            iconName = focused ? 'medicines-active' : 'medicines';
          } else if (route.name === 'MrsTab') {
            iconName = focused ? 'mr-registry-active' : 'mr-registry';
          } else if (route.name === 'MoreTab') {
            iconName = focused ? 'more-active' : 'more';
          }
          return (
            <View style={[styles.tabIconWrapper, focused && styles.tabIconActivePill]}>
              <Icon
                name={iconName}
                size={focused ? 20 : 22}
                color={focused ? colors.primaryDark : colors.textSecondary}
              />
            </View>
          );
        },
      })}
    >
      <Tab.Screen
        name="DashboardTab"
        component={DashboardScreen}
        options={{ tabBarLabel: 'Dashboard' }}
      />
      <Tab.Screen
        name="MedicinesTab"
        component={MedicinesScreen}
        options={{ tabBarLabel: 'Medicines' }}
      />
      <Tab.Screen
        name="MrsTab"
        component={MrsScreen}
        options={{ tabBarLabel: 'MR Registry' }}
      />
      <Tab.Screen
        name="MoreTab"
        component={MoreScreen}
        options={{ tabBarLabel: 'More' }}
      />
    </Tab.Navigator>
  );
};

const styles = StyleSheet.create({
  tabBar: {
    backgroundColor: colors.tabBarBackground,
    borderTopColor: colors.tabBarBorder,
    borderTopWidth: 1,
    borderTopLeftRadius: borderRadius.xxl,
    borderTopRightRadius: borderRadius.xxl,
    minHeight: 68,
    paddingBottom: spacing.sm,
    paddingTop: 6,
    shadowColor: colors.textPrimary,
    shadowOffset: { width: 0, height: -2 },
    shadowOpacity: 0.04,
    shadowRadius: 8,
    elevation: 6,
  },
  tabLabel: {
    fontSize: fontSizes.xs,
    fontWeight: fontWeights.semibold,
    marginTop: 2,
  },
  tabIconWrapper: {
    width: 52,
    height: 28,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 14,
  },
  tabIconActivePill: {
    backgroundColor: colors.primaryLight,
  },
});
