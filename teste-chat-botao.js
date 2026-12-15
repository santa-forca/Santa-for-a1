/* Botão do chat visível para atleta e ADM logados (regressão: FAB
 * com display:none!important, ui-v2 escondendo e navChat nunca
 * reexibido após o login faziam o chat sumir da tela). */
const fs = require("fs");
const assert = require("assert");
const index = fs.readFileSync("index.html", "utf8");
const ui = fs.readFileSync("ui-v2.js", "utf8");
const chat = fs.readFileSync("sf-chat.js", "utf8");
let n = 0;
function ok(cond, nome) { assert(cond, nome); n++; console.log("ok - " + nome); }

ok(!/#chatFab\{display:none/.test(index), "FAB sem display:none permanente");
ok(/#chatFab\{display:grid!important/.test(index), "FAB visível (display grid)");
ok(/#chatFab\[hidden\]\{display:none!important\}/.test(index), "FAB some só com hidden (deslogado)");
ok(/id="chatFab"[^>]*>.*Chat/.test(index), "FAB com rótulo Chat visível");
ok(/chat-badge/.test(index) && /#chatFab \.chat-badge/.test(chat + index), "contador de não lidas no FAB");
ok(index.includes('getElementById("navChat");if(_nc)_nc.hidden=false'),
   "login reexibe o item Chat da barra inferior");
ok(index.includes('getElementById("chatFab");if(_cf)_cf.hidden=false'),
   "login reexibe o botão flutuante do chat");
ok(index.includes("_nc2.hidden=true") && index.includes("_cf2.hidden=true"),
   "logout esconde chat de novo");
ok(!ui.includes("if (fab) fab.hidden = true;"), "ui-v2 não esconde o FAB de logado");
ok(ui.includes("fab.hidden = !document.body.classList.contains('app-authenticated')"),
   "ui-v2 mostra o FAB só autenticado");
ok(/chatFab\.addEventListener\('click'.*showPage\('chat'\)/.test(index),
   "clique no FAB abre a página do chat");
ok(index.includes('data-chat-tab="group"') && index.includes('data-chat-tab="direct"'),
   "chat abre com grupo e conversa direta");
ok(/body:not\(\.app-authenticated\) #chatFab/.test(index),
   "sem login o chat continua escondido");
console.log("\n" + n + " verificações passaram.");
