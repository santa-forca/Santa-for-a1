# Santa Força — Como gerar, baixar e instalar o APK

Guia baseado no workflow atual do projeto:

- Arquivo: `.github/workflows/android-apk.yml`
- Nome no GitHub Actions: **Gerar APK Android**
- Repositório: `santa-forca/Santa-for-a1`
- Branch principal: `main`
- Identificador Android (`appId`): `br.com.santaforca.app`
- Nome do aplicativo: **Santa Força**
- Artifact gerado: **`Santa-Forca-APK`**
- Arquivo dentro do artifact: **`Santa-Forca.apk`** (nome fixo, sem versão no nome)

> **Resumo importante:** o workflow gera um **APK release com assinatura fixa**: sempre a mesma keystore, vinda dos segredos do GitHub (`ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD`). É isso que permite instalar o APK novo **por cima** do anterior. Se algum segredo faltar, a execução falha logo no começo, de propósito. Publicar na Google Play Store continua sendo outro passo (formato `.aab`), que depende de decisão do dono. Veja a seção 5.

---

## 1. Antes de gerar: confira se o código novo já está no GitHub

O GitHub Actions compila o código que está **no repositório**, não arquivos que estejam apenas no celular ou em uma conversa.

Antes de iniciar:

1. Confirme que as alterações foram enviadas (commit + push) para a branch `main`.
2. Confirme que `index.html` está na raiz do repositório.
3. Confirme que `santa-forca-app-icon.png` está na raiz do repositório. O workflow para com erro se esse ícone não existir.
4. Não coloque senhas, chaves secretas ou arquivos de assinatura (keystore) na raiz do projeto nem em commit nenhum. A keystore e as senhas dela só existem como **segredos do GitHub** (Settings → Secrets and variables → Actions), com os nomes `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS` e `ANDROID_KEY_PASSWORD`. O workflow copia para dentro do aplicativo somente a allowlist `WWW_ALLOWLIST` dele; mesmo assim, segredo não se coloca no repositório.

O workflow **não roda sozinho** quando há push. Ele é manual (`workflow_dispatch`), ou seja, alguém precisa apertar o botão para gerar cada novo APK.

---

## 2. Gerar um novo APK pelo GitHub Actions

1. Abra o repositório no navegador:
   `https://github.com/santa-forca/Santa-for-a1`
2. Faça login na conta do GitHub que tem acesso ao repositório.
3. Toque na aba **Actions**.
4. Na lista de workflows, escolha **Gerar APK Android**.
5. Toque em **Run workflow**.
6. Em “Use workflow from”, deixe selecionada a branch **`main`**.
7. Toque novamente no botão verde **Run workflow** para confirmar.
8. Aguarde a execução aparecer na lista e terminar com um sinal verde (✓).

Se o botão **Run workflow** não aparecer no celular:

- Atualize a página e confirme que você está logado na conta certa.
- Confirme que você abriu o workflow **Gerar APK Android**, e não apenas a lista geral de execuções.
- No Chrome do celular, ative **Versão para computador** no menu do navegador e tente de novo.
- Se mesmo assim não aparecer, a conta usada pode não ter permissão de escrita no repositório.

Durante a execução, o workflow, de forma resumida:

1. Baixa o projeto da branch escolhida.
2. Configura Node 22 e Java 21 (Temurin).
3. Instala o Capacitor 7 e cria o projeto Android na hora (não existe uma pasta `android/` permanente no repositório).
4. Copia para a pasta `www` somente os arquivos da allowlist `WWW_ALLOWLIST` (site/app, sem documentação, SQL nem arquivo morto).
5. Gera os ícones Android a partir de `santa-forca-app-icon.png`.
6. Decodifica a keystore dos segredos fora da área do projeto, injeta a assinatura fixa no projeto Android gerado e compila com `./gradlew assembleRelease`. No fim, confere a assinatura com o `apksigner` e apaga a keystore temporária.
7. Publica o resultado como artifact chamado **`Santa-Forca-APK`**.

Não feche a conta nem apague a execução enquanto ela estiver rodando. Se a página não atualizar, recarregue depois de alguns minutos.

---

## 3. Baixar o APK gerado

1. Na aba **Actions**, abra a execução mais recente de **Gerar APK Android** que terminou com ✓ verde.
2. Role até a seção **Artifacts**, no final da página da execução.
3. Toque em **`Santa-Forca-APK`** para baixar.
4. O GitHub baixa um arquivo **ZIP**. Isso é normal: o APK vem dentro dele.
5. Extraia o ZIP (no celular, use o gerenciador de arquivos ou um aplicativo de extração).
6. Dentro dele estará o arquivo **`Santa-Forca.apk`** (nome fixo, sem versão no nome). É esse arquivo que deve ser instalado.

Atenções:

- Baixe o artifact logo depois de gerar. Artifacts do GitHub expiram depois de um prazo; se já tiver expirado, gere o APK de novo pelo passo 2.
- Não renomeie o ZIP para `.apk`. É preciso extrair e usar o `Santa-Forca.apk` de dentro.
- Confira a data/hora da execução antes de baixar, para não instalar um APK antigo de uma execução anterior.

---

## 4. Instalar no celular Android

1. Se o download foi feito em outro aparelho, transfira o `Santa-Forca.apk` para o celular (cabo USB, Google Drive ou outro meio de sua confiança).
2. No celular, abra o gerenciador de arquivos e toque em **`Santa-Forca.apk`** (nome fixo, sem versão no nome).
3. Se o Android pedir permissão para instalar aplicativos dessa origem (Chrome, Arquivos etc.), toque em **Configurações**, ative **Permitir desta fonte** / **Instalar aplicativos desconhecidos** e volte.
4. Toque em **Instalar**.
5. Se aparecer um aviso do Play Protect dizendo que o aplicativo não foi reconhecido, isso é esperado para um APK instalado fora da Play Store. Como é um APK gerado do seu próprio repositório, toque em **Mais detalhes** → **Instalar mesmo assim**, se essa opção aparecer.
6. Abra o **Santa Força** e teste login e as funções principais com internet ligada.

### Atualizar instalando por cima

- Cada execução no GitHub Actions roda em uma máquina temporária nova, mas a **assinatura é sempre a mesma**: a keystore fixa guardada nos segredos do GitHub.
- O número interno de versão (`versionCode`) cresce a cada execução.
- Com a mesma assinatura e `versionCode` maior, o Android aceita instalar o APK novo **por cima** do anterior, sem desinstalar e sem perder os dados locais.
- **Exceção única:** a primeira instalação do APK assinado por cima de um APK **debug antigo** (assinado com chave de teste) exige desinstalar o antigo uma vez. Daí em diante, atualiza por cima.
- O resumo de cada execução no GitHub Actions mostra o SHA-256 do certificado de assinatura: ele tem que ser **o mesmo em toda execução**. Se mudar, a keystore dos segredos foi trocada e a atualização por cima volta a falhar.

Se mesmo assim a instalação por cima falhar:

1. Anote o login/senha que você usa no aplicativo (dados salvos só no aparelho podem ser apagados).
2. Desinstale o **Santa Força** antigo.
3. Instale o novo `Santa-Forca.apk`.
4. Abra o aplicativo e faça login novamente.

Dados que estão salvos no Supabase (na nuvem) não são apagados ao desinstalar. O que pode se perder é o que estava guardado apenas localmente no celular.

---

## 5. Assinatura fixa × Play Store

| Característica | APK atual (o que o workflow gera) | Publicação na Play Store |
|---|---|---|
| Comando usado | `./gradlew assembleRelease` | `bundleRelease` (gera `.aab`) |
| Assinatura | Keystore própria e permanente, guardada nos segredos do GitHub | A mesma keystore (chave de upload) |
| Instalar manualmente no celular | Sim | O `.aab` da Play Store não instala direto |
| Atualizar por cima da versão anterior | Funciona: mesma chave + `versionCode` crescente | Pela loja, com a mesma chave |
| Publicar na Google Play | Não é o formato da loja | Sim, é o formato exigido |

### Segredos de assinatura (obrigatórios)

Sem os quatro segredos abaixo a execução falha logo no início, com a lista do que falta:

- `ANDROID_KEYSTORE_BASE64` — o arquivo da keystore convertido para base64;
- `ANDROID_KEYSTORE_PASSWORD` — senha da keystore;
- `ANDROID_KEY_ALIAS` — alias da chave dentro da keystore;
- `ANDROID_KEY_PASSWORD` — senha da chave.

Cadastro: GitHub → repositório → **Settings → Secrets and variables → Actions → New repository secret**. A keystore decodificada fica só numa pasta temporária do runner, fora do projeto e do artifact, e é apagada no fim da execução. **Nunca** envie a keystore nem as senhas para o repositório, e guarde uma cópia de segurança da keystore em local seguro, fora do GitHub: sem ela, não há como assinar atualizações que instalem por cima.

### O que falta para publicar na Play Store

O workflow atual **não** publica nada (e só publica com decisão do dono). Para publicar oficialmente, seria necessário um trabalho separado:

1. Criar uma conta de desenvolvedor no Google Play Console.
2. Gerar o `.aab` com `bundleRelease`, assinado com a mesma keystore dos segredos.
3. Enviar o `.aab` pelo Play Console, preencher ficha da loja, classificação, privacidade etc., e aguardar a revisão do Google.

Atenção com a chave de assinatura:

- Se a keystore de produção for perdida e não houver recuperação pela Play Store, não será possível atualizar o aplicativo publicado; seria preciso publicar outro aplicativo.
- Quem tiver a keystore e as senhas pode assinar versões falsas do aplicativo. Trate esse arquivo como uma senha mestra.

Enquanto isso não for feito, o caminho oficial continua sendo o `Santa-Forca.apk` assinado descrito neste guia.

---

## 6. Erros comuns e o que fazer

### O workflow não aparece ou não tem botão “Run workflow”

- Confirme que o arquivo `.github/workflows/android-apk.yml` existe na branch `main` no GitHub.
- Confirme que você está logado com uma conta que tem acesso de escrita ao repositório.
- No celular, tente a **Versão para computador** do Chrome.
- Lembre: push sozinho não gera APK; a geração é manual.

### A execução ficou vermelha (✗)

1. Abra a execução e toque na etapa que falhou para ver o registro (log).
2. Leia a primeira mensagem de erro de verdade, não apenas as últimas linhas.
3. Erros conhecidos deste workflow:
   - **`Segredo(s) de assinatura ausente(s): ...`** → falta cadastrar algum dos quatro segredos de assinatura (`ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD`) em Settings → Secrets and variables → Actions. Sem eles o workflow para de propósito, para não gerar APK com assinatura trocada.
   - **`ERRO: santa-forca-app-icon.png não foi encontrado...`** → o ícone precisa estar na raiz do repositório, com esse nome exato. Envie o arquivo e gere de novo.
   - Falha ao baixar pacotes (npm/Gradle) ou erro de rede → pode ser instabilidade temporária. Use **Re-run jobs** na página da execução e tente outra vez.
   - Erro em etapa de compilação (`Compilar APK`) → geralmente indica problema no código enviado ou incompatibilidade de versão. Guarde o texto do erro para corrigir o projeto; gerar de novo sem mudar nada tende a repetir a falha.

### Terminou verde, mas não acho o APK

- O APK não fica na lista de arquivos do repositório. Ele fica dentro da execução, na seção **Artifacts**, com o nome **`Santa-Forca-APK`**.
- Se o artifact expirou ou a execução é antiga, gere um novo APK (passo 2) e baixe em seguida.

### Baixei um ZIP, não um APK

Normal. Extraia o ZIP e instale o **`Santa-Forca.apk`** (nome fixo, sem versão no nome) que está dentro. Não renomeie o ZIP.

### “Instalar aplicativos desconhecidos” / instalação bloqueada

O Android bloqueia por padrão instalações fora da Play Store. Autorize apenas o aplicativo que você usou para abrir o arquivo (Chrome ou Arquivos), em **Configurações → Instalar aplicativos desconhecidos**, e tente de novo.

### Aviso do Play Protect

Esperado para APK instalado fora da loja. Se o arquivo veio da execução do seu repositório, use **Mais detalhes → Instalar mesmo assim**. Se o Android bloquear totalmente, verifique se o arquivo baixado é mesmo o `Santa-Forca.apk` da execução mais recente e baixe novamente.

### “Aplicativo não instalado”, “pacote conflitante” ou erro de assinatura

Causas prováveis: o celular ainda tem um APK **debug antigo** instalado (desinstale uma única vez e instale o assinado; depois atualiza por cima — veja “Atualizar instalando por cima”), ou a keystore dos segredos foi trocada (confira se o SHA-256 do certificado no resumo da execução é o mesmo das execuções anteriores). Lembre que dados apenas locais podem ser apagados ao desinstalar; dados do Supabase permanecem.

### “Erro ao analisar o pacote” / pacote inválido

- O download pode ter vindo incompleto: baixe o artifact de novo e extraia outra vez.
- Confira se você está abrindo o `Santa-Forca.apk` extraído, e não o ZIP.
- Confira se há espaço livre suficiente no celular.

### Instalou, mas abriu a versão antiga

1. Confirme que as alterações foram enviadas para a `main` **antes** de rodar o workflow.
2. Confira se você baixou o artifact da execução mais recente (data/hora e commit).
3. Desinstale o aplicativo, instale o APK novo e abra de novo. Isso também limpa o cache local da versão anterior.

### O aplicativo abre, mas login/dados não funcionam

Isso normalmente não é problema do APK em si:

- Confirme que o celular está com internet.
- Confirme que o projeto Supabase está ativo e que a configuração publicada em `supabase-config.js` é a correta.
- Nunca coloque chave secreta (`service_role`/Secret key) no aplicativo ou no GitHub; no app vai apenas a chave pública/publishable.

### Ícone errado ou antigo na tela inicial

O ícone vem de `santa-forca-app-icon.png` na raiz. Se ele foi trocado, gere um novo APK, desinstale o antigo e instale o novo; alguns lançadores (launchers) mantêm o ícone em cache até a reinstalação.

### A Play Store recusou o arquivo

Esperado: a loja não aceita APK. É preciso o formato `.aab` assinado, conforme a seção 5 — e publicar só com decisão do dono.

---

## 7. Checklist rápido de cada nova versão de teste

- [ ] Alterações enviadas para a branch `main`
- [ ] `index.html` e `santa-forca-app-icon.png` na raiz do repositório
- [ ] Nenhum segredo/senha/keystore na raiz do projeto
- [ ] **Actions → Gerar APK Android → Run workflow** (branch `main`)
- [ ] Execução terminou com ✓ verde
- [ ] Artifact **`Santa-Forca-APK`** baixado e ZIP extraído
- [ ] `Santa-Forca.apk` instalado no celular (por cima do anterior; desinstalar só na primeira vez sobre um APK debug antigo)
- [ ] Login e funções principais testados no aparelho

---

*Documento criado a partir da leitura de `.github/workflows/android-apk.yml`, `README-INSTALACAO.md`, `GITHUB-DEPLOY.md`, `README.md` e `LEIA-ME.txt`. Nenhum código foi alterado. O build em si não foi executado nesta revisão; o resultado real deve ser confirmado na próxima execução do workflow e no teste no celular.*
