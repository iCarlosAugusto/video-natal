# API de vídeo do Papai Noel

Recebe as respostas do quiz e grava o **vídeo completo** do recado (MP4 720×1280, H.264 + AAC).
Substitui o gravador antigo da VPS, que parou de funcionar.

## Modelo base do Papai Noel

O vídeo usa o mesmo modelo que o cliente vê na prévia. Nada é gerado por IA a cada pedido:

| Parte | Onde está |
|---|---|
| Cenas do Papai Noel (feitas com IA no Google Flow, 720×1280) | `recado.mundocentral.online/media/recado/v2/*.mp4` |
| Voz das cenas (boca sincronizada) | `.../v2/audio/{cena}.mp3` |
| Voz dos nomes (~2.900) e frases fixas | `.../voz2/nome/{nome}.mp3`, `.../voz2/falas/` |
| Roteiro (ordem das cenas, livro, lista, presente, certificado) | `player2.js` (`roteiro()`) |
| Conquistas, combinados, remetentes | `dados.json` |

A API abre o `player2.js` num Chrome sem tela, monta o vídeo quadro a quadro e junta o som com o ffmpeg.
Por isso o vídeo final é igual à prévia. Quando o `player2.js` ou as mídias mudam, a API usa a versão nova depois de reiniciar.

Se o nome não tiver voz, o player procura uma grafia com a mesma pronúncia, depois o primeiro nome.
Se nada servir, o Papai Noel diz "meu querido" ou "minha querida", e o nome aparece escrito.

## Rodar

Precisa de Node 20+, Google Chrome e ffmpeg.

```powershell
npm install
npm start
```

Teste de ponta a ponta (com o servidor rodando):

```powershell
npm run teste
```

```powershell
node scripts/teste.js basico Alice f
```

## Endpoints

Todos os `/api/*` exigem o cabeçalho `x-api-key` quando `API_KEY` está definida.

### `POST /api/videos`: pede um vídeo

```json
{
  "plano": "completo",
  "referencia": "pedido-123",
  "r": "a1b2c3d4e5f6a1b2c3d4e5f6",
  "callback_url": "https://pay.mundocentral.online/webhook/video",
  "crianca": {
    "nome": "Davi Lucca",
    "genero": "m",
    "idade": 6,
    "conquistas": ["ler", "casa"],
    "presente": "bicicleta",
    "brinquedo": "bicicleta",
    "cor": "vermelho",
    "foto": "data:image/jpeg;base64,...",
    "presente_modo": null,
    "remetente": "mamae",
    "combinados": ["especial"]
  }
}
```

- `crianca` tem o mesmo formato de `dadosCrianca()` no quiz (`index.html`). Só `nome` e `genero` (`m`/`f`) são obrigatórios.
- `plano`: `completo` (padrão) ou `basico` (Recadinho). `curto_antigo: true` grava o Recadinho no roteiro antigo, de antes de 30/11.
- `r`: token do recado (opcional). O player usa para os poucos roteiros especiais.
- `foto`: `data:image/...;base64` ou URL `https`. Depois da gravação ela é apagada.
- `callback_url` (opcional): recebe um `POST` com o status final. Leva o cabeçalho `x-assinatura`, um HMAC-SHA256 do corpo com a `API_KEY`.

Resposta `202`:

```json
{ "ok": true, "id": "546b059c98c015613005d8d4", "status": "na_fila", "posicao_na_fila": 1,
  "status_url": "https://.../api/videos/546b059c98c015613005d8d4" }
```

Dados inválidos devolvem `422` com `campos` dizendo o que corrigir.

### `GET /api/videos/:id`: status

`status`: `na_fila` → `gerando` (com `progresso` de 0 a 1) → `pronto` (com `video_url`, `duracao_s`, `tamanho_bytes`) ou `erro` (com `erro`).
Uma falha é tentada de novo automaticamente (`TENTATIVAS`, padrão 2).

### `GET /videos/:id.mp4`: o vídeo

Link público: o id de 24 caracteres é o segredo. Aceita `Range`, que o iPhone exige para tocar.

### `GET /saude`

Mostra o tamanho da fila e se o Chrome foi encontrado.

## Como ligar no funil

Chame a API **do servidor de pagamento**, quando o Pix for confirmado. Não chame da página de venda:
a `API_KEY` ficaria exposta e qualquer um poderia gravar vídeos sem pagar.

1. Pix pago → o servidor de pagamento faz `POST /api/videos` com as respostas salvas do recado e um `callback_url`.
2. O callback chega com `video_url` → salve o link no recado e mande por e-mail ou WhatsApp.

## Variáveis de ambiente

| Variável | Padrão | Para quê |
|---|---|---|
| `PORTA` | `8787` | Porta HTTP |
| `HOST` | `0.0.0.0` | Interface |
| `URL_PUBLICA` | `http://localhost:8787` | Base dos links `video_url` (o domínio público em produção) |
| `API_KEY` | vazia | Chave do `x-api-key`; **obrigatória em produção** |
| `ORIGEM_RECADO` | `https://recado.mundocentral.online` | De onde vêm o player, o `dados.json` e as mídias |
| `CONCORRENCIA` | `1` | Gravações ao mesmo tempo (cada uma usa ~1 núcleo de CPU) |
| `TENTATIVAS` | `2` | Tentativas por pedido |
| `TEMPO_MAX_MS` | `600000` | Limite por gravação |
| `DIAS_GUARDAR` | `30` | Depois disso, o pedido e o MP4 são apagados |
| `PASTA_DADOS` | `./dados` | Pedidos (`jobs/`) e vídeos (`videos/`) |
| `CHROME_PATH` | procura sozinho | Caminho do Chrome |
| `FFMPEG` | `ffmpeg` | Caminho do ffmpeg |

## Deploy na VPS (Ubuntu)

```bash
sudo apt install -y ffmpeg
wget https://dl.google.com/linux/direct/google-chrome-stable_current_amd64.deb && sudo apt install -y ./google-chrome-stable_current_amd64.deb
cd /opt/api-video && npm ci --omit=dev
```

Rode com systemd ou pm2, com `API_KEY`, `URL_PUBLICA` e `HOST=127.0.0.1`, e coloque o Apache na frente
(`ProxyPass /  http://127.0.0.1:8787/`). As rotas `/render.html` e `/interno/*` só respondem para 127.0.0.1.

## Medidas do teste local (Windows, Chrome 1 gravação por vez)

- Vídeo completo do "Davi": 124 s de vídeo, 35 MB, gravado em ~30 s.
- Recadinho da "Alice": 47 s, 13 MB.
