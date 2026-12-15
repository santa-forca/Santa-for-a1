/* Santa Força — testes de sf-aniversariantes.js (node teste-aniversariantes.js).
 * Cobre: cálculo de próximos, hoje, virada de ano, 29/02 (28/02 em ano não
 * bissexto), ordenação, janela 30/60, privacidade da idade, foto segura,
 * dedupe da geração de aviso e o registro no contrato SF_NOVIDADES. */
"use strict";
const assert = require("node:assert");

global.window = globalThis;
const mod = require("./sf-aniversariantes.js");
const { ehBissexto, diaCelebrado, proximoAniversario, prepararLista,
  fotoSegura, iniciais, rotuloQuando, criarGeradorAvisos, exemplosDemo } = mod._core;

let total = 0;
const ok = (cond, msg) => { total += 1; assert(cond, msg); };
const eq = (a, b, msg) => { total += 1; assert.strictEqual(a, b, msg); };
const d = (ano, mes, dia, hora = 12) => new Date(ano, mes - 1, dia, hora);

/* ---- bissexto / 29/02 ---- */
eq(ehBissexto(2024), true); eq(ehBissexto(2025), false);
eq(ehBissexto(2000), true); eq(ehBissexto(1900), false);
assert.deepStrictEqual(diaCelebrado(29, 2, 2025), { dia: 28, mes: 2, ajustado: true }); total += 1;
assert.deepStrictEqual(diaCelebrado(29, 2, 2028), { dia: 29, mes: 2, ajustado: false }); total += 1;
assert.deepStrictEqual(diaCelebrado(15, 6, 2025), { dia: 15, mes: 6, ajustado: false }); total += 1;

// Nascido em 29/02: em 2025 celebra 28/02 (hoje), em 2028 celebra 29/02.
let p = proximoAniversario(29, 2, d(2025, 2, 28));
eq(p.diasAte, 0, "29/02 celebrado hoje, 28/02/2025"); eq(p.ajustado, true); eq(p.diaCelebrado, 28);
p = proximoAniversario(29, 2, d(2025, 3, 1));
eq(p.ano, 2026, "passou 28/02/2025, próximo é 2026"); eq(p.diaCelebrado, 28);
p = proximoAniversario(29, 2, d(2027, 3, 1));
eq(p.ano, 2028); eq(p.diaCelebrado, 29, "2028 é bissexto: celebra 29/02"); eq(p.ajustado, false);
p = proximoAniversario(29, 2, d(2028, 2, 29));
eq(p.diasAte, 0, "hoje é 29/02/2028");

/* ---- hoje / amanhã / ontem / virada de ano ---- */
eq(proximoAniversario(15, 12, d(2026, 12, 15)).diasAte, 0, "hoje");
eq(rotuloQuando({ diasAte: 0 }), "Hoje");
eq(proximoAniversario(16, 12, d(2026, 12, 15)).diasAte, 1, "amanhã");
eq(rotuloQuando({ diasAte: 1 }), "Amanhã");
eq(rotuloQuando({ diasAte: 9 }), "Em 9 dias");
p = proximoAniversario(14, 12, d(2026, 12, 15));
eq(p.ano, 2027, "aniversário de ontem só volta ano que vem"); eq(p.diasAte, 364);
p = proximoAniversario(2, 1, d(2026, 12, 30));
eq(p.ano, 2027, "virada de ano"); eq(p.diasAte, 3);
eq(proximoAniversario(31, 12, d(2026, 12, 31, 23)).diasAte, 0, "hoje à noite ainda é hoje");
eq(proximoAniversario(1, 1, d(2026, 12, 31)).diasAte, 1, "amanhã é ano novo");
// inválidos
eq(proximoAniversario(31, 4, d(2026, 1, 1)), null, "31/04 não existe");
eq(proximoAniversario(0, 5, d(2026, 1, 1)), null);
eq(proximoAniversario(10, 13, d(2026, 1, 1)), null);
eq(proximoAniversario(null, null, d(2026, 1, 1)), null);

/* ---- prepararLista: janela, ordenação, dedupe, idade ---- */
const hoje = d(2026, 12, 15);
const rows = [
  { athlete_id: "a3", nome: "Carlos", apelido: "", foto: "", dia: 20, mes: 1, idade: 16 }, // 36 dias
  { athlete_id: "a1", nome: "Ana", apelido: "Aninha", foto: "", dia: 15, mes: 12, idade: 15 }, // hoje
  { athlete_id: "a2", nome: "Bia", apelido: "", foto: "", dia: 16, mes: 12, idade: 14 }, // amanhã
  { athlete_id: "a4", nome: "Davi", apelido: "", foto: "", dia: 10, mes: 6, idade: 17 }, // fora da janela
  { athlete_id: "a1", nome: "Ana duplicada", apelido: "", foto: "", dia: 15, mes: 12, idade: 15 },
  { athlete_id: "a5", nome: "Eva", apelido: "", foto: "", dia: 31, mes: 4, idade: 15 }, // inválida
  null, "lixo", {}
];
let lista = prepararLista(rows, { hoje, janelaDias: 60, mostrarIdadePara: () => true });
assert.deepStrictEqual(lista.map((i) => i.athleteId), ["a1", "a2", "a3"],
  "ordenado por proximidade, sem duplicar, fora da janela e inválido fora"); total += 1;
eq(lista[0].idade, 15, "ADM vê a idade que completa");
eq(lista[2].diasAte, 36, "20/01 a partir de 15/12 = 36 dias (virada de ano)");

lista = prepararLista(rows, { hoje, janelaDias: 30, mostrarIdadePara: () => true });
assert.deepStrictEqual(lista.map((i) => i.athleteId), ["a1", "a2"], "janela de 30 dias corta o de 36"); total += 1;

// Privacidade: atleta comum não vê idade de colega mesmo se a RPC mandar;
// a própria pessoa vê a dela.
lista = prepararLista(rows, { hoje, janelaDias: 60,
  mostrarIdadePara: (r) => r.athlete_id === "a2" });
eq(lista.find((i) => i.athleteId === "a1").idade, null, "idade do colega escondida");
eq(lista.find((i) => i.athleteId === "a2").idade, 14, "própria idade visível");
lista = prepararLista(rows, { hoje, janelaDias: 60 }); // sem callback: nunca mostra
ok(lista.every((i) => i.idade === null), "padrão seguro: sem idade");

// idade_atual é convertida para a que completa; idade absurda some.
lista = prepararLista([
  { athlete_id: "x1", nome: "X", dia: 16, mes: 12, idade_atual: 14 },
  { athlete_id: "x2", nome: "Y", dia: 15, mes: 12, idade_atual: 15 },
  { athlete_id: "x3", nome: "Z", dia: 17, mes: 12, idade: 999 }
], { hoje, janelaDias: 60, mostrarIdadePara: () => true });
eq(lista.find((i) => i.athleteId === "x1").idade, 15, "amanhã completa atual+1");
eq(lista.find((i) => i.athleteId === "x2").idade, 15, "hoje já completou");
eq(lista.find((i) => i.athleteId === "x3").idade, null, "idade absurda descartada");

// Empate de dia: ordem alfabética; 29/02 dentro da lista com ajuste.
lista = prepararLista([
  { athlete_id: "b2", nome: "Zeca", dia: 28, mes: 2, idade: 15 },
  { athlete_id: "b1", nome: "Alê", dia: 29, mes: 2, idade: 16 }
], { hoje: d(2025, 2, 20), janelaDias: 60, mostrarIdadePara: () => true });
assert.deepStrictEqual(lista.map((i) => i.nome), ["Alê", "Zeca"],
  "ambos celebram 28/02/2025; empate resolve pelo nome"); total += 1;
eq(lista[0].ajustado, true); eq(lista[0].diasAte, 8);
eq(prepararLista(null, { hoje }).length, 0, "sem linhas, lista vazia (estado vazio honesto)");
eq(prepararLista([], { hoje }).length, 0);

/* ---- foto segura / iniciais ---- */
eq(fotoSegura("data:image/png;base64,iVBORw0KGgo="), "data:image/png;base64,iVBORw0KGgo=");
eq(fotoSegura("https://exemplo.com/foto.jpg"), "https://exemplo.com/foto.jpg");
eq(fotoSegura("athletes/abc/foto.jpg"), "", "caminho privado de storage não vira foto");
eq(fotoSegura("javascript:alert(1)"), "");
eq(fotoSegura("http://exemplo.com/foto.jpg"), "", "http puro não");
eq(fotoSegura('data:image/svg+xml;base64,PHN2Zz4='), "", "svg embutido não");
eq(fotoSegura(""), ""); eq(fotoSegura(null), "");
eq(iniciais("Ana Beatriz Souza"), "AS"); eq(iniciais("Ana"), "A"); eq(iniciais(""), "SF");

/* ---- dedupe da geração de aviso ---- */
(async () => {
  let chamadas = 0;
  let agora = d(2026, 12, 15, 8);
  const gerar = criarGeradorAvisos(async () => { chamadas += 1; return 1; }, () => agora);
  // Duas chamadas simultâneas (tela + hook de login) = uma RPC só.
  const [r1, r2] = await Promise.all([gerar("conta-1"), gerar("conta-1")]);
  eq(chamadas, 1, "simultâneas deduplicadas"); ok(r1.gerado && r2.gerado, "ambas recebem o resultado");
  const r3 = await gerar("conta-1");
  eq(chamadas, 1, "mesma conta/dia não chama de novo"); eq(r3.motivo, "ja-chamado-hoje");
  await gerar("conta-2");
  eq(chamadas, 2, "outra conta chama (servidor deduplica entre contas)");
  agora = d(2026, 12, 16, 8);
  await gerar("conta-1");
  eq(chamadas, 3, "dia seguinte chama de novo");
  eq((await gerar("")).motivo, "sem-conta", "sem conta não chama");

  // Falha não marca como feito: tenta de novo na próxima abertura.
  let tentativas = 0;
  const gerarFalha = criarGeradorAvisos(async () => {
    tentativas += 1;
    if (tentativas === 1) throw new Error("RPC ainda não existe");
    return 0;
  }, () => d(2026, 12, 15, 8));
  eq((await gerarFalha("conta-1")).motivo, "erro");
  ok((await gerarFalha("conta-1")).gerado, "segunda tentativa chama a RPC");
  eq(tentativas, 2);

  /* ---- contrato SF_NOVIDADES + demo ---- */
  const entrada = globalThis.SF_NOVIDADES.find((n) => n.id === "aniversariantes");
  ok(entrada, "registrado em SF_NOVIDADES");
  eq(entrada.publico, "ambos");
  ok(entrada.titulo && entrada.descricao && entrada.icone.includes("<svg"), "titulo/descricao/icone svg");
  eq(typeof entrada.montar, "function");
  const exemplos = exemplosDemo(hoje);
  const listaDemo = prepararLista(exemplos, { hoje, janelaDias: 60, mostrarIdadePara: () => true });
  eq(listaDemo.length, 3, "demo: hoje + 2 próximos na janela de 60 (o de 80 dias fica fora)");
  eq(listaDemo[0].diasAte, 0, "demo tem aniversariante hoje");

  console.log(`teste-aniversariantes: ${total} verificações OK`);
})().catch((e) => { console.error(e); process.exit(1); });
