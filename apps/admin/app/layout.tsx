import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'WeightMate AI · Admin',
  description: 'Operations console for WeightMate AI',
  robots: { index: false, follow: false },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="zh-CN">
      <body>{children}</body>
    </html>
  );
}
