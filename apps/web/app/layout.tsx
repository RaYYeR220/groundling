import type { Metadata, Viewport } from 'next';
import { DM_Mono, Instrument_Sans, Instrument_Serif } from 'next/font/google';
import './globals.css';

const sans = Instrument_Sans({ subsets: ['latin'], weight: ['400', '500', '600'], variable: '--font-sans', display: 'swap' });
const serif = Instrument_Serif({ subsets: ['latin'], weight: '400', style: ['normal', 'italic'], variable: '--font-serif', display: 'swap' });
const mono = DM_Mono({ subsets: ['latin'], weight: ['400', '500'], variable: '--font-mono', display: 'swap' });

export const metadata: Metadata = {
  title: 'Groundling — viewers change the game',
  description: 'Viewers gift a few cents over Fiber Network to trigger effects in a streamer’s live game. Each gift is a hold invoice: it settles when the effect lands on stream and refunds itself when it can’t.',
  metadataBase: new URL(process.env.NEXT_PUBLIC_SITE ?? 'https://groundling-live.vercel.app'),
};

export const viewport: Viewport = { themeColor: '#12100d' };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" data-theme="dark" className={`${sans.variable} ${serif.variable} ${mono.variable}`}>
      <body>{children}</body>
    </html>
  );
}
