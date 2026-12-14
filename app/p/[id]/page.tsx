import type { Metadata } from 'next';
import { buildProductMetadata } from '../../lib/productMetadata';
import ShortProductRedirectClient from './ShortProductRedirectClient';

type ShortProductPageProps = {
  params: Promise<{ id: string }>;
};

export async function generateMetadata({ params }: ShortProductPageProps): Promise<Metadata> {
  const { id } = await params;
  return buildProductMetadata(id ? decodeURIComponent(id) : undefined);
}

export default async function ShortProductRedirectPage({ params }: ShortProductPageProps) {
  const { id } = await params;
  const decodedId = id ? decodeURIComponent(id) : '';
  return <ShortProductRedirectClient id={decodedId} />;
}
