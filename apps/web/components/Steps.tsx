const STEPS = [
  {
    n: '01',
    title: '记录你的健康数据',
    desc: '体重、饮食、运动、饮水、睡眠。拍照或一句话就能记完，重复的饭菜可以一键重填。',
  },
  {
    n: '02',
    title: '让 AI 帮你分析',
    desc: '自动计算趋势、热量缺口与营养结构，指出真正值得改的那一件事，而不是给你一堆数字。',
  },
  {
    n: '03',
    title: '根据建议持续改善',
    desc: '按周回看进展，AI 会根据你的实际执行情况调整建议。改变不靠意志力，靠节奏。',
  },
];

export function Steps() {
  return (
    <section id="how" className="section bg-white">
      <div className="container-page">
        <div className="reveal mx-auto max-w-[600px] text-center">
          <p className="eyebrow">使用介绍</p>
          <h2 className="h-section mt-3">三步开启智能健康管理</h2>
        </div>

        <div className="relative mt-14 grid gap-6 lg:grid-cols-3 lg:gap-8">
          {/* Connector line on desktop */}
          <div className="pointer-events-none absolute left-[16%] right-[16%] top-[46px] hidden h-px bg-gradient-to-r from-brand-100 via-brand-300 to-brand-100 lg:block" />

          {STEPS.map((step, i) => (
            <div
              key={step.n}
              className="reveal relative text-center lg:text-left"
              style={{ transitionDelay: `${i * 100}ms` }}
            >
              <div className="mx-auto flex h-[92px] w-[92px] items-center justify-center rounded-3xl border border-brand-100 bg-white shadow-card lg:mx-0">
                <span className="text-[26px] font-bold tracking-tight text-brand-600">{step.n}</span>
              </div>
              <h3 className="mt-5 text-[18px] font-semibold tracking-tight text-ink-900">{step.title}</h3>
              <p className="mx-auto mt-2 max-w-[340px] text-[14px] leading-[1.8] text-ink-500 lg:mx-0">
                {step.desc}
              </p>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
