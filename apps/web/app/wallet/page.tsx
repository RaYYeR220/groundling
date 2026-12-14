import { Wallet } from '@/components/Wallet';

export const metadata = { title: 'Your Fiber node — Groundling' };

export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const one = (v: string | string[] | undefined) => (typeof v === 'string' ? v : '');
  return <Wallet pay={one(sp.pay)} gift={one(sp.gift)} />;
}
