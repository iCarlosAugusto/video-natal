/* Checkout Pix próprio (Efí): ofertas, pedidos, confirmação do pagamento e criação dos vídeos.
 *
 * Fluxo: o quiz pede a oferta (preço + "ft" assinado) → manda o pedido com os dados das crianças → a API cria a cobrança
 * na Efí e devolve o QR Code → o quiz pergunta o status a cada 3 s. O pagamento só é dado como pago depois de uma CONSULTA
 * AUTENTICADA da cobrança na Efí (webhook e status só disparam a consulta). Pago = um vídeo na fila para cada criança,
 * com o e-mail de quem comprou; o e-mail sai sozinho quando cada vídeo fica pronto (fila.js → email.js).
 *
 * Pedidos ficam em dados/pedidos/<token>.json. Os não pagos (com foto) somem em 2 dias; os pagos em DIAS_GUARDAR.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const cfg = require('./config');
const efi = require('./efi');
const fila = require('./fila');
const { validar, validarEmail, normalizarExtras } = require('./validar');

const PASTA = path.join(cfg.PASTA_DADOS, 'pedidos');
fs.mkdirSync(PASTA, { recursive: true });

const pedidos = new Map();   // token → pedido
const porTxid = new Map();   // txid → token
const consultas = new Map(); // token → consulta à Efí em andamento

function agora() { return new Date().toISOString(); }
function brl(c) { return 'R$ ' + (c / 100).toFixed(2).replace('.', ','); }
function salvar(p) {
  p.atualizado_em = agora();
  const arq = path.join(PASTA, p.token + '.json');
  fs.writeFileSync(arq + '.tmp', JSON.stringify(p));
  fs.renameSync(arq + '.tmp', arq);
}
function obter(token) { return /^[a-f0-9]{24}$/.test(String(token)) ? pedidos.get(token) : null; }

/* ── catálogo (relido quando o arquivo muda: dá para mudar preço sem reiniciar) ── */
let cat = null, catMtime = 0;
function catalogo() {
  const st = fs.statSync(cfg.CATALOGO);
  if (!cat || st.mtimeMs !== catMtime) { cat = JSON.parse(fs.readFileSync(cfg.CATALOGO, 'utf8')); catMtime = st.mtimeMs; }
  return cat;
}
function oferta(codigo) {
  const c = catalogo(), k = String(codigo || '').toUpperCase(), o = c.ofertas[k];
  return o && o.ativo !== false ? { ...o, codigo: k, produto: o.produto || c.produto } : null;
}
function bumpsAtivos(of) { return (of.bumps || []).filter((b) => b.ativo !== false); }

/* ── "ft": assinatura da oferta mostrada (o pedido só vale com uma recente) ── */
const SEGREDO = cfg.PAGAMENTO_SEGREDO || (cfg.API_KEY ? crypto.createHash('sha256').update('ft:' + cfg.API_KEY).digest('hex') : crypto.randomBytes(32).toString('hex'));
const FT_HORAS = 6;
function hmac(s) { return crypto.createHmac('sha256', SEGREDO).update(s).digest('base64url'); }
function assinarFt(codigo) {
  const p = Buffer.from(JSON.stringify({ o: codigo, e: Math.floor(Date.now() / 1000) + FT_HORAS * 3600 })).toString('base64url');
  return p + '.' + hmac(p);
}
function ftValido(ft, codigo) {
  const [p, s] = String(ft || '').split('.');
  if (!p || !s) return false;
  const certo = hmac(p);
  if (s.length !== certo.length || !crypto.timingSafeEqual(Buffer.from(s), Buffer.from(certo))) return false;
  try { const d = JSON.parse(Buffer.from(p, 'base64url').toString()); return d.o === codigo && d.e * 1000 > Date.now(); } catch (e) { return false; }
}

/** GET /api/oferta/:codigo — mesmo formato que o quiz já usava. */
function ofertaPublica(codigo) {
  const of = oferta(codigo);
  if (!of) return null;
  return {
    ok: true, codigo: of.codigo, produto: of.produto, preco: of.preco, preco_original: of.preco_original || 0,
    pedir_cpf: false, pix_expira_min: cfg.PIX_EXPIRA_MIN, modo: cfg.EFI_AMBIENTE, gateway: 'efi',
    bumps: bumpsAtivos(of).map(({ id, codigo: c, titulo, descricao, preco, preco_original, imagem }) => ({ id, codigo: c, titulo, descricao, preco, preco_original: preco_original || 0, imagem })),
    ft: assinarFt(of.codigo),
  };
}

/* ── limite de pedidos novos por IP (gerar Pix à toa) ── */
const porIp = new Map();
function limiteIp(ip) {
  const agoraMs = Date.now(), lista = (porIp.get(ip) || []).filter((t) => agoraMs - t < 10 * 60000);
  porIp.set(ip, lista);
  if (lista.length >= 8) return false;
  lista.push(agoraMs);
  return true;
}
setInterval(() => { const l = Date.now() - 10 * 60000; for (const [ip, v] of porIp) if (!v.some((t) => t > l)) porIp.delete(ip); }, 10 * 60000).unref();

function texto(v, max) { return v == null ? '' : String(v).replace(/\s+/g, ' ').trim().slice(0, max); }
const RASTREIO = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term', 'fbclid', 'src', 'tw_v', 'site'];

/**
 * POST /api/pedido. Devolve { status, corpo } com o corpo no formato que o quiz espera:
 * { ok, token, total, pix: { qr_code, qr_imagem, expira } } ou { ok: false, error, campos?, recarregar? }.
 */
async function criarPedido(corpo, ip) {
  if (!efi.configurado()) return { status: 503, corpo: { ok: false, error: 'O pagamento está em manutenção. Tente de novo em alguns minutos.' } };
  corpo = corpo || {};
  const of = oferta(corpo.oferta);
  if (!of) return { status: 404, corpo: { ok: false, error: 'Esta oferta não está disponível.' } };
  if (!ftValido(corpo.ft, of.codigo)) return { status: 200, corpo: { ok: false, recarregar: true, error: 'O valor foi atualizado. Confira o resumo e toque em Finalizar pagamento.' } };

  // adicionais: só os ativos desta oferta, pelo id que o quiz recebeu
  const ativos = bumpsAtivos(of), escolhidos = [];
  for (const id of new Set((Array.isArray(corpo.bumps) ? corpo.bumps : []).map(Number))) {
    const b = ativos.find((x) => x.id === id);
    if (!b) return { status: 200, corpo: { ok: false, recarregar: true, error: 'Um adicional mudou. Confira o resumo e toque em Finalizar pagamento.' } };
    escolhidos.push(b);
  }
  const codigos = escolhidos.map((b) => b.codigo);
  if (codigos.includes('S9FA32') && !codigos.includes('SKCUZ9')) return { status: 422, corpo: { ok: false, error: 'Pedido inválido: 3ª criança sem a 2ª.' } };
  const qtd = 1 + (codigos.includes('SKCUZ9') ? 1 : 0) + (codigos.includes('S9FA32') ? 1 : 0);

  // quem compra
  const campos = {};
  const nome = texto(corpo.nome, 80);
  if (nome.split(' ').length < 2 || nome.length < 5) campos.nome = 'Digite seu nome e sobrenome';
  const email = validarEmail(corpo.email);
  if (!email) campos.email = 'Digite um e-mail válido';
  let tel = String(corpo.telefone || '').replace(/\D/g, '');
  if (tel.length > 11 && tel.startsWith('55')) tel = tel.slice(2);
  if (tel.length < 10 || tel.length > 11) campos.telefone = 'Digite o WhatsApp com DDD';
  if (Object.keys(campos).length) return { status: 422, corpo: { ok: false, error: 'Confira os dados destacados.', campos } };

  // as crianças (o que o vídeo vai falar): mesmo formato do POST /api/videos
  const lista = Array.isArray(corpo.criancas) ? corpo.criancas : [];
  if (lista.length < qtd) return { status: 422, corpo: { ok: false, error: 'Não recebemos as respostas do quiz. Atualize a página e tente de novo.' } };
  const criancas = [];
  for (let i = 0; i < qtd; i++) {
    const v = validar({ crianca: lista[i], plano: of.plano });
    if (!v.ok) return { status: 422, corpo: { ok: false, error: `Confira os dados da ${i + 1}ª criança: ${Object.values(v.erros)[0]}` } };
    criancas.push(v.pedido.crianca);
  }
  const r = /^[a-f0-9]{24}$/.test(String(corpo.rc || '')) ? String(corpo.rc) : '';
  const extras = normalizarExtras(codigos).filter((x) => !/^crianca/.test(x));
  const total = of.preco + escolhidos.reduce((a, b) => a + b.preco, 0);

  // mesmo pedido de novo (rede caiu, toque duplo): devolve o MESMO Pix, nunca gera outra cobrança
  const chave = crypto.createHash('sha256').update(JSON.stringify([of.codigo, [...codigos].sort(), email, r, criancas.map((c) => c.nome)])).digest('hex');
  for (const p of pedidos.values()) {
    if (p.chave === chave && p.status === 'pendente' && p.total === total && p.pix.expira * 1000 > Date.now() + 3 * 60000) {
      return { status: 200, corpo: { ok: true, token: p.token, total: p.total, pix: p.pix } };
    }
  }
  if (!limiteIp(ip)) return { status: 429, corpo: { ok: false, error: 'Muitos pedidos seguidos. Espere alguns minutos e tente de novo.' } };

  const token = crypto.randomBytes(12).toString('hex');
  const txid = crypto.randomBytes(16).toString('hex');   // 32 caracteres [a-f0-9]: a Efí aceita 26 a 35
  const expiracaoS = cfg.PIX_EXPIRA_MIN * 60;
  let cob;
  try {
    cob = await efi.criarCobranca({ txid, centavos: total, expiracaoS,
      descricao: `${of.produto}: ${criancas.map((c) => c.nome.split(' ')[0]).join(', ')}` });
  } catch (e) {
    console.error(`[pix] falha ao criar cobrança: ${e.message}`);
    return { status: 502, corpo: { ok: false, error: 'Não conseguimos gerar o Pix agora. Tente de novo em instantes.' } };
  }
  const rastreio = {};
  for (const k of RASTREIO) if (corpo[k]) rastreio[k] = texto(corpo[k], 200);
  const p = {
    token, txid: cob.txid, chave, status: 'pendente',
    oferta: of.codigo, plano: of.plano,
    itens: [{ codigo: of.codigo, titulo: of.produto + (of.plano === 'basico' ? ' (Recadinho)' : ' (vídeo completo)'), preco: of.preco }]
      .concat(escolhidos.map((b) => ({ codigo: b.codigo, titulo: b.titulo, preco: b.preco }))),
    total,
    comprador: { nome, email, telefone: tel },
    criancas, extras, r, rastreio, ip,
    pix: { qr_code: cob.copiaECola, qr_imagem: cob.imagem, expira: Math.floor(Date.now() / 1000) + expiracaoS },
    videos: [],
    criado_em: agora(),
  };
  pedidos.set(token, p);
  porTxid.set(p.txid, token);
  salvar(p);
  console.log(`[pix] pedido ${token} ${brl(total)} ${of.codigo}${codigos.length ? ' + ' + codigos.join(',') : ''} (${qtd} criança${qtd > 1 ? 's' : ''})`);
  return { status: 200, corpo: { ok: true, token, total, pix: p.pix } };
}

/** Pergunta à Efí como está a cobrança (uma consulta por vez por pedido). */
function conferir(p) {
  if (consultas.has(p.token)) return consultas.get(p.token);
  const pr = (async () => {
    p.consultado = Date.now();
    const c = await efi.consultar(p.txid);
    if (c.pago && c.recebido >= p.total) confirmar(p, c);
    else if (c.pago) console.warn(`[pix] ${p.token}: CONCLUIDA mas recebido ${brl(c.recebido)} < ${brl(p.total)}; não liberado`);
    else if (/^REMOVIDA/.test(c.status) && p.status === 'pendente') { p.status = 'expirado'; salvar(p); }
  })().finally(() => consultas.delete(p.token));
  consultas.set(p.token, pr);
  return pr;
}

/** Pago de verdade (consulta autenticada): um vídeo na fila para cada criança. Roda uma vez só por pedido. */
function confirmar(p, c) {
  if (p.status === 'pago') return;
  p.status = 'pago';
  p.pago_em = agora();
  p.e2e = c.endToEndId;
  p.recebido = c.recebido;
  const n = p.criancas.length;
  p.videos = p.criancas.map((crianca, i) => {
    const v = validar({ crianca, plano: p.plano, r: i === 0 ? p.r : '', email: p.comprador.email,
      extras: i === 0 ? p.extras : [], referencia: `pedido ${p.token}` + (n > 1 ? ` (${i + 1}/${n})` : '') });
    if (!v.ok) { console.error(`[pix] ${p.token}: criança ${i + 1} inválida`, v.erros); return null; }
    return fila.criar(v.pedido).id;
  }).filter(Boolean);
  p.criancas = p.criancas.map((x) => ({ ...x, foto: x.foto ? '[apagada]' : '' }));   // a foto agora só existe no job (que apaga depois de gravar)
  salvar(p);
  console.log(`[pix] PAGO ${p.token} ${brl(p.total)} → ${p.videos.length} vídeo(s): ${p.videos.join(', ')}`);
}

function videosDe(p) {
  return p.videos.map((id) => fila.obter(id)).filter(Boolean).map((j) => ({
    id: j.id,
    nome: j.entrada.crianca.nome,
    genero: j.entrada.crianca.genero,
    status: j.status,
    progresso: Math.round((j.progresso || 0) * 100),
    posicao_na_fila: j.status === 'na_fila' ? fila.publico(j).posicao_na_fila : undefined,
    video_url: j.status === 'pronto' ? `${cfg.URL_PUBLICA}/videos/${j.id}.mp4` : undefined,
  }));
}

/** GET /api/status/:token — { ok, status: pendente | pago | expirado, videos?, caderno_url? }. */
async function status(token) {
  const p = obter(token);
  if (!p) return { status: 404, corpo: { ok: false, error: 'Pedido não encontrado.' } };
  if (p.status === 'pendente') {
    if (Date.now() - (p.consultado || 0) > 15000) await conferir(p).catch((e) => console.warn(`[pix] consulta ${p.token}: ${e.message}`));
    // venceu e a última consulta (feita depois do vencimento) não viu pagamento
    const fim = p.pix.expira * 1000;
    if (p.status === 'pendente' && Date.now() > fim + 60000 && (p.consultado || 0) > fim + 30000) { p.status = 'expirado'; salvar(p); }
  }
  const corpo = { ok: true, status: p.status === 'pago' ? 'pago' : p.status === 'pendente' ? 'pendente' : 'expirado', total: p.total };
  if (p.status === 'pago') {
    corpo.videos = videosDe(p);
    if (p.extras.includes('colorir') && p.videos[0]) corpo.caderno_url = `${cfg.URL_PUBLICA}/videos/${p.videos[0]}/caderno.pdf`;
  }
  return { status: 200, corpo };
}

/** Aviso da Efí (POST .../pix): { pix: [{ txid, endToEndId, valor, ... }] }. Só dispara a consulta. */
async function webhook(corpo) {
  const lista = Array.isArray(corpo && corpo.pix) ? corpo.pix : [];
  for (const item of lista) {
    const tk = porTxid.get(String(item && item.txid || ''));
    const p = tk && pedidos.get(tk);
    if (!p) { console.log(`[pix] webhook: txid desconhecido ${String(item && item.txid || '').slice(0, 40)}`); continue; }
    if (p.status === 'pago') continue;
    await (consultas.get(p.token) || Promise.resolve()).catch(() => {});   // consulta velha em andamento: espera e consulta de novo
    await conferir(p).catch((e) => console.error(`[pix] webhook ${p.token}: ${e.message}`));
  }
  return lista.length;
}

/** Visão completa para o suporte (x-api-key): sem foto nem QR Code. */
function detalhe(token) {
  const p = obter(token);
  if (!p) return null;
  const { pix, chave, criancas, ...resto } = p;
  return { ...resto, criancas: criancas.map(({ foto, ...c }) => ({ ...c, foto: foto ? '[sim]' : '' })), pix_expira: new Date(pix.expira * 1000).toISOString(),
    videos: videosDe(p) };
}

/* Varredura: pedido pendente que ninguém está olhando (fechou a página e pagou depois; webhook não chegou). */
function varrer() {
  const agoraMs = Date.now();
  for (const p of pedidos.values()) {
    if (p.status !== 'pendente') continue;
    const fim = p.pix.expira * 1000;
    if (agoraMs > fim + 10 * 60000) { p.status = 'expirado'; salvar(p); continue; }
    if (agoraMs - (p.consultado || 0) > 60000) conferir(p).catch((e) => console.warn(`[pix] varredura ${p.token}: ${e.message}`));
  }
}

function limpar() {
  const agoraMs = Date.now();
  for (const p of pedidos.values()) {
    const idade = agoraMs - Date.parse(p.criado_em);
    if (p.status === 'pendente' || (p.status !== 'pago' && idade < 2 * 864e5) || (p.status === 'pago' && idade < cfg.DIAS_GUARDAR * 864e5)) continue;
    fs.rm(path.join(PASTA, p.token + '.json'), { force: true }, () => {});
    pedidos.delete(p.token);
    porTxid.delete(p.txid);
  }
}

function urlWebhook() { return `${cfg.URL_PUBLICA}/api/efi/webhook/${cfg.EFI_WEBHOOK_SEGREDO}`; }
function webhookSegredoOk(s) {
  const k = cfg.EFI_WEBHOOK_SEGREDO;
  return !!k && typeof s === 'string' && s.length === k.length && crypto.timingSafeEqual(Buffer.from(s), Buffer.from(k));
}
async function registrarWebhook() {
  if (!efi.configurado() || !cfg.EFI_WEBHOOK_SEGREDO) throw new Error('Efí ou EFI_WEBHOOK_SEGREDO não configurados.');
  return efi.registrarWebhook(urlWebhook());
}

function iniciar() {
  for (const f of fs.readdirSync(PASTA).filter((x) => x.endsWith('.json'))) {
    try {
      const p = JSON.parse(fs.readFileSync(path.join(PASTA, f), 'utf8'));
      pedidos.set(p.token, p);
      porTxid.set(p.txid, p.token);
    } catch (e) { console.warn('[pix] pedido ilegível: ' + f); }
  }
  const pend = [...pedidos.values()].filter((p) => p.status === 'pendente').length;
  console.log(`[pix] pagamento: ${efi.modo()} · ${pedidos.size} pedidos carregados (${pend} aguardando Pix)`);
  setInterval(varrer, 30000).unref();
  setInterval(limpar, 6 * 3600 * 1000).unref();
  limpar();
  // Webhook: cadastra (ou confirma) a cada início. Só com endereço público https (ou no teste com o servidor falso).
  if (efi.configurado() && cfg.EFI_WEBHOOK_SEGREDO && (/^https:/.test(cfg.URL_PUBLICA) || cfg.EFI_URL)) {
    registrarWebhook()
      .then((w) => console.log(`[pix] webhook da Efí cadastrado (${String(w.webhookUrl || '').replace(cfg.EFI_WEBHOOK_SEGREDO, '***')})`))
      .catch((e) => console.warn(`[pix] não consegui cadastrar o webhook na Efí: ${e.message}. A confirmação segue pela consulta a cada 30-60 s.`));
  } else if (efi.configurado()) console.warn('[pix] sem webhook (precisa de URL_PUBLICA https e EFI_WEBHOOK_SEGREDO): a confirmação vai pela consulta periódica.');
}

function resumo() {
  const s = { pendente: 0, pago: 0, expirado: 0 };
  for (const p of pedidos.values()) s[p.status] = (s[p.status] || 0) + 1;
  return s;
}

module.exports = { iniciar, ofertaPublica, criarPedido, status, webhook, webhookSegredoOk, registrarWebhook, detalhe, resumo };
