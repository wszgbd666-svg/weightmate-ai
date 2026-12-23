import { Redirect, Tabs } from 'expo-router';
import React from 'react';
import { Platform } from 'react-native';
import { AnalyticsIcon, CoachIcon, HomeIcon, ProfileIcon, RecordIcon, WellnessIcon } from '../../src/components/icons';
import { useI18n } from '../../src/i18n';
import { useApp } from '../../src/state/AppProvider';
import { useTheme } from '../../src/theme';

export default function TabsLayout() {
  const { c } = useTheme();
  const { t } = useI18n();
  const { phase } = useApp();

  if (phase === 'signedOut') return <Redirect href="/(auth)/sign-in" />;
  if (phase === 'onboarding') return <Redirect href="/onboarding" />;

  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: c.accent,
        tabBarInactiveTintColor: c.textTertiary,
        tabBarStyle: {
          backgroundColor: c.surface,
          borderTopColor: c.border,
          borderTopWidth: 1,
          height: Platform.OS === 'ios' ? 88 : 66,
          paddingTop: 6,
          paddingBottom: Platform.OS === 'ios' ? 28 : 8,
        },
        tabBarLabelStyle: { fontSize: 10, fontWeight: '600' },
      }}
    >
      <Tabs.Screen
        name="home"
        options={{
          title: t('tabs.home'),
          tabBarIcon: ({ color, focused }) => <HomeIcon color={color} filled={focused} />,
        }}
      />
      <Tabs.Screen
        name="record"
        options={{
          title: t('tabs.record'),
          tabBarIcon: ({ color, focused }) => <RecordIcon color={color} filled={focused} />,
        }}
      />
      <Tabs.Screen
        name="analytics"
        options={{
          title: t('tabs.analytics'),
          tabBarIcon: ({ color, focused }) => <AnalyticsIcon color={color} filled={focused} />,
        }}
      />
      <Tabs.Screen
        name="coach"
        options={{
          title: t('tabs.coach'),
          tabBarIcon: ({ color, focused }) => <CoachIcon color={color} filled={focused} />,
        }}
      />
      <Tabs.Screen
        name="wellness"
        options={{
          title: '养生',
          tabBarIcon: ({ color, focused }) => <WellnessIcon color={color} filled={focused} />,
        }}
      />
      <Tabs.Screen
        name="profile"
        options={{
          title: t('tabs.profile'),
          tabBarIcon: ({ color, focused }) => <ProfileIcon color={color} filled={focused} />,
        }}
      />
    </Tabs>
  );
}
