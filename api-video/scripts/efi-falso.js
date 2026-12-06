/* Servidor FALSO da API Pix da Efí, só para teste local (sem certificado, sem dinheiro).
 *   node scripts/efi-falso.js            (porta 8799)
 * Na API:  EFI_URL=http://127.0.0.1:8799 EFI_CLIENT_ID=teste EFI_CLIENT_SECRET=teste EFI_CHAVE_PIX=chave-teste
 * Extras do teste:
 *   POST /_pagar/:txid[?valor=9.90]   marca a cobrança como paga e manda o webhook (como a Efí)
 *   POST /_webhook_falso/:txid         manda um webhook dizendo que pagou SEM pagar (a API não pode liberar)
 */
const http = require('http');
const crypto = require('crypto');

const PORTA = Number(process.env.PORTA_EFI) || 8799;
const ID = process.env.EFI_CLIENT_ID || 'teste', SEGREDO = process.env.EFI_CLIENT_SECRET || 'teste';
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
const cobs = new Map(), locs = new Map(), tokens = new Set();
let webhook = null, proxLoc = 100;

function json(res, st, o) { res.writeHead(st, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(o)); }
function corpo(req) { return new Promise((ok) => { let s = ''; req.on('data', (d) => (s += d)); req.on('end', () => { try { ok(s ? JSON.parse(s) : {}); } catch (e) { ok({ invalido: true }); } }); }); }
async function avisar(lista) {
  if (!webhook) return 'sem webhook';
  const r = await fetch(webhook + '/pix', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pix: lista }) });
  return r.status;
}

http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://x'), p = u.pathname, b = await corpo(req);
  console.log(`[efi-falso] ${req.method} ${p}`);
  if (req.method === 'POST' && p === '/oauth/token') {
    const esperado = 'Basic ' + Buffer.from(`${ID}:${SEGREDO}`).toString('base64');
    if (req.headers.authorization !== esperado || b.grant_type !== 'client_credentials') return json(res, 401, { error: 'invalid_client' });
    const t = crypto.randomBytes(16).toString('hex'); tokens.add(t);
    return json(res, 200, { access_token: t, token_type: 'Bearer', expires_in: 3600, scope: 'cob.write cob.read' });
  }
  if (p.startsWith('/_')) {
    let m = /^\/_pagar\/([a-zA-Z0-9]{26,35})$/.exec(p);
    if (m && cobs.has(m[1])) {
      const c = cobs.get(m[1]), valor = u.searchParams.get('valor') || c.valor.original;
      c.status = 'CONCLUIDA';
      c.pix = [{ endToEndId: 'E' + crypto.randomBytes(15).toString('hex').slice(0, 31), txid: c.txid, valor, chave: c.chave, horario: new Date().toISOString() }];
      return json(res, 200, { ok: true, webhook: await avisar(c.pix) });
    }
    m = /^\/_webhook_falso\/([a-zA-Z0-9]{26,35})$/.exec(p);
    if (m && cobs.has(m[1])) {
      const c = cobs.get(m[1]);
      return json(res, 200, { ok: true, webhook: await avisar([{ endToEndId: 'EFALSO', txid: c.txid, valor: c.valor.original, horario: new Date().toISOString() }]) });
    }
    return json(res, 404, { erro: 'txid desconhecido' });
  }
  const tk = String(req.headers.authorization || '').replace(/^Bearer /, '');
  if (!tokens.has(tk)) return json(res, 401, { nome: 'nao_autorizado', mensagem: 'token inválido' });

  let m = /^\/v2\/cob\/([^/]+)$/.exec(p);
  if (m && req.method === 'PUT') {
    if (!/^[a-zA-Z0-9]{26,35}$/.test(m[1])) return json(res, 400, { nome: 'txid_invalido', mensagem: 'txid inválido' });
    if (cobs.has(m[1])) return json(res, 400, { nome: 'txid_duplicado', mensagem: 'txid já usado' });
    if (!/^\d+\.\d{2}$/.test(String(b.valor && b.valor.original)) || !b.chave) return json(res, 400, { nome: 'valor_invalido', mensagem: 'corpo inválido' });
    const loc = proxLoc++;
    const copia = `00020101021226830014BR.GOV.BCB.PIX2561qrcodes-falso.efi/v2/${loc}5204000053039865802BR5905TESTE6008SAOPAULO62070503***6304ABCD`;
    const c = { txid: m[1], status: 'ATIVA', calendario: { criacao: new Date().toISOString(), expiracao: b.calendario.expiracao }, valor: b.valor, chave: b.chave,
      solicitacaoPagador: b.solicitacaoPagador, loc: { id: loc, location: `qrcodes-falso.efi/v2/${loc}`, tipoCob: 'cob' }, pixCopiaECola: copia };
    cobs.set(m[1], c); locs.set(loc, copia);
    return json(res, 201, c);
  }
  if (m && req.method === 'GET') return cobs.has(m[1]) ? json(res, 200, cobs.get(m[1])) : json(res, 404, { nome: 'cobranca_nao_encontrada' });
  m = /^\/v2\/loc\/(\d+)\/qrcode$/.exec(p);
  if (m && req.method === 'GET') return locs.has(+m[1]) ? json(res, 200, { qrcode: locs.get(+m[1]), imagemQrcode: PNG, linkVisualizacao: 'https://falso' }) : json(res, 404, {});
  m = /^\/v2\/webhook\/(.+)$/.exec(p);
  if (m && req.method === 'PUT') {
    if (req.headers['x-skip-mtls-checking'] !== 'true') return json(res, 400, { nome: 'webhook_invalido', mensagem: 'sem mTLS no servidor' });
    const teste = await fetch(b.webhookUrl + '/pix', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }).then((r) => r.status).catch(() => 0);
    if (teste !== 200) return json(res, 400, { nome: 'webhook_invalido', mensagem: `a URL respondeu ${teste}` });
    webhook = b.webhookUrl;
    return json(res, 200, { webhookUrl: webhook, chave: decodeURIComponent(m[1]), criacao: new Date().toISOString() });
  }
  if (m && req.method === 'GET') return webhook ? json(res, 200, { webhookUrl: webhook, chave: decodeURIComponent(m[1]), criacao: '' }) : json(res, 404, {});
  json(res, 404, { nome: 'rota_desconhecida' });
}).listen(PORTA, '127.0.0.1', () => console.log(`[efi-falso] em http://127.0.0.1:${PORTA}`));
