/* Testa a Efí de verdade com uma cobrança avulsa (padrão R$ 0,01), sem pedido e sem vídeo.
 * No servidor:  sudo -u recado bash -c 'cd /opt/api-video && node --env-file=.env scripts/pix-teste.js [centavos]'
 * Mostra o copia e cola, espera até 10 min e diz quando a Efí confirmou. Se o webhook estiver certo, o log da API
 * mostra "[pix] webhook: txid desconhecido ..." para esta cobrança (normal: ela não é de nenhum pedido).
 */
const crypto = require('crypto');
const efi = require('../src/efi');

(async () => {
  if (!efi.configurado()) { console.error('Efí não configurada (EFI_CLIENT_ID, EFI_CLIENT_SECRET, EFI_CHAVE_PIX, EFI_CERTIFICADO).'); process.exit(1); }
  const centavos = Math.max(1, Number(process.argv[2]) || 1);
  console.log(`Efí: ${efi.modo()}`);
  try { const w = await efi.consultarWebhook(); console.log(`Webhook cadastrado: ${w.webhookUrl ? 'sim' : 'não'}`); }
  catch (e) { console.log(`Webhook: ${e.message}`); }
  const txid = crypto.randomBytes(16).toString('hex');
  const cob = await efi.criarCobranca({ txid, centavos, expiracaoS: 600, descricao: 'Teste da integração Pix' });
  console.log(`\nCobrança ${txid} de R$ ${(centavos / 100).toFixed(2).replace('.', ',')} criada (${cob.status}). Pague com este Pix Copia e Cola:\n\n${cob.copiaECola}\n`);
  const t0 = Date.now();
  while (Date.now() - t0 < 600000) {
    await new Promise((ok) => setTimeout(ok, 5000));
    const c = await efi.consultar(txid);
    if (c.pago) { console.log(`PAGO em ${Math.round((Date.now() - t0) / 1000)} s · recebido R$ ${(c.recebido / 100).toFixed(2)} · ${c.endToEndId}`); return; }
    if (c.status !== 'ATIVA') { console.log(`Cobrança ${c.status}`); return; }
  }
  console.log('Não foi paga em 10 min.');
})().catch((e) => { console.error(e.message); process.exit(1); });
