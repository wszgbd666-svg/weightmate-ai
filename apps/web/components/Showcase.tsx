import { PhoneMockup, ScreenAnalytics, ScreenCoach, ScreenHome, ScreenScan } from './AppScreens';

const PANELS = [
  { key: 'home', label: '首页仪表盘', desc: '今日体重、饮食与 AI 建议' },
  { key: 'scan', label: 'AI 食物识别', desc: '拍照估算热量与营养' },
  { key: 'analytics', label: '健康数据分析', desc: '趋势曲线与身体成分' },
  { key: 'coach', label: 'AI 健康教练', desc: '根据你的记录给出建议' },
] as const;

export function Showcase() {
  return (
    <section id="showcase" className="section bg-gradient-to-b from-white via-mint/40 to-white">
      <div className="container-page">
        <div className="reveal mx-auto max-w-[640px] text-center">
          <p className="eyebrow">产品界面</p>
          <h2 className="h-section mt-3">每天打开，就知道今天该做什么</h2>
          <p className="mt-4 text-[15.5px] leading-[1.8] text-ink-500">
            界面还原了 App 的真实布局。以下为设计示意，实际功能以安装版本为准。
          </p>
        </div>

        {/* Desktop: four phones in a staggered row */}
        <div className="mt-14 hidden items-end justify-center gap-6 lg:flex">
          {PANELS.map((panel, i) => {
            const Screen =
              panel.key === 'home'
                ? ScreenHome
                : panel.key === 'scan'
                  ? ScreenScan
                  : panel.key === 'analytics'
                    ? ScreenAnalytics
                    : ScreenCoach;
            const offset = i % 2 === 0 ? 'translate-y-0' : 'translate-y-8';
            return (
              <div key={panel.key} className={`reveal ${offset}`} style={{ transitionDelay: `${i * 90}ms` }}>
                <PhoneMockup scale={0.86}>
                  <Screen />
                </PhoneMockup>
                <div className="mt-5 text-center">
                  <p className="text-[14px] font-semibold text-ink-900">{panel.label}</p>
                  <p className="mt-1 text-[12px] text-ink-400">{panel.desc}</p>
                </div>
              </div>
            );
          })}
        </div>

        {/* Mobile: horizontal snap strip */}
        <div className="no-scrollbar mt-10 flex snap-x snap-mandatory gap-5 overflow-x-auto pb-2 lg:hidden">
          {PANELS.map((panel) => {
            const Screen =
              panel.key === 'home'
                ? ScreenHome
                : panel.key === 'scan'
                  ? ScreenScan
                  : panel.key === 'analytics'
                    ? ScreenAnalytics
                    : ScreenCoach;
            return (
              <div key={panel.key} className="snap-center">
                <PhoneMockup scale={0.82}>
                  <Screen />
                </PhoneMockup>
                <p className="mt-3 text-center text-[13px] font-semibold text-ink-900">{panel.label}</p>
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}
