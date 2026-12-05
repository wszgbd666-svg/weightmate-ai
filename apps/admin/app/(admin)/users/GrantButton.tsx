'use client';

import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { grantMembership, revokeMembership } from './actions';

/**
 * Server Actions only invalidate the server cache — the browser keeps showing the
 * stale HTML. These buttons run the action inside a transition and then call
 * router.refresh(), so the row updates immediately and the click gives feedback.
 */

export function GrantButton({ userId, days }: { userId: string; days: number }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  const onClick = () => {
    setError(null);
    startTransition(async () => {
      try {
        const fd = new FormData();
        fd.set('userId', userId);
        fd.set('days', String(days));
        await grantMembership(fd);
        router.refresh();
      } catch (e) {
        setError(e instanceof Error ? e.message : 'failed');
      }
    });
  };

  return (
    <>
      <button
        className="btn"
        type="button"
        onClick={onClick}
        disabled={pending}
        title={days > 0 ? `开通或延长 ${days} 天` : `减少 ${Math.abs(days)} 天`}
      >
        {pending ? '处理中…' : `${days > 0 ? '+' : ''}${days} 天`}
      </button>
      {error ? <span style={{ color: 'crimson', fontSize: 11 }}>{error}</span> : null}
    </>
  );
}

export function RevokeButton({ userId }: { userId: string }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  const onClick = () => {
    setError(null);
    startTransition(async () => {
      try {
        const fd = new FormData();
        fd.set('userId', userId);
        await revokeMembership(fd);
        router.refresh();
      } catch (e) {
        setError(e instanceof Error ? e.message : 'failed');
      }
    });
  };

  return (
    <>
      <button className="btn" type="button" onClick={onClick} disabled={pending} title="立即取消会员">
        {pending ? '处理中…' : '取消'}
      </button>
      {error ? <span style={{ color: 'crimson', fontSize: 11 }}>{error}</span> : null}
    </>
  );
}
