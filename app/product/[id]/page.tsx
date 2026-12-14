import type { Metadata } from 'next';
import { buildProductMetadata } from '../../lib/productMetadata';
import ShortProductRedirectClient from '../../p/[id]/ShortProductRedirectClient';

type ProductPageProps = {
  params: Promise<{ id: string }>;
};

export async function generateMetadata({ params }: ProductPageProps): Promise<Metadata> {
  const { id } = await params;
  return buildProductMetadata(id ? decodeURIComponent(id) : undefined);
}

export default async function ProductDetailRedirectPage({ params }: ProductPageProps) {
  const { id } = await params;
  const decodedId = id ? decodeURIComponent(id) : '';
  return <ShortProductRedirectClient id={decodedId} />;
}
