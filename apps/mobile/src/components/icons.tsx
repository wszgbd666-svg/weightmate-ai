import React from 'react';
import Svg, { Circle, Path, Rect } from 'react-native-svg';

export interface IconProps {
  size?: number;
  color: string;
  filled?: boolean;
}

const stroke = (color: string, width = 1.8) => ({
  stroke: color,
  strokeWidth: width,
  strokeLinecap: 'round' as const,
  strokeLinejoin: 'round' as const,
  fill: 'none',
});

export function HomeIcon({ size = 24, color, filled = false }: IconProps) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      <Path
        d="M4 10.5 12 4l8 6.5V19a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 19v-8.5Z"
        {...stroke(color, filled ? 2.2 : 1.8)}
        fill={filled ? color : 'none'}
        fillOpacity={filled ? 0.12 : 0}
      />
      <Path d="M9.5 20.5v-6h5v6" {...stroke(color, 1.6)} />
    </Svg>
  );
}

export function RecordIcon({ size = 24, color, filled = false }: IconProps) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      <Circle cx={12} cy={12} r={8.4} {...stroke(color, filled ? 2.2 : 1.8)} />
      <Path d="M12 8.2v7.6M8.2 12h7.6" {...stroke(color, 2)} />
    </Svg>
  );
}

export function AnalyticsIcon({ size = 24, color, filled = false }: IconProps) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      <Path d="M4 19.5h16" {...stroke(color, 1.6)} />
      <Rect x={5.5} y={12} width={3.4} height={6} rx={1.2} {...stroke(color, filled ? 2 : 1.7)} fill={filled ? color : 'none'} fillOpacity={filled ? 0.15 : 0} />
      <Rect x={10.3} y={8} width={3.4} height={10} rx={1.2} {...stroke(color, filled ? 2 : 1.7)} fill={filled ? color : 'none'} fillOpacity={filled ? 0.15 : 0} />
      <Rect x={15.1} y={4.5} width={3.4} height={13.5} rx={1.2} {...stroke(color, filled ? 2 : 1.7)} fill={filled ? color : 'none'} fillOpacity={filled ? 0.15 : 0} />
    </Svg>
  );
}

export function CoachIcon({ size = 24, color, filled = false }: IconProps) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      <Path
        d="M12 3.6c1.5 4.2 3.2 5.9 7.4 7.4-4.2 1.5-5.9 3.2-7.4 7.4-1.5-4.2-3.2-5.9-7.4-7.4C8.8 9.5 10.5 7.8 12 3.6Z"
        {...stroke(color, filled ? 2.1 : 1.8)}
        fill={filled ? color : 'none'}
        fillOpacity={filled ? 0.15 : 0}
      />
      <Path d="M17.6 16.4c.5 1.3 1 1.8 2.3 2.3-1.3.5-1.8 1-2.3 2.3-.5-1.3-1-1.8-2.3-2.3 1.3-.5 1.8-1 2.3-2.3Z" {...stroke(color, 1.4)} />
    </Svg>
  );
}

export function ProfileIcon({ size = 24, color, filled = false }: IconProps) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      <Circle cx={12} cy={8.4} r={3.6} {...stroke(color, filled ? 2.2 : 1.8)} fill={filled ? color : 'none'} fillOpacity={filled ? 0.15 : 0} />
      <Path d="M4.8 20c.7-3.6 3.7-5.6 7.2-5.6s6.5 2 7.2 5.6" {...stroke(color, filled ? 2.2 : 1.8)} />
    </Svg>
  );
}

export function ChevronIcon({ size = 20, color }: IconProps) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      <Path d="m9 5.5 6.5 6.5L9 18.5" {...stroke(color, 1.8)} />
    </Svg>
  );
}

export function FlameIcon({ size = 18, color }: IconProps) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      <Path d="M12 3c3.2 3.4 6 6 6 9.6a6 6 0 1 1-12 0C6 9 8.8 6.4 12 3Z" {...stroke(color, 1.6)} />
      <Path d="M12 11c1.6 1.7 2.4 2.6 2.4 4a2.4 2.4 0 1 1-4.8 0c0-1.4.8-2.3 2.4-4Z" {...stroke(color, 1.4)} />
    </Svg>
  );
}

export function ScaleIcon({ size = 20, color }: IconProps) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      <Rect x={3.5} y={4.5} width={17} height={15} rx={4} {...stroke(color, 1.7)} />
      <Path d="M8.4 9.5h7.2" {...stroke(color, 1.5)} />
      <Path d="M12 12.2a2.6 2.6 0 1 1 0 5.2 2.6 2.6 0 0 1 0-5.2Z" {...stroke(color, 1.5)} />
    </Svg>
  );
}

export function DropletIcon({ size = 18, color }: IconProps) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      <Path d="M12 3.5c3 3.6 5.5 6.3 5.5 9.4a5.5 5.5 0 1 1-11 0c0-3.1 2.5-5.8 5.5-9.4Z" {...stroke(color, 1.6)} />
    </Svg>
  );
}

export function MoonIcon({ size = 18, color }: IconProps) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      <Path d="M20 14.4A8.4 8.4 0 0 1 9.6 4a8.4 8.4 0 1 0 10.4 10.4Z" {...stroke(color, 1.6)} />
    </Svg>
  );
}

export function ShoeIcon({ size = 18, color }: IconProps) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      <Path d="M3 16.5h13.5c2.2 0 3.9-1.2 4.5-3l-5-1.8-2.6-3.2-3 .8v4.2L3 13.8v2.7Z" {...stroke(color, 1.5)} />
      <Path d="M3 19.5h18" {...stroke(color, 1.5)} />
    </Svg>
  );
}

export function StepsIcon({ size = 18, color }: IconProps) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      <Path d="M8 4.5c1.8 0 2.8 1.6 2.8 3.8S9.6 12 8 12 5.2 10.5 5.2 8.3 6.2 4.5 8 4.5Z" {...stroke(color, 1.5)} />
      <Path d="M15.6 9c1.5 0 2.4 1.4 2.4 3.2s-1 3.3-2.4 3.3-2.4-1.5-2.4-3.3S14.1 9 15.6 9Z" {...stroke(color, 1.5)} />
      <Path d="M5.6 14.4c.6 1.6 1.6 2.6 3.2 2.6M13.4 17.6c.5 1.3 1.3 2.2 2.6 2.2" {...stroke(color, 1.4)} />
    </Svg>
  );
}

export function CheckIcon({ size = 18, color }: IconProps) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      <Path d="m5 12.5 4.5 4.5L19 6.5" {...stroke(color, 2)} />
    </Svg>
  );
}

export function CameraIcon({ size = 20, color }: IconProps) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      <Path d="M4 8.5h3l1.4-2h7.2l1.4 2h3v10H4v-10Z" {...stroke(color, 1.6)} />
      <Circle cx={12} cy={13.2} r={3.2} {...stroke(color, 1.6)} />
    </Svg>
  );
}

export function LockIcon({ size = 16, color }: IconProps) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      <Rect x={5} y={10.5} width={14} height={9.5} rx={2.4} {...stroke(color, 1.5)} />
      <Path d="M8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5" {...stroke(color, 1.5)} />
    </Svg>
  );
}

export function WellnessIcon({ size = 24, color, filled = false }: IconProps) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      <Path
        d="M4 20c0-8 5-14 15-15 1 10-4 16-15 15Z"
        {...stroke(color, filled ? 2.2 : 1.8)}
        fill={filled ? color : 'none'}
        fillOpacity={filled ? 0.12 : 0}
      />
      <Path d="M4 20c3-5 7-8 12-10" {...stroke(color, 1.5)} />
    </Svg>
  );
}
