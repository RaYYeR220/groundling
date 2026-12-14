import type { Metadata, Viewport } from 'next';
import { GeistMono } from 'geist/font/mono';
import './globals.css';

export const metadata: Metadata = {
  title: 'Groundling — gifts that only count when they land',
  description: 'Viewers gift a few cents over Fiber Network to trigger effects in a streamer’s live game. Each gift is a hold invoice: it settles when the effect lands on stream and refunds itself when it can’t.',
  metadataBase: new URL(process.env.NEXT_PUBLIC_SITE ?? 'https://groundling.vercel.app'),
};

export const viewport: Viewport = { themeColor: '#0c0c0b' };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={GeistMono.variable}>
      <head>
        <link rel="preconnect" href="https://api.fontshare.com" />
        <link rel="stylesheet" href="https://api.fontshare.com/v2/css?f[]=general-sans@400,500,600&display=swap" />
      </head>
      <body>{children}</body>
    </html>
  );
}
