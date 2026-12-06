/* Fila de gravação: um JSON por pedido em dados/jobs (sobrevive a reinício), N gravações ao mesmo tempo. */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const cfg = require('./config');
const { renderizar, arquivoFinal, arquivoCapa } = require('./render');
const email = require('./email');

const PASTA_JOBS = path.join(cfg.PASTA_DADOS, 'jobs');
fs.mkdirSync(PASTA_JOBS, { recursive: true });

const jobs = new Map();
let rodando = 0;

function agora() { return new Date().toISOString(); }
function salvar(job) {
  job.atualizado_em = agora();
  const arq = path.join(PASTA_JOBS, job.id + '.json');
  fs.writeFileSync(arq + '.tmp', JSON.stringify(job));
  fs.renameSync(arq + '.tmp', arq);
}

/** O que a API mostra (nunca a foto nem dados internos). */
function publico(job) {
  if (!job) return null;
  const pronto = job.status === 'pronto';
  return {
    id: job.id,
    status: job.status,            // na_fila | gerando | pronto | erro
    progresso: job.progresso,
    referencia: job.entrada.referencia || undefined,
    crianca: { nome: job.entrada.crianca.nome, genero: job.entrada.crianca.genero },
    plano: job.entrada.plano,
    extras: job.entrada.extras && job.entrada.extras.length ? job.entrada.extras : undefined,
    posicao_na_fila: job.status === 'na_fila' ? posicao(job.id) : undefined,
    video_url: pronto ? `${cfg.URL_PUBLICA}/videos/${job.id}.mp4` : undefined,
    duracao_s: job.duracao_s || undefined,
    tamanho_bytes: job.tamanho || undefined,
    erro: job.erro || undefined,
    // e-mail mascarado: a resposta pode parar em log
    email: job.email ? { status: job.email.status, para: mascarar(job.email.para), enviado_em: job.email.enviado_em, caderno: job.email.caderno, erro: job.email.erro }
      : job.entrada.email ? { status: pronto ? 'enviando' : 'aguardando_video', para: mascarar(job.entrada.email) } : undefined,
    criado_em: job.criado_em,
    atualizado_em: job.atualizado_em,
  };
}

function naFila() { return [...jobs.values()].filter((j) => j.status === 'na_fila').sort((a, b) => a.criado_em.localeCompare(b.criado_em)); }
function posicao(id) { return naFila().findIndex((j) => j.id === id) + 1; }

function criar(entrada) {
  const job = { id: crypto.randomBytes(12).toString('hex'), status: 'na_fila', progresso: 0, tentativas: 0, entrada, criado_em: agora() };
  jobs.set(job.id, job);
  salvar(job);
  setImmediate(processar);
  return job;
}

function obter(id) { return /^[a-f0-9]{24}$/.test(id) ? jobs.get(id) : null; }

async function avisar(job) {
  const url = job.entrada.callback_url;
  if (!url) return;
  const corpo = JSON.stringify(publico(job));
  const cab = { 'Content-Type': 'application/json' };
  if (cfg.API_KEY) cab['x-assinatura'] = crypto.createHmac('sha256', cfg.API_KEY).update(corpo).digest('hex');
  for (let i = 0; i < 3; i++) {
    try {
      const r = await fetch(url, { method: 'POST', headers: cab, body: corpo, signal: AbortSignal.timeout(10000) });
      if (r.ok) return;
    } catch (e) { /* tenta de novo */ }
    await new Promise((ok) => setTimeout(ok, 3000 * (i + 1)));
  }
  console.warn(`[fila] callback falhou para ${job.id}`);
}

async function executar(job) {
  rodando++;
  job.status = 'gerando'; job.progresso = 0; job.tentativas++; job.erro = undefined;
  salvar(job);
  const t0 = Date.now();
  let ultimoSalvo = 0;
  console.log(`[fila] gravando ${job.id} (${job.entrada.crianca.nome}, ${job.entrada.plano}) tentativa ${job.tentativas}`);
  try {
    const r = await renderizar(job, (x) => {
      job.progresso = x;
      if (Date.now() - ultimoSalvo > 3000) { ultimoSalvo = Date.now(); salvar(job); }
    });
    job.status = 'pronto'; job.progresso = 1; job.tamanho = r.tamanho; job.duracao_s = r.duracao;
    job.entrada.crianca.foto = job.entrada.crianca.foto ? '[apagada]' : '';   // LGPD: a foto só serve para gravar
    console.log(`[fila] pronto ${job.id} em ${Math.round((Date.now() - t0) / 1000)} s, ${(r.tamanho / 1048576).toFixed(1)} MB`);
  } catch (e) {
    console.error(`[fila] erro ${job.id}: ${e.message}`);
    job.erro = e.message.slice(0, 600);
    job.status = job.tentativas < cfg.TENTATIVAS ? 'na_fila' : 'erro';
    if (job.status === 'erro') job.entrada.crianca.foto = job.entrada.crianca.foto ? '[apagada]' : '';
  } finally {
    salvar(job);
    rodando--;
  }
  setImmediate(processar);
  if (job.status !== 'na_fila') notificar(job).catch((e) => console.error('[fila] aviso falhou: ' + e.message));
}

/** Vídeo pronto: e-mail para quem comprou (se veio o e-mail), depois o callback (que já leva o status do e-mail). */
async function notificar(job) {
  if (job.status === 'pronto' && job.entrada.email) {
    job.email = await email.enviar(job, job.entrada.email);
    salvar(job);
    console.log(`[email] ${job.id}: ${job.email.status}${job.email.erro ? ' (' + job.email.erro + ')' : ''}`);
  }
  await avisar(job);
}

/** Reenvia o e-mail de um vídeo pronto (opcionalmente para outro endereço). */
async function reenviarEmail(job, para) {
  if (para) job.entrada.email = para;
  job.email = await email.enviar(job, job.entrada.email);
  salvar(job);
  return job.email;
}

function mascarar(e) {
  const [u, d] = String(e).split('@');
  return d ? u.slice(0, 2) + '***@' + d : '';
}

function processar() {
  while (rodando < cfg.CONCORRENCIA) {
    const prox = naFila()[0];
    if (!prox) return;
    executar(prox);
  }
}

/** Ao subir: carrega os pedidos salvos; o que estava gravando quando o processo caiu volta para a fila. */
function iniciar() {
  for (const f of fs.readdirSync(PASTA_JOBS).filter((x) => x.endsWith('.json'))) {
    try {
      const job = JSON.parse(fs.readFileSync(path.join(PASTA_JOBS, f), 'utf8'));
      if (job.status === 'gerando') { job.status = 'na_fila'; job.progresso = 0; }
      jobs.set(job.id, job);
    } catch (e) { console.warn('[fila] job ilegível: ' + f); }
  }
  console.log(`[fila] ${jobs.size} pedidos carregados, ${naFila().length} na fila`);
  processar();
  setInterval(limpar, 6 * 3600 * 1000).unref();
  limpar();
}

/** Apaga pedidos e vídeos mais velhos que DIAS_GUARDAR. */
function limpar() {
  const limite = Date.now() - cfg.DIAS_GUARDAR * 864e5;
  for (const job of jobs.values()) {
    if (job.status === 'gerando' || job.status === 'na_fila' || Date.parse(job.criado_em) > limite) continue;
    fs.rm(arquivoFinal(job.id), { force: true }, () => {});
    fs.rm(arquivoCapa(job.id), { force: true }, () => {});
    fs.rm(path.join(cfg.PASTA_DADOS, 'emails', job.id + '.html'), { force: true }, () => {});
    fs.rm(path.join(PASTA_JOBS, job.id + '.json'), { force: true }, () => {});
    jobs.delete(job.id);
  }
}

function resumo() {
  const s = { na_fila: 0, gerando: 0, pronto: 0, erro: 0 };
  for (const j of jobs.values()) s[j.status] = (s[j.status] || 0) + 1;
  return s;
}

module.exports = { iniciar, criar, obter, publico, resumo, reenviarEmail };
