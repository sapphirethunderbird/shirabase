/**
 * Server-side hop to the 修学支援システム PDF endpoint.
 *
 * The upstream sends no CORS headers, so the browser cannot fetch it directly.
 * `vite.config.ts` proxies this same path in dev; this function is what makes
 * the lookup work on a deployed build, where no dev-server proxy exists.
 */

const UPSTREAM = 'https://www.kyoumu.jimu.yamaguchi-u.ac.jp/portal/Pdf/Pdf.aspx';

/** The only upstream page we are willing to render — keeps this from being an open proxy. */
const ALLOWED_DETAIL = '/portal/Public/SyllabusV2/DetailMain.aspx';

const error = (status: number, message: string) =>
  new Response(message, { status, headers: { 'content-type': 'text/plain; charset=utf-8' } });

/** Exported as an object with a `fetch` method, not a bare default function —
 *  Vercel reads a bare default function as the Node-style `(req, res)` handler
 *  and would hand us an IncomingMessage instead of a Request. */
export default { fetch: handleRequest };

export async function handleRequest(req: Request): Promise<Response> {
  if (req.method !== 'GET') return error(405, 'Method not allowed');

  const query = new URL(req.url).searchParams;
  const detail = query.get('Url');
  if (!detail || !detail.startsWith(ALLOWED_DETAIL)) return error(400, 'Unsupported Url parameter');

  let upstream: Response;
  try {
    upstream = await fetch(`${UPSTREAM}?${query.toString()}`);
  } catch {
    return error(502, 'Could not reach the syllabus service');
  }

  if (!upstream.ok) return error(upstream.status, 'Syllabus service returned an error');

  // An unknown course code still comes back as a (stub) PDF, so anything that
  // isn't a PDF means the upstream broke or bounced us to a login/error page.
  if (!upstream.headers.get('content-type')?.includes('application/pdf')) {
    return error(502, 'Syllabus service did not return a PDF');
  }

  return new Response(upstream.body, {
    status: 200,
    headers: {
      'content-type': 'application/pdf',
      'cache-control': 'public, max-age=86400',
    },
  });
}
