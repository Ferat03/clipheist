// Cloudflare Pages Function: forwards /api/* to the ClipHeist engine (BACKEND_ORIGIN) so the
// whole app lives on one origin. Cookies, redirects, uploads and live progress (SSE) stream through.
// PROXY_SECRET proves to the engine that the request came through here; the engine refuses others.
// The engine's address comes from KV (key "backend_origin", written by the engine host when its tunnel
// starts), falling back to the BACKEND_ORIGIN secret.
const HOP_BY_HOP = ['connection', 'keep-alive', 'transfer-encoding', 'upgrade', 'proxy-connection'];

const backendOrigin = async (env) => (await env.CONFIG?.get('backend_origin', { cacheTtl: 60 }).catch(() => null)) || env.BACKEND_ORIGIN;

export async function onRequest({ request, env }) {
  const origin = await backendOrigin(env);
  if (!origin || !env.PROXY_SECRET) return Response.json({ error: 'Service unavailable.' }, { status: 503 });
  const url = new URL(request.url);
  const target = new URL(url.pathname + url.search, origin);

  const headers = new Headers(request.headers);
  for (const name of HOP_BY_HOP) headers.delete(name);
  headers.set('x-proxy-secret', env.PROXY_SECRET);
  headers.set('x-client-ip', request.headers.get('cf-connecting-ip') ?? '');
  headers.set('x-forwarded-proto', 'https');

  const hasBody = !['GET', 'HEAD'].includes(request.method);
  let response;
  try {
    response = await fetch(target, { method: request.method, headers, body: hasBody ? request.body : undefined, redirect: 'manual' });
  } catch {
    return Response.json({ error: 'ClipHeist is waking up. Try again in a few seconds.' }, { status: 503, headers: { 'Retry-After': '5' } });
  }
  return new Response(response.body, response);
}
