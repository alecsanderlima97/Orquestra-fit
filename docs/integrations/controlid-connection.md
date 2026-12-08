# Conexão Control iD — Orquestra Fit

## Perfil descoberto

- Equipamento: Control iD iDFace
- Firmware observado: `8.2.6`
- Endereço local observado: `http://192.168.1.201`
- Porta web: `80`
- Estado da rede: painel web acessível e autenticado
- Estado da integração: **código preparado para pareamento e modo Online Pro + Push; equipamento físico ainda não alterado**

O endereço `192.168.1.201` é privado da rede da academia. Ele é usado apenas durante a configuração inicial local. Depois do modo Online Pro + Push, a catraca poderá chamar diretamente o endpoint HTTPS público do Orquestra Fit.

## O que já foi validado

1. O computador alcança a catraca pela rede local.
2. A interface web Control iD responde na porta 80.
3. O painel autenticado exibe o dispositivo como iDFace.
4. O relatório de acessos foi consultado sem alterar configurações.

## O que ainda não foi ativado

- O cadastro de face/PIN continua sendo feito no equipamento; o gateway não copia biometria nem PIN para o sistema.
- A autorização online baseada em mensalidade ainda não foi ativada no equipamento físico.
- O limite semanal ainda não está implementado.
- O modo Standalone/Online ainda não foi alterado.

O gateway local continua disponível como fallback de sincronização. A nova rota
Online Pro + Push permite que o equipamento busque comandos e envie eventos
diretamente ao Fit, sem manter esse gateway em execução depois da configuração.

## Conexão automática sem manter um computador ligado

Depois do pareamento inicial, a Control iD pode ser configurada uma única vez
para o modo **Online Pro + Push**. Nesse modelo, o equipamento chama o endpoint
público exclusivo da academia e busca comandos de atualização sem depender do
Codex ou de um processo Node permanentemente aberto no computador.

No computador que estiver na mesma rede da catraca, baixe o configurador
`scripts/controlid/OrquestraBridgeSetup.ps1` e rode uma única vez:

```powershell
powershell -ExecutionPolicy Bypass -File .\OrquestraBridgeSetup.ps1
```

Esse configurador é nativo do Windows e não exige Codex, Node ou inteligência
artificial. O comando `npm run controlid:online-config` continua disponível para
ambientes de desenvolvimento.

Esse comando cria a referência do servidor no equipamento, ativa o modo Pro e
configura o Push. Depois disso, o cadastro de aluno, bloqueio financeiro e
liberação podem ser enviados pela própria Control iD ao Orquestra Fit.

O modo online só deve ser ativado após testar a comunicação e definir a
política de contingência da academia. A Control iD pode voltar a usar os
registros locais quando não consegue alcançar o servidor.

## Configuração inicial local

Use o arquivo `config/controlid-device.template.json` como referência para criar a configuração local do gateway. O arquivo local deve conter somente o endereço e as opções do equipamento. Usuário e senha devem ser fornecidos por variáveis protegidas do computador, nunca commitados no GitHub, Firestore ou frontend.

Variáveis esperadas para a configuração local:

```text
CONTROLID_DEVICE_URL=http://192.168.1.201
CONTROLID_DEVICE_PORT=80
CONTROLID_DEVICE_MODE=online-pro
CONTROLID_DEVICE_LOGIN=(somente no computador local)
CONTROLID_DEVICE_PASSWORD=(somente no computador local)
```

## Teste rápido no computador conectado

Depois de copiar o projeto e configurar o perfil local, execute:

```powershell
npm run controlid:check
```

Esse comando somente verifica se o equipamento responde e se a interface é Control iD. Para consultar informações autenticadas do dispositivo, informe as credenciais apenas na sessão local do computador e execute:

```powershell
npm run controlid:info
```

Para vincular este computador à academia, abra **Configurações → Conexão com a
catraca** no Orquestra Fit, gere o código temporário e execute no computador
local:

```powershell
  npm run controlid:pair
```

O código expira em 15 minutos, é de uso único e não é salvo no repositório. O
pareamento registra somente a academia, o gateway e o endereço privado do
equipamento. O gateway recebe um segredo de uso contínuo uma única vez e o
salva apenas no arquivo local ignorado pelo Git. Se o segredo for perdido, faça
um novo pareamento.

Depois do pareamento, a configuração online pode ser aplicada uma única vez:

```powershell
npm run controlid:online-config
```

Depois de confirmar que o equipamento voltou a comunicar com o endpoint, não é
necessário deixar o gateway ou o Codex aberto. O modo `controlid:sync`/`watch`
continua disponível apenas como fallback local.

Para manter o computador dedicado sincronizando continuamente, use:

```powershell
npm run controlid:watch
```

O modo contínuo consulta a fila a cada 15 segundos por padrão (configurável
com `CONTROLID_SYNC_INTERVAL_MS`, entre 5 e 300 segundos), importa os eventos
novos e pode ser encerrado com `Ctrl+C`. A senha do equipamento continua sendo
fornecida somente por `CONTROLID_DEVICE_PASSWORD` no computador local.

O pareamento antigo, feito antes desta camada de sincronização, não possui o
segredo do gateway. Para usar `controlid:sync`, gere um novo código no Fit e
execute `npm run controlid:pair` novamente nesse computador.

No modo online, a Control iD busca comandos de criação/atualização do usuário,
envia eventos de identificação e recebe a decisão de autorização do Fit. Não
são enviados fotos faciais, templates biométricos, PINs, CPF ou e-mail pelo
fluxo de sincronização. O limite semanal ainda ficará para uma etapa posterior.

Antes de ativar o controle de acesso, será necessário definir a política de contingência: o que fazer quando a internet ou o gateway estiver indisponível. Essa decisão deve ser aprovada antes de qualquer comando de abertura ou bloqueio.

## Referências

- [API Control iD](https://www.controlid.com.br/docs/access-api-pt/)
- [Login da API](https://www.controlid.com.br/docs/access-api-pt/primeiros-passos/realizar-login/)
- [Modos de operação](https://www.controlid.com.br/docs/access-api-pt/modos-de-operacao/introducao-aos-modos-de-operacao/)
