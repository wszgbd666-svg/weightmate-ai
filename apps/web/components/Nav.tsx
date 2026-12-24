'use client';

import { Menu, Sparkles, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { Logo } from './Logo';
import { AGENT_URL } from './links';

const LINKS = [
  { href: '#features', label: '产品功能' },
  { href: '#showcase', label: '产品界面' },
  { href: '#how', label: '使用介绍' },
  { href: '/wellness', label: '养生功法' },
  { href: '#about', label: '关于我们' },
  { href: '#faq', label: '常见问题' },
];

export function Nav({ latestBuild }: { latestBuild: string | null }) {
  const [scrolled, setScrolled] = useState(false);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 12);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  // Lock body scroll while the mobile sheet is open.
  useEffect(() => {
    document.body.style.overflow = open ? 'hidden' : '';
    return () => {
      document.body.style.overflow = '';
    };
  }, [open]);

  return (
    <header
      className={`sticky top-0 z-50 transition-all duration-300 ${
        scrolled
          ? 'border-b border-black/[0.06] bg-white/85 backdrop-blur-xl'
          : 'border-b border-transparent bg-transparent'
      }`}
    >
      <div className="container-page flex h-[68px] items-center justify-between">
        <a href="#top" aria-label="WeightMate AI 首页">
          <Logo />
        </a>

        <nav className="hidden items-center gap-1 lg:flex">
          {LINKS.map((link) => {
            const cls =
              'rounded-full px-3.5 py-2 text-[14px] font-medium text-ink-700 transition-colors hover:bg-brand-50 hover:text-brand-700';
            return link.href.startsWith('/') ? (
              <Link key={link.href} href={link.href} className={cls}>
                {link.label}
              </Link>
            ) : (
              <a key={link.href} href={link.href} className={cls}>
                {link.label}
              </a>
            );
          })}
        </nav>

        <div className="hidden items-center gap-2.5 lg:flex">
          <a
            href={AGENT_URL}
            className="inline-flex items-center gap-1.5 rounded-full border border-brand-200 bg-brand-50 px-4 py-2.5 text-[14px] font-semibold text-brand-700 transition-colors hover:border-brand-300 hover:bg-brand-100"
          >
            <Sparkles size={15} strokeWidth={2.2} />
            进入 AI 智能体
          </a>
          <a href="#download" className="btn-primary !px-5 !py-2.5 text-[14px]">
            立即体验
          </a>
        </div>

        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          aria-label={open ? '关闭菜单' : '打开菜单'}
          aria-expanded={open}
          className="flex h-10 w-10 items-center justify-center rounded-full text-ink-700 transition-colors hover:bg-brand-50 lg:hidden"
        >
          {open ? <X size={22} /> : <Menu size={22} />}
        </button>
      </div>

      {/* Mobile sheet */}
      <div
        className={`fixed inset-x-0 top-[68px] z-40 origin-top overflow-hidden bg-white transition-all duration-300 lg:hidden ${
          open ? 'max-h-[480px] border-b border-black/5 opacity-100' : 'max-h-0 opacity-0'
        }`}
      >
        <div className="container-page flex flex-col gap-1 py-4">
          {LINKS.map((link) => (
            <a
              key={link.href}
              href={link.href}
              onClick={() => setOpen(false)}
              className="rounded-2xl px-4 py-3.5 text-[15px] font-medium text-ink-700 transition-colors hover:bg-brand-50 hover:text-brand-700"
            >
              {link.label}
            </a>
          ))}
          <a
            href={AGENT_URL}
            className="mt-2 flex w-full items-center justify-center gap-2 rounded-full bg-brand-50 px-5 py-3.5 text-[15px] font-semibold text-brand-700"
          >
            <Sparkles size={16} strokeWidth={2.2} />
            进入 AI 智能体
          </a>
          <a
            href="#download"
            onClick={() => setOpen(false)}
            className="btn-primary mt-1 w-full"
          >
            立即体验
          </a>
        </div>
      </div>
    </header>
  );
}
