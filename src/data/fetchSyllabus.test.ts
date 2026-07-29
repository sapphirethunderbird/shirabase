import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { fetchSyllabus, SyllabusLookupError, syllabusUrl } from './fetchSyllabus';

// The real extractText pulls in pdfjs' browser build and its worker URL, which
// can't run under `environment: 'node'`. Swap in the legacy build so the stub
// fixtures below are decoded for real — same approach as samples.parse.test.ts.
vi.mock('../pdf/extractText', async () => {
  const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const { clusterRows } = await import('../pdf/rowCluster');
  const cMapUrl = fileURLToPath(new URL('../../node_modules/pdfjs-dist/cmaps/', import.meta.url));

  return {
    async extractRows(data: ArrayBuffer) {
      const doc = await getDocument({ data: new Uint8Array(data), cMapUrl, cMapPacked: true }).promise;
      const rows = [];
      for (let p = 1; p <= doc.numPages; p++) {
        const content = await (await doc.getPage(p)).getTextContent();
        const items = (content.items as Array<{ str?: string; transform?: number[] }>)
          .filter((it) => typeof it.str === 'string' && it.transform)
          .map((it) => ({ str: it.str!, x: it.transform![4], y: it.transform![5] }));
        rows.push(...clusterRows(items, p));
      }
      return rows;
    },
  };
});

const SAMPLES = fileURLToPath(new URL('../../samples', import.meta.url));

/** Real bytes captured from the upstream for each of its two stub responses. */
const stub = (name: 'no-course' | 'no-edition') => {
  const bytes = readFileSync(join(SAMPLES, `stub-${name}.pdf`));
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
};

/** Minimal stand-in for a fetch Response — only what fetchSyllabus reads. */
function respond(status: number, contentType: string, body: string | ArrayBuffer) {
  const buf = typeof body === 'string' ? new TextEncoder().encode(body) : null;
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: (name: string) => (name.toLowerCase() === 'content-type' ? contentType : null) },
    arrayBuffer: async () =>
      buf ? buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) : (body as ArrayBuffer),
  };
}

const pdf = (body: string | ArrayBuffer) => respond(200, 'application/pdf', body);

const stubFetch = (impl: () => unknown) =>
  vi.stubGlobal('fetch', vi.fn(async () => impl() as never));

/** Records the je_cd of each request, answering them in the given order. */
function sequence(...responses: Array<() => unknown>) {
  const editions: string[] = [];
  const spy = vi.fn(async (url: string) => {
    const detail = new URLSearchParams(url.slice(url.indexOf('?') + 1)).get('Url') ?? '';
    editions.push(new URLSearchParams(detail.slice(detail.indexOf('?') + 1)).get('je_cd') ?? '?');
    return responses[editions.length - 1]() as never;
  });
  vi.stubGlobal('fetch', spy);
  return editions;
}

/** Resolve to the LookupError reason, so a silently-succeeding call fails loudly. */
async function reasonOf(year: string, code: string, preferred?: 'ja' | 'en'): Promise<string> {
  try {
    await fetchSyllabus(year, code, preferred);
    return 'resolved';
  } catch (err) {
    return err instanceof SyllabusLookupError ? err.reason : `unexpected: ${err}`;
  }
}

afterEach(() => vi.unstubAllGlobals());

describe('syllabusUrl', () => {
  it('targets the same-origin proxy path with the portal detail page', () => {
    const url = syllabusUrl('2026', '1091011002');
    expect(url.startsWith('/api/syllabus-pdf?')).toBe(true);

    const params = new URLSearchParams(url.slice(url.indexOf('?') + 1));
    expect(params.get('Url')).toBe(
      '/portal/Public/SyllabusV2/DetailMain.aspx?Pdf=1&lct_year=2026&lct_cd=1091011002&je_cd=1',
    );
  });

  it('asks for the English edition with je_cd=2', () => {
    const params = new URLSearchParams(syllabusUrl('2026', '1091011002', 'en').split('?')[1]);
    expect(params.get('Url')).toContain('&je_cd=2');
  });
});

describe('fetchSyllabus error mapping', () => {
  it('rejects a malformed year or code without hitting the network', async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);

    expect(await reasonOf('26', '1091011002')).toBe('invalid');
    expect(await reasonOf('2026', '10910')).toBe('invalid');
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('reports unavailable when the request fails outright', async () => {
    stubFetch(() => {
      throw new TypeError('Failed to fetch');
    });
    expect(await reasonOf('2026', '1091011002')).toBe('unavailable');
  });

  it('reports unavailable on an upstream error status', async () => {
    stubFetch(() => respond(500, 'text/plain', 'boom'));
    expect(await reasonOf('2026', '1091011002')).toBe('unavailable');
  });

  // The regression this guards: a host with no proxy serves the SPA shell at
  // HTTP 200, which used to surface as "Course not found".
  it('reports unavailable when a proxy-less host returns the SPA shell', async () => {
    stubFetch(() => respond(200, 'text/html; charset=utf-8', '<!doctype html><html></html>'));
    expect(await reasonOf('2026', '1091011002')).toBe('unavailable');
  });

  it('reports unavailable when HTML arrives under a permissive content type', async () => {
    stubFetch(() => respond(200, 'application/pdf', '<!doctype html><html></html>'));
    expect(await reasonOf('2026', '1091011002')).toBe('unavailable');
  });

  it('reports notFound when a real PDF comes back but does not parse as the course', async () => {
    stubFetch(() => pdf('%PDF-1.4 stub'));
    expect(await reasonOf('2026', '1091011002')).toBe('notFound');
  });
});

describe('language editions', () => {
  it('does not retry the other edition when the course code does not exist', async () => {
    const editions = sequence(() => pdf(stub('no-course')));
    expect(await reasonOf('2026', '1091012001', 'en')).toBe('notFound');
    expect(editions).toEqual(['2']); // no pointless second request
  });

  it('reports noSyllabus when neither edition is registered', async () => {
    const editions = sequence(
      () => pdf(stub('no-edition')),
      () => pdf(stub('no-edition')),
    );
    expect(await reasonOf('2026', '1091011002', 'ja')).toBe('noSyllabus');
    expect(editions).toEqual(['1', '2']);
  });

  // 2026/1091011002 (STEAM総論) really is Japanese-only upstream, which is what
  // this pairing reproduces: ask for English, get the Japanese edition back.
  it('falls back to the other edition and stamps the one it actually got', async () => {
    const real = readFileSync(join(SAMPLES, '2026_STEAM総論.pdf'));
    const editions = sequence(
      () => pdf(stub('no-edition')),
      () => pdf(real.buffer.slice(real.byteOffset, real.byteOffset + real.byteLength)),
    );

    const course = await fetchSyllabus('2026', '1091011002', 'en');
    expect(editions).toEqual(['2', '1']);
    expect(course.id).toBe('1091011002');
    expect(course.edition).toBe('ja');
  });
});
