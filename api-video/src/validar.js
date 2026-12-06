/* Valida e normaliza o pedido de vídeo. Mesmo formato que o quiz monta em dadosCrianca() (index.html). */

const SLUG = /^[a-z0-9_-]{1,40}$/;
// Adicionais do checkout: o quiz guarda o código da oferta (C.extras); aceita o código ou o nome (dados.json → "extras").
const EXTRAS = { NSGA3B: 'colorir', WAJJ76: 'carta', UV89JA: 'whatsapp', R6N4WD: 'historia', SKCUZ9: 'crianca2', S9FA32: 'crianca3' };
const NOMES_EXTRAS = new Set(Object.values(EXTRAS));
function normalizarExtras(v) {
  if (!Array.isArray(v)) return [];
  return [...new Set(v.map((x) => String(x).trim()).map((x) => EXTRAS[x.toUpperCase()] || x.toLowerCase()).filter((x) => NOMES_EXTRAS.has(x)))];
}
const NOME = /^[\p{L}\p{M}][\p{L}\p{M}\s'’.-]*$/u;
const FOTO_MAX = 6 * 1024 * 1024;   // ~6 MB em base64

function texto(v, max) {
  if (v == null) return '';
  return String(v).replace(/\s+/g, ' ').trim().slice(0, max);
}
function listaDeSlugs(v, max) {
  if (!Array.isArray(v)) return [];
  return [...new Set(v.map(String).filter((x) => SLUG.test(x)))].slice(0, max);
}

function validar(corpo) {
  const erros = {};
  if (!corpo || typeof corpo !== 'object') return { ok: false, erros: { corpo: 'Envie um JSON com o campo "crianca".' } };
  const c = corpo.crianca || {};

  const nome = texto(c.nome, 60);
  if (nome.length < 2) erros['crianca.nome'] = 'Obrigatório (mínimo 2 letras).';
  else if (!NOME.test(nome)) erros['crianca.nome'] = 'Use só letras, espaço, apóstrofo ou hífen.';

  const genero = c.genero === 'f' || c.genero === 'm' ? c.genero : null;
  if (!genero) erros['crianca.genero'] = 'Use "m" ou "f".';

  let idade = c.idade == null || c.idade === '' ? null : Number(c.idade);
  if (idade != null && !(Number.isInteger(idade) && idade >= 1 && idade <= 12)) idade = null;   // fora de 1–12: o vídeo não fala a idade

  for (const k of ['brinquedo', 'cor', 'remetente']) {
    if (c[k] != null && c[k] !== '' && !SLUG.test(String(c[k]))) erros['crianca.' + k] = 'Código inválido.';
  }

  let foto = '';
  if (c.foto) {
    foto = String(c.foto);
    if (/^data:image\/(jpeg|jpg|png|webp);base64,[A-Za-z0-9+/=\s]+$/.test(foto)) {
      if (foto.length > FOTO_MAX) erros['crianca.foto'] = 'Foto grande demais (máx. ~4 MB).';
    } else if (!/^https:\/\/\S+$/.test(foto)) erros['crianca.foto'] = 'Envie a foto como data:image/...;base64 ou URL https.';
  }

  let plano = String(corpo.plano || 'completo').toLowerCase();
  if (['curto', 'recadinho', 'basico', 'básico'].includes(plano)) plano = 'basico';
  if (plano !== 'completo' && plano !== 'basico') erros.plano = 'Use "completo" ou "basico".';

  const r = corpo.r ? String(corpo.r) : '';
  if (r && !/^[a-f0-9]{24}$/.test(r)) erros.r = 'Token de recado inválido (24 caracteres hexadecimais).';

  const callback = corpo.callback_url ? String(corpo.callback_url) : '';
  if (callback && !/^https?:\/\/\S+$/.test(callback)) erros.callback_url = 'URL inválida.';

  const email = validarEmail(corpo.email);
  if (email === false) erros.email = 'E-mail inválido.';

  if (Object.keys(erros).length) return { ok: false, erros };

  const combinados = listaDeSlugs(c.combinados, 3);
  return {
    ok: true,
    pedido: {
      crianca: {
        nome,
        genero,
        idade,
        conquistas: listaDeSlugs(c.conquistas, 10),
        presente: texto(c.presente, 80),
        brinquedo: c.brinquedo || null,
        cor: c.cor || null,
        foto,
        presente_modo: c.presente_modo === 'surpresa' ? 'surpresa' : null,
        remetente: c.remetente || null,
        combinado: combinados[0] || null,
        combinados,
      },
      plano,
      // Recadinho: 2 = roteiro novo (aprovado em 30/11/2026); 1 = o antigo, só para refazer vídeos antigos iguais.
      curto: plano === 'basico' ? (corpo.curto_antigo ? 1 : 2) : 0,
      r,
      referencia: texto(corpo.referencia, 100),
      callback_url: callback,
      email: email || '',   // quem comprou: recebe o link quando o vídeo fica pronto
      extras: normalizarExtras(corpo.extras),   // ex.: ["colorir"] → caderno de colorir anexado ao e-mail
    },
  };
}

/** '' = não veio; false = inválido; string = e-mail normalizado. */
function validarEmail(v) {
  if (v == null || v === '') return '';
  const e = String(v).trim().toLowerCase();
  return e.length <= 254 && /^[^\s@<>()",;]+@[^\s@<>()",;]+\.[a-z]{2,}$/.test(e) ? e : false;
}

module.exports = { validar, validarEmail, normalizarExtras };
