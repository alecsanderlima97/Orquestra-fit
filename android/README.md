# Orquestra Fit para Android

Este diretório contém o aplicativo Android do Orquestra Fit como uma Trusted Web Activity (TWA). Ele abre o mesmo sistema web em `https://fit.orquestracs.com`, portanto usa o mesmo login, banco de dados e regras do Fit.

## APK de teste

O APK de desenvolvimento é gerado em:

```text
app/build/outputs/apk/debug/app-debug.apk
```

Ele serve para instalar e validar em um aparelho Android. Não é o arquivo para publicação na Google Play.

No Windows, com Java 17 e Android SDK configurados:

```powershell
.\gradlew.bat assembleDebug
```

## Publicação

Para uma versão de produção será necessário:

1. Criar e guardar uma chave de assinatura definitiva fora do Git.
2. Gerar um Android App Bundle (`bundleRelease`).
3. Publicar o `assetlinks.json` no domínio do Fit com a impressão digital da chave de produção.
4. Cadastrar o pacote `com.orquestracs.fit.twa` no Google Play Console.

Não coloque o arquivo `.keystore`, senhas ou fingerprints privadas no repositório. Perder a chave de assinatura pode impedir atualizações futuras do aplicativo.
