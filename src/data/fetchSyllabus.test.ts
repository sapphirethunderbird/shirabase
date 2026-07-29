import { afterEach, describe, expect, it, vi } from 'vitest';
import { fetchSyllabus, SyllabusLookupError, syllabusUrl } from './fetchSyllabus';

/** Minimal stand-in for a fetch Response — only what fetchSyllabus reads. */
function respond(status: number, contentType: string, body: string) {
  const bytes = new TextEncoder().encode(body);
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: (name: string) => (name.toLowerCase() === 'content-type' ? contentType : null) },
    arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
  };
}

const stubFetch = (impl: () => unknown) =>
  vi.stubGlobal('fetch', vi.fn(async () => impl() as never));

/** Resolve to the LookupError reason, so a silently-succeeding call fails loudly. */
async function reasonOf(year: string, code: string): Promise<string> {
  try {
    await fetchSyllabus(year, code);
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
    stubFetch(() => respond(200, 'application/pdf', '%PDF-1.4 stub'));
    expect(await reasonOf('2026', '1091011002')).toBe('notFound');
  });
});
