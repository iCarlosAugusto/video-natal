/* Front do quiz para teste local, do mesmo jeito que o Caddy serve em produção (deploy/Caddyfile.front):
 *   node scripts/front-local.js        → http://localhost:5500/?proxy=1
 *   /_pay/api/(oferta|pedido|status)  → API local (API=http://127.0.0.1:8787), checkout Pix próprio
 *   /_recado/api/(criar|espera)       → https://recado.mundocentral.online (sem Origin/Referer)
 *   /api/track.php                    → 204 (o rastreamento não vai para o painel no teste)
 *   o resto                           → ../index.html
 */
const http = require('http');
const fs = require('fs');
const path = require('path');

const PORTA = Number(process.env.PORTA_FRONT) || 5500;
const API = (process.env.API || 'http://127.0.0.1:8787').replace(/\/+$/, '');
const HTML = path.join(__dirname, '..', '..', 'index.html');

async function repassar(req, res, destino) {
  const partes = []; for await (const d of req) partes.push(d);
  const cab = { 'Content-Type': req.headers['content-type'] || 'application/json', 'X-Forwarded-For': req.socket.remoteAddress || '127.0.0.1' };
  try {
    const r = await fetch(destino, { method: req.method, headers: cab, body: req.method === 'GET' ? undefined : Buffer.concat(partes) });
    res.writeHead(r.status, { 'Content-Type': r.headers.get('content-type') || 'application/json', 'Cache-Control': 'no-store' });
    res.end(Buffer.from(await r.arrayBuffer()));
  } catch (e) { res.writeHead(502, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ ok: false, error: 'repasse falhou: ' + e.message })); }
}

http.createServer((req, res) => {
  const p = new URL(req.url, 'http://x').pathname;
  if (/^\/_pay\/api\/(oferta\/[^/]+|pedido|status\/[^/]+)$/.test(p)) return repassar(req, res, API + req.url.replace(/^\/_pay/, ''));
  if (/^\/_recado\/api\/(criar|espera)$/.test(p)) return repassar(req, res, 'https://recado.mundocentral.online' + req.url.replace(/^\/_recado/, ''));
  if (p === '/api/track.php') { req.resume(); res.writeHead(204); return res.end(); }
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' });
  res.end(fs.readFileSync(HTML));
}).listen(PORTA, () => console.log(`front local em http://localhost:${PORTA}/?proxy=1  (API ${API})`));
