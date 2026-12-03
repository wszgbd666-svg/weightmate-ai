import { Redirect } from 'expo-router';
import React from 'react';
import { ActivityIndicator, View } from 'react-native';
import { useApp } from '../src/state/AppProvider';
import { useTheme } from '../src/theme';

/**
 * Entry gate. `/` never renders UI — it resolves the session and forwards:
 * no session → sign-in, incomplete profile → onboarding, otherwise → the tabs.
 */
export default function Index() {
  const { phase } = useApp();
  const { c } = useTheme();

  if (phase === 'loading') {
    return (
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: c.canvas }}>
        <ActivityIndicator color={c.accent} />
      </View>
    );
  }
  if (phase === 'signedOut') return <Redirect href="/(auth)/sign-in" />;
  if (phase === 'onboarding') return <Redirect href="/onboarding" />;
  return <Redirect href="/(tabs)/home" />;
}
