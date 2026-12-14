import type { Metadata } from 'next';
import HomeClient from './components/HomeClient';
import { buildProductMetadata } from './lib/productMetadata';

type HomePageProps = {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
};

export async function generateMetadata({ searchParams }: HomePageProps): Promise<Metadata> {
  const sp = await searchParams;
  const rawProduct = sp?.product ?? sp?.p;
  const productId = Array.isArray(rawProduct) ? rawProduct[0] : rawProduct;
  return buildProductMetadata(productId);
}

export default function Home() {
  return <HomeClient />;
}
