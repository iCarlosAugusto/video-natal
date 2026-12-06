/* API de vídeo do Papai Noel.
 *   POST /api/videos          cria o pedido de vídeo (202 + id)
 *   GET  /api/videos/:id      status, progresso e link do MP4
 *   GET  /videos/:id.mp4      o vídeo (aceita Range, para o iPhone conseguir tocar)
 *   GET  /saude               fila e configuração básica
 * Checkout Pix (Efí), público, chamado pelo quiz através do /_pay do Caddy:
 *   GET  /api/oferta/:codigo  preço, adicionais e "ft"
 *   POST /api/pedido          cria a cobrança Pix e devolve o QR Code
 *   GET  /api/status/:token   pendente | pago | expirado (+ vídeos quando pago)
 *   POST /api/efi/webhook/:segredo[/pix]   aviso da Efí (só dispara a consulta da cobrança)
 * Suporte (x-api-key): GET /api/pedidos/:token, POST /api/efi/webhook (cadastra o webhook de novo).
 * Internas (só 127.0.0.1): /render.html e /interno/:id/(video|audio).
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const cfg = require('./config');
const fila = require('./fila');
const { validar, validarEmail } = require('./validar');
const { receberEntrega, arquivoFinal, arquivoCapa, fecharNavegador } = require('./render');
const pagamentos = require('./pagamentos');
const efi = require('./efi');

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
  // Atrás do Caddy/Apache tudo chega de 127.0.0.1: pedido que passou por proxy (traz X-Forwarded-For) veio de fora.
  const viaProxy = req.headers['x-forwarded-for'] || req.headers.forwarded || req.headers['x-real-ip'];
  return !viaProxy && (ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1');
}

/** IP de quem chamou: atrás do Caddy é o X-Forwarded-For (o Caddy troca o que o cliente mandar pelo IP real). */
function ipDe(req) {
  const xff = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
  return xff || req.socket.remoteAddress || '';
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
  const baixar = new URL(req.url, 'http://x').searchParams.has('baixar');   // link "Baixar" do e-mail
  const base = { 'Content-Type': 'video/mp4', 'Accept-Ranges': 'bytes', 'Cache-Control': 'private, max-age=86400',
    'Content-Disposition': `${baixar ? 'attachment' : 'inline'}; filename="${nome}"` };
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
      return json(res, 200, { ok: true, fila: fila.resumo(), chrome: !!cfg.CHROME_PATH, origem: cfg.ORIGEM_RECADO,
        email: require('./email').modo(), pagamento: efi.modo(), pedidos: pagamentos.resumo() });
    }

    /* ── checkout Pix (público) ── */
    let m = /^\/api\/oferta\/([A-Za-z0-9]{4,12})$/.exec(p);
    if (req.method === 'GET' && m) {
      const of = pagamentos.ofertaPublica(m[1]);
      return of ? json(res, 200, of) : json(res, 404, { ok: false, error: 'Esta oferta não está disponível.' });
    }

    if (req.method === 'POST' && p === '/api/pedido') {
      const r = await pagamentos.criarPedido(await lerJson(req), ipDe(req));
      return json(res, r.status, r.corpo);
    }

    m = /^\/api\/status\/([a-f0-9]{24})$/.exec(p);
    if (req.method === 'GET' && m) {
      const r = await pagamentos.status(m[1]);
      return json(res, r.status, r.corpo);
    }

    m = /^\/api\/efi\/webhook\/([A-Za-z0-9_-]{16,128})(\/pix)?$/.exec(p);
    if (req.method === 'POST' && m) {
      if (!pagamentos.webhookSegredoOk(m[1])) { req.resume(); return json(res, 404, { ok: false }); }
      const corpo = await lerJson(req).catch(() => ({}));
      await pagamentos.webhook(corpo);
      return json(res, 200, { ok: true });   // a Efí só quer 200 (também no teste de cadastro, que vem sem Pix)
    }

    /* ── suporte ── */
    m = /^\/api\/pedidos\/([a-f0-9]{24})$/.exec(p);
    if (req.method === 'GET' && m) {
      if (!autorizado(req)) return json(res, 401, { ok: false, erro: 'x-api-key inválida.' });
      const d = pagamentos.detalhe(m[1]);
      return d ? json(res, 200, { ok: true, pedido: d }) : json(res, 404, { ok: false, erro: 'Pedido não encontrado.' });
    }

    if (req.method === 'POST' && p === '/api/efi/webhook') {
      if (!autorizado(req)) return json(res, 401, { ok: false, erro: 'x-api-key inválida.' });
      try { const w = await pagamentos.registrarWebhook(); return json(res, 200, { ok: true, webhook: !!w.webhookUrl, criacao: w.criacao }); }
      catch (e) { return json(res, 502, { ok: false, erro: e.message }); }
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

    m = /^\/api\/videos\/([a-f0-9]{24})$/.exec(p);
    if (req.method === 'GET' && m) {
      if (!autorizado(req)) return json(res, 401, { ok: false, erro: 'x-api-key inválida.' });
      const job = fila.obter(m[1]);
      return job ? json(res, 200, { ok: true, ...fila.publico(job) }) : json(res, 404, { ok: false, erro: 'Pedido não encontrado.' });
    }

    m = /^\/api\/videos\/([a-f0-9]{24})\/email$/.exec(p);
    if (req.method === 'POST' && m) {   // reenviar o e-mail (corpo opcional: {"email": "outro@endereco"})
      if (!autorizado(req)) return json(res, 401, { ok: false, erro: 'x-api-key inválida.' });
      const job = fila.obter(m[1]);
      if (!job) return json(res, 404, { ok: false, erro: 'Pedido não encontrado.' });
      if (job.status !== 'pronto') return json(res, 409, { ok: false, erro: 'O vídeo ainda não está pronto.' });
      const corpo = await lerJson(req);
      const para = validarEmail(corpo.email);
      if (para === false) return json(res, 422, { ok: false, erro: 'E-mail inválido.' });
      if (!para && !job.entrada.email) return json(res, 422, { ok: false, erro: 'Informe o "email".' });
      await fila.reenviarEmail(job, para);
      return json(res, 200, { ok: true, ...fila.publico(job) });
    }

    m = /^\/videos\/([a-f0-9]{24})\.mp4$/.exec(p);
    if ((req.method === 'GET' || req.method === 'HEAD') && m) return enviarVideo(req, res, m[1]);   // o id longo é o segredo do link

    m = /^\/videos\/([a-f0-9]{24})\/caderno\.pdf$/.exec(p);
    if (req.method === 'GET' && m) {   // caderno de colorir: só para pedido que comprou o adicional
      const job = fila.obter(m[1]);
      if (!job || !require('./email').temCaderno(job)) return json(res, 404, { ok: false, erro: 'Caderno não disponível para este pedido.' });
      const st = fs.statSync(cfg.CADERNO_PDF);
      res.writeHead(200, { 'Content-Type': 'application/pdf', 'Content-Length': st.size, 'Cache-Control': 'private, max-age=86400',
        'Content-Disposition': 'attachment; filename="caderno-de-colorir-natal.pdf"' });
      return fs.createReadStream(cfg.CADERNO_PDF).pipe(res);
    }

    m = /^\/videos\/([a-f0-9]{24})\.jpg$/.exec(p);
    if (req.method === 'GET' && m) {   // capa do vídeo (imagem do e-mail)
      const job = fila.obter(m[1]);
      const arq = job && job.status === 'pronto' ? arquivoCapa(m[1]) : '';
      if (!arq || !fs.existsSync(arq)) return json(res, 404, { ok: false });
      res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Cache-Control': 'public, max-age=604800' });
      return fs.createReadStream(arq).pipe(res);
    }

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
  console.log(cfg.EMAIL_REMETENTE ? `E-mail: ${require('./email').modo()} como ${cfg.EMAIL_REMETENTE}`
    : 'E-mail desligado (sem EMAIL_REMETENTE): a prévia de cada e-mail fica em dados/emails/.');
  console.log(fs.existsSync(cfg.CADERNO_PDF) ? `Caderno de colorir: ${cfg.CADERNO_PDF}` : `ATENÇÃO: caderno de colorir não encontrado em ${cfg.CADERNO_PDF} (defina CADERNO_PDF).`);
  fila.iniciar();
  pagamentos.iniciar();
});

async function desligar() {
  servidor.close();
  await fecharNavegador();
  process.exit(0);
}
process.on('SIGINT', desligar);
process.on('SIGTERM', desligar);
