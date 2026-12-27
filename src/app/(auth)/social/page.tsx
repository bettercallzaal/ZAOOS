import type { Metadata } from 'next';
import { SocialPage } from '@/components/social/SocialPage';

export const metadata: Metadata = { title: 'Social' };

export default function Social() {
  return <SocialPage />;
}
