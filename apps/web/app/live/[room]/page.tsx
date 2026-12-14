import { Watch } from '@/components/Watch';

export default async function Page({ params }: { params: Promise<{ room: string }> }) {
  const { room } = await params;
  return <Watch roomId={room} />;
}
