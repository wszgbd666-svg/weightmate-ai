import { Download as DownloadIcon, Sparkles } from 'lucide-react';
import { AGENT_URL } from './links';

export function DownloadCta({ buildUrl }: { buildUrl: string | null }) {
  return (
    <section id="download" className="section bg-white">
      <div className="container-page">
        <div className="reveal relative overflow-hidden rounded-[32px] bg-gradient-to-br from-[#10312A] via-[#0D2A33] to-[#0A2030] px-7 py-12 sm:px-12 sm:py-14">
          <div
            className="pointer-events-none absolute inset-0 opacity-[0.55]"
            style={{
              background:
                'radial-gradient(560px 300px at 84% 8%, rgba(110,207,154,0.34) 0%, rgba(0,0,0,0) 64%), radial-gradient(480px 280px at 12% 92%, rgba(68,147,178,0.28) 0%, rgba(0,0,0,0) 66%)',
            }}
          />

          <div className="relative grid gap-10 lg:grid-cols-[1.15fr_0.85fr] lg:items-center">
            <div>
              <h2 className="text-[27px] font-bold leading-tight tracking-tight text-white sm:text-[34px]">
                准备好开启你的
                <br className="hidden sm:block" />
                健康管理之旅了吗？
              </h2>
              <p className="mt-4 max-w-[460px] text-[14.5px] leading-[1.8] text-white/60">
                目前提供 Android 安装包，尚未上架应用商店。安装时会提示「未知来源应用」，允许即可；不想安装也可以直接在浏览器里使用 AI 智能体。
              </p>

              <div className="mt-7 flex flex-wrap items-center gap-3">
                {buildUrl ? (
                  <a
                    href={buildUrl}
                    download
                    className="inline-flex items-center gap-2 rounded-full bg-mint px-6 py-3 text-[15px] font-semibold text-[#07231A] transition-all hover:brightness-110 active:scale-[0.98]"
                  >
                    <DownloadIcon size={18} strokeWidth={2.2} />
                    立即体验 WeightMate AI
                  </a>
                ) : (
                  <span className="inline-flex items-center gap-2 rounded-full bg-white/10 px-6 py-3 text-[15px] font-semibold text-white/50">
                    <DownloadIcon size={18} />
                    安装包即将上线
                  </span>
                )}
                <a
                  href={AGENT_URL}
                  className="inline-flex items-center gap-2 rounded-full border border-mint/40 bg-mint/10 px-6 py-3 text-[15px] font-semibold text-white transition-colors hover:bg-mint/20"
                >
                  <Sparkles size={17} strokeWidth={2.2} />
                  在线使用 AI 智能体
                </a>
                <a
                  href="#faq"
                  className="inline-flex items-center gap-2 rounded-full border border-white/15 px-6 py-3 text-[15px] font-semibold text-white/80 transition-colors hover:bg-white/5"
                >
                  安装遇到问题？
                </a>
              </div>

              <p className="mt-5 text-[12px] leading-relaxed text-white/35">
                {buildUrl
                  ? '安装包为内测版本，功能持续更新中。'
                  : '下载地址待配置，请留意后续更新。'}
              </p>
            </div>

            <div className="flex justify-center lg:justify-end">
              <div className="rounded-3xl border border-white/10 bg-white/[0.04] p-6 text-center backdrop-blur-sm">
                <div className="mx-auto flex h-[132px] w-[132px] items-center justify-center rounded-2xl bg-white p-2">
                  {/* Real code: scans straight to the APK on this host. */}
                  <img src="/qr-apk.svg" alt="扫码下载 WeightMate AI 安装包" width={116} height={116} />
                </div>
                <p className="mt-4 text-[12.5px] font-medium text-white/70">扫码下载</p>
                <p className="mt-1 text-[11px] text-white/35">手机相机扫码即可</p>
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
