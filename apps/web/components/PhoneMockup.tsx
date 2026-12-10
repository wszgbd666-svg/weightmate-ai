/**
 * Device frame drawn entirely in CSS. The screens inside are HTML imitations of
 * the app, not screenshots — labelled as such in the showcase copy.
 */
export function PhoneMockup({
  children,
  className = '',
  scale = 1,
}: {
  children: React.ReactNode;
  className?: string;
  scale?: number;
}) {
  const width = 264 * scale;
  return (
    <div
      className={`relative shrink-0 ${className}`}
      style={{ width }}
      aria-hidden="true"
    >
      {/* Side buttons */}
      <div className="absolute -left-[2px] top-[92px] h-7 w-[3px] rounded-l-[2px] bg-ink-300/80" />
      <div className="absolute -left-[2px] top-[136px] h-11 w-[3px] rounded-l-[2px] bg-ink-300/80" />
      <div className="absolute -left-[2px] top-[192px] h-11 w-[3px] rounded-l-[2px] bg-ink-300/80" />
      <div className="absolute -right-[2px] top-[152px] h-16 w-[3px] rounded-r-[2px] bg-ink-300/80" />

      <div
        className="relative rounded-[42px] bg-[#0A0E12] p-[9px] shadow-phone"
        style={{ width }}
      >
        <div
          className="relative overflow-hidden rounded-[34px] bg-white"
          style={{ aspectRatio: '9 / 19.3' }}
        >
          {/* Dynamic island */}
          <div className="absolute left-1/2 top-[9px] z-20 h-[19px] w-[78px] -translate-x-1/2 rounded-full bg-black" />
          {children}
        </div>
      </div>
    </div>
  );
}

/** iOS-style status bar used by every mock screen. */
export function StatusBar({ tone = 'dark' }: { tone?: 'dark' | 'light' }) {
  const color = tone === 'dark' ? '#0B1210' : '#FFFFFF';
  return (
    <div className="flex items-center justify-between px-6 pb-1 pt-[13px] text-[10px] font-semibold" style={{ color }}>
      <span>9:41</span>
      <span className="flex items-center gap-1">
        <svg width="13" height="9" viewBox="0 0 13 9" fill={color}>
          <rect x="0" y="5.5" width="2.4" height="3.5" rx="0.6" />
          <rect x="3.4" y="3.8" width="2.4" height="5.2" rx="0.6" />
          <rect x="6.8" y="2.2" width="2.4" height="6.8" rx="0.6" />
          <rect x="10.2" y="0.6" width="2.4" height="8.4" rx="0.6" opacity="0.4" />
        </svg>
        <svg width="15" height="9" viewBox="0 0 15 9" fill="none" stroke={color} strokeWidth="1.1">
          <path d="M1 3.2a8 8 0 0 1 13 0M3.4 5.4a5 5 0 0 1 8.2 0M5.8 7.4a2.2 2.2 0 0 1 3.4 0" strokeLinecap="round" />
        </svg>
        <svg width="17" height="9" viewBox="0 0 17 9" fill="none">
          <rect x="0.5" y="0.5" width="13" height="8" rx="2.4" stroke={color} strokeOpacity="0.5" />
          <rect x="2" y="2" width="9.5" height="5" rx="1.4" fill={color} />
          <path d="M15 3.2v2.6a1.7 1.7 0 0 0 0-2.6z" fill={color} opacity="0.5" />
        </svg>
      </span>
    </div>
  );
}

/** Bottom tab bar shared by the dashboard screens. */
export function TabBar({ active = 'home' }: { active?: 'home' | 'record' | 'chart' | 'coach' }) {
  const items = [
    { id: 'home', label: '首页' },
    { id: 'record', label: '记录' },
    { id: 'chart', label: '分析' },
    { id: 'coach', label: '教练' },
  ] as const;
  return (
    <div className="mt-auto flex items-center justify-around border-t border-black/[0.06] px-2 pb-5 pt-2">
      {items.map((item) => (
        <div
          key={item.id}
          className={`flex flex-col items-center gap-1 ${active === item.id ? 'text-brand-600' : 'text-ink-400'}`}
        >
          <span className={`block h-4 w-4 rounded-[4px] ${active === item.id ? 'bg-brand-600' : 'bg-ink-300'}`} />
          <span className="text-[8.5px] font-medium">{item.label}</span>
        </div>
      ))}
    </div>
  );
}
