> **Documento histórico da versão 2.2.0** (ZIP e conta antigos). O repositório atual é `santa-forca/Santa-for-a1`, branch `main`, site em https://santa-forca.github.io/Santa-for-a1/ ; o APK é gerado pelo workflow `Gerar APK Android` e entregue como `Santa-Forca.apk`.

# Publicar Santa Força 2.2.0 no GitHub

1. Baixe `Santa-Forca-Gestao-Esportiva-2.2.0-Paraiba-Login.zip`.
2. Extraia o ZIP. Entre na pasta `Santa-Forca-2.2.0`.
3. Envie **o conteúdo dessa pasta** para a raiz do repositório GitHub (o `index.html`, `manifest.webmanifest`, imagens, JS, CSS, SQL e documentação devem ficar juntos na raiz publicada).
4. Faça o commit e confirme que `index.html` aparece na raiz do repositório.
5. Publique como site estático no Render ou serviço equivalente. Não há etapa de build: use diretório de publicação `.` quando a raiz do serviço já for a pasta do projeto.
6. Abra o endereço HTTPS publicado. O PWA e a persistência local precisam de origem HTTP/HTTPS; a prévia `content://` do ZArchiver não equivale à publicação.

## Quando criar o Supabase

Siga `AUTHENTICATION_SETUP.md`. Primeiro configure Auth e banco; depois adicione a Project URL e Publishable key em `supabase-config.js`. Não cole a Secret key ou `service_role` no GitHub.
