variable "regiao" {
  description = "Região da AWS (São Paulo)."
  type        = string
  default     = "sa-east-1"
}

variable "nome" {
  description = "Prefixo dos recursos no Lightsail."
  type        = string
  default     = "api-video-papai-noel"
}

variable "bundle_id" {
  description = "Plano do Lightsail. Liste com: aws lightsail get-bundles --region sa-east-1. medium_3_1 = 2 vCPU/4 GB (US$ 24); large_3_1 = 2 vCPU/8 GB (US$ 44); c_large_1_1 = 2 vCPU/4 GB otimizado para CPU (US$ 42)."
  type        = string
  default     = "medium_3_1"
}

variable "blueprint_id" {
  description = "Sistema operacional (o instalar.sh foi feito para Ubuntu 24.04)."
  type        = string
  default     = "ubuntu_24_04"
}

variable "dominio" {
  description = "Endereço público da API. Crie o registro A dele apontando para o IP fixo (saída ip_fixo)."
  type        = string
  default     = "video.tukanos.tech"
}

variable "dominio_front" {
  description = "Endereço da página do quiz (vazio = não serve o front). Também precisa de registro A para o IP fixo."
  type        = string
  default     = "cartapapainoel.tukanos.tech"
}

variable "front_html" {
  description = "Página do quiz enviada para o servidor."
  type        = string
  default     = "../../index.html"
}

variable "caderno_pdf" {
  description = "PDF do caderno de colorir enviado para o servidor."
  type        = string
  default     = "../../caderno-colorir.pdf"
}

variable "api_key" {
  description = "Chave do x-api-key. Vazia = o Terraform gera uma (saída api_key)."
  type        = string
  default     = ""
  sensitive   = true
}

variable "concorrencia" {
  description = "Gravações ao mesmo tempo. 0 = núcleos - 1."
  type        = number
  default     = 0
}

# E-mail (SMTP do Amazon SES). Preencha em terraform.tfvars, que fica fora do git.
variable "email_remetente" {
  type    = string
  default = "Papai Noel <recado@tukanos.tech>"
}

variable "email_responder_para" {
  type    = string
  default = ""
}

variable "smtp_usuario" {
  type      = string
  default   = ""
  sensitive = true
}

variable "smtp_senha" {
  type      = string
  default   = ""
  sensitive = true
}

# Pagamento Pix pela Efí. Sem client id/secret, chave e certificado o checkout responde "pagamento em manutenção".
variable "efi_ambiente" {
  description = "producao ou homologacao (credenciais e certificado são diferentes em cada um)."
  type        = string
  default     = "producao"
  validation {
    condition     = contains(["producao", "homologacao"], var.efi_ambiente)
    error_message = "Use producao ou homologacao."
  }
}

variable "efi_client_id" {
  type      = string
  default   = ""
  sensitive = true
}

variable "efi_client_secret" {
  type      = string
  default   = ""
  sensitive = true
}

variable "efi_chave_pix" {
  description = "Chave Pix da conta Efí que recebe (e-mail, CPF/CNPJ, celular ou aleatória)."
  type        = string
  default     = ""
}

variable "efi_certificado" {
  description = "Caminho (a partir de infra/) do certificado .p12 baixado no painel da Efí. Ex.: .efi/producao.p12"
  type        = string
  default     = ""
}

variable "snapshots_automaticos" {
  description = "Snapshot diário da instância (guarda os pedidos e vídeos)."
  type        = bool
  default     = true
}
