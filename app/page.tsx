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
  const rawToken = sp?.token;
  const token = Array.isArray(rawToken) ? rawToken[0] : rawToken;
  return buildProductMetadata(productId, token);
}

export default function Home() {
  return <HomeClient />;
}
