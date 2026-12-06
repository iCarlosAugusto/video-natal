/* Teste de ponta a ponta: pede um vídeo e acompanha até ficar pronto.
 *   node scripts/teste.js                 (vídeo completo, "Davi")
 *   node scripts/teste.js basico Alice f  (recadinho, "Alice", menina)
 * Usa API (padrão http://localhost:8787) e API_KEY do ambiente. */
const API = (process.env.API || 'http://localhost:8787').replace(/\/+$/, '');
const [plano = 'completo', nome = 'Davi', genero = 'm'] = process.argv.slice(2);
const cab = { 'Content-Type': 'application/json', ...(process.env.API_KEY ? { 'x-api-key': process.env.API_KEY } : {}) };

(async () => {
  const pedido = {
    plano,
    referencia: 'teste-local',
    extras: (process.env.EXTRAS_TESTE || 'NSGA3B').split(',').filter(Boolean),   // NSGA3B = caderno de colorir
    // Com o SES ligado, só manda para EMAIL_TESTE: endereço inventado volta como rejeição e piora a reputação da conta.
    email: process.env.EMAIL_TESTE || (process.env.EMAIL_REMETENTE ? undefined : 'cliente.teste@example.com'),
    crianca: {
      nome, genero, idade: 6,
      conquistas: ['ler', 'casa'],
      presente: 'bicicleta', brinquedo: null, cor: null,
      remetente: 'mamae', combinados: ['especial'],
    },
  };
  const r = await fetch(API + '/api/videos', { method: 'POST', headers: cab, body: JSON.stringify(pedido) });
  const j = await r.json();
  console.log(r.status, j);
  if (!j.ok) process.exit(1);
  const t0 = Date.now();
  for (;;) {
    await new Promise((ok) => setTimeout(ok, 3000));
    const s = await (await fetch(API + '/api/videos/' + j.id, { headers: cab })).json();
    process.stdout.write(`\r${s.status} ${Math.round((s.progresso || 0) * 100)}%  ${Math.round((Date.now() - t0) / 1000)} s   `);
    if (s.status === 'pronto') { console.log('\nPronto:', s.video_url, s.duracao_s + ' s', (s.tamanho_bytes / 1048576).toFixed(1) + ' MB'); return; }
    if (s.status === 'erro') { console.log('\nErro:', s.erro); process.exit(1); }
  }
})();
