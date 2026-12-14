'use client';

import { useEffect } from 'react';
import { useRoom } from '@/lib/api';
import { fmtUsd, stateText } from '@/lib/format';
import { Arena } from './Arena';
import { Qr } from './Qr';

/** OBS browser source: transparent arena (or feed only) + the last five gifts + a QR to the watch page. */
export function Overlay({ roomId, feedOnly }: { roomId: string; feedOnly: boolean }) {
  const live = useRoom(roomId);
  useEffect(() => {
    document.documentElement.style.background = 'transparent';
    document.body.style.background = 'transparent';
  }, []);
  const site = typeof window !== 'undefined' ? window.location.origin : '';
  return (
    <div data-theme="dark" style={{ position: 'fixed', inset: 0, background: 'transparent', color: 'var(--ink)' }}>
      {!feedOnly && (
        <div style={{ position: 'absolute', inset: 0 }}>
          <Arena snapRef={live.snapRef} eventsRef={live.eventsRef} transparent />
        </div>
      )}
      <div style={{ position: 'absolute', right: 24, top: 24, width: 360, display: 'grid', gap: 8 }}>
        {live.gifts.slice(0, 5).map((g) => (
          <div key={g.id} className="row" style={{ background: 'rgba(12,12,11,.82)', boxShadow: '0 0 0 1px var(--line-2)', padding: '10px 12px', borderRadius: 2, gap: 10 }}>
            <span className={`sg ${g.state}`} />
            <span className="grow">
              <b style={{ fontSize: 18 }}>{g.name}</b> <span className="muted">{g.effect}</span>
              <div className="tiny faint">{stateText(g)}</div>
            </span>
            <span className="mono small">{fmtUsd(g.priceCents)}</span>
          </div>
        ))}
      </div>
      <div style={{ position: 'absolute', right: 24, bottom: 24, background: 'rgba(12,12,11,.86)', boxShadow: '0 0 0 1px var(--line-2)', padding: 12, borderRadius: 2, width: 190, display: 'grid', gap: 8, justifyItems: 'center' }}>
        <div style={{ width: 150, height: 150 }}>{site && <Qr value={`${site}/live/${roomId}`} />}</div>
        <div className="small" style={{ textAlign: 'center' }}>Scan to play · gifts from 3¢</div>
      </div>
    </div>
  );
}
