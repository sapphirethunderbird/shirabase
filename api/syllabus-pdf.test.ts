import { afterEach, describe, expect, it, vi } from 'vitest';
import handler, { handleRequest } from './syllabus-pdf';

const DETAIL = '/portal/Public/SyllabusV2/DetailMain.aspx?Pdf=1&lct_year=2026&lct_cd=1091011002&je_cd=1';

const request = (detail?: string, init?: RequestInit) => {
  const params = new URLSearchParams({ PageH: '297', TextSize: '' });
  if (detail !== undefined) params.set('Url', detail);
  return new Request(`https://example.test/api/syllabus-pdf?${params}`, init);
};

const upstreamReturns = (status: number, contentType: string, body: string) =>
  vi.stubGlobal('fetch', vi.fn(async () => new Response(body, { status, headers: { 'content-type': contentType } })));

afterEach(() => vi.unstubAllGlobals());

// Vercel's Node runtime reads a bare `export default function` as the Node-style
// (req, res) handler, so it would pass an IncomingMessage and `new URL(req.url)`
// would throw on the relative path. The object-with-fetch shape is what makes
// this a web handler — that is the contract this test pins.
describe('module shape', () => {
  it('default-exports an object exposing a fetch method', () => {
    expect(typeof handler).toBe('object');
    expect(typeof handler.fetch).toBe('function');
  });

  it('handles a Request passed to the default export, not (req, res)', async () => {
    upstreamReturns(200, 'application/pdf', '%PDF-1.4 ok');
    const res = await handler.fetch(request(DETAIL));
    expect(res.status).toBe(200);
  });
});

describe('handleRequest', () => {
  it('rejects non-GET methods', async () => {
    expect((await handleRequest(request(DETAIL, { method: 'POST' }))).status).toBe(405);
  });

  it('rejects a missing Url parameter', async () => {
    expect((await handleRequest(request())).status).toBe(400);
  });

  it('refuses to proxy anything but the portal detail page', async () => {
    expect((await handleRequest(request('https://evil.example/secret'))).status).toBe(400);
    expect((await handleRequest(request('/portal/Admin/Whatever.aspx'))).status).toBe(400);
  });

  it('passes an upstream error status through', async () => {
    upstreamReturns(503, 'text/plain', 'down');
    expect((await handleRequest(request(DETAIL))).status).toBe(503);
  });

  it('reports 502 when the upstream is unreachable', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('network'); }));
    expect((await handleRequest(request(DETAIL))).status).toBe(502);
  });

  it('reports 502 rather than forwarding a non-PDF response', async () => {
    upstreamReturns(200, 'text/html', '<html>login</html>');
    expect((await handleRequest(request(DETAIL))).status).toBe(502);
  });

  it('returns the PDF with a cacheable content type', async () => {
    upstreamReturns(200, 'application/pdf', '%PDF-1.4 ok');
    const res = await handleRequest(request(DETAIL));
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('application/pdf');
    expect(res.headers.get('cache-control')).toContain('max-age');
    expect(await res.text()).toBe('%PDF-1.4 ok');
  });

  it('forwards the query string to the upstream PDF endpoint', async () => {
    upstreamReturns(200, 'application/pdf', '%PDF-1.4 ok');
    await handleRequest(request(DETAIL));

    const called = String(vi.mocked(fetch).mock.calls[0][0]);
    expect(called.startsWith('https://www.kyoumu.jimu.yamaguchi-u.ac.jp/portal/Pdf/Pdf.aspx?')).toBe(true);
    expect(new URLSearchParams(called.split('?')[1]).get('Url')).toBe(DETAIL);
  });

  // The function is language-agnostic on purpose: je_cd rides along in the Url
  // parameter, so the English edition needs no server-side change.
  it('forwards the English edition (je_cd=2) unchanged', async () => {
    upstreamReturns(200, 'application/pdf', '%PDF-1.4 ok');
    const english = DETAIL.replace('je_cd=1', 'je_cd=2');
    await handleRequest(request(english));

    const called = String(vi.mocked(fetch).mock.calls[0][0]);
    expect(new URLSearchParams(called.split('?')[1]).get('Url')).toBe(english);
  });
});
