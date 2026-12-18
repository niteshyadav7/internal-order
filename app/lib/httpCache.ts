import crypto from 'crypto';
import { NextResponse } from 'next/server';

/**
 * Returns a JSON response with a weak ETag header.
 * If the client sends a matching `If-None-Match` header, returns `304 Not Modified`
 * with an empty body (0 bytes Fast Origin Transfer) while keeping real-time freshness.
 */
export function jsonWithEtag(
  request: Request,
  payload: unknown,
  extraHeaders?: Record<string, string>
): NextResponse {
  const body = JSON.stringify(payload);
  const hash = crypto.createHash('sha1').update(body).digest('hex').slice(0, 16);
  const etag = `W/"${hash}"`;

  const ifNoneMatch = request.headers.get('if-none-match');
  const headers: Record<string, string> = {
    ETag: etag,
    'Cache-Control': 'private, no-cache',
    ...(extraHeaders || {}),
  };

  if (ifNoneMatch && ifNoneMatch.split(',').some((tag) => tag.trim() === etag)) {
    return new NextResponse(null, {
      status: 304,
      headers,
    });
  }

  return new NextResponse(body, {
    status: 200,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      ...headers,
    },
  });
}
