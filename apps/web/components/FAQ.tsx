'use client';

import { ChevronDown } from 'lucide-react';
import { useState } from 'react';

const ITEMS = [
  {
    q: 'WeightMate AI 是什么？',
    a: '一款面向普通人的 AI 体重与健康管理助手。你可以记录体重、饮食、运动、饮水、睡眠和围度，应用会把它们整理成趋势，并由 AI 给出针对性建议。它不是医疗器械，不做疾病诊断。',
  },
  {
    q: '如何记录体重？',
    a: '在「记录」页选择体重，输入数字即可保存，一次大约 5 秒。建议固定在早晨、如厕后、进食前称重，条件一致的数字才有可比性。应用会自动计算 7 日移动平均，帮你把水分波动和真实趋势分开。',
  },
  {
    q: 'AI 食物识别准确吗？',
    a: '它可以快速给出热量和营养的估算，但结果一定存在误差，尤其是中餐的用油量和份量。你可以在拍照时补充一句说明（例如「两人份、少油」），估算会更接近实际。所有 AI 估算都会标记为估算值，建议以你的实际感受为准，必要时手动修改。',
  },
  {
    q: '是否支持 Android？',
    a: '目前提供 Android 安装包，可直接安装使用，尚未上架应用商店（安装时会提示「未知来源应用」）。iOS 版本正在开发中。',
  },
  {
    q: '如何保护用户隐私？',
    a: '你的健康记录保存在云端数据库，账号之间做了数据隔离，其他用户无法访问。AI 功能只发送必要的数据摘要（不包含姓名、邮箱或账号 ID），食物识别只发送你选择的那张照片。你可以在「我的 → 隐私」关闭 AI 数据共享，也可以在「导出我的数据」随时导出全部记录。',
  },
  {
    q: '是否需要付费？',
    a: '记录、趋势分析、数据导出等核心功能免费。Pro 会员提供额外的 AI 额度和进阶分析（每月 19 元 / 每年 168 元），目前采用人工开通。会员到期后会回到免费版，已有记录不会丢失。',
  },
  {
    q: '如何删除自己的账号和数据？',
    a: '在「我的」页面最底部有「注销账号」。注销后账号与你所有的健康记录会被永久删除，无法恢复。如果只是想清空重来，建议先「导出我的数据」备份。',
  },
];

export function FAQ() {
  const [open, setOpen] = useState<number | null>(0);

  return (
    <section id="faq" className="section border-t border-black/[0.04] bg-white">
      <div className="container-page max-w-[820px]">
        <div className="reveal text-center">
          <p className="eyebrow">常见问题</p>
          <h2 className="h-section mt-3">你可能想问的</h2>
        </div>

        <div className="reveal mt-10 divide-y divide-black/[0.06] rounded-3xl border border-black/[0.06] bg-white shadow-card">
          {ITEMS.map((item, i) => {
            const expanded = open === i;
            return (
              <div key={item.q}>
                <button
                  type="button"
                  onClick={() => setOpen(expanded ? null : i)}
                  aria-expanded={expanded}
                  className="flex w-full items-center justify-between gap-4 px-6 py-5 text-left transition-colors hover:bg-brand-50/40"
                >
                  <span className="text-[15px] font-semibold text-ink-900">{item.q}</span>
                  <ChevronDown
                    size={18}
                    strokeWidth={2}
                    className={`shrink-0 text-ink-400 transition-transform duration-300 ${expanded ? 'rotate-180' : ''}`}
                  />
                </button>
                <div
                  className={`grid transition-all duration-300 ease-out ${
                    expanded ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0'
                  }`}
                >
                  <div className="overflow-hidden">
                    <p className="px-6 pb-5 text-[14px] leading-[1.85] text-ink-500">{item.a}</p>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}
