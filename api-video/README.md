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

Precisa de Node 22.9+, Google Chrome e ffmpeg. O `npm start` lê o `.env` se ele existir (modelo em `.env.example`).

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
  "email": "cliente@gmail.com",
  "extras": ["NSGA3B"],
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
- `email` (opcional): quem comprou. Recebe o link do vídeo assim que ele fica pronto (veja [E-mail](#e-mail-amazon-ses)).
- `extras` (opcional): adicionais comprados, pelo código da oferta (`C.extras` do quiz) ou pelo nome do `dados.json`.
  Hoje só o **caderno de colorir** (`NSGA3B` ou `colorir`) muda algo: o PDF vai anexado ao e-mail. Os outros são aceitos e guardados.
- `callback_url` (opcional): recebe um `POST` com o status final, já com o resultado do e-mail. Leva o cabeçalho `x-assinatura`, um HMAC-SHA256 do corpo com a `API_KEY`.

Resposta `202`:

```json
{ "ok": true, "id": "546b059c98c015613005d8d4", "status": "na_fila", "posicao_na_fila": 1,
  "status_url": "https://.../api/videos/546b059c98c015613005d8d4" }
```

Dados inválidos devolvem `422` com `campos` dizendo o que corrigir.

### `GET /api/videos/:id`: status

`status`: `na_fila` → `gerando` (com `progresso` de 0 a 1) → `pronto` (com `video_url`, `duracao_s`, `tamanho_bytes`) ou `erro` (com `erro`).
Uma falha é tentada de novo automaticamente (`TENTATIVAS`, padrão 2).

O campo `email` mostra o envio: `aguardando_video` → `enviado` (com `enviado_em`), `falhou` (com `erro`) ou `nao_configurado`.
O endereço aparece mascarado (`cl***@gmail.com`).

### `POST /api/videos/:id/email`: reenviar o e-mail

Corpo opcional `{"email": "outro@endereco.com"}` para mandar a outro endereço (por exemplo, quando o cliente digitou errado).
Só funciona com o vídeo pronto.

### `GET /videos/:id.mp4`: o vídeo

Link público: o id de 24 caracteres é o segredo. Aceita `Range`, que o iPhone exige para tocar.
Com `?baixar=1` o navegador baixa o arquivo em vez de tocar (é o link "Baixar" do e-mail).
`GET /videos/:id.jpg` é a capa usada no e-mail.
`GET /videos/:id/caderno.pdf` baixa o caderno de colorir, só para pedidos que compraram o adicional (os outros recebem 404).

### `GET /saude`

Mostra o tamanho da fila e se o Chrome foi encontrado.

## Como ligar no funil

Em `cartapapainoel.tukanos.tech` o funil já está ligado pelo **checkout Pix próprio** (próxima seção): o quiz cobra
pela Efí e, pago, a própria API põe os vídeos na fila. `POST /api/videos` continua para outros sistemas de pagamento.
Chame sempre do servidor, nunca da página de venda: a `API_KEY` ficaria exposta e qualquer um gravaria vídeos sem pagar.

## Pagamento Pix (Efí)

O quiz (`index.html` em `*.tukanos.tech`) chama `/_pay/...` na própria origem; o Caddy repassa para esta API.

```
quiz ── GET  /api/oferta/GYMAKT ──▶ preço e adicionais de catalogo.json + "ft" assinado (6 h)
     ── POST /api/pedido ─────────▶ confere preço e dados, cria a cobrança na Efí (PUT /v2/cob) ──▶ QR Code + copia e cola
     ── GET  /api/status/:token ──▶ a cada 3 s: pendente | pago | expirado
Efí ─── POST /api/efi/webhook/<segredo>/pix ─▶ "chegou Pix" ──▶ a API CONSULTA a cobrança na Efí (GET /v2/cob)
                                                                 CONCLUIDA e valor certo ──▶ 1 vídeo na fila por criança
```

- **Quem diz que pagou é a consulta autenticada na Efí**, nunca o corpo do webhook nem o navegador. Webhook falso,
  repetido ou com valor menor não libera nada (testado com o `scripts/efi-falso.js`).
- Sem webhook (ou se ele falhar) a API consulta os pedidos pendentes a cada 30–60 s, então quem pagou e fechou a página
  recebe o vídeo do mesmo jeito.
- Pago: o vídeo completo toca na hora na tela do quiz (o mesmo player da prévia, sem o cadeado) e o MP4 de cada criança
  vai para a fila; quando fica pronto aparece o botão de baixar e o e-mail sai (com o caderno, se comprou).
- Mesmo pedido de novo (rede caiu, toque duplo) devolve o **mesmo** Pix. Até 8 pedidos novos por IP a cada 10 min.
- O quiz empurra `quiz_purchase` no `dataLayer` (value, currency, transaction_id) uma vez por pedido: ligue as tags de
  Purchase do GTM nesse evento (o checkout antigo avisava as compras pelo servidor de pagamento).

**Preços e adicionais:** `catalogo.json` (centavos; relido quando o arquivo muda). Os códigos das ofertas e os ids dos
adicionais são os que o quiz usa. Adicional com `"ativo": false` some do quiz e não pode ser comprado: carta,
WhatsApp e história estão assim porque esta API ainda não entrega esses itens.

**Configurar na Efí:**
1. Painel da Efí → **API** → **Aplicações** → criar aplicação com a **API Pix** ligada e os escopos de cobranças
   (`cob.write`, `cob.read`) e de webhook (`webhook.write`, `webhook.read`). Anote Client ID e Client Secret de produção.
2. **API** → **Meus certificados** → criar certificado de **produção** e baixar o `.p12`. Salve em `infra/.efi/producao.p12`
   (fora do git).
3. Ter uma **chave Pix** cadastrada na conta Efí.
4. Em `infra/terraform.tfvars`: `efi_client_id`, `efi_client_secret`, `efi_chave_pix`, `efi_certificado = ".efi/producao.p12"`.
5. `terraform apply`. Ao iniciar, a API cadastra o webhook na Efí (`https://video.tukanos.tech/api/efi/webhook/<segredo>`,
   segredo gerado pelo Terraform; sem mTLS, por isso a confirmação é sempre pela consulta). `GET /saude` mostra
   `"pagamento": "efi:producao"`.
6. Teste com R$ 0,01 (cobrança avulsa, sem vídeo): `sudo -u recado bash -c 'cd /opt/api-video && node --env-file=.env scripts/pix-teste.js'`.

Se a Efí recusar o `.p12` com erro de PKCS12 (OpenSSL 3), converta para `.pem` e aponte `efi_certificado` para ele:
`openssl pkcs12 -legacy -in producao.p12 -out producao.pem -nodes -passin pass:`

**Teste local sem Efí:** `npm run efi-falso` (porta 8799) + a API com `EFI_URL=http://127.0.0.1:8799 EFI_CLIENT_ID=teste
EFI_CLIENT_SECRET=teste EFI_CHAVE_PIX=x EFI_WEBHOOK_SEGREDO=<16+ letras>` + `npm run front` → `http://localhost:5500/?proxy=1`.
Para "pagar": `curl -X POST http://127.0.0.1:8799/_pagar/<txid>` (o txid está em `dados/pedidos/<token>.json`).

Suporte (`x-api-key`): `GET /api/pedidos/:token` mostra o pedido completo (sem foto); `POST /api/efi/webhook` cadastra
o webhook de novo.

## E-mail (Amazon SES)

Quando o vídeo fica pronto, a API manda ao comprador um e-mail com a capa do vídeo, o botão **Assistir**, o link **Baixar** e a data até quando o link vale.
Ela manda o **link**, não o arquivo: um MP4 de 35 MB estoura caixas de entrada e cai no spam.

Se o pedido tiver o adicional **caderno de colorir**, o e-mail ganha um bloco "Caderno de Colorir de Natal", o PDF vai **anexado**
(6 MB; o e-mail fica com ~8 MB, abaixo do limite de 25 MB do Gmail) e há um botão para baixar pelo link.
O status do e-mail mostra `"caderno": true`. Se o PDF não estiver no servidor, o e-mail sai sem ele, com `"caderno": false` e um aviso no log.

Sem `EMAIL_REMETENTE`, o envio fica desligado e a API salva cada e-mail em `dados/emails/{id}.html`, para conferir o visual.
Se o SES recusar, o vídeo continua pronto, o erro fica em `email.erro` e dá para reenviar com `POST /api/videos/:id/email`.

### Configurar na AWS (uma vez)

1. **Escolha a região** no console do Amazon SES (ex.: `sa-east-1`, São Paulo). Tudo abaixo vale só para essa região.
2. **Verifique o domínio:** *Configuration → Identities → Create identity → Domain* → `tukanos.tech`, com *Easy DKIM (RSA 2048)*.
   Publique no DNS os 3 registros CNAME `…._domainkey.tukanos.tech` que o SES mostrar e espere o status *Verified*.
3. **SPF e DMARC** (o Gmail exige para não cair no spam):
   - Em *Custom MAIL FROM domain*, use `mail.tukanos.tech` e publique o MX e o TXT `v=spf1 include:amazonses.com ~all` que o SES mostrar.
   - Crie o TXT `_dmarc.tukanos.tech` com `v=DMARC1; p=none; rua=mailto:dmarc@tukanos.tech`.
4. **Saia do sandbox:** conta nova só manda para endereços verificados, até 200 por dia.
   Em *Account dashboard → Request production access*, escolha *Transactional* e explique: "envio do link do vídeo comprado, logo após o pagamento".
   Enquanto não aprovar, verifique o seu e-mail em *Identities → Email address* para testar.
5. **Crie as credenciais SMTP:** *SMTP settings → Create SMTP credentials*. O console cria um usuário IAM com a permissão
   `ses:SendRawEmail` e mostra o **usuário SMTP** e a **senha SMTP** uma única vez. A senha SMTP não é a chave secreta da AWS.
6. **Configure a API** (no `.env` da VPS, nunca no código nem no git):

   ```bash
   EMAIL_REMETENTE="Papai Noel <recado@tukanos.tech>"
   EMAIL_RESPONDER_PARA=uma-caixa-que-voces-leem@...
   AWS_REGION=sa-east-1          # define o servidor email-smtp.sa-east-1.amazonaws.com
   SMTP_USUARIO=...
   SMTP_SENHA=...
   URL_PUBLICA=https://video.tukanos.tech
   ```

   `URL_PUBLICA` precisa ser o endereço público da API: os links e a capa do e-mail apontam para ele.
   A API usa a porta 587 com STARTTLS; se a VPS bloquear a 587, use `SMTP_PORTA=465` (TLS direto) ou `2587`.

   **Alternativa sem SMTP:** deixe `SMTP_USUARIO` vazio e use `AWS_ACCESS_KEY_ID` + `AWS_SECRET_ACCESS_KEY` de um usuário IAM com esta política:

   ```json
   {
     "Version": "2012-10-17",
     "Statement": [{
       "Effect": "Allow",
       "Action": "ses:SendEmail",
       "Resource": [
         "arn:aws:ses:sa-east-1:SEU_ID_DA_CONTA:identity/tukanos.tech",
         "arn:aws:ses:sa-east-1:SEU_ID_DA_CONTA:configuration-set/*"
       ]
     }]
   }
   ```

7. **Teste** com o seu e-mail: preencha `EMAIL_TESTE` no `.env`, rode `npm start` e, em outro terminal, `npm run teste`. Confira se chegou na caixa de entrada e não no spam.

Rejeições e reclamações: a lista de supressão da conta já vem ligada (o SES não insiste em endereço que voltou).
Se quiser acompanhar, crie um *configuration set* com destino SNS e informe o nome em `SES_CONFIG_SET`.
A AWS revisa a conta quando a taxa de rejeição passa de ~5% ou a de reclamação de ~0,1%.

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
| `EMAIL_REMETENTE` | vazio (e-mail desligado) | Remetente, ex.: `Papai Noel <recado@tukanos.tech>` |
| `EMAIL_RESPONDER_PARA` | vazio | Para onde vão as respostas do cliente |
| `AWS_REGION` | `us-east-1` | Região do SES em que o domínio foi verificado (define o servidor SMTP) |
| `SMTP_USUARIO` / `SMTP_SENHA` | — | Credenciais SMTP do SES (preferidas quando preenchidas) |
| `SMTP_HOST` / `SMTP_PORTA` | `email-smtp.{AWS_REGION}.amazonaws.com` / `587` | Servidor SMTP |
| `AWS_ACCESS_KEY_ID` / `AWS_SECRET_ACCESS_KEY` | — | Só sem SMTP: access key de um usuário IAM com `ses:SendEmail` |
| `SES_CONFIG_SET` | vazio | Configuration set do SES (opcional) |
| `CADERNO_PDF` | `../caderno-colorir.pdf` | PDF do caderno de colorir anexado ao e-mail |

## Deploy na AWS com Terraform (recomendado)

A pasta `infra/` cria tudo no Lightsail de São Paulo e instala a API, com os mesmos scripts de `deploy/`:
- a máquina Ubuntu 24.04, com snapshot diário;
- o IP fixo;
- o firewall (portas 22, 80 e 443);
- a chave SSH, salva em `infra/.chave/`;
- a `API_KEY`;
- o deploy do código, do caderno e do `.env` do servidor.

```powershell
aws login
cd infra
copy terraform.tfvars.example terraform.tfvars   # preencha smtp_usuario, smtp_senha, email_responder_para
terraform init
terraform plan
terraform apply
```

Depois do `apply`:
1. Crie na Vercel o registro **A** que a saída `dns` mostra (`video.tukanos.tech` → IP fixo).
   O Caddy tenta o certificado HTTPS de novo sozinho até o DNS responder.
2. Pegue a chave do servidor de pagamento com `terraform output -raw api_key`.
3. Confira `terraform output saude` no navegador.

**Atualizar o código:** `terraform apply` de novo. Ele só refaz o deploy quando o código, o caderno ou o `.env` mudam.

**Maior para o Natal:** troque `bundle_id` (ex.: `large_3_1`; liste com `aws lightsail get-bundles --region sa-east-1`).
Isso **recria a máquina**: antes, tire um snapshot se quiser guardar os vídeos.

Arquivos que ficam só no seu computador e fora do git (guarde em lugar seguro):
- `terraform.tfvars`, com a senha SMTP;
- `terraform.tfstate`, com a chave SSH e a `API_KEY`;
- `.chave/`, com a chave SSH.

## Deploy na AWS sem Terraform (Lightsail, manual)

Lightsail é a forma mais simples de rodar a API na AWS: preço fixo por mês e transferência de dados incluída no plano.
Isso pesa aqui, porque cada vídeo tem de 13 a 35 MB e sai da AWS a cada vez que alguém assiste.
No EC2 essa saída é cobrada por GB.
Os arquivos de deploy estão em `deploy/`: `enviar.ps1` (roda no Windows), `instalar.sh`, `api-video.service` e `Caddyfile`.

1. **Crie a instância:** Lightsail → *Create instance* → região **São Paulo (sa-east-1)** → *Linux/Unix* → *OS Only* → **Ubuntu 24.04 LTS**.
   Plano: 2 vCPU / 4 GB para começar (1 gravação por vez); 4 vCPU / 8 GB ou mais para gravar vários ao mesmo tempo no pico.
   Baixe a chave SSH padrão da região (*Account → SSH keys*, arquivo `.pem`).
2. **IP fixo:** *Networking → Create static IP* e ligue na instância.
3. **Firewall da instância:** em *Networking → IPv4 Firewall*, deixe abertas 22 (SSH), **80 (HTTP)** e **443 (HTTPS)**.
4. **DNS:** na Vercel, crie o registro **A** `video` → IP fixo (fica `video.tukanos.tech`).
   Faça isso antes do passo 5: o Caddy só consegue o certificado HTTPS quando o domínio já aponta para a máquina.
5. **Envie e instale** (no PowerShell, na pasta `api-video`):

   ```powershell
   powershell -ExecutionPolicy Bypass -File deployenviar.ps1 -Ip SEU_IP_FIXO -Chave C:caminhoLightsailDefaultKey-sa-east-1.pem
   ```

   O script empacota o código e o `caderno-colorir.pdf`, sem o `.env` local nem os vídeos, e manda para a máquina.
   Lá, o `instalar.sh` instala Node 22, Google Chrome, ffmpeg, fontes de emoji e o Caddy (HTTPS automático).
   Depois cria o usuário `recado`, o serviço `api-video` (reinicia sozinho se cair) e um `.env` com `URL_PUBLICA`, `API_KEY` nova e `CONCORRENCIA`.
6. **Preencha o e-mail no servidor** (as credenciais SMTP não vão no pacote):

   ```bash
   ssh -i chave.pem ubuntu@SEU_IP_FIXO
   sudo nano /opt/api-video/.env        # SMTP_USUARIO, SMTP_SENHA, EMAIL_RESPONDER_PARA
   sudo systemctl restart api-video
   sudo grep API_KEY /opt/api-video/.env   # esta chave vai no servidor de pagamento
   ```

7. **Teste:** `https://video.tukanos.tech/saude` deve responder `"email":"ses-smtp:..."`.
   Para um vídeo de ponta a ponta, rode no seu computador:

   ```powershell
   $env:API="https://video.tukanos.tech"; $env:API_KEY="a chave do servidor"; $env:EMAIL_TESTE="voce@gmail.com"; node scripts/teste.js
   ```

**Atualizar** depois de mudar o código: rode o `enviar.ps1` de novo. Ele mantém o `.env` e os vídeos do servidor.

**No dia a dia:**
- Logs: `journalctl -u api-video -f`.
- Status: `systemctl status api-video`.
- Fila: `/saude`.

**Segurança:**
- `/render.html` e `/interno/*` são bloqueados no Caddy e também na API, para qualquer pedido que passou por proxy.
- A API só escuta em 127.0.0.1; de fora, só se chega pelo Caddy, com HTTPS.
- Ative os snapshots automáticos da instância no Lightsail: eles guardam os pedidos e vídeos em `/opt/api-video/dados`.

## Medidas do teste local (Windows, Chrome 1 gravação por vez)

- Vídeo completo do "Davi": 124 s de vídeo, 35 MB, gravado em ~30 s.
- Recadinho da "Alice": 47 s, 13 MB.
