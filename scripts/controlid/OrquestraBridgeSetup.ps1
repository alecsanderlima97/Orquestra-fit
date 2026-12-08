[CmdletBinding()]
param(
  [string]$PairingEndpoint = "https://southamerica-east1-orquestra-fit.cloudfunctions.net/claimControlIdPairing",
  [string]$DeviceUrl = "http://192.168.1.201",
  [int]$DevicePort = 80,
  [string]$Model = "iDFace",
  [string]$Firmware = "8.2.6"
)

$ErrorActionPreference = "Stop"

function ConvertTo-PlainText([Security.SecureString]$SecureValue) {
  $pointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($SecureValue)
  try { return [Runtime.InteropServices.Marshal]::PtrToStringBSTR($pointer) }
  finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($pointer) }
}

function Invoke-ControlIdJsonPost([string]$BaseUrl, [string]$Path, [hashtable]$Payload, [string]$Session) {
  $uri = "$($BaseUrl.TrimEnd('/'))/$($Path.TrimStart('/'))"
  if ($Session) { $uri += "?session=$([Uri]::EscapeDataString($Session))" }
  $json = $Payload | ConvertTo-Json -Depth 12 -Compress
  return Invoke-RestMethod -Method Post -Uri $uri -ContentType "application/json" -Body $json -TimeoutSec 20
}

Write-Host "Orquestra Bridge Setup — Control iD Online Pro + Push" -ForegroundColor Cyan
Write-Host "O computador precisa estar na mesma rede local da catraca nesta etapa." -ForegroundColor Yellow
Write-Host "A senha será usada somente na memória e não será gravada em arquivo." -ForegroundColor Yellow

$pairingToken = Read-Host "Cole o código de pareamento gerado no Orquestra Fit"
if ([string]::IsNullOrWhiteSpace($pairingToken)) { throw "Código de pareamento vazio." }

$login = Read-Host "Login da Control iD"
$password = ConvertTo-PlainText (Read-Host "Senha da Control iD" -AsSecureString)
$gatewayId = "orquestra-fit-$([Guid]::NewGuid().ToString('N'))"

$pairPayload = @{
  token = $pairingToken.Trim()
  gatewayId = $gatewayId
  deviceUrl = $DeviceUrl.TrimEnd('/')
  devicePort = $DevicePort
  model = $Model
  firmware = $Firmware
}
$pairing = Invoke-RestMethod -Method Post -Uri $PairingEndpoint -ContentType "application/json" -Body ($pairPayload | ConvertTo-Json -Depth 8) -TimeoutSec 30
if (-not $pairing.ok -or [string]::IsNullOrWhiteSpace($pairing.onlineEndpoint)) { throw "O pareamento não retornou um endpoint online válido." }

$loginResponse = Invoke-ControlIdJsonPost $DeviceUrl "/login.fcgi" @{ login = $login; password = $password } ""
if ([string]::IsNullOrWhiteSpace($loginResponse.session)) { throw "A Control iD recusou o login." }
$session = [string]$loginResponse.session

$existing = Invoke-ControlIdJsonPost $DeviceUrl "/load_objects.fcgi" @{
  object = "devices"
  fields = @("id", "name", "ip")
  where = @(@{ object = "devices"; field = "ip"; operator = "="; value = [string]$pairing.onlineEndpoint })
  limit = 1
} $session

$serverId = 0
if ($existing.devices -and $existing.devices.Count -gt 0) { $serverId = [int]$existing.devices[0].id }
if ($serverId -le 0) {
  $created = Invoke-ControlIdJsonPost $DeviceUrl "/create_objects.fcgi" @{ object = "devices"; values = @(@{ name = "Orquestra Fit"; ip = [string]$pairing.onlineEndpoint; public_key = "" }) } $session
  if (-not $created.ids -or $created.ids.Count -lt 1) { throw "A Control iD não retornou o ID do servidor online." }
  $serverId = [int]$created.ids[0]
}

Invoke-ControlIdJsonPost $DeviceUrl "/set_configuration.fcgi" @{
  online_client = @{ server_id = [string]$serverId; extract_template = "0"; max_request_attempts = "3" }
  general = @{ online = "1"; local_identification = "1"; ihm_enterprise_mode = "0" }
  push_server = @{ push_remote_address = [string]$pairing.onlineEndpoint; push_request_timeout = "5000"; push_request_period = "5" }
} $session | Out-Null

Write-Host "" 
Write-Host "Conexão online configurada com sucesso." -ForegroundColor Green
Write-Host "Gateway: $gatewayId"
Write-Host "A catraca agora deve consultar o Orquestra Fit por Online Pro + Push." 
Write-Host "Não feche a tela da catraca durante o primeiro teste. Valide um aluno liberado e um bloqueado." -ForegroundColor Yellow
