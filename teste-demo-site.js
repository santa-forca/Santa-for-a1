'use strict';
/* Santa Força — demonstração REMOVIDA do site e do aplicativo (15/12/2026).
 * Trava a remoção: nenhum botão/entrada de demo, demo.html só redireciona
 * para o index, sf-demo.js é guarda que recusa entrada, precache sem
 * demo.html e cache novo. Rode com: node teste-demo-site.js
 */
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const read = name => fs.readFileSync(path.join(__dirname, name), 'utf8');
let passed = 0;
function ok(label, condition) { assert.ok(condition, label); passed++; console.log('ok -', label); }
const demoJs = read('sf-demo.js');
const demoHtml = read('demo.html');
const index = read('index.html');
const sw = read('sw.js');
const auth = read('auth-supabase.js');
ok('sf-demo.js não cria botão de demonstração', !demoJs.includes('Ver demonstração') && !demoJs.includes('createElement'));
ok('sf-demo.js não cria conta fictícia', !demoJs.includes('demo: true') && !demoJs.includes('demo-atleta'));
ok('sf-demo.js recusa entrada direta', demoJs.includes('A demonstração foi removida'));
ok('demo.html só redireciona para o index', demoHtml.includes('url=./index.html') && !demoHtml.includes('Demonstração (somente leitura)'));
ok('index não tem botão de demonstração', !index.includes('Ver demonstração'));
ok('precache sem demo.html', !sw.includes('"./demo.html"'));
ok('cache subiu para v338', sw.includes('santa-forca-shell-v338'));
ok('erro de cadastro do servidor tem mensagem clara', auth.includes('erro interno ao criar seu perfil'));
ok('esqueci minha senha valida e-mail', auth.includes('O e-mail informado parece inválido'));
ok('login/cadastro/sininho continuam no index', index.includes('id="loginForm"') && index.includes('id="createAccountForm"') && index.includes('id="topNotifications"'));
ok('esqueci senha tem tela própria com e-mail próprio', index.includes('id="forgotPasswordForm"') && index.includes('id="forgotEmail"') && index.includes('Enviar link para meu e-mail') && index.includes('id="forgotBackToLogin"'));
ok('esqueci senha não usa campo do login para enviar', !index.includes('const email=$("loginEmail").value.trim();if(!email)') && index.includes('$("forgotEmail").value.trim()'));
ok('sucesso orienta não é spam e contatos', index.includes('Não é spam') && index.includes('adicione o remetente aos contatos'));
ok('nova senha tem digitar confirmar restaurar', index.includes('Digitar nova senha') && index.includes('Confirmar nova senha') && index.includes('>Restaurar senha</button>'));
ok('deep link do APK e site no retorno', auth.includes('br.com.santaforca.app://auth') && auth.includes('isNativePlatform'));
console.log('\n' + passed + ' verificações passaram.');
