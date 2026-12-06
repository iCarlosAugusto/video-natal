#!/usr/bin/env bash
# Instala a API de vídeo do Papai Noel num Ubuntu 24.04 novo (AWS Lightsail ou EC2).
# Uso (como root, na pasta onde o pacote foi extraído):  sudo bash deploy/instalar.sh video.tukanos.tech [cartapapainoel.tukanos.tech]
# O 2º domínio (opcional) serve a página do quiz que estiver em front/index.html do pacote.
# Pode rodar de novo para atualizar: mantém o .env e os vídeos gravados.
set -euo pipefail

DOMINIO="${1:-}"
FRONT="${2:-}"
if [[ -z "$DOMINIO" ]]; then echo "Uso: sudo bash deploy/instalar.sh video.tukanos.tech" >&2; exit 1; fi
if [[ $EUID -ne 0 ]]; then echo "Rode com sudo." >&2; exit 1; fi

ORIGEM="$(cd "$(dirname "$0")/.." && pwd)"
DESTINO=/opt/api-video
USUARIO=recado
export DEBIAN_FRONTEND=noninteractive

echo "==> Pacotes do sistema (ffmpeg, fontes, emoji)"
apt-get update -y
apt-get install -y curl ca-certificates gnupg rsync ffmpeg fonts-noto-color-emoji fonts-liberation fonts-dejavu-core

echo "==> Node.js 22"
if ! command -v node >/dev/null || [[ "$(node -v | cut -d. -f1)" != "v22" ]]; then
  curl -fsSL https://deb.nodesource.com/setup_22.x | bash -
  apt-get install -y nodejs
fi

echo "==> Google Chrome (grava o vídeo com o player2.js)"
if ! command -v google-chrome-stable >/dev/null; then
  curl -fsSL -o /tmp/chrome.deb https://dl.google.com/linux/direct/google-chrome-stable_current_amd64.deb
  apt-get install -y /tmp/chrome.deb
  rm -f /tmp/chrome.deb
fi

echo "==> Caddy (HTTPS automático com Let's Encrypt)"
if ! command -v caddy >/dev/null; then
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' > /etc/apt/sources.list.d/caddy-stable.list
  apt-get update -y
  apt-get install -y caddy
fi

echo "==> Memória de troca (2 GB): o Chrome gravando usa bastante RAM"
if ! swapon --show | grep -q /swapfile; then
  fallocate -l 2G /swapfile && chmod 600 /swapfile && mkswap /swapfile && swapon /swapfile
  grep -q '^/swapfile' /etc/fstab || echo '/swapfile none swap sw 0 0' >> /etc/fstab
fi

echo "==> Usuário e arquivos em $DESTINO"
id "$USUARIO" >/dev/null 2>&1 || useradd --system --create-home --shell /usr/sbin/nologin "$USUARIO"
mkdir -p "$DESTINO"
rsync -a --delete --exclude node_modules --exclude dados --exclude .env --exclude .env.instalar --exclude front --exclude arquivos --exclude efi-certificado.b64 "$ORIGEM"/ "$DESTINO"/
mkdir -p "$DESTINO/dados"
cd "$DESTINO"
if [[ -f caderno-colorir.pdf ]]; then mkdir -p arquivos && mv -f caderno-colorir.pdf arquivos/; fi
npm ci --omit=dev --no-fund --no-audit

if [[ ! -f "$DESTINO/.env" ]]; then
  cp .env.example .env
  sed -i "s#^URL_PUBLICA=.*#URL_PUBLICA=https://$DOMINIO#" .env
  sed -i "s#^HOST=.*#HOST=127.0.0.1#" .env
  sed -i "s#^API_KEY=.*#API_KEY=$(node -e "console.log(require('crypto').randomBytes(24).toString('hex'))")#" .env
  echo "CHROME_PATH=/usr/bin/google-chrome-stable" >> .env
  echo "CONCORRENCIA=$(( $(nproc) > 1 ? $(nproc) - 1 : 1 ))" >> .env
  NOVO_ENV=1
fi
# Valores mandados pelo Terraform (infra/): substituem as linhas de mesmo nome no .env
if [[ -f "$ORIGEM/.env.instalar" ]]; then
  while IFS= read -r linha || [[ -n "$linha" ]]; do
    [[ -z "$linha" || "$linha" == \#* || "$linha" != *=* ]] && continue
    chave="${linha%%=*}"
    grep -v "^${chave}=" .env > .env.tmp || true
    mv .env.tmp .env
    printf '%s\n' "$linha" >> .env
  done < "$ORIGEM/.env.instalar"
  rm -f "$ORIGEM/.env.instalar"
  NOVO_ENV=""
fi
# Certificado da Efí (o Terraform manda em base64): fica só aqui, legível só pelo serviço
if [[ -s "$ORIGEM/efi-certificado.b64" ]]; then
  mkdir -p "$DESTINO/arquivos"
  base64 -d "$ORIGEM/efi-certificado.b64" > "$DESTINO/arquivos/efi-certificado"
fi
rm -f "$ORIGEM/efi-certificado.b64"
if [[ -f "$DESTINO/arquivos/caderno-colorir.pdf" ]] && ! grep -q '^CADERNO_PDF=' .env; then
  echo "CADERNO_PDF=$DESTINO/arquivos/caderno-colorir.pdf" >> .env
fi
chown -R "$USUARIO":"$USUARIO" "$DESTINO"
chmod 600 "$DESTINO/.env"
[[ -f "$DESTINO/arquivos/efi-certificado" ]] && chmod 600 "$DESTINO/arquivos/efi-certificado"

echo "==> Serviço systemd"
install -m 644 "$DESTINO/deploy/api-video.service" /etc/systemd/system/api-video.service
systemctl daemon-reload
systemctl enable api-video >/dev/null
systemctl restart api-video

if [[ -n "$FRONT" && -f "$ORIGEM/front/index.html" ]]; then
  echo "==> Página do quiz em /srv/front"
  install -d -m 755 /srv/front
  install -m 644 "$ORIGEM/front/index.html" /srv/front/index.html
fi

echo "==> Caddy para $DOMINIO${FRONT:+ e $FRONT}"
sed "s#{{DOMINIO}}#$DOMINIO#g" "$DESTINO/deploy/Caddyfile" > /etc/caddy/Caddyfile.novo
if [[ -n "$FRONT" ]]; then
  echo >> /etc/caddy/Caddyfile.novo
  sed "s#{{FRONT}}#$FRONT#g" "$DESTINO/deploy/Caddyfile.front" >> /etc/caddy/Caddyfile.novo
fi
caddy validate --adapter caddyfile --config /etc/caddy/Caddyfile.novo
mv -f /etc/caddy/Caddyfile.novo /etc/caddy/Caddyfile
systemctl reload caddy || systemctl restart caddy

sleep 3
echo
echo "==> Saúde local:"
curl -s http://127.0.0.1:8787/saude || echo "(a API ainda não respondeu: veja 'journalctl -u api-video -n 50')"
echo
echo
if [[ "${NOVO_ENV:-}" == "1" ]]; then
  echo "PRÓXIMO PASSO: preencha SMTP_USUARIO, SMTP_SENHA e EMAIL_RESPONDER_PARA em $DESTINO/.env:"
  echo "  sudo nano $DESTINO/.env   e depois   sudo systemctl restart api-video"
  echo "A API_KEY gerada (use no servidor de pagamento) está no .env:  sudo grep API_KEY $DESTINO/.env"
fi
echo "Logs:  journalctl -u api-video -f"
