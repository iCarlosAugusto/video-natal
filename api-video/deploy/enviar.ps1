# Envia a API (com o caderno de colorir) para a máquina da AWS e roda a instalação.
# Uso, na pasta api-video:
#   powershell -ExecutionPolicy Bypass -File deploy\enviar.ps1 -Ip 18.230.1.2 -Chave C:\Users\Carlos\Downloads\LightsailDefaultKey-sa-east-1.pem
# Não envia o .env local, os vídeos (dados) nem o node_modules.
param(
  [Parameter(Mandatory = $true)][string]$Ip,
  [Parameter(Mandatory = $true)][string]$Chave,
  [string]$Dominio = 'video.tukanos.tech',
  [string]$Usuario = 'ubuntu'
)
$ErrorActionPreference = 'Stop'
$raiz = Split-Path -Parent $PSScriptRoot          # pasta api-video
$caderno = Join-Path (Split-Path -Parent $raiz) 'caderno-colorir.pdf'
$pacote = Join-Path $env:TEMP 'api-video.tgz'

# O ssh do Windows recusa chave que outros usuários podem ler.
icacls $Chave /inheritance:r /grant:r "$($env:USERNAME):(R)" | Out-Null

Write-Host '==> Empacotando'
$extra = @()
if (Test-Path $caderno) { $extra = @('-C', (Split-Path -Parent $raiz), 'caderno-colorir.pdf') } else { Write-Warning "Caderno não encontrado em $caderno" }
tar -czf $pacote --exclude=node_modules --exclude=dados --exclude=.env -C $raiz . @extra
if ($LASTEXITCODE -ne 0) { throw 'tar falhou' }

Write-Host "==> Enviando para $Usuario@$Ip"
scp -i $Chave -o StrictHostKeyChecking=accept-new $pacote "$($Usuario)@$($Ip):/tmp/api-video.tgz"
if ($LASTEXITCODE -ne 0) { throw 'scp falhou' }

Write-Host '==> Instalando (leva alguns minutos na primeira vez)'
$remoto = "rm -rf /tmp/api-video-pacote && mkdir -p /tmp/api-video-pacote && tar -xzf /tmp/api-video.tgz -C /tmp/api-video-pacote && sudo bash /tmp/api-video-pacote/deploy/instalar.sh $Dominio"
ssh -i $Chave -t "$($Usuario)@$($Ip)" $remoto
if ($LASTEXITCODE -ne 0) { throw 'instalação falhou' }
Remove-Item $pacote -Force
Write-Host "==> Pronto. Teste: https://$Dominio/saude"
