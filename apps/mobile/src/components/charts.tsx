import React, { useState } from 'react';
import { Text, View, type LayoutChangeEvent } from 'react-native';
import Svg, { Circle, Defs, Line, LinearGradient, Path, Rect, Stop } from 'react-native-svg';
import { useTheme } from '../theme';

export interface ChartPoint {
  date: string;
  value: number;
}

function buildPath(coords: { x: number; y: number }[]): string {
  return coords.map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x.toFixed(2)},${p.y.toFixed(2)}`).join(' ');
}

export function LineChart({
  points,
  average,
  height = 180,
  formatValue = (v) => v.toFixed(1),
}: {
  points: ChartPoint[];
  average?: (number | null)[];
  height?: number;
  formatValue?: (value: number) => string;
}) {
  const { c, radius } = useTheme();
  const [width, setWidth] = useState(0);

  const onLayout = (e: LayoutChangeEvent) => setWidth(e.nativeEvent.layout.width);

  if (points.length < 2) {
    return (
      <View
        onLayout={onLayout}
        style={{
          height,
          borderRadius: radius.md,
          backgroundColor: c.surfaceMuted,
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <Text style={{ color: c.textTertiary, fontSize: 13 }}>—</Text>
      </View>
    );
  }

  const values = points.map((p) => p.value);
  const avgValues = (average ?? []).filter((v): v is number => v !== null);
  const all = [...values, ...avgValues];
  const rawMin = Math.min(...all);
  const rawMax = Math.max(...all);
  const pad = Math.max(0.5, (rawMax - rawMin) * 0.15);
  const min = rawMin - pad;
  const max = rawMax + pad;

  const insetX = 6;
  const insetY = 10;
  const usableWidth = Math.max(1, width - insetX * 2);
  const usableHeight = height - insetY * 2;
  const step = points.length > 1 ? usableWidth / (points.length - 1) : 0;

  const toXY = (value: number, index: number) => ({
    x: insetX + index * step,
    y: insetY + usableHeight - ((value - min) / (max - min || 1)) * usableHeight,
  });

  const coords = points.map((p, i) => toXY(p.value, i));
  const linePath = buildPath(coords);
  const areaPath = `${linePath} L${coords[coords.length - 1]!.x.toFixed(2)},${(height - insetY).toFixed(2)} L${coords[0]!.x.toFixed(2)},${(height - insetY).toFixed(2)} Z`;

  const avgCoords = (average ?? [])
    .map((v, i) => (v === null ? null : toXY(v, i)))
    .filter((v): v is { x: number; y: number } => v !== null);

  return (
    <View onLayout={onLayout} style={{ height }}>
      {width > 0 ? (
        <>
          <Svg width={width} height={height}>
            <Defs>
              <LinearGradient id="area" x1="0" y1="0" x2="0" y2="1">
                <Stop offset="0" stopColor={c.accent} stopOpacity={0.22} />
                <Stop offset="1" stopColor={c.accent} stopOpacity={0} />
              </LinearGradient>
            </Defs>
            {[0.25, 0.5, 0.75].map((ratio) => (
              <Line
                key={ratio}
                x1={0}
                x2={width}
                y1={insetY + usableHeight * ratio}
                y2={insetY + usableHeight * ratio}
                stroke={c.border}
                strokeWidth={1}
                strokeDasharray="3 5"
              />
            ))}
            <Path d={areaPath} fill="url(#area)" />
            <Path
              d={linePath}
              stroke={c.accent}
              strokeWidth={2.5}
              fill="none"
              strokeLinejoin="round"
              strokeLinecap="round"
            />
            {avgCoords.length >= 2 ? (
              <Path
                d={buildPath(avgCoords)}
                stroke={c.series2}
                strokeWidth={1.5}
                strokeDasharray="4 4"
                fill="none"
              />
            ) : null}
            {points.length <= 31
              ? coords.map((p, i) => (
                  <Circle
                    key={points[i]!.date}
                    cx={p.x}
                    cy={p.y}
                    r={points.length <= 7 ? 3.5 : 2}
                    fill={c.surface}
                    stroke={c.accent}
                    strokeWidth={2}
                  />
                ))
              : null}
          </Svg>
          <View style={{ position: 'absolute', top: 0, right: 0 }}>
            <Text style={{ color: c.textTertiary, fontSize: 10 }}>{formatValue(rawMax)}</Text>
          </View>
          <View style={{ position: 'absolute', bottom: 0, right: 0 }}>
            <Text style={{ color: c.textTertiary, fontSize: 10 }}>{formatValue(rawMin)}</Text>
          </View>
        </>
      ) : null}
    </View>
  );
}

export function BarChart({
  values,
  height = 120,
  color,
  trackColor,
}: {
  values: number[];
  height?: number;
  color?: string;
  trackColor?: string;
}) {
  const { c, radius } = useTheme();
  const max = Math.max(...values, 1);
  return (
    <View
      style={{
        height,
        flexDirection: 'row',
        alignItems: 'flex-end',
        gap: 4,
        borderRadius: radius.md,
      }}
    >
      {values.map((value, index) => (
        <View
          key={index}
          style={{
            flex: 1,
            height: Math.max(3, (value / max) * height),
            backgroundColor: value > 0 ? color ?? c.accent : trackColor ?? c.surfaceMuted,
            borderRadius: 4,
            opacity: value > 0 ? 1 : 0.7,
          }}
        />
      ))}
    </View>
  );
}

export function StackedBar({
  segments,
  height = 10,
}: {
  segments: { value: number; color: string }[];
  height?: number;
}) {
  const { c, radius } = useTheme();
  const total = segments.reduce((sum, s) => sum + s.value, 0);
  return (
    <View
      style={{
        flexDirection: 'row',
        height,
        borderRadius: radius.pill,
        overflow: 'hidden',
        backgroundColor: c.surfaceMuted,
      }}
    >
      {total > 0
        ? segments.map((s, i) => (
            <View key={i} style={{ flex: Math.max(s.value, 0.0001), backgroundColor: s.color }} />
          ))
        : null}
      {total === 0 ? <View style={{ flex: 1 }} /> : null}
    </View>
  );
}

export function Sparkline({ values, color, width = 64, height = 24 }: { values: number[]; color: string; width?: number; height?: number }) {
  if (values.length < 2) return <View style={{ width, height }} />;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const step = width / (values.length - 1);
  const path = values
    .map((v, i) => {
      const x = i * step;
      const y = height - ((v - min) / (max - min || 1)) * height;
      return `${i === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');
  return (
    <Svg width={width} height={height}>
      <Path d={path} stroke={color} strokeWidth={1.5} fill="none" strokeLinecap="round" />
    </Svg>
  );
}

export function LegendDot({ color, label }: { color: string; label: string }) {
  const { c } = useTheme();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
      <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: color }} />
      <Text style={{ color: c.textSecondary, fontSize: 11 }}>{label}</Text>
    </View>
  );
}

export { Rect };
