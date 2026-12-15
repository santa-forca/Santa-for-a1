> **Documento histórico da versão 2.2.6.** Não descreve o estado atual: hoje o tema é preto, vermelho e branco (logo nova (escudo SANTA FORÇA branco sobre preto, bola vermelha, igreja/cacto/estrela brancos)); dados e módulos na nuvem (Supabase); demonstração somente no site — o aplicativo nativo (APK) não tem modo demonstração, e a versão vigente está em `manifest.webmanifest`. O texto abaixo fica como registro daquela entrega.

# Santa Força — Gestão Esportiva 2.2.6

PWA mobile-first do projeto social Santa Força. Esta versão continua o projeto existente e mantém a identidade visual preta e dourada, com os elementos originais da Paraíba.

## Ajustes desta versão

- **Atletas:** a área principal passa a ser a ficha individual. O cadastro reúne nome completo, data de nascimento/idade calculada, categoria, modalidade, posição, altura, contato, foto e observações. A foto é armazenada em bucket privado do Supabase. A ficha exibe um resumo da frequência e as participações recentes registradas no calendário de treinos.
- **Frequência:** a lógica e os registros existentes foram preservados. Foram feitos somente ajustes de apresentação visual.
- **Biblioteca de exercícios:** o administrador pode publicar nome, modalidade, categoria, duração, posições indicadas, descrição e vídeo próprio. O arquivo é enviado ao bucket privado e apresentado aos atletas por URL assinada. Os atletas autenticados consultam os exercícios publicados.
- **Escalação:** a escalação exige a seleção de um jogo/evento já cadastrado no calendário e grava o vínculo na coluna `team_lineups.game_id`.
- **Placar ao vivo:** o administrador inicia o placar a partir de um evento existente. Ao finalizar, o resultado atualiza o mesmo registro em `public.games`, sem criar uma partida duplicada.
- **Quadro tático:** foi retirado da navegação e das páginas criadas pelo módulo. Os dados antigos do quadro tático não são apagados do armazenamento local.
- **Assistente esportivo:** consulta exercícios publicados e os próximos treinamentos/eventos disponíveis. Para perguntas sobre regras sem regulamento oficial cadastrado, informa que não encontrou uma fonte confiável em vez de inventar uma resposta.

## Dependências do Supabase

Antes de usar os novos campos e o envio de vídeos em uma conta real, revise e aplique, com backup prévio, o arquivo `MIGRACAO-2.2.6-PERFIS-BIBLIOTECA.sql` no projeto Supabase. Ele acrescenta:

- `athletes.modality`, `athletes.position`, `athletes.photo_path` e garante a coluna `athletes.height`;
- `exercise_library.modality` e `exercise_library.video_path`;
- configuração do bucket privado `sf-team-media` para imagens e vídeos MP4, WEBM e MOV até 50 MB;
- políticas de leitura de exercícios publicados e gravação administrativa.

A tabela `team_lineups` já contém `game_id` no esquema fornecido. A migração não cria uma tabela paralela de eventos nem altera dados de jogos existentes.

**Não execute `supabase_setup.sql` inteiro em um banco já utilizado.** Esse arquivo é a referência de instalação para uma base nova. Para atualizar uma base existente, revise o esquema e aplique somente a migração 2.2.6 quando as tabelas `athletes`, `exercise_library`, `team_lineups`, `games`, o bucket `sf-team-media` e as tabelas `public.team_media` e `public.team_documents`, além das funções `public.is_sf_admin()` e `public.sf_owns_athlete(uuid)` estiverem presentes.

## Limites conhecidos

- Não houve conexão com o Supabase remoto nesta entrega. Portanto, não foram validados login real, permissões RLS, upload, reprodução de vídeo, persistência ou atualização do placar no banco real.
- O envio de vídeo exige conta administrativa conectada, conexão com a internet e bucket configurado. Limite do aplicativo: 50 MB por vídeo. O seletor usa `capture="environment"` quando o navegador Android oferece gravação pela câmera; o comportamento depende do navegador/dispositivo.
- As fotos aceitas são JPG, PNG e WEBP de até 2 MB. Os objetos ficam privados e o aplicativo solicita URLs assinadas.
- O assistente não usa IA generativa nem substitui o treinador. Nesta versão, ele consulta registros oficiais de exercícios, treinamentos e jogos; regras sem fonte oficial cadastrada são recusadas.
- Estatísticas, avaliações, planos de treinamento, competições complementares, galeria, documentos e lembretes ainda possuem partes locais e não devem ser considerados totalmente sincronizados.
- Os recursos visíveis aos atletas dependem das políticas RLS existentes. O atleta consulta apenas a própria ficha e frequência, além de exercícios publicados e escalações/eventos liberados.

## Arquivos principais alterados

- `index.html`: cadastro central de atletas, foto, histórico de participação, atalhos dos atletas, visibilidade de páginas e ajustes visuais da frequência.
- `modules-v21.js` e o bloco inline correspondente em `index.html`: biblioteca de vídeos, escalações por evento, placar vinculado ao calendário e assistente baseado no conteúdo oficial.
- `sf-cloud-app.js`: mapeamento/salvamento dos novos campos do atleta e atualização do jogo selecionado ao finalizar o placar.
- `sf-data-supabase.js`: upload de mídia e criação/remoção de URLs/arquivos privados.
- `supabase_setup.sql`: esquema de referência atualizado para instalações novas.
- `MIGRACAO-2.2.6-PERFIS-BIBLIOTECA.sql`: migração para bancos existentes.
- `sw.js` e `manifest.webmanifest`: versão/cache PWA 2.2.6.
- `README-INSTALACAO.md` e `TESTES-2.2.6.md`: instruções e roteiro de verificação.

## Validação desta entrega

Foram verificados a sintaxe dos arquivos JavaScript externos e dos scripts inline de `index.html`, a coerência básica das referências aos módulos, e a integridade do ZIP final. Isso é validação estática; não comprova o comportamento em aparelho real nem a integração com o Supabase remoto. Execute o roteiro de `TESTES-2.2.6.md` antes de inserir dados reais dos participantes.
