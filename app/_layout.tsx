import { Stack } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import React, { useEffect, useState } from 'react';
import { View } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { AppSplash } from '../src/components/AppSplash';
import { ErrorBoundary } from '../src/components/ErrorBoundary';
import { configureNotificationHandler } from '../src/lib/notifications';
import { AppProvider, useApp } from '../src/state/AppProvider';
import { useTheme } from '../src/theme';

// Foreground notifications (the 5s test, or the 21:00 summary while the app is
// open) are suppressed unless a handler is registered at startup.
configureNotificationHandler();

// Keep the native splash up until the session resolves, so the user never sees a
// black frame or a flash of the wrong screen before routing decides.
void SplashScreen.preventAutoHideAsync();

function RootNavigator() {
  const { c, mode } = useTheme();
  const { phase } = useApp();
  const [showBrandSplash, setShowBrandSplash] = useState(true);

  useEffect(() => {
    if (phase === 'loading') return;
    // Session resolved: hand over from the native splash to the animated one.
    void SplashScreen.hideAsync();
  }, [phase]);

  return (
    <View style={{ flex: 1, backgroundColor: c.canvas }}>
      <StatusBar style={mode === 'dark' ? 'light' : 'dark'} />
      <Stack
        screenOptions={{
          headerShown: false,
          contentStyle: { backgroundColor: c.canvas },
          animation: 'slide_from_right',
        }}
      >
        <Stack.Screen name="index" />
        <Stack.Screen name="onboarding" options={{ gestureEnabled: false }} />
        <Stack.Screen name="(auth)/sign-in" options={{ animation: 'fade' }} />
        <Stack.Screen name="(tabs)" options={{ animation: 'fade' }} />
        <Stack.Screen name="record/weight" options={{ presentation: 'modal' }} />
        <Stack.Screen name="record/food" options={{ presentation: 'modal' }} />
        <Stack.Screen name="record/exercise" options={{ presentation: 'modal' }} />
        <Stack.Screen name="record/water" options={{ presentation: 'modal' }} />
        <Stack.Screen name="record/sleep" options={{ presentation: 'modal' }} />
        <Stack.Screen name="record/measurement" options={{ presentation: 'modal' }} />
        <Stack.Screen name="goal" options={{ presentation: 'modal' }} />
      </Stack>
      {showBrandSplash ? <AppSplash onDone={() => setShowBrandSplash(false)} /> : null}
    </View>
  );
}

export default function RootLayout() {
  return (
    <SafeAreaProvider>
      {/* Outermost boundary: a render crash shows a recovery screen instead of a
          white window, and the user's local records are untouched. */}
      <ErrorBoundary>
        <AppProvider>
          <RootNavigator />
        </AppProvider>
      </ErrorBoundary>
    </SafeAreaProvider>
  );
}

/** Expo Router also uses this to render route-level failures. */
export { ErrorBoundary } from '../src/components/ErrorBoundary';
