import {
  BarChart3,
  Bot,
  Camera,
  Dumbbell,
  FileText,
  TrendingDown,
} from 'lucide-react';

const FEATURES = [
  {
    icon: Camera,
    title: 'AI 食物识别',
    desc: '拍摄食物，AI 帮你估算热量与营养成分。也可以直接写一句描述，或拍照时补充份量说明。',
    accent: 'from-brand-50 to-white',
  },
  {
    icon: TrendingDown,
    title: '智能体重分析',
    desc: '记录每次称重，自动计算 7 日移动平均，把水分波动和真实趋势分开看。',
    accent: 'from-[#F0F9FF] to-white',
  },
  {
    icon: Bot,
    title: 'AI 健康教练',
    desc: '基于你的真实记录回答：为什么体重不动了、蛋白够不够、要不要调整目标。',
    accent: 'from-brand-50 to-white',
  },
  {
    icon: BarChart3,
    title: '饮食与营养管理',
    desc: '记录每日饮食，热量、蛋白质、碳水、脂肪一目了然，常见的饭菜可以一键重填。',
    accent: 'from-[#F5F3FF] to-white',
  },
  {
    icon: Dumbbell,
    title: '运动与饮水记录',
    desc: '记录运动类型、时长和饮水，和饮食一起构成完整的每日视图。',
    accent: 'from-[#FFFBEB] to-white',
  },
  {
    icon: FileText,
    title: '健康报告',
    desc: '周报、月报与长期趋势，把零散的记录整理成可以看懂的进展。',
    accent: 'from-[#F0FDF4] to-white',
  },
];

export function Features() {
  return (
    <section id="features" className="section border-t border-black/[0.04] bg-white">
      <div className="container-page">
        <div className="reveal mx-auto max-w-[640px] text-center">
          <p className="eyebrow">产品功能</p>
          <h2 className="h-section mt-3">更智能的健康管理体验</h2>
          <p className="mt-4 text-[15.5px] leading-[1.8] text-ink-500 sm:text-[16.5px]">
            用科技的力量，看见更健康的自己。每个功能都围绕一件事：让你更容易坚持记录。
          </p>
        </div>

        <div className="mt-12 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {FEATURES.map((f, i) => (
            <article
              key={f.title}
              className="reveal card card-hover p-6"
              style={{ transitionDelay: `${i * 60}ms` }}
            >
              <div
                className={`flex h-11 w-11 items-center justify-center rounded-2xl bg-gradient-to-br ${f.accent} ring-1 ring-black/[0.04]`}
              >
                <f.icon size={21} strokeWidth={1.9} className="text-brand-600" />
              </div>
              <h3 className="mt-4 text-[17px] font-semibold tracking-tight text-ink-900">{f.title}</h3>
              <p className="mt-2 text-[14px] leading-[1.75] text-ink-500">{f.desc}</p>
            </article>
          ))}
        </div>
      </div>
    </section>
  );
}
