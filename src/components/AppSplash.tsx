import React, { useEffect, useRef } from 'react';
import { Animated, Easing, StyleSheet, Text, View } from 'react-native';

/**
 * Branded launch screen shown after the native splash hides. Native splash can
 * only be a static image, so this layer carries the motion: the mark settles in,
 * the wordmark follows, then the whole thing fades out.
 */

interface Props {
  onDone?: () => void;
}

const BG = '#0B0F12';
const ACCENT = '#3DDC97';

export function AppSplash({ onDone }: Props) {
  const markScale = useRef(new Animated.Value(0.72)).current;
  const markOpacity = useRef(new Animated.Value(0)).current;
  const textOpacity = useRef(new Animated.Value(0)).current;
  const textShift = useRef(new Animated.Value(10)).current;
  const overlayOpacity = useRef(new Animated.Value(1)).current;

  useEffect(() => {
    const intro = Animated.parallel([
      Animated.timing(markScale, {
        toValue: 1,
        duration: 420,
        easing: Easing.out(Easing.back(1.4)),
        useNativeDriver: true,
      }),
      Animated.timing(markOpacity, {
        toValue: 1,
        duration: 320,
        useNativeDriver: true,
      }),
      Animated.sequence([
        Animated.delay(180),
        Animated.parallel([
          Animated.timing(textOpacity, { toValue: 1, duration: 340, useNativeDriver: true }),
          Animated.timing(textShift, {
            toValue: 0,
            duration: 340,
            easing: Easing.out(Easing.cubic),
            useNativeDriver: true,
          }),
        ]),
      ]),
    ]);

    const outro = Animated.sequence([
      Animated.delay(560),
      Animated.timing(overlayOpacity, {
        toValue: 0,
        duration: 300,
        easing: Easing.in(Easing.quad),
        useNativeDriver: true,
      }),
    ]);

    const run = Animated.sequence([intro, outro]);
    run.start(({ finished }) => {
      if (finished) onDone?.();
    });

    return () => run.stop();
  }, [markScale, markOpacity, textOpacity, textShift, overlayOpacity, onDone]);

  return (
    <Animated.View style={[StyleSheet.absoluteFill, styles.root, { opacity: overlayOpacity }]}>
      <View style={styles.center}>
        <Animated.View
          style={[
            styles.mark,
            { opacity: markOpacity, transform: [{ scale: markScale }] },
          ]}
        >
          <Text style={styles.markLetter}>W</Text>
        </Animated.View>

        <Animated.View
          style={{ opacity: textOpacity, transform: [{ translateY: textShift }], alignItems: 'center' }}
        >
          <Text style={styles.wordmark}>WeightMate AI</Text>
          <Text style={styles.tagline}>记录 · 分析 · 变轻</Text>
        </Animated.View>
      </View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  root: {
    backgroundColor: BG,
    alignItems: 'center',
    justifyContent: 'center',
  },
  center: {
    alignItems: 'center',
    gap: 22,
  },
  mark: {
    width: 96,
    height: 96,
    borderRadius: 28,
    backgroundColor: ACCENT,
    alignItems: 'center',
    justifyContent: 'center',
  },
  markLetter: {
    color: BG,
    fontSize: 52,
    fontWeight: '800',
    letterSpacing: -2,
    marginTop: -4,
  },
  wordmark: {
    color: '#FFFFFF',
    fontSize: 22,
    fontWeight: '700',
    letterSpacing: 0.4,
  },
  tagline: {
    color: '#6B7C89',
    fontSize: 12,
    letterSpacing: 2,
    marginTop: 6,
  },
});
