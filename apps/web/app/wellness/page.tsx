import type { Metadata } from 'next';
import Link from 'next/link';
import { Clock, HeartPulse, Leaf, Play } from 'lucide-react';

export const metadata: Metadata = {
  title: '中医养生功法 · WeightMate AI',
  description:
    '八段锦、太极拳、八部金刚功，附国家体育总局标准口令版视频，配合倪海厦六经辨证的体质判断，练功有的放矢。',
};

interface Routine {
  slug: string;
  name: string;
  subtitle: string;
  duration: string;
  level: string;
  /** 中医归经与主治，来自功法本身的传统说明 */
  meridians: string;
  benefits: string[];
  points: string[];
  video: string;
  poster: string;
}

const ROUTINES: Routine[] = [
  {
    slug: 'baduanjin',
    name: '八段锦',
    subtitle: '国家体育总局标准版 · 带呼吸口令',
    duration: '12 分钟',
    level: '入门',
    meridians: '通调三焦、脾胃、肝肾',
    benefits: [
      '拉伸全身筋膜，改善久坐后的肩颈僵硬',
      '配合呼吸口令，容易掌握节奏，适合零基础',
      '八式各自对应一个脏腑，可按需单练',
    ],
    points: [
      '起势先站桩调息 30 秒，再开始动作',
      '「两手托天理三焦」上托时吸气，下落时呼气',
      '「摇头摆尾去心火」幅度以腰不痛为度',
    ],
    video: '/downloads/videos/baduanjin.mp4',
    poster: '/wellness/baduanjin.jpg',
  },
  {
    slug: 'taiji',
    name: '二十四式太极拳',
    subtitle: '完整套路示范',
    duration: '5 分钟',
    level: '入门',
    meridians: '以腰为轴，通任督、调气血',
    benefits: [
      '重心转换多，练平衡与下肢力量',
      '动作缓慢连贯，适合血压偏高人群',
      '长期练习对睡眠质量有正向影响',
    ],
    points: [
      '「野马分鬃」注意后腿蹬地、力从脊发',
      '「倒卷肱」退步时先坐胯再退脚，膝盖不过脚尖',
      '全程舌抵上腭，呼吸自然不憋气',
    ],
    video: '/downloads/videos/taiji.mp4',
    poster: '/wellness/taiji.jpg',
  },
  {
    slug: 'jingang',
    name: '八部金刚功',
    subtitle: '张至顺道长传授',
    duration: '16 分钟',
    level: '进阶',
    meridians: '强筋骨、通八脉',
    benefits: [
      '动作幅度大，对腰背与肩关节活动度要求较高',
      '道家功法，强调「松、静、自然」',
      '适合已有一定基础、想增加强度的人',
    ],
    points: [
      '第一部「双手插顶利三焦」上插时脚跟离地',
      '全程不追求速度，以呼吸顺畅为准',
      '有腰椎间盘问题者，前屈类动作减半幅度',
    ],
    video: '/downloads/videos/jingang.mp4',
    poster: '/wellness/jingang.jpg',
  },
];

export default function WellnessPage() {
  return (
    <main className="min-h-screen bg-white">
      {/* Hero */}
      <section className="relative overflow-hidden border-b border-ink-100 bg-brand-gradient-soft px-6 pb-16 pt-28 sm:pt-32">
        <div
          aria-hidden
          className="pointer-events-none absolute inset-0"
          style={{
            background:
              'radial-gradient(760px 420px at 82% 6%, rgba(110,207,154,0.18) 0%, rgba(255,255,255,0) 68%)',
          }}
        />
        <div className="relative mx-auto max-w-4xl">
          <div className="inline-flex items-center gap-2 rounded-full border border-brand-200/70 bg-white/70 px-3.5 py-1.5 text-[12.5px] font-medium text-brand-700">
            <Leaf size={13} strokeWidth={2} />
            中医养生功法
          </div>
          <h1 className="mt-5 text-[clamp(30px,5vw,46px)] font-bold leading-[1.15] tracking-[-0.03em] text-ink-900">
            动起来的那部分，交给功法
          </h1>
          <p className="mt-4 max-w-2xl text-[16px] leading-[1.75] text-ink-500">
            饮食和记录管住「入」，功法管住「化」。三条路径各有所长：八段锦通调三焦，
            太极拳练平衡，金刚功强筋骨。视频均为标准示范，跟着练即可。
          </p>
        </div>
      </section>

      {/* 功法列表 */}
      <section className="mx-auto max-w-6xl px-6 py-16">
        <div className="grid gap-8 lg:grid-cols-3">
          {ROUTINES.map((r) => (
            <article
              key={r.slug}
              className="group flex flex-col overflow-hidden rounded-3xl border border-ink-100 bg-white shadow-card transition-shadow hover:shadow-cardHover"
            >
              <div className="relative aspect-video bg-ink-900">
                <video
                  className="h-full w-full object-cover"
                  src={r.video}
                  poster={r.poster}
                  controls
                  preload="metadata"
                  playsInline
                />
              </div>

              <div className="flex flex-1 flex-col p-6">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <h2 className="text-[19px] font-semibold tracking-[-0.01em] text-ink-900">
                      {r.name}
                    </h2>
                    <p className="mt-1 text-[12.5px] text-ink-400">{r.subtitle}</p>
                  </div>
                  <span className="shrink-0 rounded-full bg-brand-50 px-2.5 py-1 text-[11.5px] font-medium text-brand-700">
                    {r.level}
                  </span>
                </div>

                <div className="mt-4 flex items-center gap-4 text-[12px] text-ink-400">
                  <span className="inline-flex items-center gap-1.5">
                    <Clock size={12} strokeWidth={2} />
                    {r.duration}
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <HeartPulse size={12} strokeWidth={2} />
                    {r.meridians}
                  </span>
                </div>

                <ul className="mt-5 space-y-2">
                  {r.benefits.map((b) => (
                    <li key={b} className="flex gap-2 text-[13.5px] leading-[1.65] text-ink-600">
                      <span className="mt-[7px] h-1 w-1 shrink-0 rounded-full bg-brand-400" />
                      {b}
                    </li>
                  ))}
                </ul>

                <details className="mt-5 border-t border-ink-100 pt-4">
                  <summary className="cursor-pointer list-none text-[12.5px] font-medium text-brand-700 hover:text-brand-800">
                    动作要点（3 条）
                  </summary>
                  <ol className="mt-3 space-y-2">
                    {r.points.map((p, i) => (
                      <li key={p} className="flex gap-2 text-[12.5px] leading-[1.7] text-ink-500">
                        <span className="shrink-0 font-mono text-brand-500">{i + 1}.</span>
                        {p}
                      </li>
                    ))}
                  </ol>
                </details>
              </div>
            </article>
          ))}
        </div>
      </section>

      {/* 倪海厦辨证 */}
      <section className="border-t border-ink-100 bg-ink-50/60 px-6 py-16">
        <div className="mx-auto max-w-4xl">
          <h2 className="text-[24px] font-bold tracking-[-0.02em] text-ink-900">
            先辨体质，再选功法
          </h2>
          <p className="mt-3 text-[15px] leading-[1.8] text-ink-500">
            同样一套八段锦，阳虚的人练完发热，阴虚的人练完口干。选功法之前先看自己偏哪一侧，
            这部分参考倪海厦《人纪》的六经辨证思路整理，只作健康参考，不替代诊断。
          </p>

          <div className="mt-8 grid gap-4 sm:grid-cols-2">
            {[
              {
                title: '太阳（表）',
                desc: '怕冷、易感冒、颈肩僵硬。宜先练八段锦「两手托天」开表，配合站桩。',
              },
              {
                title: '阳明（里实）',
                desc: '易上火、便秘、口干。宜练「摇头摆尾去心火」，忌过度剧烈。',
              },
              {
                title: '太阴（脾虚）',
                desc: '腹胀、便溏、乏力。宜太极拳慢练养气，饭后一小时再动。',
              },
              {
                title: '少阴（肾虚）',
                desc: '腰酸、畏寒、夜尿多。宜金刚功「双手插顶」配合「两手攀足」。',
              },
            ].map((x) => (
              <div
                key={x.title}
                className="rounded-2xl border border-ink-100 bg-white p-5 shadow-card"
              >
                <h3 className="text-[14px] font-semibold text-ink-900">{x.title}</h3>
                <p className="mt-2 text-[13px] leading-[1.7] text-ink-500">{x.desc}</p>
              </div>
            ))}
          </div>

          <div className="mt-8 rounded-2xl border border-amber-200/70 bg-amber-50/70 p-5">
            <p className="text-[12.5px] leading-[1.75] text-amber-900">
              <strong className="font-semibold">重要提示：</strong>
              本页内容为传统养生功法介绍与中医理论参考，不构成医疗建议。
              有明确疾病、正在服药、孕期或术后恢复期，请先咨询执业医师。
              练功中出现疼痛、头晕、心慌，立即停止。
            </p>
          </div>

          <div className="mt-8 flex flex-wrap gap-3">
            <Link
              href="/"
              className="inline-flex items-center gap-2 rounded-full bg-brand-600 px-5 py-2.5 text-[13.5px] font-semibold text-white transition-colors hover:bg-brand-700"
            >
              <Play size={14} strokeWidth={2.4} />
              回到首页
            </Link>
            <Link
              href="/#download"
              className="inline-flex items-center gap-2 rounded-full border border-ink-200 px-5 py-2.5 text-[13.5px] font-medium text-ink-700 transition-colors hover:border-ink-300"
            >
              下载 App 记录练功
            </Link>
          </div>
        </div>
      </section>
    </main>
  );
}
