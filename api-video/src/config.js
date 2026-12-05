/* Configuração por variáveis de ambiente (todas opcionais para rodar local). */
const fs = require('fs');
const path = require('path');

const PORTA = Number(process.env.PORTA) || 8787;

function acharChrome() {
  if (process.env.CHROME_PATH) return process.env.CHROME_PATH;
  const candidatos = [
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    '/usr/bin/google-chrome-stable',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  ];
  return candidatos.find((c) => fs.existsSync(c)) || '';
}

module.exports = {
  PORTA,
  HOST: process.env.HOST || '0.0.0.0',
  // Endereço com que os links de vídeo saem nas respostas (atrás do Apache/Nginx: o domínio público).
  URL_PUBLICA: (process.env.URL_PUBLICA || `http://localhost:${PORTA}`).replace(/\/+$/, ''),
  // Chave exigida no cabeçalho x-api-key. Vazia = sem autenticação (só para teste local).
  API_KEY: process.env.API_KEY || '',
  // De onde vêm o player2.js, o dados.json, as cenas e as vozes (o "modelo base" do Papai Noel).
  ORIGEM_RECADO: (process.env.ORIGEM_RECADO || 'https://recado.mundocentral.online').replace(/\/+$/, ''),
  MEDIABUNNY: process.env.MEDIABUNNY || '/vendor/mediabunny-1.66.5.min.js',
  PASTA_DADOS: path.resolve(process.env.PASTA_DADOS || path.join(__dirname, '..', 'dados')),
  CONCORRENCIA: Math.max(1, Number(process.env.CONCORRENCIA) || 1),
  TENTATIVAS: Math.max(1, Number(process.env.TENTATIVAS) || 2),
  TEMPO_MAX_MS: Number(process.env.TEMPO_MAX_MS) || 10 * 60 * 1000,
  DIAS_GUARDAR: Number(process.env.DIAS_GUARDAR) || 30,
  CHROME_PATH: acharChrome(),
  FFMPEG: process.env.FFMPEG || 'ffmpeg',
};
