output "ip_fixo" {
  description = "Crie o registro A do domínio apontando para este IP."
  value       = aws_lightsail_static_ip.api.ip_address
}

output "dns" {
  value = join("  |  ", compact([
    "Registro A: ${var.dominio} -> ${aws_lightsail_static_ip.api.ip_address}",
    var.dominio_front != "" ? "Registro A: ${var.dominio_front} -> ${aws_lightsail_static_ip.api.ip_address}" : "",
  ]))
}

output "url" {
  value = "https://${var.dominio}"
}

output "url_front" {
  value = var.dominio_front != "" ? "https://${var.dominio_front}" : ""
}

output "saude" {
  value = "https://${var.dominio}/saude"
}

output "ssh" {
  value = "ssh -i ${abspath(local_sensitive_file.chave.filename)} ubuntu@${aws_lightsail_static_ip.api.ip_address}"
}

output "api_key" {
  description = "x-api-key para o servidor de pagamento. Veja com: terraform output -raw api_key"
  value       = local.api_key
  sensitive   = true
}
