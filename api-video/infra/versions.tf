terraform {
  required_version = ">= 1.6"

  required_providers {
    aws     = { source = "hashicorp/aws", version = "~> 6.0" }
    tls     = { source = "hashicorp/tls", version = "~> 4.0" }
    local   = { source = "hashicorp/local", version = "~> 2.5" }
    random  = { source = "hashicorp/random", version = "~> 3.6" }
    archive = { source = "hashicorp/archive", version = "~> 2.6" }
  }

  # Estado local (infra/terraform.tfstate, fora do git). Para guardar em S3, troque por um backend "s3".
}

provider "aws" {
  region = var.regiao
  default_tags {
    tags = { projeto = "api-video-papai-noel", gerenciado_por = "terraform" }
  }
}
