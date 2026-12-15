# APK — Permissões e Plugins (auditoria)

> **HISTÓRICO (14/12/2026):** foto de um momento anterior. `config.xml`,
> `cordova.js`/`cordova_plugins.js` e a pasta `res/` já foram apagados do
> repositório e não vão mais no APK (allowlist do workflow). Não usar
> como descrição do estado atual.

App: **Santa Força** (`br.com.santaforca.app`) · Pasta auditada: `~/workspace/santa-forca/repo`
Data da foto auditada: 2026-12-14 (arquivos estavam sendo alterados por agentes em
paralelo durante a auditoria; `config.xml` surgiu no meio dela e foi incluído).
Nenhum código foi editado por esta auditoria — só este relatório.

## 1. Veredito em 30 segundos

1. **O APK não é Cordova, é Capacitor 7.** O workflow
   `.github/workflows/android-apk.yml` instala `@capacitor/core@7`,
   `@capacitor/cli@7` e `@capacitor/android@7`, gera `package.json` +
   `capacitor.config.json` inline, roda `cap add android` + `cap sync` e compila
   `assembleDebug`. Não há `package.json`, `capacitor.config.*` nem
   `android/AndroidManifest.xml` versionados no repositório.
2. **`cordova.js` e `cordova_plugins.js` são placeholders vazios (0 bytes)** e
   **não são referenciados por nenhum arquivo** (busca por `cordova` no código:
   0 ocorrências fora do `config.xml` novo). São peso morto copiado para dentro
   do APK pelo passo "Preparar arquivos do aplicativo".
3. **Nenhum plugin nativo está instalado** além do núcleo do Capacitor. Sem
   plugin de push, sem plugin de notificações locais, sem câmera, sem
   geolocalização. Consequência prática: **hoje o APK não consegue mostrar
   notificação do sistema** (ver §4).
4. **A única permissão Android realmente necessária hoje é `INTERNET`** — e ela
   já vem no template padrão do Capacitor. Todo o resto (câmera, localização,
   microfone, armazenamento, contatos…) é desnecessário e **não deve ser
   adicionado** (ver §3).
5. O `config.xml` recém-criado está bem documentado como reserva Cordova e
   pede só rede, mas tem três pontos a apertar se um dia for usado de verdade
   (ver §5.3).

## 2. Plugins presentes (e ausentes)

### Presentes — só no workflow, nada versionado

| Pacote | Onde | Papel |
|---|---|---|
| `@capacitor/core@7` | `android-apk.yml`, passo "Preparar Capacitor" | runtime/ponte JS↔nativo |
| `@capacitor/cli@7` | idem | só build (`cap add/sync`) |
| `@capacitor/android@7` | idem | projeto Android gerado |
| `@capacitor/assets` (dev, sem versão) | passo "Gerar ícones" | só build, gera ícones/splash |

Detalhe de reprodutibilidade: `--save-exact @capacitor/core@7` resolve a
**última 7.x disponível no dia do build** e o `package.json` gerado é
descartado — dois builds em dias diferentes podem sair com versões diferentes
sem ninguém perceber. Recomendado fixar a versão exata testada (ex.:
`@capacitor/core@7.x.y`, idem cli/android/assets) ou versionar
`package.json` + `capacitor.config.json` no repositório e parar de gerá-los
inline. (A versão do `package.json` inline também está defasada: `2.2.2`,
enquanto `manifest.webmanifest`/`config.xml` dizem `2.2.6`.)

### Ausentes — e o código confirma que não fazem falta hoje

Buscas no código (HTML/JS, fora `.md`/`.sql`):

- `deviceready`: **0** · `PushNotification`: **0** · `LocalNotifications`: **0**
- `navigator.geolocation`: **0** · `getUserMedia`: **0** ·
  `navigator.vibrate`: **0** · `navigator.share`: **0** ·
  `navigator.clipboard`: **0**
- `Capacitor`: **1** ocorrência (só o nome do passo no workflow) — o app web
  não usa a ponte nativa para nada hoje.
- `localStorage`: 51 ocorrências — funciona no WebView sem permissão alguma.
- Upload de foto/documento: 12 `<input type="file">` (incl. um
  `capture="environment"` em `index.html:894`, foto do atleta). Isso usa o
  seletor de arquivos/câmera **do sistema** via WebView — **não exige**
  permissão `CAMERA` nem de armazenamento no app (a concessão é do app de
  câmera/galeria escolhido). Testar o `capture` num aparelho real; só se ele
  falhar é que faria sentido avaliar `@capacitor/camera` (que traria
  `CAMERA` + permissões de mídia junto).

## 3. Permissões Android: necessárias × desnecessárias

### Necessária (1)

| Permissão | Por quê (evidência no código) | Prompt ao usuário? |
|---|---|---|
| `android.permission.INTERNET` | Supabase (auth/REST/Realtime via `sf-data-supabase.js`, `sf-cloud-app.js` — inclusive WebSocket do Realtime), SDK do Supabase importado de CDN em tempo de execução (`auth-supabase.js:17-25`: esm.sh / jsdelivr / esm.run) e fonte do Google Fonts (`styles.css:1`) | Não — permissão "normal", concedida na instalação |

Ela já vem declarada no `AndroidManifest.xml` do template do Capacitor, então
**nada precisa ser adicionado para o APK atual funcionar**. Como o manifesto
gerado não é versionado, não dá para confirmar a partir do repositório — o
trecho em §5.1 torna isso garantido e verificável no build.

### Condicional — só se notificação do sistema virar requisito

| Permissão | Quando |
|---|---|
| `android.permission.POST_NOTIFICATIONS` | Android 13+ (API 33+): obrigatória para **exibir** qualquer notificação (local ou push). **Sozinha ela não faz nada** — precisa do plugin (§5.2) e do pedido em tempo de execução (`requestPermissions()`). Adicionar a permissão sem plugin só gera prompt/confusão e pergunta na Play Store. |
| `SCHEDULE_EXACT_ALARM` / `USE_EXACT_ALARM` | **Evitar.** Só para lembrete em horário exato; são permissões restritas pela política da Play. Lembrete aproximado de treino não precisa. |

### Desnecessárias — não adicionar

`CAMERA`, `RECORD_AUDIO`, `ACCESS_FINE_LOCATION`, `ACCESS_COARSE_LOCATION`,
`READ_EXTERNAL_STORAGE`, `WRITE_EXTERNAL_STORAGE`, `READ_MEDIA_IMAGES`,
`READ_CONTACTS`, `CALL_PHONE`, `SEND_SMS`, `WAKE_LOCK` (manual),
`RECEIVE_BOOT_COMPLETED` (manual). Nenhuma tem uso no código (§2); cada uma
declarada vira prompt assustador, justificativa na Play e superfície de risco.
Se um plugin futuro precisar de alguma, ele mesmo mescla a declaração no
manifesto — não declarar "por precaução".

`ACCESS_NETWORK_STATE`: também desnecessária hoje (o código não lê
`navigator.onLine` nem estado da rede; `register-sw.js` ouve o evento
`online`, que não precisa dela). Está declarada no `config.xml` novo — inofensiva
(permissão normal), mas é ruído; remover para manter o manifesto mínimo (§5.3).

Tráfego em texto puro: tudo no app é HTTPS/WSS. **Não** ativar
`android:usesCleartextTraffic="true"` nem `allowMixedContent` no Capacitor.
O `config.xml` já fixa `usesCleartextTraffic="false"` — correto.

## 4. Notificações: o estado real (ponto mais importante)

O que existe hoje:

- **Central de avisos interna** (página "Notificações", `enhancements.js:33,92`)
  alimentada por `localStorage`/avisos do Supabase — funciona, mas só com o
  app aberto e olhando para ele.
- **Botão de teste** em `index.html:1041` usando a API web:
  `new Notification(...)` / `Notification.requestPermission()`.
  **Isso não funciona dentro do APK**: o WebView do Android não implementa a
  Notification API nem a Push API (diferente do Chrome). No APK, o ramo cai no
  `else` ("Este navegador não oferece notificações do sistema") ou falha em
  silêncio, conforme a versão do WebView.
- **Service worker** (`sw.js`): sem handler `push`, sem `PushManager` — não é
  canal de notificação. E `register-sw.js` nem é carregado pelo `index.html`
  na foto auditada (0 referências).
- **Realtime do Supabase** (`sf-data-supabase.js:130-136`,
  `sf-cloud-app.js:102`): atualiza avisos com o app aberto; com o app
  fechado, nada chega.

Ou seja: **aviso com app fechado hoje = impossível**, e nenhuma permissão
sozinha muda isso. Há dois caminhos, em ordem de esforço:

- **A) Notificações locais** (`@capacitor/local-notifications`): o próprio
  aparelho agenda/mostra (ex.: lembrete de treino, aviso recebido via Realtime
  com app aberto virando notificação na barra). Sem servidor novo, sem
  Firebase. Não entrega aviso novo com o app fechado/morto.
- **B) Push de verdade** (`@capacitor/push-notifications` + Firebase Cloud
  Messaging): exige projeto Firebase, `google-services.json` em
  `android/app/` (entrar no workflow como secret/arquivo), guardar o token do
  aparelho no Supabase e um remetente no servidor (ex.: Edge Function) quando
  um aviso é criado. É o único caminho para "aviso chegou com app fechado".

## 5. Ajustes recomendados (trechos prontos — não aplicados)

### 5.1 Workflow: garantir `INTERNET` no manifesto gerado + não empacotar lixo

(a) Logo após o passo "Criar projeto Android" (`cap add` + `cap sync`),
inserir um passo que **verifica** (e só adiciona se faltar) a permissão —
idempotente e à prova de mudança de template:

```yaml
      - name: Garantir permissão de internet no AndroidManifest
        run: |
          MANIFEST=android/app/src/main/AndroidManifest.xml
          grep -q 'android.permission.INTERNET' "$MANIFEST" || \
            sed -i 's#</manifest>#    <uses-permission android:name="android.permission.INTERNET" />\n</manifest>#' "$MANIFEST"
          grep 'uses-permission' "$MANIFEST"
```

O `grep` final deixa no log do build a lista exata de permissões do APK —
auditoria futura sem precisar baixar e abrir o APK.

(b) No passo "Preparar arquivos do aplicativo", o `find` copia **tudo** da
raiz para `www/` — incluindo 32 arquivos `.md`/`.sql`/`.txt` (~184 KB, com
migrações e setup do banco), os placeholders `cordova.js`/
`cordova_plugins.js` (0 bytes) e o `config.xml`. Tudo isso vai **dentro do
APK**, extraível por qualquer pessoa. Adicionar às exclusões existentes:

```bash
            ! -name "*.md" \
            ! -name "*.sql" \
            ! -name "*.txt" \
            ! -name "cordova.js" \
            ! -name "cordova_plugins.js" \
            ! -name "config.xml" \
            ! -name "res" \
```

(`res/` entrou na raiz durante a auditoria — ícones/splash Cordova; se outro
agente passar a usá-lo no build, manter a exclusão do `www/` mesmo assim:
recurso nativo não é arquivo web.)

E, se o Capacitor é definitivo, **apagar `cordova.js` e
`cordova_plugins.js` do repositório** — placeholder vazio com nome de
framework que não é usado só confunde a próxima auditoria.

### 5.2 Notificações locais (caminho A) — plugin + permissão + código

1. No passo "Preparar Capacitor", junto dos demais pacotes (mesma major 7):

```bash
          npm install --save-exact @capacitor/core@7 @capacitor/cli@7 @capacitor/android@7 @capacitor/local-notifications@7
```

2. Permissão: o plugin mescla o que precisa; para deixar explícito e
   verificável, estender o passo de §5.1(a) com a mesma checagem para
   `android.permission.POST_NOTIFICATIONS`.

3. No JS, trocar o handler do botão de teste (`index.html:1041`) por uma
   função que usa a ponte nativa quando existir e cai para a API web no
   navegador (sem bundler, o plugin é acessível via
   `window.Capacitor.Plugins.LocalNotifications`):

```js
async function sfNotificar(titulo, corpo) {
  const LN = window.Capacitor?.Plugins?.LocalNotifications;
  if (LN) {                                   // dentro do APK
    let perm = await LN.checkPermissions();
    if (perm.display !== 'granted') perm = await LN.requestPermissions();
    if (perm.display !== 'granted') { toast('Notificação não autorizada.'); return; }
    await LN.schedule({ notifications: [{
      id: Date.now() % 2147483647,
      title: titulo, body: corpo,
      schedule: { at: new Date(Date.now() + 1000) }
    }]});
    return;
  }
  if ('Notification' in window) {             // navegador/PWA
    if (Notification.permission === 'granted') new Notification(titulo, { body: corpo });
    else Notification.requestPermission().then(v =>
      toast(v === 'granted' ? 'Permissão concedida.' : 'Notificação não autorizada.'));
  } else toast('Este aparelho não oferece notificações do sistema.');
}
$('testNotification').onclick = () =>
  sfNotificar('Santa Força', 'As notificações estão funcionando.');
```

Pedir a permissão **só a partir de uma ação do usuário** (como esse botão, ou
ao ativar "notifyTraining" nas preferências) — nunca na abertura do app.
Não declarar `SCHEDULE_EXACT_ALARM`/`USE_EXACT_ALARM` (§3).

Para o caminho B (push/FCM), o desenho é outro e maior (§4) — não misturar:
instalar `@capacitor/push-notifications@7`, `google-services.json` em
`android/app/`, `PushNotifications.requestPermissions()` +
`register()` guardando o token no Supabase, e envio via FCM a partir do
servidor. As permissões extras do FCM (`WAKE_LOCK` etc.) vêm mescladas pela
biblioteca — não declarar manualmente.

### 5.3 `config.xml` (reserva Cordova): apertar se for mantido

O arquivo está correto no essencial (id/nome espelhando o workflow, só rede,
cleartext desligado, nenhum plugin declarado — coerente com §2). Três
ajustes recomendados:

1. **Remover `ACCESS_NETWORK_STATE`** (sem uso, §3):

```xml
        <config-file target="app/src/main/AndroidManifest.xml" parent="/manifest">
            <uses-permission android:name="android.permission.INTERNET" />
        </config-file>
```

2. **Fechar a rede**: `<access origin="*" />` +
   `<allow-navigation href="https://*/*" />` deixariam o WebView navegar
   para qualquer site (risco de phishing dentro do app). Restringir aos
   hosts reais e tirar o `http` dos intents:

```xml
    <access origin="https://*.supabase.co" />
    <access origin="https://esm.sh" />
    <access origin="https://cdn.jsdelivr.net" />
    <access origin="https://esm.run" />
    <access origin="https://fonts.googleapis.com" />
    <access origin="https://fonts.gstatic.com" />
    <allow-intent href="https://*/*" />
    <!-- sem allow-navigation amplo: link externo abre fora do app -->
```

3. **Ícone**: `config.xml` e `manifest.webmanifest` apontam para
   `santa-forca-simbolo.png`, que **não existe na raiz** na foto auditada
   (existem `santa-forca-app-icon.png` e os dois brasões). O próprio
   comentário do arquivo reconhece isso; enquanto o arquivo não existir, um
   build Cordova quebraria — e o PWA fica sem ícone válido. Ou criar o
   arquivo, ou apontar os dois para `santa-forca-app-icon.png`.

Se ninguém pretende usar Cordova, a alternativa mais limpa é apagar
`config.xml` + placeholders e deixar o Capacitor como única fonte da verdade
(versionando `capacitor.config.json`).

## 6. Checklist de verificação pós-ajuste

- [ ] Log do build mostra `uses-permission` = só `INTERNET`
      (+ `POST_NOTIFICATIONS` se o caminho A/B for adotado).
- [ ] APK aberto (ou `aapt2 dump permissions app-debug.apk`) confirma a
      mesma lista — nenhuma permissão perigosa.
- [ ] Botão "testar notificação" no aparelho (Android 13+): pede permissão
      uma vez e a notificação aparece na barra; negando, o app explica sem
      insistir em loop.
- [ ] Foto do atleta (`capture="environment"`) e anexos do chat abrem o
      seletor do sistema sem prompt de câmera/armazenamento do app.
- [ ] `www/` do build sem `.md`, `.sql`, `cordova*.js`, `config.xml`.
- [ ] Login Supabase + avisos Realtime funcionando (prova da `INTERNET`).

## Fontes

- Capacitor — Configuring Android / permissões:
  https://capacitorjs.com/docs/android/configuration#setting-permissions
- Capacitor — Local Notifications (Android 13, `checkPermissions`/
  `requestPermissions`, alarmes exatos):
  https://capacitorjs.com/docs/apis/local-notifications
- Capacitor — Push Notifications (FCM, `google-services.json`, Android 13):
  https://capacitorjs.com/docs/apis/push-notifications
- WebView × Notification/Push API (não suportadas no WebView Android):
  https://www.webtoapkfree.com/blog/webview-app-push-notifications/
