import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import React from 'react';
import { View } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { ErrorBoundary } from '../src/components/ErrorBoundary';
import { AppProvider } from '../src/state/AppProvider';
import { useTheme } from '../src/theme';

function RootNavigator() {
  const { c, mode } = useTheme();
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
