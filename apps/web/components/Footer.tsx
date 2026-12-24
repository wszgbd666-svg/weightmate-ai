import { Logo } from './Logo';
import { AGENT_URL } from './links';

const COLUMNS = [
  {
    title: '产品',
    links: [
      { label: '产品功能', href: '#features' },
      { label: '产品界面', href: '#showcase' },
      { label: '使用介绍', href: '#how' },
      { label: 'AI 智能体（网页版）', href: AGENT_URL },
      { label: '下载体验', href: '#download' },
    ],
  },
  {
    title: '支持',
    links: [
      { label: '常见问题', href: '#faq' },
      { label: '联系我们', href: '#contact' },
      { label: '关于我们', href: '#about' },
    ],
  },
  {
    title: '法律',
    links: [
      { label: '隐私政策', href: '/privacy' },
      { label: '用户协议', href: '/terms' },
      { label: '免责声明', href: '/terms#disclaimer' },
    ],
  },
];

export function Footer() {
  return (
    <footer id="contact" className="border-t border-black/[0.06] bg-[#FAFBFA]">
      <div className="container-page py-14">
        <div className="grid gap-10 lg:grid-cols-[1.4fr_1fr_1fr_1fr]">
          <div>
            <Logo />
            <p className="mt-4 max-w-[300px] text-[13.5px] leading-[1.8] text-ink-500">
              AI 智能体重与健康管理助手。让每一天的健康管理变得简单、智能。
            </p>
            <p className="mt-5 text-[12.5px] text-ink-400">
              联系邮箱：
              <span className="text-ink-600">support@weightmate.ai</span>
            </p>
            <p className="mt-1 text-[12.5px] text-ink-400">
              微信：
              <span className="text-ink-600">Z19212715895</span>
            </p>
          </div>

          {COLUMNS.map((col) => (
            <div key={col.title}>
              <p className="text-[12px] font-semibold uppercase tracking-[0.1em] text-ink-400">
                {col.title}
              </p>
              <ul className="mt-4 space-y-2.5">
                {col.links.map((link) => (
                  <li key={link.label}>
                    <a
                      href={link.href}
                      className="text-[13.5px] text-ink-600 transition-colors hover:text-brand-600"
                    >
                      {link.label}
                    </a>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>

        <div className="mt-12 rounded-2xl border border-amber-200/60 bg-amber-50/60 px-5 py-4">
          <p className="text-[12px] leading-[1.8] text-amber-900/80">
            <strong className="font-semibold">免责声明：</strong>
            WeightMate AI 是健康记录与管理工具，不是医疗器械，不提供疾病诊断、治疗建议或用药指导。
            AI 生成的热量与营养估算为参考值，可能存在误差，不构成医疗建议。如有健康问题，请咨询医生或注册营养师。
            任何减重效果因人而异，我们不做速成承诺。
          </p>
        </div>

        <div className="mt-8 flex flex-col items-center justify-between gap-3 border-t border-black/[0.06] pt-6 sm:flex-row">
          <p className="text-[12px] text-ink-400">
            © {new Date().getFullYear()} WeightMate AI. 保留所有权利。
          </p>
          <div className="flex items-center gap-5 text-[12px] text-ink-400">
            <a href="/privacy" className="transition-colors hover:text-brand-600">
              隐私政策
            </a>
            <a href="/terms" className="transition-colors hover:text-brand-600">
              用户协议
            </a>
          </div>
        </div>
      </div>
    </footer>
  );
}
