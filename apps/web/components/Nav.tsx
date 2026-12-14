import Link from 'next/link';

export function Mark({ size = 18 }: { size?: number }) {
  // the open ring (held) closing into a disc (settled)
  return (
    <svg width={size} height={size} viewBox="0 0 20 20" aria-hidden="true">
      <circle cx="10" cy="10" r="7.5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeDasharray="35 12" transform="rotate(-60 10 10)" />
      <circle cx="10" cy="10" r="3.2" fill="currentColor" />
    </svg>
  );
}

export function Nav({ lane, children }: { lane?: 'testnet' | 'mainnet'; children?: React.ReactNode }) {
  return (
    <nav className="nav">
      <Link href="/" className="brand">
        <Mark /> Groundling
      </Link>
      <div className="links">
        <Link href="/live/arena">Live arena</Link>
        <Link href="/studio">Studio</Link>
        <a href="/wallet">Wallet</a>
        <Link href="/developers">Developers</Link>
        <Link href="/proof">Proof</Link>
      </div>
      <div className="spacer" />
      {children}
      {lane && <span className={`lane ${lane === 'mainnet' ? 'main' : ''}`}>{lane === 'mainnet' ? 'CKB mainnet' : 'Fiber testnet'}</span>}
    </nav>
  );
}
