/**
 * Posta v2 — Vercel proxy
 *
 * Serverless function que reenvía requests desde Apps Script a APIs que bloquean USA.
 * Deploy en región no-USA (ver vercel.json) para que el outbound salga de allí.
 *
 * Uso: GET https://<deployment>.vercel.app/api/proxy?_target=<urlencoded(URL)>
 * Header requerido: X-Proxy-Secret: <process.env.PROXY_SECRET>
 */

export const config = {
  api: { bodyParser: false }, // necesario para forwardear el body raw si hace falta
};

export default async function handler(req, res) {
  // 1. Auth
  const expected = process.env.PROXY_SECRET;
  if (expected) {
    const got = req.headers['x-proxy-secret'];
    if (got !== expected) {
      return res.status(401).send('Unauthorized');
    }
  }

  // 2. Target URL
  const target = req.query._target;
  if (!target || typeof target !== 'string') {
    return res.status(400).send('Missing ?_target= parameter');
  }

  // 3. Headers limpios
  const headers = {};
  for (const [key, value] of Object.entries(req.headers)) {
    const lk = key.toLowerCase();
    if (
      lk === 'host' ||
      lk === 'x-proxy-secret' ||
      lk === 'connection' ||
      lk === 'content-length' ||
      lk.startsWith('x-vercel-') ||
      lk.startsWith('x-forwarded-') ||
      lk === 'x-real-ip' ||
      lk === 'cf-connecting-ip' ||
      lk === 'cf-ipcountry' ||
      lk === 'cf-ray' ||
      lk === 'cf-visitor'
    ) {
      continue;
    }
    headers[key] = Array.isArray(value) ? value.join(', ') : value;
  }

  // 4. Body (si aplica)
  let body;
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    body = await new Promise((resolve, reject) => {
      const chunks = [];
      req.on('data', c => chunks.push(c));
      req.on('end', () => resolve(Buffer.concat(chunks)));
      req.on('error', reject);
    });
  }

  // 5. Fetch al target
  let upstream;
  try {
    upstream = await fetch(target, {
      method: req.method,
      headers,
      body: body && body.length ? body : undefined,
      redirect: 'follow',
    });
  } catch (e) {
    return res.status(502).send(`Proxy fetch failed: ${e.message}`);
  }

  // 6. Reenviar respuesta
  res.status(upstream.status);
  upstream.headers.forEach((value, key) => {
    const lk = key.toLowerCase();
    if (lk === 'transfer-encoding' || lk === 'content-encoding' || lk === 'connection') return;
    try {
      res.setHeader(key, value);
    } catch (_) { /* algunos headers son inválidos para Node, ignorar */ }
  });
  const buf = Buffer.from(await upstream.arrayBuffer());
  res.send(buf);
}
