import { StudioRoom } from '@/components/Studio';

export default async function Page({ params, searchParams }: { params: Promise<{ room: string }>; searchParams: Promise<{ key?: string }> }) {
  const { room } = await params;
  const { key } = await searchParams;
  return <StudioRoom roomId={room} keyParam={key} demoKey={process.env.NEXT_PUBLIC_DEMO_KEY ?? ''} />;
}
