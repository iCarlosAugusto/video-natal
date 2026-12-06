# Máquina da API no Lightsail (São Paulo) + IP fixo + portas + deploy do código.
# O deploy usa os mesmos arquivos de ../deploy (instalar.sh, serviço systemd, Caddy).

locals {
  raiz = abspath("${path.module}/..")
  # Só o que a API precisa (lista fechada: nunca leva .env, dados/ nem node_modules/)
  arquivos = setunion(
    fileset(local.raiz, "src/**"),
    fileset(local.raiz, "public/**"),
    fileset(local.raiz, "scripts/**"),
    fileset(local.raiz, "deploy/**"),
    ["package.json", "package-lock.json", ".env.example", "README.md", "catalogo.json"],
  )
  api_key = var.api_key != "" ? var.api_key : random_password.api_key.result

  # Valores que o instalar.sh grava no .env do servidor (o resto vem do .env.example).
  env_servidor = join("\n", compact([
    "URL_PUBLICA=https://${var.dominio}",
    "HOST=127.0.0.1",
    "API_KEY=${local.api_key}",
    "AWS_REGION=${var.regiao}",
    "EMAIL_REMETENTE=\"${var.email_remetente}\"",
    var.email_responder_para != "" ? "EMAIL_RESPONDER_PARA=${var.email_responder_para}" : "",
    var.smtp_usuario != "" ? "SMTP_USUARIO=${var.smtp_usuario}" : "",
    var.smtp_senha != "" ? "SMTP_SENHA=${var.smtp_senha}" : "",
    var.concorrencia > 0 ? "CONCORRENCIA=${var.concorrencia}" : "",
    # Pix (Efí)
    "EFI_AMBIENTE=${var.efi_ambiente}",
    var.efi_client_id != "" ? "EFI_CLIENT_ID=${var.efi_client_id}" : "",
    var.efi_client_secret != "" ? "EFI_CLIENT_SECRET=${var.efi_client_secret}" : "",
    var.efi_chave_pix != "" ? "EFI_CHAVE_PIX=${var.efi_chave_pix}" : "",
    var.efi_certificado != "" ? "EFI_CERTIFICADO=/opt/api-video/arquivos/efi-certificado" : "",
    "EFI_WEBHOOK_SEGREDO=${random_password.webhook_efi.result}",
  ]))
  certificado_efi = var.efi_certificado != "" ? filebase64("${path.module}/${var.efi_certificado}") : ""
}

# ── chave SSH (fica em infra/.chave/, fora do git) ──
resource "tls_private_key" "ssh" {
  algorithm = "RSA"
  rsa_bits  = 4096
}

resource "aws_lightsail_key_pair" "ssh" {
  name       = "${var.nome}-chave"
  public_key = tls_private_key.ssh.public_key_openssh
}

resource "local_sensitive_file" "chave" {
  filename        = "${path.module}/.chave/${var.nome}.pem"
  content         = tls_private_key.ssh.private_key_openssh
  file_permission = "0600"
}

resource "random_password" "api_key" {
  length  = 48
  special = false
}

# Parte secreta da URL do webhook da Efí (https://<dominio>/api/efi/webhook/<isto>/pix)
resource "random_password" "webhook_efi" {
  length  = 40
  special = false
}

# ── máquina ──
resource "aws_lightsail_instance" "api" {
  name              = var.nome
  availability_zone = "${var.regiao}a"
  blueprint_id      = var.blueprint_id
  bundle_id         = var.bundle_id
  key_pair_name     = aws_lightsail_key_pair.ssh.name

  dynamic "add_on" {
    for_each = var.snapshots_automaticos ? [1] : []
    content {
      type          = "AutoSnapshot"
      snapshot_time = "07:00" # UTC = 4h em Brasília
      status        = "Enabled"
    }
  }
}

resource "aws_lightsail_static_ip" "api" {
  name = "${var.nome}-ip"
}

resource "aws_lightsail_static_ip_attachment" "api" {
  static_ip_name = aws_lightsail_static_ip.api.name
  instance_name  = aws_lightsail_instance.api.name
}

# Firewall da instância: SSH + HTTP (certificado do Let's Encrypt) + HTTPS
resource "aws_lightsail_instance_public_ports" "api" {
  instance_name = aws_lightsail_instance.api.name

  port_info {
    protocol   = "tcp"
    from_port  = 22
    to_port    = 22
    cidrs      = ["0.0.0.0/0"]
    ipv6_cidrs = ["::/0"]
  }
  port_info {
    protocol   = "tcp"
    from_port  = 80
    to_port    = 80
    cidrs      = ["0.0.0.0/0"]
    ipv6_cidrs = ["::/0"]
  }
  port_info {
    protocol   = "tcp"
    from_port  = 443
    to_port    = 443
    cidrs      = ["0.0.0.0/0"]
    ipv6_cidrs = ["::/0"]
  }
}

# ── pacote do código ──
data "archive_file" "pacote" {
  type        = "zip"
  output_path = "${path.module}/.build/api-video.zip"

  dynamic "source" {
    for_each = local.arquivos
    content {
      content  = file("${local.raiz}/${source.value}")
      filename = source.value
    }
  }
}

# ── deploy: roda de novo quando o código, o caderno ou a configuração mudam ──
resource "terraform_data" "deploy" {
  triggers_replace = [
    aws_lightsail_instance.api.id,
    data.archive_file.pacote.output_sha256,
    filesha256("${path.module}/${var.caderno_pdf}"),
    sha256(local.env_servidor),
    var.dominio,
    var.dominio_front,
    var.dominio_front != "" ? filesha256("${path.module}/${var.front_html}") : "",
    sha256(local.certificado_efi),
  ]

  depends_on = [aws_lightsail_static_ip_attachment.api, aws_lightsail_instance_public_ports.api]

  connection {
    type        = "ssh"
    host        = aws_lightsail_static_ip.api.ip_address
    user        = "ubuntu"
    private_key = tls_private_key.ssh.private_key_openssh
    timeout     = "5m"
  }

  provisioner "remote-exec" {
    inline = [
      "cloud-init status --wait > /dev/null 2>&1 || true",
      "sudo apt-get update -y -qq && sudo DEBIAN_FRONTEND=noninteractive apt-get install -y -qq unzip",
      "rm -rf /tmp/api-video-pacote && mkdir -p /tmp/api-video-pacote",
    ]
  }

  provisioner "file" {
    source      = data.archive_file.pacote.output_path
    destination = "/tmp/api-video.zip"
  }

  provisioner "file" {
    source      = "${path.module}/${var.caderno_pdf}"
    destination = "/tmp/api-video-pacote/caderno-colorir.pdf"
  }

  provisioner "file" {
    content     = "${local.env_servidor}\n"
    destination = "/tmp/api-video-pacote/.env.instalar"
  }

  # certificado da Efí em base64 (o instalar.sh decodifica em /opt/api-video/arquivos, modo 600)
  provisioner "file" {
    content     = local.certificado_efi
    destination = "/tmp/api-video-pacote/efi-certificado.b64"
  }

  # página do quiz (cartapapainoel): o instalar.sh copia para /srv/front
  provisioner "file" {
    content     = var.dominio_front != "" ? file("${path.module}/${var.front_html}") : ""
    destination = "/tmp/api-video-front.html"
  }

  provisioner "remote-exec" {
    inline = [
      "unzip -o -q /tmp/api-video.zip -d /tmp/api-video-pacote",
      "mkdir -p /tmp/api-video-pacote/front && mv -f /tmp/api-video-front.html /tmp/api-video-pacote/front/index.html",
      "sudo bash /tmp/api-video-pacote/deploy/instalar.sh ${var.dominio} ${var.dominio_front}",
      "rm -rf /tmp/api-video.zip /tmp/api-video-pacote",
    ]
  }
}
