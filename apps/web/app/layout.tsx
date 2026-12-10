import type { Metadata, Viewport } from 'next';
import './globals.css';

const SITE = 'https://wm.zhinengzhuli.xyz';

export const metadata: Metadata = {
  metadataBase: new URL(SITE),
  title: {
    default: 'WeightMate AI — 让 AI 帮你更科学地管理体重',
    template: '%s · WeightMate AI',
  },
  description:
    'WeightMate AI 是一款 AI 智能体重与健康管理助手：记录饮食、追踪体重、分析健康趋势，让每一天的健康管理更简单、更科学。',
  keywords: [
    'WeightMate AI',
    'AI 健康管理',
    '体重管理',
    '减脂记录',
    '饮食记录',
    '热量估算',
    'AI 食物识别',
    '健康管理 App',
  ],
  authors: [{ name: 'WeightMate AI' }],
  openGraph: {
    type: 'website',
    locale: 'zh_CN',
    url: SITE,
    siteName: 'WeightMate AI',
    title: 'WeightMate AI — 让 AI 帮你更科学地管理体重',
    description:
      '从饮食记录、体重追踪到 AI 健康分析，让每一天的健康管理变得简单、智能。',
  },
  twitter: {
    card: 'summary_large_image',
    title: 'WeightMate AI',
    description: '让 AI 帮你更科学地管理体重。',
  },
  icons: {
    icon: [{ url: '/favicon.png', sizes: '32x32', type: 'image/png' }],
    apple: [{ url: '/apple-touch-icon.png', sizes: '180x180' }],
  },
  robots: { index: true, follow: true },
  alternates: { canonical: SITE },
};

export const viewport: Viewport = {
  themeColor: '#16A34A',
  width: 'device-width',
  initialScale: 1,
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="zh-CN">
      <body>{children}</body>
    </html>
  );
}
