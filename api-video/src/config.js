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
  TEMPO_MAX_MS: Number(process.env.TEMPO_MAX_MS) || 20 * 60 * 1000,   // servidor sem GPU: vídeo completo ~7 min em 2 vCPU
  DIAS_GUARDAR: Number(process.env.DIAS_GUARDAR) || 30,
  CHROME_PATH: acharChrome(),
  FFMPEG: process.env.FFMPEG || 'ffmpeg',

  // E-mail pelo Amazon SES. Sem EMAIL_REMETENTE o envio fica desligado e a API só salva a prévia em dados/emails/.
  // As credenciais vêm do jeito padrão da AWS: AWS_ACCESS_KEY_ID + AWS_SECRET_ACCESS_KEY, ~/.aws ou o papel da máquina.
  EMAIL_REMETENTE: process.env.EMAIL_REMETENTE || '',          // ex.: Papai Noel <recado@tukanos.tech>
  EMAIL_RESPONDER_PARA: process.env.EMAIL_RESPONDER_PARA || '', // ex.: suporte@tukanos.tech
  AWS_REGION: process.env.AWS_REGION || 'us-east-1',           // a mesma região em que o domínio foi verificado no SES
  SES_CONFIG_SET: process.env.SES_CONFIG_SET || '',             // opcional: configuration set (rejeições, reclamações)
  // SMTP do SES (preferido quando preenchido): usuário e senha SMTP criados no console do SES.
  SMTP_USUARIO: process.env.SMTP_USUARIO || '',
  SMTP_SENHA: process.env.SMTP_SENHA || '',
  SMTP_HOST: process.env.SMTP_HOST || `email-smtp.${process.env.AWS_REGION || 'us-east-1'}.amazonaws.com`,
  SMTP_PORTA: Number(process.env.SMTP_PORTA) || 587,

  // Caderno de colorir (adicional NSGA3B / "colorir"): vai anexado ao e-mail de quem comprou.
  CADERNO_PDF: path.resolve(process.env.CADERNO_PDF || path.join(__dirname, '..', '..', 'caderno-colorir.pdf')),

  // Pagamento Pix pela Efí (API Pix com certificado). Sem as 4 primeiras o checkout responde "pagamento indisponível".
  EFI_CLIENT_ID: process.env.EFI_CLIENT_ID || '',
  EFI_CLIENT_SECRET: process.env.EFI_CLIENT_SECRET || '',
  EFI_CERTIFICADO: process.env.EFI_CERTIFICADO || '',          // caminho do .p12 (ou .pem com chave) baixado no painel da Efí
  EFI_CERT_SENHA: process.env.EFI_CERT_SENHA || '',            // o .p12 da Efí normalmente vem sem senha
  EFI_CHAVE_PIX: process.env.EFI_CHAVE_PIX || '',              // chave Pix da conta Efí que recebe
  EFI_AMBIENTE: process.env.EFI_AMBIENTE === 'homologacao' ? 'homologacao' : 'producao',
  EFI_URL: (process.env.EFI_URL || '').replace(/\/+$/, ''),    // só para teste (servidor falso); vazio = endereço oficial
  // Parte secreta da URL do webhook (a Efí chama https://<URL_PUBLICA>/api/efi/webhook/<segredo>/pix).
  EFI_WEBHOOK_SEGREDO: process.env.EFI_WEBHOOK_SEGREDO || '',
  PIX_EXPIRA_MIN: Number(process.env.PIX_EXPIRA_MIN) || 30,
  // Assina o "ft" das ofertas (o quiz devolve no pedido). Vazio = deriva da API_KEY.
  PAGAMENTO_SEGREDO: process.env.PAGAMENTO_SEGREDO || '',
  CATALOGO: path.resolve(process.env.CATALOGO || path.join(__dirname, '..', 'catalogo.json')),
};
