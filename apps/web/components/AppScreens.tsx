import { PhoneMockup, StatusBar, TabBar } from './PhoneMockup';

/** Dashboard: greeting, weight ring, three stats, AI nudge. */
export function ScreenHome() {
  return (
    <div className="flex h-full flex-col bg-white">
      <StatusBar />
      <div className="flex-1 px-5">
        <p className="mt-3 text-[13px] font-bold text-ink-900">早上好！</p>
        <p className="text-[9.5px] text-ink-500">让我们一起变得更健康吧 🌱</p>

        <div className="relative mx-auto mt-4 flex h-[132px] w-[132px] items-center justify-center">
          <svg viewBox="0 0 120 120" className="absolute inset-0 -rotate-90">
            <circle cx="60" cy="60" r="52" fill="none" stroke="#F0FDF4" strokeWidth="10" />
            <circle
              cx="60" cy="60" r="52" fill="none" stroke="url(#ring)" strokeWidth="10"
              strokeLinecap="round" strokeDasharray="327" strokeDashoffset="88"
            />
            <defs>
              <linearGradient id="ring" x1="0" y1="0" x2="120" y2="120">
                <stop stopColor="#4ADE80" />
                <stop offset="1" stopColor="#16A34A" />
              </linearGradient>
            </defs>
          </svg>
          <div className="text-center">
            <p className="text-[26px] font-bold leading-none tracking-tight text-ink-900">
              56.8<span className="ml-0.5 text-[11px] font-semibold text-ink-500">kg</span>
            </p>
            <p className="mt-1 text-[8.5px] text-ink-400">较上周 −0.4 kg</p>
          </div>
        </div>

        <div className="mt-4 grid grid-cols-3 gap-2">
          {[
            ['饮食', '1280', 'kcal'],
            ['运动', '8320', '步'],
            ['睡眠', '7.5', 'h'],
          ].map(([label, value, unit]) => (
            <div key={label} className="rounded-xl bg-brand-50/70 px-2 py-2.5 text-center">
              <p className="text-[8px] text-ink-500">{label}</p>
              <p className="mt-0.5 text-[12px] font-bold text-ink-900">
                {value}
                <span className="ml-0.5 text-[7.5px] font-medium text-ink-400">{unit}</span>
              </p>
            </div>
          ))}
        </div>

        <div className="mt-3 rounded-xl border border-brand-100 bg-brand-50/50 p-3">
          <p className="flex items-center gap-1 text-[9px] font-bold text-brand-700">
            <span className="inline-block h-2 w-2 rounded-full bg-brand-500" />
            AI 今日建议
          </p>
          <p className="mt-1 text-[8.5px] leading-[1.6] text-ink-600">
            今天蛋白质摄入不足，建议增加鸡蛋、鱼肉等优质蛋白。
          </p>
        </div>
      </div>
      <TabBar active="home" />
    </div>
  );
}

/** Food scan result. */
export function ScreenScan() {
  return (
    <div className="flex h-full flex-col bg-white">
      <StatusBar />
      <div className="flex items-center justify-between px-5 pt-3">
        <span className="text-[10px] font-bold text-ink-900">AI 食物识别</span>
        <span className="flex h-5 w-5 items-center justify-center rounded-full bg-brand-50 text-[8px] text-brand-600">
          ⚡
        </span>
      </div>

      <div className="mx-4 mt-3 overflow-hidden rounded-2xl bg-gradient-to-br from-[#EFE7DA] to-[#D9C9B4]">
        <div className="flex h-[118px] flex-col items-center justify-center gap-1">
          <div className="flex items-end gap-1.5">
            <span className="block h-9 w-9 rounded-full bg-[#8B5E3C]/80" />
            <span className="block h-11 w-8 rounded-[10px] bg-[#C97B4A]/85" />
            <span className="block h-8 w-8 rounded-full bg-[#5C8A3C]/85" />
          </div>
          <span className="text-[8px] text-white/70">鸡胸肉沙拉</span>
        </div>
      </div>

      <div className="mx-4 mt-3 rounded-2xl border border-black/[0.06] p-3">
        <p className="text-[9px] font-bold text-ink-900">营养成分（估算）</p>
        <div className="mt-2 space-y-1.5">
          {[
            ['热量', '420 kcal', '#F59E0B'],
            ['蛋白质', '35.2 g', '#22C55E'],
            ['碳水化合物', '45.6 g', '#0EA5E9'],
            ['脂肪', '12.8 g', '#A78BFA'],
          ].map(([label, value, color]) => (
            <div key={label} className="flex items-center justify-between">
              <span className="flex items-center gap-1.5 text-[8.5px] text-ink-600">
                <span className="h-1.5 w-1.5 rounded-full" style={{ background: color }} />
                {label}
              </span>
              <span className="text-[8.5px] font-semibold text-ink-900">{value}</span>
            </div>
          ))}
        </div>
        <p className="mt-2 text-[7px] leading-tight text-ink-400">
          AI 估算仅作参考，实际数值可能因份量与做法不同。
        </p>
      </div>

      <div className="mt-auto px-4 pb-5">
        <div className="rounded-full bg-brand-600 py-2.5 text-center text-[10px] font-bold text-white">
          保存记录
        </div>
        <p className="mt-2 text-center text-[8px] text-ink-400">重新拍照</p>
      </div>
    </div>
  );
}

/** Trend + body composition. */
export function ScreenAnalytics() {
  return (
    <div className="flex h-full flex-col bg-white">
      <StatusBar />
      <div className="px-5 pt-3">
        <p className="text-center text-[11px] font-bold text-ink-900">健康分析</p>
        <div className="mt-2 flex justify-center gap-1">
          {['7 天', '30 天', '90 天'].map((tab, i) => (
            <span
              key={tab}
              className={`rounded-full px-2.5 py-1 text-[8px] font-semibold ${
                i === 1 ? 'bg-brand-600 text-white' : 'bg-ink-300/25 text-ink-500'
              }`}
            >
              {tab}
            </span>
          ))}
        </div>

        <div className="relative mt-3 h-[104px]">
          <span className="absolute right-0 top-0 text-[10px] font-bold text-ink-900">
            56.8<span className="text-[7px] text-ink-400">kg</span>
            <span className="block text-right text-[7px] font-normal text-ink-400">10月20日</span>
          </span>
          <svg viewBox="0 0 200 90" className="mt-5 h-[80px] w-full">
            <defs>
              <linearGradient id="area" x1="0" y1="0" x2="0" y2="90">
                <stop stopColor="#22C55E" stopOpacity="0.18" />
                <stop offset="1" stopColor="#22C55E" stopOpacity="0" />
              </linearGradient>
            </defs>
            <path
              d="M0 46 L22 40 L44 48 L66 34 L88 40 L110 26 L132 32 L154 18 L176 24 L200 12 L200 90 L0 90 Z"
              fill="url(#area)"
            />
            <path
              d="M0 46 L22 40 L44 48 L66 34 L88 40 L110 26 L132 32 L154 18 L176 24 L200 12"
              fill="none" stroke="#16A34A" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round"
            />
          </svg>
        </div>

        <p className="mt-1 text-[9px] font-bold text-ink-900">身体成分变化</p>
        <div className="mt-2 space-y-1.5">
          {(
            [
              ['体脂率', '24.3%', '−0.5%', false],
              ['肌肉量', '45.2 kg', '+0.3 kg', true],
            ] as [string, string, string, boolean][]
          ).map(([label, value, delta, good]) => (
            <div key={label} className="flex items-center justify-between rounded-lg bg-brand-50/60 px-2.5 py-2">
              <span className="text-[8.5px] text-ink-600">{label}</span>
              <span className="flex items-center gap-1.5">
                <span className="text-[9px] font-bold text-ink-900">{value}</span>
                <span className={`rounded-full px-1.5 py-0.5 text-[7px] font-semibold ${good ? 'bg-brand-100 text-brand-700' : 'bg-amber-100 text-amber-700'}`}>
                  {delta}
                </span>
              </span>
            </div>
          ))}
        </div>
      </div>
      <TabBar active="chart" />
    </div>
  );
}

/** Coach conversation. */
export function ScreenCoach() {
  return (
    <div className="flex h-full flex-col bg-white">
      <StatusBar />
      <div className="flex items-center gap-2 border-b border-black/[0.05] px-5 pb-2 pt-3">
        <span className="flex h-6 w-6 items-center justify-center rounded-full bg-brand-100 text-[9px]">🤖</span>
        <span className="text-[10px] font-bold text-ink-900">AI 健康教练</span>
      </div>

      <div className="flex-1 space-y-2.5 px-4 pt-3">
        <div className="max-w-[86%] rounded-2xl rounded-tl-sm bg-brand-50 px-3 py-2.5">
          <p className="text-[8.5px] leading-[1.65] text-ink-700">
            你的体重趋势非常棒！继续保持当前饮食和运动习惯，下周可以尝试增加一些力量训练 💪
          </p>
        </div>

        <div className="ml-auto max-w-[80%] rounded-2xl rounded-tr-sm bg-brand-600 px-3 py-2.5">
          <p className="text-[8.5px] leading-[1.65] text-white">我最近总是晚上饿，怎么办？</p>
        </div>

        <div className="max-w-[86%] rounded-2xl rounded-tl-sm bg-brand-50 px-3 py-2.5">
          <p className="text-[8.5px] leading-[1.65] text-ink-700">
            你今天的蛋白只吃了 62g，目标 96g。晚餐加一份鸡蛋或豆腐，饱腹感会明显更好。
          </p>
        </div>

        <div className="flex flex-wrap gap-1.5 pt-1">
          {['今日饮食建议', '运动计划', '更多建议'].map((chip) => (
            <span key={chip} className="rounded-full border border-brand-200 bg-white px-2 py-1 text-[7.5px] text-brand-700">
              {chip}
            </span>
          ))}
        </div>
      </div>

      <div className="mx-4 mb-5 mt-2 flex items-center justify-between rounded-full border border-black/[0.07] px-3 py-2">
        <span className="text-[8px] text-ink-400">输入你的问题...</span>
        <span className="flex h-5 w-5 items-center justify-center rounded-full bg-brand-600 text-[8px] text-white">
          ↑
        </span>
      </div>
    </div>
  );
}

export const SCREENS = {
  home: ScreenHome,
  scan: ScreenScan,
  analytics: ScreenAnalytics,
  coach: ScreenCoach,
} as const;

export { PhoneMockup };
