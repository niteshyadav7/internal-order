import { describe, it, expect } from 'vitest';
import {
  getProductCoverImageUrl,
  getProductShareUrl,
  buildProductShareMessage,
} from '../../app/lib/shareProduct';
import {
  buildOrderWhatsAppMessage,
  buildOrderWhatsAppUrl,
  sanitizeNextUrl,
} from '../../app/lib/pendingOrder';
import { buildOgCoverImageUrl } from '../../app/lib/productMetadata';
import { BALAJI_WHATSAPP_NUMBER } from '../../app/lib/constants';

describe('Share Product Helpers', () => {
  const sampleProduct = {
    id: 'cmxj3ungj0000ky085m0tescw',
    nameEn: 'SuperGirl',
    code: '37914',
    category: 'LOOSEDYD',
    brand: 'Balaji Royal',
    price: 850,
    unit: 'Pcs',
    priceRangePct: 0,
    imageUrl: 'https://res.cloudinary.com/demo/image/upload/fallback.jpg',
    images: [
      { url: 'https://res.cloudinary.com/demo/image/upload/f_auto,q_auto:good/cover.webp', label: 'Image 1' },
      { url: 'https://res.cloudinary.com/demo/image/upload/model2.jpg', label: 'Image 2' },
    ],
    variants: [
      { inStock: true, isAbandoned: false },
      { inStock: true, isAbandoned: false },
      { inStock: false, isAbandoned: false },
    ],
  };

  it('uses images[0] as the cover photo and falls back to imageUrl', () => {
    expect(getProductCoverImageUrl(sampleProduct)).toBe(
      'https://res.cloudinary.com/demo/image/upload/f_auto,q_auto:good/cover.webp'
    );
    expect(
      getProductCoverImageUrl({
        ...sampleProduct,
        images: [],
      })
    ).toBe('https://res.cloudinary.com/demo/image/upload/fallback.jpg');
  });

  it('builds canonical share URL with product query param', () => {
    expect(
      getProductShareUrl(sampleProduct, 'https://balajitextiles.phyteam.com')
    ).toBe('https://balajitextiles.phyteam.com/?product=cmxj3ungj0000ky085m0tescw');
  });

  it('builds WhatsApp group share message with cover content, price toggle, design count, and link', () => {
    const withPrice = buildProductShareMessage(sampleProduct, {
      origin: 'https://balajitextiles.phyteam.com',
      includePrice: true,
    });
    expect(withPrice).toContain('*SuperGirl* (Code: 37914)');
    expect(withPrice).toContain('Category: LOOSEDYD | Brand: Balaji Royal');
    expect(withPrice).toContain('₹850 - ₹850 / Pcs');
    expect(withPrice).toContain('2 Designs Available');
    expect(withPrice).toContain(
      'https://balajitextiles.phyteam.com/?product=cmxj3ungj0000ky085m0tescw'
    );

    const withoutPrice = buildProductShareMessage(sampleProduct, {
      origin: 'https://balajitextiles.phyteam.com',
      includePrice: false,
    });
    expect(withoutPrice).not.toContain('₹850');
    expect(withoutPrice).toContain('https://balajitextiles.phyteam.com/?product=cmxj3ungj0000ky085m0tescw');
  });

  it('normalizes Cloudinary OG cover image to WhatsApp-safe JPEG and proxies Drive/base64', () => {
    const ogCloudinary = buildOgCoverImageUrl(
      sampleProduct.id,
      sampleProduct.images[0].url
    );
    expect(ogCloudinary).toContain('c_limit,w_1080,h_1080,f_jpg,q_80');
    expect(ogCloudinary).not.toContain('f_auto');

    const ogBase64 = buildOgCoverImageUrl(
      sampleProduct.id,
      'data:image/png;base64,abc123'
    );
    expect(ogBase64).toContain(`/api/product/${sampleProduct.id}/cover`);
  });
});

describe('Pending Order & WhatsApp 9897592467 Helpers', () => {
  it('sanitizes next redirect URLs safely', () => {
    expect(sanitizeNextUrl('/?product=abc123')).toBe('/?product=abc123');
    expect(sanitizeNextUrl('//evil.com')).toBe('/');
    expect(sanitizeNextUrl('https://evil.com')).toBe('/');
    expect(sanitizeNextUrl('/login?next=/')).toBe('/');
    expect(sanitizeNextUrl(null)).toBe('/');
  });

  it('builds WhatsApp order inquiry URL targeting 919897592467 with customer details & items', () => {
    const url = buildOrderWhatsAppUrl({
      customerName: 'Ramesh Gupta',
      customerEmail: 'ramesh@example.com',
      firmName: 'Gupta Saree Emporium',
      customDetails: [
        { label: 'Firm Name', value: 'Gupta Saree Emporium' },
        { label: 'Phone', value: '9811122233' },
      ],
      items: [
        {
          cartKey: 'cmxj3ungj0000ky085m0tescw|Model 2',
          productId: 'cmxj3ungj0000ky085m0tescw',
          nameEn: 'SuperGirl',
          code: '37914',
          designNo: 'Model 2',
          price: 850,
          unit: 'Pcs',
          priceRangePct: 0,
          productUrl: 'https://balajitextiles.phyteam.com/?product=cmxj3ungj0000ky085m0tescw',
        },
      ],
    });

    expect(url.startsWith(`https://wa.me/${BALAJI_WHATSAPP_NUMBER}?text=`)).toBe(true);
    expect(url).toContain('919897592467');

    const decoded = decodeURIComponent(url.split('?text=')[1]);
    expect(decoded).toContain('*Name:* Ramesh Gupta');
    expect(decoded).toContain('*Firm:* Gupta Saree Emporium');
    expect(decoded).toContain('*Phone:* 9811122233');
    expect(decoded).toContain('*SuperGirl* (Code: 37914)');
    expect(decoded).toContain('Selected Design: Model 2');
    expect(decoded).toContain('https://balajitextiles.phyteam.com/?product=cmxj3ungj0000ky085m0tescw');
  });

  it('handles empty item list gracefully for general registration WhatsApp inquiry', () => {
    const msg = buildOrderWhatsAppMessage({
      items: [],
      customerName: 'Test Buyer',
    });
    expect(msg).toContain('*Name:* Test Buyer');
    expect(msg).toContain('registered my details');
  });
});
