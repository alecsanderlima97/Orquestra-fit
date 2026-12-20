[CmdletBinding()]
param(
  [string]$PairingEndpoint = "https://southamerica-east1-orquestra-fit.cloudfunctions.net/claimControlIdPairing",
  [string]$DeviceUrl = "http://192.168.1.201",
  [int]$DevicePort = 80,
  [string]$Model = "iDFace",
  [string]$Firmware = "8.2.6"
)

$ErrorActionPreference = "Stop"

# A API da Control iD recomenda desativar o Expect: 100-continue em clientes Windows.
[System.Net.ServicePointManager]::Expect100Continue = $false

function ConvertTo-PlainText([Security.SecureString]$SecureValue) {
  $pointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($SecureValue)
  try { return [Runtime.InteropServices.Marshal]::PtrToStringBSTR($pointer) }
  finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($pointer) }
}

function Invoke-ControlIdJsonPost([string]$BaseUrl, [string]$Path, [hashtable]$Payload, [string]$Session) {
  $uri = "$($BaseUrl.TrimEnd('/'))/$($Path.TrimStart('/'))"
  if ($Session) { $uri += "?session=$([Uri]::EscapeDataString($Session))" }
  $json = $Payload | ConvertTo-Json -Depth 12 -Compress
  return Invoke-RestMethod -Method Post -Uri $uri -ContentType "application/json; charset=utf-8" -Body $json -TimeoutSec 20
}

function New-ControlIdSession([string]$BaseUrl, [string]$Login, [string]$Password) {
  $response = Invoke-ControlIdJsonPost $BaseUrl "/login.fcgi" @{ login = $Login; password = $Password } ""
  if ([string]::IsNullOrWhiteSpace($response.session)) { throw "A Control iD recusou o login ou nao retornou uma sessao." }
  return [string]$response.session
}

Write-Host "Orquestra Bridge Setup - Control iD Online Pro + Push" -ForegroundColor Cyan
Write-Host "O computador precisa estar na mesma rede local da catraca nesta etapa." -ForegroundColor Yellow
Write-Host "A senha sera usada somente na memoria e nao sera gravada em arquivo." -ForegroundColor Yellow

$pairingToken = Read-Host "Cole o codigo de pareamento gerado no Orquestra Fit"
if ([string]::IsNullOrWhiteSpace($pairingToken)) { throw "Codigo de pareamento vazio." }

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
$pairing = Invoke-RestMethod -Method Post -Uri $PairingEndpoint -ContentType "application/json; charset=utf-8" -Body ($pairPayload | ConvertTo-Json -Depth 8) -TimeoutSec 30
if (-not $pairing.ok -or [string]::IsNullOrWhiteSpace($pairing.onlineEndpoint)) { throw "O pareamento nao retornou um endpoint online valido." }

$session = New-ControlIdSession $DeviceUrl $login $password

$existing = Invoke-ControlIdJsonPost $DeviceUrl "/load_objects.fcgi" @{
  object = "devices"
  fields = @("id", "name", "ip")
  where = @(@{ object = "devices"; field = "ip"; operator = "="; value = [string]$pairing.onlineEndpoint })
  limit = 1
} $session

$serverId = ""
if ($existing.devices -and $existing.devices.Count -gt 0) { $serverId = [string]$existing.devices[0].id }
if ([string]::IsNullOrWhiteSpace($serverId)) {
  $created = Invoke-ControlIdJsonPost $DeviceUrl "/create_objects.fcgi" @{ object = "devices"; values = @(@{ name = "Orquestra Fit"; ip = [string]$pairing.onlineEndpoint; public_key = "" }) } $session
  if (-not $created.ids -or $created.ids.Count -lt 1) { throw "A Control iD nao retornou o ID do servidor online." }
  $serverId = [string]$created.ids[0]
}

$configuration = @{
  online_client = @{ server_id = [string]$serverId; extract_template = "0"; max_request_attempts = "3" }
  general = @{ online = "1"; local_identification = "1"; ihm_enterprise_mode = "0" }
  push_server = @{ push_remote_address = [string]$pairing.onlineEndpoint; push_request_timeout = "5000"; push_request_period = "5" }
}

# Política física solicitada pela academia: entrada controlada no sentido
# horário e saída sempre livre no sentido anti-horário. Esses parâmetros são
# os documentados pela Control iD para o módulo da catraca/SecBox.
# single_liberate_mode=0 é obrigatório aqui: o valor 1 libera somente a
# entrada e bloqueia a saída.
$turnstileConfiguration = @{
  sec_box = @{
    catra_default_fsm = "2"
    catra_side_to_enter = "0"
    catra_single_liberate_mode = "0"
    catra_timeout = "5000"
  }
}

try {
  Invoke-ControlIdJsonPost $DeviceUrl "/set_configuration.fcgi" $configuration $session | Out-Null
  Invoke-ControlIdJsonPost $DeviceUrl "/set_configuration.fcgi" $turnstileConfiguration $session | Out-Null
} catch {
  if ($_.Exception.Message -notmatch "Invalid session|sessao invalida") { throw }
  Write-Host "A sessao da catraca expirou; fazendo login novamente e tentando a configuracao outra vez..." -ForegroundColor Yellow
  $session = New-ControlIdSession $DeviceUrl $login $password
  Invoke-ControlIdJsonPost $DeviceUrl "/set_configuration.fcgi" $configuration $session | Out-Null
  Invoke-ControlIdJsonPost $DeviceUrl "/set_configuration.fcgi" $turnstileConfiguration $session | Out-Null
}

Write-Host "" 
Write-Host "Conexao online configurada com sucesso." -ForegroundColor Green
Write-Host "Gateway: $gatewayId"
Write-Host "A catraca agora deve consultar o Orquestra Fit por Online Pro + Push." 
Write-Host "Politica da catraca: entrada horaria controlada; saida anti-horaria sempre livre." -ForegroundColor Green
Write-Host "Nao feche a tela da catraca durante o primeiro teste. Valide um aluno liberado e um bloqueado." -ForegroundColor Yellow
