import { describe, it, expect } from 'vitest';
import { jsonWithEtag } from '../../app/lib/httpCache';

describe('jsonWithEtag (304 Not Modified Fast Origin Transfer optimization)', () => {
  it('returns 200 OK with weak ETag on initial request and 304 (0 bytes) when If-None-Match matches', async () => {
    const payload = { success: true, orders: [{ id: 'o1', status: 'pending' }] };

    const firstReq = new Request('http://localhost:3000/api/db/orders');
    const firstRes = jsonWithEtag(firstReq, payload);
    expect(firstRes.status).toBe(200);
    const etag = firstRes.headers.get('ETag');
    expect(etag).toMatch(/^W\/"[a-f0-9]{16}"$/);
    expect(await firstRes.json()).toEqual(payload);

    // Repeat poll with matching If-None-Match -> 304 Not Modified, 0-byte body
    const secondReq = new Request('http://localhost:3000/api/db/orders', {
      headers: { 'if-none-match': etag! },
    });
    const secondRes = jsonWithEtag(secondReq, payload);
    expect(secondRes.status).toBe(304);
    expect(secondRes.headers.get('ETag')).toBe(etag);
    expect(await secondRes.text()).toBe('');

    // Comma-separated If-None-Match list also matches
    const multiReq = new Request('http://localhost:3000/api/db/orders', {
      headers: { 'if-none-match': `W/"0000000000000000", ${etag}` },
    });
    const multiRes = jsonWithEtag(multiReq, payload);
    expect(multiRes.status).toBe(304);
  });

  it('returns 200 OK with a new ETag as soon as payload changes', async () => {
    const req1 = new Request('http://localhost:3000/api/db/orders');
    const res1 = jsonWithEtag(req1, { success: true, count: 1 });
    const etag1 = res1.headers.get('ETag')!;

    const req2 = new Request('http://localhost:3000/api/db/orders', {
      headers: { 'if-none-match': etag1 },
    });
    const res2 = jsonWithEtag(req2, { success: true, count: 2 });
    expect(res2.status).toBe(200);
    expect(res2.headers.get('ETag')).not.toBe(etag1);
    expect(await res2.json()).toEqual({ success: true, count: 2 });
  });
});
