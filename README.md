# Orquestra Fit

Sistema web da academia Orquestra Fit, com painel de gestão, aplicativo do aluno e integração com Control iD.

## Estado e passagem de contexto

- O estado atual da integração com a catraca, regras publicadas, limitações conhecidas e próximos testes está em [docs/integrations/controlid-connection.md](docs/integrations/controlid-connection.md).
- O histórico exato das alterações está nos commits do Git. Este README é um índice do projeto, não um diário de cada linha alterada.
- Ao concluir uma mudança de comportamento ou publicação, atualize o documento de estado correspondente e registre um commit descritivo.

## Componentes principais

- Aplicação web: React, Next.js/Vinext e Firebase.
- Backend de integração: Firebase Cloud Functions em `functions/`.
- Regras de segurança: `firestore.rules` e `storage.rules`.
- Integração Control iD: `scripts/controlid/`, Functions e `docs/integrations/`.

## Desenvolvimento e validação

```bash
npm run dev
npm run lint
npm test
npm run build
```

As Cloud Functions têm dependências e testes próprios:

```bash
cd functions
npm test
```

## Publicação

Publicações do frontend, Functions e regras do Firebase são operações separadas. Confirme o alvo e o escopo antes de publicar; não presuma que um deploy de Functions também publicou o frontend ou alterou o banco.

Para detalhes da conexão Control iD e do estado em produção, consulte o documento de integração ligado acima.
