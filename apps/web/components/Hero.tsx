import { ArrowRight, Download, Sparkles } from 'lucide-react';
import { AGENT_URL } from './links';
import { PhoneMockup, ScreenHome } from './AppScreens';

export function Hero({ latestBuild }: { latestBuild: string | null }) {
  return (
    <section id="top" className="relative overflow-hidden">
      {/* Soft mint wash — one radial, no busy gradients */}
      <div
        className="pointer-events-none absolute inset-0 -z-10"
        style={{
          background:
            'radial-gradient(1100px 620px at 78% 8%, #E6FAEF 0%, rgba(230,250,239,0.40) 45%, rgba(255,255,255,0) 72%)',
        }}
      />
      <div
        className="pointer-events-none absolute inset-0 -z-10"
        style={{
          background:
            'radial-gradient(760px 460px at 12% 92%, rgba(216,240,244,0.65) 0%, rgba(255,255,255,0) 68%)',
        }}
      />

      <div className="container-page grid items-center gap-14 pb-16 pt-12 sm:pt-16 lg:grid-cols-[1.05fr_0.95fr] lg:gap-8 lg:pb-24 lg:pt-20">
        <div className="reveal is-visible">
          <p className="eyebrow">AI 智能体重与健康管理</p>

          <h1 className="mt-4 text-[38px] font-bold leading-[1.12] tracking-[-0.02em] text-ink-900 sm:text-[52px] lg:text-[58px]">
            WeightMate AI
            <span className="mt-2 block text-[26px] leading-[1.28] text-ink-700 sm:text-[34px] lg:text-[38px]">
              让 AI 帮你更科学地
              <br className="hidden sm:block" />
              管理体重。
            </span>
          </h1>

          <p className="mt-6 max-w-[520px] text-[16px] leading-[1.8] text-ink-500 sm:text-[17px]">
            从饮食记录、体重追踪到 AI 健康分析，让每一天的健康管理变得简单、智能。
          </p>

          <div className="mt-8 flex flex-wrap items-center gap-3">
            <a href={AGENT_URL} className="btn-primary">
              <Sparkles size={18} strokeWidth={2.2} />
              进入 AI 智能体
            </a>
            <a href={latestBuild ? latestBuild : '#download'} className="btn-ghost" download>
              <Download size={18} strokeWidth={2.2} />
              下载 Android App
            </a>
            <a
              href="#features"
              className="inline-flex items-center gap-1 px-2 py-2 text-[14px] font-semibold text-brand-700 transition-colors hover:text-brand-800"
            >
              了解产品功能
              <ArrowRight size={16} strokeWidth={2.2} />
            </a>
          </div>
          <p className="mt-3 text-[12.5px] text-ink-400">
            无需安装：浏览器直接对话，查真实记录、语音提问、拍照识餐、上传体检/康复资料按你的资料回答。
          </p>

          <div className="mt-10 grid max-w-[560px] grid-cols-1 gap-3 sm:grid-cols-3">
            {[
              ['AI 食物识别', '拍照记录，估算营养'],
              ['智能体重分析', '追踪趋势，看见变化'],
              ['个性化建议', '基于你的真实记录'],
            ].map(([title, desc]) => (
              <div key={title} className="flex items-start gap-2.5">
                <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-brand-50 text-brand-600">
                  <span className="h-2.5 w-2.5 rounded-[3px] bg-brand-500" />
                </span>
                <span>
                  <span className="block text-[13px] font-semibold text-ink-900">{title}</span>
                  <span className="block text-[11.5px] leading-snug text-ink-400">{desc}</span>
                </span>
              </div>
            ))}
          </div>
        </div>

        {/* Device + halo */}
        <div className="relative flex justify-center lg:justify-end">
          <div
            className="pointer-events-none absolute left-1/2 top-1/2 -z-10 h-[420px] w-[420px] -translate-x-1/2 -translate-y-1/2 rounded-full sm:h-[500px] sm:w-[500px]"
            style={{
              background:
                'conic-gradient(from 210deg at 50% 50%, #CDEFD9 0deg, #E4F6EA 90deg, #D8EEF4 200deg, #A9DCEA 300deg, #CDEFD9 360deg)',
              filter: 'blur(2px)',
            }}
          />
          <div className="animate-float">
            <PhoneMockup scale={1.04} className="rotate-[-2deg]">
              <ScreenHome />
            </PhoneMockup>
          </div>

          {/* Floating stat chip */}
          <div className="absolute -left-2 bottom-12 hidden rounded-2xl border border-black/[0.05] bg-white/90 px-4 py-3 shadow-lift backdrop-blur sm:block">
            <p className="text-[10px] font-medium text-ink-400">本周变化</p>
            <p className="text-[20px] font-bold text-brand-600">−0.4 kg</p>
          </div>
        </div>
      </div>
    </section>
  );
}
