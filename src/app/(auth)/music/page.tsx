import type { Metadata } from 'next';
import { MusicPage } from '@/components/music/MusicPage';

export const metadata: Metadata = { title: 'Music' };

export default function MusicPageRoute() {
  return <MusicPage />;
}
