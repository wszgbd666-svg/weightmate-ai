import { Logo } from './Logo';

export function LegalLayout({
  title,
  updated,
  children,
}: {
  title: string;
  updated: string;
  children: React.ReactNode;
}) {
  return (
    <>
      <header className="sticky top-0 z-40 border-b border-black/[0.06] bg-white/85 backdrop-blur-xl">
        <div className="container-page flex h-[68px] items-center justify-between">
          <a href="/" aria-label="返回首页">
            <Logo />
          </a>
          <a href="/" className="text-[14px] font-medium text-ink-600 transition-colors hover:text-brand-600">
            返回首页
          </a>
        </div>
      </header>

      <main className="container-page max-w-[760px] py-14">
        <h1 className="text-[30px] font-bold tracking-tight text-ink-900 sm:text-[34px]">{title}</h1>
        <p className="mt-2 text-[12.5px] text-ink-400">最后更新：{updated}</p>
        <div className="mt-10 space-y-9">{children}</div>
      </main>

      <footer className="border-t border-black/[0.06] bg-[#FAFBFA]">
        <div className="container-page flex flex-col items-center justify-between gap-3 py-8 sm:flex-row">
          <p className="text-[12px] text-ink-400">© {new Date().getFullYear()} WeightMate AI</p>
          <div className="flex gap-5 text-[12px] text-ink-400">
            <a href="/privacy" className="transition-colors hover:text-brand-600">
              隐私政策
            </a>
            <a href="/terms" className="transition-colors hover:text-brand-600">
              用户协议
            </a>
          </div>
        </div>
      </footer>
    </>
  );
}

export function LegalSection({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section>
      <h2 className="text-[18px] font-semibold text-ink-900">{title}</h2>
      <div className="mt-3 space-y-2.5 text-[14px] leading-[1.85] text-ink-500">{children}</div>
    </section>
  );
}
