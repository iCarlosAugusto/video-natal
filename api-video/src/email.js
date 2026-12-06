/* E-mail "o vídeo chegou", pelo Amazon SES (API v2). Manda o LINK do vídeo, não o arquivo:
 * um MP4 de 35 MB estoura caixas de entrada e cai no spam. */
const fs = require('fs');
const path = require('path');
const cfg = require('./config');

const PASTA_PREVIAS = path.join(cfg.PASTA_DADOS, 'emails');
let cliente = null;

function ses() {
  if (!cliente) {
    const { SESv2Client } = require('@aws-sdk/client-sesv2');
    cliente = new SESv2Client({ region: cfg.AWS_REGION });
  }
  return cliente;
}

function esc(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function montar(job) {
  const c = job.entrada.crianca;
  const nome = c.nome.split(' ')[0];
  const art = c.genero === 'f' ? 'a' : 'o';
  const base = `${cfg.URL_PUBLICA}/videos/${job.id}`;
  const assistir = base + '.mp4', baixar = base + '.mp4?baixar=1', capa = base + '.jpg';
  const ate = new Date(Date.parse(job.criado_em) + cfg.DIAS_GUARDAR * 864e5)
    .toLocaleDateString('pt-BR', { day: 'numeric', month: 'long', timeZone: 'America/Sao_Paulo' });
  const caderno = temCaderno(job);
  const pdf = base + '/caderno.pdf';
  const assunto = `🎅 O vídeo do Papai Noel para ${art} ${nome} chegou!` + (caderno ? ' + caderno de colorir 🖍️' : '');

  const html = `<!doctype html>
<html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light"><title>${esc(assunto)}</title></head>
<body style="margin:0;padding:0;background:#f6f1e7;font-family:Arial,Helvetica,sans-serif;color:#16202e">
<div style="display:none;max-height:0;overflow:hidden">O recado d${art} ${esc(nome)} está pronto. Toque para assistir.</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f6f1e7"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#ffffff;border-radius:18px;overflow:hidden">
  <tr><td style="background:#b3202f;padding:20px 24px;text-align:center;color:#ffe9a8;font-size:15px;font-weight:bold;letter-spacing:.5px">✨ UM RECADO DO POLO NORTE ✨</td></tr>
  <tr><td style="padding:28px 24px 8px;text-align:center">
    <h1 style="margin:0 0 10px;font-size:26px;line-height:1.25;color:#16202e">O vídeo d${art} ${esc(nome)} está pronto! 🎄</h1>
    <p style="margin:0;font-size:16px;line-height:1.5;color:#4a4f57">O Papai Noel gravou um recado só para ${art} ${esc(nome)}. Chame ${c.genero === 'f' ? 'ela' : 'ele'} para perto e aumente o som 🔊</p>
  </td></tr>
  <tr><td style="padding:20px 24px 4px;text-align:center">
    <a href="${assistir}" style="text-decoration:none"><img src="${capa}" width="240" alt="Assistir ao vídeo do Papai Noel" style="display:block;margin:0 auto;width:240px;max-width:100%;border-radius:14px;border:0"></a>
  </td></tr>
  <tr><td style="padding:18px 24px 6px;text-align:center">
    <a href="${assistir}" style="display:inline-block;background:#1e7d46;color:#ffffff;font-size:18px;font-weight:bold;text-decoration:none;padding:15px 30px;border-radius:999px">▶ Assistir ao vídeo</a>
  </td></tr>
  <tr><td style="padding:6px 24px 24px;text-align:center">
    <a href="${baixar}" style="color:#b3202f;font-size:15px;font-weight:bold">⬇ Baixar o vídeo para guardar</a>
  </td></tr>
${caderno ? `  <tr><td style="padding:0 24px 24px">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#eef7f0;border-radius:14px"><tr><td style="padding:18px 18px 20px;text-align:center">
      <p style="margin:0 0 6px;font-size:28px;line-height:1">🖍️</p>
      <h2 style="margin:0 0 6px;font-size:19px;color:#16202e">Caderno de Colorir de Natal</h2>
      <p style="margin:0 0 14px;font-size:14px;line-height:1.5;color:#4a4f57">12 desenhos para imprimir em A4 e colorir. O PDF está <b>anexado a este e-mail</b>.</p>
      <a href="${pdf}" style="display:inline-block;background:#b3202f;color:#ffffff;font-size:15px;font-weight:bold;text-decoration:none;padding:11px 22px;border-radius:999px">⬇ Baixar o caderno (PDF)</a>
    </td></tr></table>
  </td></tr>
` : ''}  <tr><td style="padding:0 24px 24px">
    <p style="margin:0;padding:14px 16px;background:#fff7e0;border-radius:12px;font-size:14px;line-height:1.5;color:#5c4a1e">
      O${caderno ? 's links ficam disponíveis' : ' link fica disponível'} até <b>${esc(ate)}</b>. Baixe o vídeo para guardar de lembrança e mandar para a família no WhatsApp.</p>
  </td></tr>
  <tr><td style="padding:16px 24px 22px;border-top:1px solid #efe9dd;text-align:center;font-size:12px;line-height:1.5;color:#8a8478">
    Você recebeu este e-mail porque pediu o recado do Papai Noel para ${art} ${esc(nome)}.${cfg.EMAIL_RESPONDER_PARA ? `<br>Dúvidas? É só responder este e-mail.` : ''}
  </td></tr>
</table></td></tr></table></body></html>`;

  const texto = `O vídeo d${art} ${nome} está pronto! 🎄

O Papai Noel gravou um recado só para ${art} ${nome}.

Assistir: ${assistir}
Baixar para guardar: ${baixar}
${caderno ? `
Caderno de Colorir de Natal (PDF anexado): ${pdf}
` : ''}
O${caderno ? 's links ficam disponíveis' : ' link fica disponível'} até ${ate}.`;

  const anexos = caderno ? [{ filename: 'caderno-de-colorir-natal.pdf', path: cfg.CADERNO_PDF, contentType: 'application/pdf' }] : [];
  return { assunto, html, texto, anexos };
}

/** Comprou o caderno de colorir e o PDF existe neste servidor. */
function temCaderno(job) {
  return (job.entrada.extras || []).includes('colorir') && fs.existsSync(cfg.CADERNO_PDF);
}

/** Status salvo no pedido: enviado | nao_configurado | falhou (+ caderno: true quando o PDF foi junto). */
async function enviar(job, para) {
  const r = await enviarEmail(job, para);
  if ((job.entrada.extras || []).includes('colorir')) {
    if (temCaderno(job)) r.caderno = true;
    else { r.caderno = false; console.warn('[email] comprou o caderno, mas o PDF não existe em ' + cfg.CADERNO_PDF); }
  }
  return r;
}

async function enviarEmail(job, para) {
  const m = montar(job);
  if (!cfg.EMAIL_REMETENTE) {
    fs.mkdirSync(PASTA_PREVIAS, { recursive: true });
    const arq = path.join(PASTA_PREVIAS, `${job.id}.html`);
    fs.writeFileSync(arq, m.html);
    return { status: 'nao_configurado', para, previa: arq };
  }
  if (cfg.SMTP_USUARIO) return enviarSmtp(m, para);
  const { SendEmailCommand } = require('@aws-sdk/client-sesv2');
  const MailComposer = require('nodemailer/lib/mail-composer');
  const bruto = await new MailComposer({
    from: cfg.EMAIL_REMETENTE, to: para, replyTo: cfg.EMAIL_RESPONDER_PARA || undefined,
    subject: m.assunto, html: m.html, text: m.texto, attachments: m.anexos,
  }).compile().build();
  const cmd = new SendEmailCommand({
    FromEmailAddress: cfg.EMAIL_REMETENTE,
    Destination: { ToAddresses: [para] },
    Content: { Raw: { Data: bruto } },
    ConfigurationSetName: cfg.SES_CONFIG_SET || undefined,
    EmailTags: [{ Name: 'tipo', Value: 'video_pronto' }],
  });
  let ultimo;
  for (let i = 0; i < 3; i++) {
    try {
      const r = await ses().send(cmd);
      return { status: 'enviado', para, message_id: r.MessageId, enviado_em: new Date().toISOString() };
    } catch (e) {
      ultimo = e;
      const st = e.$metadata && e.$metadata.httpStatusCode;
      const temporario = e.name === 'TooManyRequestsException' || e.name === 'ThrottlingException' || (st && st >= 500);
      if (!temporario) break;   // remetente não verificado, sandbox, credencial errada: tentar de novo não adianta
      await new Promise((ok) => setTimeout(ok, 2000 * (i + 1)));
    }
  }
  return { status: 'falhou', para, erro: `${ultimo.name || 'Erro'}: ${String(ultimo.message || ultimo).slice(0, 300)}` };
}

/* SMTP do SES: email-smtp.{região}.amazonaws.com:587 com STARTTLS, usuário e senha SMTP do console. */
let transporte = null;
function smtp() {
  if (!transporte) {
    const nodemailer = require('nodemailer');
    transporte = nodemailer.createTransport({
      host: cfg.SMTP_HOST, port: cfg.SMTP_PORTA, secure: cfg.SMTP_PORTA === 465, requireTLS: cfg.SMTP_PORTA !== 465,
      auth: { user: cfg.SMTP_USUARIO, pass: cfg.SMTP_SENHA },
      pool: true, maxConnections: 2, connectionTimeout: 15000, socketTimeout: 30000,
    });
  }
  return transporte;
}

async function enviarSmtp(m, para) {
  const cab = { 'X-SES-MESSAGE-TAGS': 'tipo=video_pronto' };
  if (cfg.SES_CONFIG_SET) cab['X-SES-CONFIGURATION-SET'] = cfg.SES_CONFIG_SET;
  let ultimo;
  for (let i = 0; i < 3; i++) {
    try {
      const r = await smtp().sendMail({
        from: cfg.EMAIL_REMETENTE, to: para, replyTo: cfg.EMAIL_RESPONDER_PARA || undefined,
        subject: m.assunto, html: m.html, text: m.texto, headers: cab, attachments: m.anexos,
      });
      // o SES responde "250 Ok <id>"; o id é o MessageId do SES
      const id = (/Ok\s+(\S+)/.exec(r.response || '') || [])[1] || r.messageId;
      return { status: 'enviado', para, message_id: id, enviado_em: new Date().toISOString() };
    } catch (e) {
      ultimo = e;
      // 4xx (ex.: 454 limite de envio) e rede caída passam; 5xx e senha errada (EAUTH) não adianta repetir
      const temporario = (e.responseCode >= 400 && e.responseCode < 500) || ['ECONNECTION', 'ETIMEDOUT', 'ESOCKET'].includes(e.code);
      if (!temporario) break;
      await new Promise((ok) => setTimeout(ok, 2000 * (i + 1)));
    }
  }
  return { status: 'falhou', para, erro: `${ultimo.code || 'Erro'}: ${String(ultimo.response || ultimo.message).slice(0, 300)}` };
}

function modo() {
  if (!cfg.EMAIL_REMETENTE) return 'desligado';
  return cfg.SMTP_USUARIO ? `ses-smtp:${cfg.SMTP_HOST}` : `ses-api:${cfg.AWS_REGION}`;
}

module.exports = { enviar, montar, modo, temCaderno };
