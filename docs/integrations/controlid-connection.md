# Integração Control iD — Orquestra Fit

## Estado atual

Atualizado em **2026-12-21**. A última alteração de acesso está no commit **`6820d71`** (`fix: allow turnstile exit after daily entry`), presente em `main` e publicado na Cloud Function `controlIdOnline` do projeto Firebase `orquestra-fit`, região `southamerica-east1`.

### Evidência e limites do que foi verificado

- O build e os 35 testes das Functions passaram antes da publicação.
- O Firebase confirmou a atualização da Function; o GitHub confirmou o push do commit.
- Não houve alteração do giro, do papel iDBlock, dos horários, dos departamentos nem de outras configurações físicas durante essa publicação.
- O responsável informou que, depois do reset, reconectou a catraca ao Fit, sincronizou alunos e cadastrou rostos no equipamento. Isso é relato operacional, não leitura ao vivo feita pelo agente.
- **Ainda falta testar fisicamente**, com um aluno do plano 3x/semana, entrada, saída e retorno depois da publicação. Os testes automatizados não comprovam o funcionamento do relé nem a comunicação real da academia.

## Equipamento e orientação informados

- Modelo informado: Control iD iDFace; firmware observado em fotos: `8.2.6`.
- IP observado/informado: `192.168.1.201`, porta web `80`. Confirmar se continua atual após qualquer mudança de rede.
- Sentidos definidos pelo responsável: **anti-horário = entrada; horário = saída**.
- Não alterar o sentido de giro nem reconfigurar o papel iDBlock Next sem um plano específico. Alterar o papel pode reiniciar o equipamento e limpar dados locais.

## Responsabilidades de cada lado

- Em Online Pro, o iDFace identifica a pessoa e consulta o servidor para autorização. O Fit avalia o vínculo, a situação e a política do plano; a Control iD executa o mecanismo e pode enviar depois o evento confirmando o giro.
- Em modo autônomo ou contingência, regras locais de horários e departamentos podem influenciar o acesso. Não atribuir um horário “Sempre Liberado” a todos presumindo que o limite do Fit continuará sendo aplicado durante uma contingência.
- A identificação que antecede o giro não deve ser confundida com o evento posterior de giro. A confirmação de entrada e a confirmação de saída vêm de eventos distintos.

## Regra de acesso publicada

- Planos sem limite semanal: acesso sem limite de quantidade, sujeito à situação do cadastro/bloqueio.
- Plano de 3 dias por semana: limite contado por dias diferentes na semana. Uma vez que o dia esteja registrado, novas identificações no mesmo dia são permitidas e não gastam outra visita semanal. Isso dá suporte à saída e ao retorno no mesmo dia.
- O contador do plano é diferente da frequência mostrada ao aluno. A frequência é registrada após o evento de entrada confirmado; a conclusão de treino também é uma fonte de presença. Abrir o app não é presença.
- A implementação da autorização mantém uma reserva de visita após a primeira autorização permitida do dia e desfaz a reserva quando recebe o evento de desistência (`GIVE_UP`). O giro físico continua sendo a confirmação usada para registrar presença.

### Limitação importante

O evento prévio de identificação não informa necessariamente se a pessoa pretende entrar ou sair. O sentido aparece no evento de giro posterior. Por isso, não é possível garantir uma decisão baseada no sentido antes do giro se o mesmo leitor servir aos dois sentidos e não houver sinal confiável que diferencie os lados. A alteração `6820d71` resolve as autorizações repetidas no dia já contado; **não substitui o teste físico nem comprova todos os casos de saída**.

## Teste operacional pendente

Com a configuração física atual preservada, testar e registrar:

1. Aluno 3x/semana em dia ainda permitido: entrar no sentido anti-horário.
2. O mesmo aluno sair no sentido horário; a saída deve ser autorizada.
3. O mesmo aluno retornar e sair novamente no mesmo dia; as passagens não devem consumir novos dias semanais nem criar presenças adicionais.
4. Confirmar que a frequência recebeu somente uma presença para a primeira entrada daquele dia.
5. Validar separadamente a política de um quarto dia distinto da semana e garantir que um limite de entrada não prenda alguém que já está dentro.

Anotar a mensagem mostrada na catraca e os eventos de identificação/giro recebidos pelo Fit. Se a saída ainda for negada, não alterar o giro nem ativar/desativar iDBlock Next; primeiro localizar o motivo de autorização no evento do servidor.

## Pareamento e ferramentas

O fluxo de pareamento e os comandos locais do configurador ficam em `scripts/controlid/` e nos scripts do `package.json` (`controlid:check`, `controlid:info`, `controlid:pair`, `controlid:online-config`, `controlid:sync`, `controlid:watch`). Use-os somente no computador que alcança a rede local da catraca. Não grave senha, PIN, token de pareamento ou segredo do gateway no Git.

O cadastro facial e o PIN são feitos no equipamento; o Fit não copia template biométrico. As sincronizações de cadastro do Fit ao Control iD não devem criar usuários duplicados.

## Registro de alterações

O histórico completo fica no Git. Este documento mantém o estado operacional atual e os testes pendentes; ao publicar uma mudança relevante da integração, atualizar aqui o commit, o escopo, a evidência de deploy e o que ainda não foi validado fisicamente.

## Referências

- [API Control iD](https://www.controlid.com.br/docs/access-api-pt/)
- [Eventos de identificação online](https://www.controlid.com.br/docs/access-api-pt/modos-de-operacao/eventos-de-identificacao-online/)
- [Eventos do Monitor e confirmação de giro](https://www.controlid.com.br/docs/access-api-pt/monitor/introducao-ao-monitor/)
- [Particularidades do iDBlock Next](https://www.controlid.com.br/docs/access-api-pt/particularidade-dos-produtos/idblock-next/)
