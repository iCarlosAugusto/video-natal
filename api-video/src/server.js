/* API de vídeo do Papai Noel.
 *   POST /api/videos          cria o pedido de vídeo (202 + id)
 *   GET  /api/videos/:id      status, progresso e link do MP4
 *   GET  /videos/:id.mp4      o vídeo (aceita Range, para o iPhone conseguir tocar)
 *   GET  /saude               fila e configuração básica
 * Internas (só 127.0.0.1): /render.html e /interno/:id/(video|audio).
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const cfg = require('./config');
const fila = require('./fila');
const { validar } = require('./validar');
const { receberEntrega, arquivoFinal, fecharNavegador } = require('./render');

const LIMITE_JSON = 10 * 1024 * 1024;
const PAGINA_RENDER = fs.readFileSync(path.join(__dirname, '..', 'public', 'render.html'), 'utf8')
  .replace(/{{ORIGEM}}/g, cfg.ORIGEM_RECADO)
  .replace(/{{MEDIABUNNY}}/g, cfg.MEDIABUNNY)
  .replace(/{{V}}/g, String(Date.now()));   // player2.js mais novo a cada reinício

function json(res, status, obj) {
  const corpo = JSON.stringify(obj);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(corpo);
}

function local(req) {
  const ip = req.socket.remoteAddress || '';
  return ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1';
}

function autorizado(req) {
  if (!cfg.API_KEY) return true;
  const k = String(req.headers['x-api-key'] || '');
  return k.length === cfg.API_KEY.length && crypto.timingSafeEqual(Buffer.from(k), Buffer.from(cfg.API_KEY));
}

function lerJson(req) {
  return new Promise((ok, falha) => {
    let tam = 0; const partes = [];
    req.on('data', (d) => {
      tam += d.length;
      if (tam > LIMITE_JSON) { falha(Object.assign(new Error('Corpo grande demais (máx. 10 MB).'), { status: 413 })); req.destroy(); return; }
      partes.push(d);
    });
    req.on('end', () => {
      try { ok(JSON.parse(Buffer.concat(partes).toString('utf8') || '{}')); }
      catch (e) { falha(Object.assign(new Error('JSON inválido.'), { status: 400 })); }
    });
    req.on('error', falha);
  });
}

function enviarVideo(req, res, id) {
  const job = fila.obter(id);
  if (!job || job.status !== 'pronto') return json(res, 404, { ok: false, erro: 'Vídeo não encontrado ou ainda não está pronto.' });
  const arq = arquivoFinal(id);
  let st; try { st = fs.statSync(arq); } catch (e) { return json(res, 404, { ok: false, erro: 'Arquivo não existe mais.' }); }
  const nome = 'recado-papai-noel-' + job.entrada.crianca.nome.split(' ')[0].normalize('NFD').replace(/[^\w]/g, '').toLowerCase() + '.mp4';
  const base = { 'Content-Type': 'video/mp4', 'Accept-Ranges': 'bytes', 'Cache-Control': 'private, max-age=86400',
    'Content-Disposition': `inline; filename="${nome}"` };
  const m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '');
  if (m && (m[1] || m[2])) {
    let ini = m[1] ? Number(m[1]) : st.size - Number(m[2]);
    let fim = m[1] && m[2] ? Number(m[2]) : st.size - 1;
    ini = Math.max(0, ini); fim = Math.min(fim, st.size - 1);
    if (ini > fim) { res.writeHead(416, { 'Content-Range': `bytes */${st.size}` }); return res.end(); }
    res.writeHead(206, { ...base, 'Content-Range': `bytes ${ini}-${fim}/${st.size}`, 'Content-Length': fim - ini + 1 });
    if (req.method === 'HEAD') return res.end();
    return fs.createReadStream(arq, { start: ini, end: fim }).pipe(res);
  }
  res.writeHead(200, { ...base, 'Content-Length': st.size });
  if (req.method === 'HEAD') return res.end();
  fs.createReadStream(arq).pipe(res);
}

const servidor = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  const p = url.pathname;
  try {
    if (req.method === 'GET' && p === '/saude') {
      return json(res, 200, { ok: true, fila: fila.resumo(), chrome: !!cfg.CHROME_PATH, origem: cfg.ORIGEM_RECADO });
    }

    if (req.method === 'POST' && p === '/api/videos') {
      if (!autorizado(req)) return json(res, 401, { ok: false, erro: 'x-api-key inválida.' });
      const corpo = await lerJson(req);
      const v = validar(corpo);
      if (!v.ok) return json(res, 422, { ok: false, erro: 'Dados inválidos.', campos: v.erros });
      const job = fila.criar(v.pedido);
      res.setHeader('Location', `/api/videos/${job.id}`);
      return json(res, 202, { ok: true, ...fila.publico(job), status_url: `${cfg.URL_PUBLICA}/api/videos/${job.id}` });
    }

    let m = /^\/api\/videos\/([a-f0-9]{24})$/.exec(p);
    if (req.method === 'GET' && m) {
      if (!autorizado(req)) return json(res, 401, { ok: false, erro: 'x-api-key inválida.' });
      const job = fila.obter(m[1]);
      return job ? json(res, 200, { ok: true, ...fila.publico(job) }) : json(res, 404, { ok: false, erro: 'Pedido não encontrado.' });
    }

    m = /^\/videos\/([a-f0-9]{24})\.mp4$/.exec(p);
    if ((req.method === 'GET' || req.method === 'HEAD') && m) return enviarVideo(req, res, m[1]);   // o id longo é o segredo do link

    if (req.method === 'GET' && p === '/render.html') {
      if (!local(req)) return json(res, 404, { ok: false });
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
      return res.end(PAGINA_RENDER);
    }

    m = /^\/interno\/([a-f0-9]{24})\/(video|audio)$/.exec(p);
    if (req.method === 'POST' && m) {
      if (!local(req)) return json(res, 404, { ok: false });
      return receberEntrega(m[1], m[2], String(req.headers['x-token'] || ''), req, res);
    }

    json(res, 404, { ok: false, erro: 'Rota não encontrada.' });
  } catch (e) {
    if (!res.headersSent) json(res, e.status || 500, { ok: false, erro: e.status ? e.message : 'Erro interno.' });
    if (!e.status) console.error(e);
  }
});

servidor.listen(cfg.PORTA, cfg.HOST, () => {
  console.log(`API de vídeo do Papai Noel em http://${cfg.HOST}:${cfg.PORTA}  (links: ${cfg.URL_PUBLICA})`);
  if (!cfg.API_KEY) console.warn('ATENÇÃO: sem API_KEY, qualquer um pode pedir vídeos. Defina API_KEY em produção.');
  if (!cfg.CHROME_PATH) console.warn('ATENÇÃO: Chrome não encontrado; defina CHROME_PATH.');
  fila.iniciar();
});

async function desligar() {
  servidor.close();
  await fecharNavegador();
  process.exit(0);
}
process.on('SIGINT', desligar);
process.on('SIGTERM', desligar);
