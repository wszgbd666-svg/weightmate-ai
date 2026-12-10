import { BarChart2, Leaf, ShieldCheck, Sparkles } from 'lucide-react';

const PILLARS = [
  {
    icon: BarChart2,
    title: '科学记录',
    desc: '用移动平均和趋势判断代替单日数字，不把水分波动当成失败。',
  },
  {
    icon: Sparkles,
    title: '智能分析',
    desc: 'AI 基于你的实际记录给出建议，而不是通用的模板话术。',
  },
  {
    icon: Leaf,
    title: '个性化建议',
    desc: '考虑你的目标、活动水平和作息，建议是能执行的那种。',
  },
  {
    icon: ShieldCheck,
    title: '长期健康管理',
    desc: '重视可持续性：不鼓励极端节食，也不承诺速成。',
  },
];

export function About() {
  return (
    <section id="about" className="section border-y border-black/[0.04] bg-mint/50">
      <div className="container-page grid gap-12 lg:grid-cols-[0.95fr_1.05fr] lg:items-center lg:gap-16">
        <div className="reveal">
          <p className="eyebrow">关于我们</p>
          <h2 className="h-section mt-3">让健康管理变得更简单</h2>
          <p className="mt-5 text-[15.5px] leading-[1.85] text-ink-500">
            WeightMate AI 希望通过人工智能和数据分析，帮助每个人更好地了解自己的身体，建立科学、可持续的健康管理习惯。
          </p>
          <p className="mt-4 text-[14.5px] leading-[1.85] text-ink-400">
            我们不做夸大的承诺。健康是长期的事，工具的价值在于让你更容易坚持下去。
          </p>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          {PILLARS.map((p, i) => (
            <div
              key={p.title}
              className="reveal rounded-2xl border border-black/[0.04] bg-white p-5 shadow-card"
              style={{ transitionDelay: `${i * 70}ms` }}
            >
              <p.icon size={20} strokeWidth={1.9} className="text-brand-600" />
              <h3 className="mt-3 text-[15px] font-semibold text-ink-900">{p.title}</h3>
              <p className="mt-1.5 text-[13px] leading-[1.7] text-ink-500">{p.desc}</p>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
