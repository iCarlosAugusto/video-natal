/* Cliente da API Pix da Efí (antiga Gerencianet): OAuth2 + certificado (mTLS), cobrança imediata com QR Code,
 * consulta da cobrança e cadastro do webhook. Documentação: https://dev.efipay.com.br/docs/api-pix/
 *
 *   PUT  /v2/cob/:txid             cria a cobrança (valor, chave, vencimento)
 *   GET  /v2/loc/:id/qrcode        copia e cola + imagem do QR Code
 *   GET  /v2/cob/:txid             status: ATIVA | CONCLUIDA | REMOVIDA_PELO_USUARIO_RECEBEDOR | REMOVIDA_PELO_PSP
 *   PUT  /v2/webhook/:chave        onde a Efí avisa os Pix recebidos (ela chama <url>/pix)
 */
const fs = require('fs');
const http = require('http');
const https = require('https');
const tls = require('tls');
const cfg = require('./config');

const OFICIAL = { producao: 'https://pix.api.efipay.com.br', homologacao: 'https://pix-h.api.efipay.com.br' };
function base() { return cfg.EFI_URL || OFICIAL[cfg.EFI_AMBIENTE]; }

function configurado() {
  return !!(cfg.EFI_CLIENT_ID && cfg.EFI_CLIENT_SECRET && cfg.EFI_CHAVE_PIX && (cfg.EFI_CERTIFICADO || /^http:/.test(cfg.EFI_URL)));
}

let agente = null;
function agenteTls() {
  if (agente) return agente;
  let buf;
  try { buf = fs.readFileSync(cfg.EFI_CERTIFICADO); } catch (e) { throw new Error(`Certificado da Efí não encontrado em ${cfg.EFI_CERTIFICADO}`); }
  // .pem (certificado + chave no mesmo arquivo) ou .p12 como vem do painel da Efí
  const opcoes = buf.slice(0, 11).toString() === '-----BEGIN ' ? { cert: buf, key: buf } : { pfx: buf, passphrase: cfg.EFI_CERT_SENHA };
  try { tls.createSecureContext(opcoes); } catch (e) {
    throw new Error(`Não consegui abrir o certificado da Efí (${e.message}). Se for um .p12 antigo, converta: ` +
      'openssl pkcs12 -legacy -in certificado.p12 -out certificado.pem -nodes -passin pass:');
  }
  agente = new https.Agent({ ...opcoes, keepAlive: true, maxSockets: 8 });
  return agente;
}

/** Uma chamada HTTP crua. Devolve { status, corpo } (corpo já em JSON quando der). */
function pedir(metodo, caminho, corpo, cabecalhos) {
  const url = new URL(base() + caminho);
  const falso = url.protocol === 'http:';   // servidor de teste (scripts/efi-falso.js): sem certificado
  const dados = corpo == null ? null : Buffer.from(JSON.stringify(corpo));
  return new Promise((ok, falha) => {
    const req = (falso ? http : https).request(url, {
      method: metodo,
      agent: falso ? undefined : agenteTls(),
      headers: { Accept: 'application/json', ...(dados ? { 'Content-Type': 'application/json', 'Content-Length': dados.length } : {}), ...cabecalhos },
      timeout: 15000,
    }, (res) => {
      const partes = [];
      res.on('data', (d) => partes.push(d));
      res.on('end', () => {
        const txt = Buffer.concat(partes).toString('utf8');
        let j = null; try { j = txt ? JSON.parse(txt) : {}; } catch (e) { j = { bruto: txt.slice(0, 300) }; }
        ok({ status: res.statusCode, corpo: j });
      });
    });
    req.on('timeout', () => req.destroy(new Error('A Efí não respondeu em 15 s')));
    req.on('error', falha);
    if (dados) req.write(dados);
    req.end();
  });
}

let token = null, tokenAte = 0;
async function autenticar(forcar) {
  if (!forcar && token && Date.now() < tokenAte - 60000) return token;
  const basic = Buffer.from(`${cfg.EFI_CLIENT_ID}:${cfg.EFI_CLIENT_SECRET}`).toString('base64');
  const r = await pedir('POST', '/oauth/token', { grant_type: 'client_credentials' }, { Authorization: `Basic ${basic}` });
  if (r.status !== 200 || !r.corpo.access_token) throw erroEfi('autenticar', r);
  token = r.corpo.access_token;
  tokenAte = Date.now() + (Number(r.corpo.expires_in) || 3600) * 1000;
  return token;
}

function erroEfi(onde, r) {
  const c = r.corpo || {};
  const det = [c.nome, c.mensagem, c.error, c.error_description, c.title, c.detail].filter(Boolean).join(' · ');
  const e = new Error(`Efí (${onde}) respondeu ${r.status}${det ? ': ' + det : ''}`);
  e.efiStatus = r.status;
  return e;
}

async function chamar(metodo, caminho, corpo, cab) {
  let r = await pedir(metodo, caminho, corpo, { Authorization: `Bearer ${await autenticar()}`, ...cab });
  if (r.status === 401) r = await pedir(metodo, caminho, corpo, { Authorization: `Bearer ${await autenticar(true)}`, ...cab });
  if (r.status >= 400) throw erroEfi(`${metodo} ${caminho.replace(/[a-zA-Z0-9]{26,35}/, ':txid')}`, r);
  return r.corpo;
}

function reais(centavos) { return (centavos / 100).toFixed(2); }

/**
 * Cria a cobrança Pix e já busca o QR Code.
 * Devolve { txid, status, copiaECola, imagem (data:image/png;base64,...), valor (centavos) }.
 */
async function criarCobranca({ txid, centavos, expiracaoS, descricao }) {
  const cob = await chamar('PUT', `/v2/cob/${txid}`, {
    calendario: { expiracao: expiracaoS },
    valor: { original: reais(centavos) },
    chave: cfg.EFI_CHAVE_PIX,
    solicitacaoPagador: String(descricao || '').slice(0, 140),
  });
  const qr = await chamar('GET', `/v2/loc/${cob.loc.id}/qrcode`);
  return { txid: cob.txid || txid, status: cob.status, copiaECola: qr.qrcode || cob.pixCopiaECola, imagem: qr.imagemQrcode, valor: centavos };
}

/** Consulta a cobrança. pago = CONCLUIDA; recebido = soma dos Pix que entraram (centavos). */
async function consultar(txid) {
  const cob = await chamar('GET', `/v2/cob/${txid}`);
  const recebido = (cob.pix || []).reduce((a, p) => a + Math.round(Number(p.valor) * 100), 0);
  return {
    status: cob.status,
    pago: cob.status === 'CONCLUIDA',
    valor: Math.round(Number(cob.valor && cob.valor.original) * 100),
    recebido,
    endToEndId: (cob.pix && cob.pix[0] && cob.pix[0].endToEndId) || '',
    horario: (cob.pix && cob.pix[0] && cob.pix[0].horario) || '',
  };
}

/**
 * Cadastra o webhook da chave. Sem mTLS no nosso servidor (o Caddy não pede certificado do cliente):
 * por isso o x-skip-mtls-checking, e o aviso da Efí só serve de "cutucada": quem confirma o pagamento
 * é a consulta autenticada da cobrança (consultar), nunca o corpo do webhook.
 */
async function registrarWebhook(url) {
  await chamar('PUT', `/v2/webhook/${encodeURIComponent(cfg.EFI_CHAVE_PIX)}`, { webhookUrl: url }, { 'x-skip-mtls-checking': 'true' });
  return consultarWebhook();
}
async function consultarWebhook() {
  return chamar('GET', `/v2/webhook/${encodeURIComponent(cfg.EFI_CHAVE_PIX)}`);
}

function modo() {
  if (!configurado()) return 'desligado';
  return cfg.EFI_URL ? `teste:${cfg.EFI_URL}` : `efi:${cfg.EFI_AMBIENTE}`;
}

module.exports = { configurado, criarCobranca, consultar, registrarWebhook, consultarWebhook, modo };
