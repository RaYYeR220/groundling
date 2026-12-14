import { Overlay } from '@/components/Overlay';

export default async function Page({ params, searchParams }: { params: Promise<{ room: string }>; searchParams: Promise<{ mode?: string }> }) {
  const { room } = await params;
  const { mode } = await searchParams;
  return <Overlay roomId={room} feedOnly={mode === 'feed'} />;
}
