import Link from 'next/link';

export function Mark({ size = 20 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 20 20" fill="none" aria-hidden="true">
      <circle cx="10" cy="9" r="6.5" stroke="currentColor" strokeWidth="1.5" />
      <circle cx="10" cy="15.5" r="2.6" fill="rgb(var(--accent))" />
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
