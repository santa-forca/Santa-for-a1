/* Santa Força — arquivo de compatibilidade, sem runtime próprio.
 *
 * Este arquivo NÃO é carregado pelo index.html (não há <script> para ele) e
 * não contém código executável: nenhuma lógica local legada, nenhum aviso
 * guardado no aparelho, nenhum tema antigo e nenhum diálogo/controle nativo.
 * Ele é mantido apenas porque o sw.js ainda o lista no PRECACHE — apagá-lo
 * sem tirar essa referência faria o cache.addAll() falhar e o service
 * worker não instalaria.
 *
 * O comportamento atual é online: o runtime vive no index.html junto de
 * supabase-config.js, auth-supabase.js, sf-data-supabase.js e
 * sf-cloud-app.js (dados/avisos no Supabase), com o tema preto/azul/branco.
 * Não adicione lógica aqui; qualquer mudança vai nesses arquivos.
 */
