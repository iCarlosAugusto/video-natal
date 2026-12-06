/* Gravador: abre a página interna num Chrome sem tela, deixa o player2.js montar o vídeo quadro a quadro
 * (WebCodecs + Mediabunny), recebe vídeo (sem som) e áudio (WAV) e junta os dois com o ffmpeg. */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');
const puppeteer = require('puppeteer-core');
const cfg = require('./config');

const PASTA_TMP = path.join(cfg.PASTA_DADOS, 'tmp');
const PASTA_VIDEOS = path.join(cfg.PASTA_DADOS, 'videos');
fs.mkdirSync(PASTA_TMP, { recursive: true });
fs.mkdirSync(PASTA_VIDEOS, { recursive: true });

// Entregas esperadas da página interna: id do job → token de uso único.
const entregas = new Map();

let navegador = null;
async function abrirNavegador() {
  if (navegador && navegador.connected) return navegador;
  if (!cfg.CHROME_PATH) throw new Error('Chrome não encontrado. Defina CHROME_PATH.');
  navegador = await puppeteer.launch({
    executablePath: cfg.CHROME_PATH,
    headless: true,
    // a gravação inteira é UMA chamada ao navegador; sem placa de vídeo (servidor) leva minutos, mais que os 180 s padrão
    protocolTimeout: cfg.TEMPO_MAX_MS + 60000,
    args: [
      '--autoplay-policy=no-user-gesture-required',
      '--disable-dev-shm-usage',
      '--mute-audio',
      ...(process.platform === 'linux' ? ['--no-sandbox'] : []),
    ],
  });
  navegador.on('disconnected', () => { navegador = null; });
  return navegador;
}

function arquivoTmp(id, tipo) { return path.join(PASTA_TMP, `${id}-${tipo}.${tipo === 'video' ? 'mp4' : 'wav'}`); }
function arquivoFinal(id) { return path.join(PASTA_VIDEOS, `${id}.mp4`); }
function arquivoCapa(id) { return path.join(PASTA_VIDEOS, `${id}.jpg`); }

/** Recebe o vídeo/áudio que a página interna envia (chamado pelo servidor). */
function receberEntrega(id, tipo, token, req, res) {
  const esperado = entregas.get(id);
  if (!esperado || !token || esperado.length !== token.length || !crypto.timingSafeEqual(Buffer.from(esperado), Buffer.from(token))) {
    res.writeHead(403).end();
    req.resume();
    return;
  }
  const destino = fs.createWriteStream(arquivoTmp(id, tipo));
  req.pipe(destino);
  destino.on('finish', () => res.writeHead(204).end());
  destino.on('error', () => res.writeHead(500).end());
}

function ffmpeg(args) {
  return new Promise((ok, falha) => {
    const p = spawn(cfg.FFMPEG, args, { windowsHide: true });
    let erro = '';
    p.stderr.on('data', (d) => { erro += d; });
    p.on('error', (e) => falha(new Error('ffmpeg não encontrado: ' + e.message)));
    p.on('close', (c) => (c === 0 ? ok() : falha(new Error('ffmpeg saiu com ' + c + ': ' + erro.slice(-500)))));
  });
}

function comPrazo(promessa, ms, msg) {
  let t;
  return Promise.race([promessa, new Promise((_, falha) => { t = setTimeout(() => falha(new Error(msg)), ms); })]).finally(() => clearTimeout(t));
}

/**
 * Grava o vídeo de um job. Devolve { arquivo, tamanho, duracao }.
 * aoProgresso(0..1) é chamado durante a gravação.
 */
async function renderizar(job, aoProgresso) {
  const { id, entrada } = job;
  const token = crypto.randomBytes(16).toString('hex');
  entregas.set(id, token);
  const nav = await abrirNavegador();
  const pagina = await nav.newPage();
  const log = [];
  pagina.on('console', (m) => { if (log.length < 50) log.push(m.text()); });
  pagina.on('pageerror', (e) => log.push('ERRO: ' + e.message));
  try {
    await pagina.exposeFunction('__progresso', (x) => { try { aoProgresso(x); } catch (e) { /* ignora */ } });
    const q = new URLSearchParams({ gravar: '1', job: id, t: token });
    if (entrada.r) q.set('r', entrada.r);   // o player usa o r= para os poucos roteiros especiais
    await pagina.goto(`http://127.0.0.1:${cfg.PORTA}/render.html?${q}`, { waitUntil: 'load', timeout: 60000 });
    await pagina.waitForFunction('window.__pronto === true && !!window.RecadoNoel2', { timeout: 60000 });

    const info = await comPrazo(
      pagina.evaluate((e) => window.renderizar(e), { crianca: entrada.crianca, curto: entrada.curto }),
      cfg.TEMPO_MAX_MS,
      'Tempo esgotado gravando o vídeo',
    );

    const v = arquivoTmp(id, 'video'), a = arquivoTmp(id, 'audio'), final = arquivoFinal(id);
    if (!fs.existsSync(v) || !fs.existsSync(a)) throw new Error('A página não entregou vídeo e áudio');
    await ffmpeg(['-y', '-loglevel', 'error', '-i', v, '-i', a, '-map', '0:v:0', '-map', '1:a:0',
      '-c:v', 'copy', '-c:a', 'aac', '-b:a', '128k', '-shortest', '-movflags', '+faststart', final]);
    // capa para o e-mail: o Papai Noel segurando a cartinha (~1,5 s). Sem capa o e-mail sai só com o botão.
    await ffmpeg(['-y', '-loglevel', 'error', '-ss', '1.5', '-i', final, '-frames:v', '1', '-vf', 'scale=480:-2', '-q:v', '4', arquivoCapa(id)])
      .catch((e) => console.warn('[render] capa não gerada: ' + e.message));
    return { arquivo: final, tamanho: fs.statSync(final).size, duracao: info && info.duracao };
  } catch (e) {
    const msg = e && e.message ? e.message : String(e);
    const extra = log.filter((l) => /erro|error|fail|falh/i.test(l)).slice(-5).join(' | ');
    throw new Error(extra ? `${msg} [${extra}]` : msg);
  } finally {
    entregas.delete(id);
    await pagina.close().catch(() => {});
    for (const t of ['video', 'audio']) fs.rm(arquivoTmp(id, t), { force: true }, () => {});
  }
}

async function fecharNavegador() { if (navegador) await navegador.close().catch(() => {}); }

module.exports = { renderizar, receberEntrega, arquivoFinal, arquivoCapa, fecharNavegador, PASTA_VIDEOS };
