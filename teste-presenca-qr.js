/* Teste da Presença por QR (sf-presenca-qr.js) — rodar: node teste-presenca-qr.js
 *
 * As matrizes abaixo são QRs REAIS gerados com encoder de teste
 * (qrcode-generator 2.0.4, Kazuhiko Arase, MIT) a partir dos payloads
 * indicados, embutidas como fixture para o teste rodar sem rede e sem
 * dependências. O decodificador exercitado é o jsQR embutido no
 * próprio sf-presenca-qr.js — o mesmo código que roda no aparelho.
 */
"use strict";
const assert = require("assert");

global.window = {};
const sf = require("./sf-presenca-qr.js");

let passaram = 0;
function ok(nome, fn) {
  return Promise.resolve()
    .then(fn)
    .then(() => { passaram++; console.log("ok - " + nome); })
    .catch((e) => { console.error("FALHOU - " + nome + "\n  " + (e && e.message)); process.exitCode = 1; });
}

/* Fixture 1: payload SF1:123e4567-e89b-12d3-a456-426614174000, EC M, 29x29 */
const PAYLOAD_1 = "SF1:123e4567-e89b-12d3-a456-426614174000";
const MATRIZ_1 = [
  "#######..#.#..#..###..#######",
  "#.....#.....#.###...#.#.....#",
  "#.###.#.#####...#..#..#.###.#",
  "#.###.#.##.###.###..#.#.###.#",
  "#.###.#.#...#.#...##..#.###.#",
  "#.....#.#..##..##.#...#.....#",
  "#######.#.#.#.#.#.#.#.#######",
  "........#.#....#....#........",
  "#.#####...##.#.####...#####..",
  ".####..##.##..#....####.#.#.#",
  "#.##..####.##..#......##..##.",
  ".#.#.#.#...##..##.##...##....",
  ".##.###.#.#.##.####.#..#.###.",
  ".##.#..#####..#....#.##.#...#",
  "....#.##...#...##...#....#.#.",
  ".#.#.#.####....#.......##..##",
  ".##...#...###..####.##.#.##..",
  "##.##..#...###.....#..#.#..#.",
  "#.######.##.####.#..#####.#..",
  "#.##.#.##..###..#.#.##.##...#",
  "#...######.#..##############.",
  "........#.#.#....##.#...#....",
  "#######...##...#...##.#.###..",
  "#.....#.####..#.#...#...##.#.",
  "#.###.#.####...####.#####.###",
  "#.###.#.#######.....##.#.#.##",
  "#.###.#.#..#..##......#.##.#.",
  "#.....#..##.#.....#.###.#..#.",
  "#######.#####.######...####.."
];
/* Fixture 2: payload SF1:9b2f4c1a-7d3e-4a5b-8c6d-1e2f3a4b5c6d, EC Q, 33x33 */
const PAYLOAD_2 = "SF1:9b2f4c1a-7d3e-4a5b-8c6d-1e2f3a4b5c6d";
const MATRIZ_2 = [
  "#######.#...##.#.########.#######",
  "#.....#...###..#.#..###...#.....#",
  "#.###.#..#..#...###.###...#.###.#",
  "#.###.#..#.#.#..#...#.##..#.###.#",
  "#.###.#.#.##...##.#..#.##.#.###.#",
  "#.....#.###..#.#.##.#.#.#.#.....#",
  "#######.#.#.#.#.#.#.#.#.#.#######",
  "..........#...###.#..####........",
  ".#######.##....#.##.#.#.#..##...#",
  "###..#...#...#.##.##.#.##.#..####",
  "....###.#.##..###.#.#......##....",
  "###.......###...#....##.#.##..###",
  ".####.#.#..##.#.#.#.....##..##...",
  "..##.#....#.#.###...####..##.##..",
  "#.....##....#.#..###.##.##.....#.",
  ".##.#..###.#######.###....#..####",
  "##.##.##.##.####.###....#...#....",
  ".#.#.#.####...#.##.#####.###..#.#",
  "##.####.####.##.##....#..#.#####.",
  "###..#.##..#..#.....##..#.##..#..",
  "#.#..######.####....#.#....###..#",
  "##..##..####...##....#.####..###.",
  "#..####......#.#.##.#....#....##.",
  "#......#..#.#.....#..##.#..#..#..",
  "#...#.##.###.######.#.#.#####...#",
  "........#####.#.#.##.#.##...#..##",
  "#######.##..#.#.#...#####.#.#....",
  "#.....#.####.###.##.##..#...#.##.",
  "#.###.#.#..#.#####.#.#..######.##",
  "#.###.#.#######.....##.#.#.###..#",
  "#.###.#.##.#########.##.#.#..##..",
  "#.....#.#.##..###..####.......#..",
  "#######..##.##.#..##...#######.#."
];

/* Desenha a matriz como pixels RGBA (como um frame de câmera). */
function renderizar(matriz, opcoes = {}) {
  const { escala = 8, margem = 4, inverter = false, rotacoes = 0, dano = 0 } = opcoes;
  let g = matriz.map((linha) => linha.split(""));
  for (let i = 0; i < rotacoes; i++) g = g[0].map((_, c) => g.map((linha) => linha[c]).reverse());
  if (dano) {
    let semente = 42;
    const rnd = () => { semente = (semente * 1103515245 + 12345) % 2147483648; return semente / 2147483648; };
    for (let i = 0; i < dano; i++) {
      const r = 9 + Math.floor(rnd() * 12), c = 9 + Math.floor(rnd() * 12);
      g[r][c] = g[r][c] === "#" ? "." : "#";
    }
  }
  const n = g.length, W = (n + margem * 2) * escala;
  const data = new Uint8ClampedArray(W * W * 4);
  for (let y = 0; y < W; y++) for (let x = 0; x < W; x++) {
    const mr = Math.floor(y / escala) - margem, mc = Math.floor(x / escala) - margem;
    let escuro = mr >= 0 && mc >= 0 && mr < n && mc < n && g[mr][mc] === "#";
    if (inverter) escuro = !escuro;
    const v = escuro ? 0 : 255, o = (y * W + x) * 4;
    data[o] = data[o + 1] = data[o + 2] = v; data[o + 3] = 255;
  }
  return { data, largura: W, altura: W };
}

/* Simula foto em ângulo: projeta o QR num quadrilátero (perspectiva)
 * sobre fundo cinza, amostrando pela homografia inversa. */
function renderizarPerspectiva(matriz) {
  const W = 480, n = matriz.length, margem = 4, total = n + margem * 2;
  const cantos = [[70, 40], [430, 90], [390, 440], [40, 380]]; // TL TR BR BL
  // Homografia do quadrado unitário para os cantos (resolve 8x8 simples
  // via eliminação gaussiana) e sua inversa 3x3.
  const A = [], b = [];
  const unit = [[0, 0], [1, 0], [1, 1], [0, 1]];
  for (let i = 0; i < 4; i++) {
    const [u, v] = unit[i], [X, Y] = cantos[i];
    A.push([u, v, 1, 0, 0, 0, -u * X, -v * X]); b.push(X);
    A.push([0, 0, 0, u, v, 1, -u * Y, -v * Y]); b.push(Y);
  }
  for (let col = 0; col < 8; col++) {
    let piv = col;
    for (let r = col + 1; r < 8; r++) if (Math.abs(A[r][col]) > Math.abs(A[piv][col])) piv = r;
    [A[col], A[piv]] = [A[piv], A[col]]; [b[col], b[piv]] = [b[piv], b[col]];
    for (let r = 0; r < 8; r++) {
      if (r === col) continue;
      const f = A[r][col] / A[col][col];
      for (let c = col; c < 8; c++) A[r][c] -= f * A[col][c];
      b[r] -= f * b[col];
    }
  }
  const h = b.map((v, i) => v / A[i][i]);
  const H = [[h[0], h[1], h[2]], [h[3], h[4], h[5]], [h[6], h[7], 1]];
  const det =
    H[0][0] * (H[1][1] * H[2][2] - H[1][2] * H[2][1]) -
    H[0][1] * (H[1][0] * H[2][2] - H[1][2] * H[2][0]) +
    H[0][2] * (H[1][0] * H[2][1] - H[1][1] * H[2][0]);
  const inv = [
    [(H[1][1] * H[2][2] - H[1][2] * H[2][1]) / det, (H[0][2] * H[2][1] - H[0][1] * H[2][2]) / det, (H[0][1] * H[1][2] - H[0][2] * H[1][1]) / det],
    [(H[1][2] * H[2][0] - H[1][0] * H[2][2]) / det, (H[0][0] * H[2][2] - H[0][2] * H[2][0]) / det, (H[0][2] * H[1][0] - H[0][0] * H[1][2]) / det],
    [(H[1][0] * H[2][1] - H[1][1] * H[2][0]) / det, (H[0][1] * H[2][0] - H[0][0] * H[2][1]) / det, (H[0][0] * H[1][1] - H[0][1] * H[1][0]) / det]
  ];
  const data = new Uint8ClampedArray(W * W * 4);
  for (let y = 0; y < W; y++) for (let x = 0; x < W; x++) {
    const w = inv[2][0] * x + inv[2][1] * y + inv[2][2];
    const u = (inv[0][0] * x + inv[0][1] * y + inv[0][2]) / w;
    const v = (inv[1][0] * x + inv[1][1] * y + inv[1][2]) / w;
    let valor = 190; // fundo
    if (u >= 0 && u < 1 && v >= 0 && v < 1) {
      const mc = Math.floor(u * total) - margem, mr = Math.floor(v * total) - margem;
      valor = mr >= 0 && mc >= 0 && mr < n && mc < n && matriz[mr][mc] === "#" ? 10 : 245;
    }
    const o = (y * W + x) * 4;
    data[o] = data[o + 1] = data[o + 2] = valor; data[o + 3] = 255;
  }
  return { data, largura: W, altura: W };
}

(async () => {
  await ok("contrato: registra novidade presenca-qr só para ADM", () => {
    const lista = global.window.SF_NOVIDADES;
    assert.strictEqual(lista.length, 1);
    assert.strictEqual(lista[0].id, "presenca-qr");
    assert.strictEqual(lista[0].publico, "adm");
    assert.strictEqual(typeof lista[0].montar, "function");
    assert.ok(lista[0].icone.includes("currentColor"));
    assert.ok(lista[0].titulo && lista[0].descricao);
  });

  await ok("decodificador lê QR gerado (fixture 1, EC M)", () => {
    const img = renderizar(MATRIZ_1);
    assert.strictEqual(sf.decodePixels(img.data, img.largura, img.altura), PAYLOAD_1);
  });

  await ok("decodificador lê QR gerado (fixture 2, EC Q)", () => {
    const img = renderizar(MATRIZ_2);
    assert.strictEqual(sf.decodePixels(img.data, img.largura, img.altura), PAYLOAD_2);
  });

  await ok("decodificador lê girado 90/180/270 graus", () => {
    for (const rotacoes of [1, 2, 3]) {
      const img = renderizar(MATRIZ_1, { rotacoes });
      assert.strictEqual(sf.decodePixels(img.data, img.largura, img.altura), PAYLOAD_1, "rotação " + rotacoes);
    }
  });

  await ok("decodificador lê invertido, pequeno e com margem curta", () => {
    let img = renderizar(MATRIZ_1, { inverter: true });
    assert.strictEqual(sf.decodePixels(img.data, img.largura, img.altura), PAYLOAD_1);
    img = renderizar(MATRIZ_1, { escala: 3 });
    assert.strictEqual(sf.decodePixels(img.data, img.largura, img.altura), PAYLOAD_1);
    img = renderizar(MATRIZ_1, { escala: 5, margem: 2 });
    assert.strictEqual(sf.decodePixels(img.data, img.largura, img.altura), PAYLOAD_1);
  });

  await ok("decodificador lê com módulos danificados (correção de erro)", () => {
    const img = renderizar(MATRIZ_1, { dano: 25 });
    assert.strictEqual(sf.decodePixels(img.data, img.largura, img.altura), PAYLOAD_1);
  });

  await ok("decodificador lê em perspectiva (foto em ângulo)", () => {
    const img = renderizarPerspectiva(MATRIZ_1);
    assert.strictEqual(sf.decodePixels(img.data, img.largura, img.altura), PAYLOAD_1);
  });

  await ok("decodificador devolve null sem QR (não inventa leitura)", () => {
    const data = new Uint8ClampedArray(200 * 200 * 4).fill(255);
    assert.strictEqual(sf.decodePixels(data, 200, 200), null);
    assert.strictEqual(sf.decodePixels(null, 0, 0), null);
  });

  await ok("validação de payload do QR", () => {
    assert.deepStrictEqual(sf.parsePayload(PAYLOAD_1),
      { ok: true, token: "123e4567-e89b-12d3-a456-426614174000" });
    assert.deepStrictEqual(sf.parsePayload("  SF1:123E4567-E89B-12D3-A456-426614174000  "),
      { ok: true, token: "123e4567-e89b-12d3-a456-426614174000" });
    for (const invalido of [
      "", "   ", null, undefined, 42,
      "https://exemplo.com/123e4567-e89b-12d3-a456-426614174000",
      "SF2:123e4567-e89b-12d3-a456-426614174000",
      "SF1:nao-e-uuid",
      "SF1:123e4567-e89b-12d3-a456-42661417400",   // curto
      "SF1:123e4567-e89b-12d3-a456-4266141740000", // longo
      "SF1:123e4567e89b12d3a456426614174000",      // sem hífens
      "123e4567-e89b-12d3-a456-426614174000",      // QR sem prefixo: recusa
      "SF1:123e4567-e89b-12d3-a456-426614174000 extra"
    ]) {
      assert.strictEqual(sf.parsePayload(invalido).ok, false, JSON.stringify(invalido));
    }
  });

  await ok("entrada manual: mesma validação, aceita código sem prefixo", () => {
    const manual = { manual: true };
    assert.deepStrictEqual(sf.parsePayload("123e4567-e89b-12d3-a456-426614174000", manual),
      { ok: true, token: "123e4567-e89b-12d3-a456-426614174000" });
    assert.deepStrictEqual(sf.parsePayload(PAYLOAD_1, manual),
      { ok: true, token: "123e4567-e89b-12d3-a456-426614174000" });
    assert.deepStrictEqual(sf.parsePayload(" SF1: 123E4567-E89B-12D3-A456-426614174000 ", manual),
      { ok: true, token: "123e4567-e89b-12d3-a456-426614174000" });
    for (const invalido of ["", "abc", "SF1:xyz", "123e4567-e89b-12d3-a456"]) {
      assert.strictEqual(sf.parsePayload(invalido, manual).ok, false, JSON.stringify(invalido));
    }
  });

  await ok("eventos de hoje: só hoje, sem arquivado, ordenado por hora", () => {
    const hoje = "2026-12-15";
    const eventos = sf.eventosDeHoje({
      trainings: [
        { id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", name: "Noite", date: hoje, time: "19:00", place: "Quadra" },
        { id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", name: "Manhã", date: hoje, time: "08:00", place: "Quadra" },
        { id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc", name: "Ontem", date: "2026-12-14", time: "08:00" },
        { id: "dddddddd-dddd-4ddd-8ddd-dddddddddddd", name: "Arquivado", date: hoje, time: "07:00", archivedAt: "2026-12-15T00:00:00Z" },
        { id: "demo-1", name: "Exemplo", date: hoje, time: "06:00" }
      ],
      games: [
        { id: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee", opponent: "Rival", date: hoje, time: "15:30", place: "Ginásio" },
        { id: "ffffffff-ffff-4fff-8fff-ffffffffffff", opponent: "Amanhã", date: "2026-12-16", time: "15:30" }
      ]
    }, hoje);
    assert.deepStrictEqual(eventos.map((e) => e.tipo + ":" + e.rotulo), [
      "treino:Treino: Manhã",
      "jogo:Jogo: Santa Força × Rival",
      "treino:Treino: Noite"
    ]);
    assert.deepStrictEqual(sf.eventosDeHoje({}, hoje), []);
    assert.deepStrictEqual(sf.eventosDeHoje(null, hoje), []);
  });

  await ok("eventos de hoje aceita linhas cruas do servidor", () => {
    const hoje = "2026-12-15";
    const eventos = sf.eventosDeHoje({
      trainings: [{ id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", title: "Fundamentos", training_date: hoje, training_time: "18:30:00", place: "Quadra", archived_at: null }],
      games: [{ id: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee", opponent: "Rival", game_date: hoje, game_time: "20:00:00", place: "Ginásio" }]
    }, hoje);
    assert.strictEqual(eventos.length, 2);
    assert.strictEqual(eventos[0].meta, "18:30 · Quadra");
    assert.strictEqual(eventos[1].tipo, "jogo");
  });

  const EVENTO = { tipo: "treino", id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", rotulo: "Treino: Fundamentos" };
  const TOKEN = "123e4567-e89b-12d3-a456-426614174000";

  await ok("registro chama a RPC com os parâmetros do contrato", async () => {
    const chamadas = [];
    const client = { rpc: async (nome, params) => {
      chamadas.push([nome, params]);
      return { data: { ok: true, atleta_nome: "Maria Exemplo", ja_registrado: false, mensagem: "" }, error: null };
    } };
    const sessao = sf.criarSessao();
    const r = await sf.registrarPresenca({ client, token: TOKEN, evento: EVENTO, sessao });
    assert.strictEqual(r.ok, true);
    assert.strictEqual(r.nome, "Maria Exemplo");
    assert.strictEqual(r.jaRegistrado, false);
    assert.deepStrictEqual(chamadas, [["sf_registrar_presenca_qr",
      { p_token: TOKEN, p_evento_tipo: "treino", p_evento_id: EVENTO.id }]]);
    assert.strictEqual(sessao.tamanho(), 1);
  });

  await ok("ler de novo: servidor diz já registrado e a lista não duplica", async () => {
    let vezes = 0;
    const client = { rpc: async () => {
      vezes++;
      return { data: { ok: true, atleta_nome: "Maria Exemplo", ja_registrado: vezes > 1, mensagem: "" }, error: null };
    } };
    const sessao = sf.criarSessao();
    const r1 = await sf.registrarPresenca({ client, token: TOKEN, evento: EVENTO, sessao });
    const r2 = await sf.registrarPresenca({ client, token: TOKEN, evento: EVENTO, sessao });
    assert.strictEqual(r1.jaRegistrado, false);
    assert.strictEqual(r2.ok, true);
    assert.strictEqual(r2.jaRegistrado, true);
    assert.strictEqual(r2.novoNaSessao, false);
    assert.strictEqual(sessao.tamanho(), 1);
    assert.strictEqual(sessao.lista()[0].jaRegistrado, true);
  });

  await ok("dedupe de sessão: leituras simultâneas do mesmo código = 1 RPC", async () => {
    let vezes = 0;
    const client = { rpc: async () => {
      vezes++;
      await new Promise((resolve) => setTimeout(resolve, 30));
      return { data: { ok: true, atleta_nome: "Maria Exemplo", ja_registrado: false }, error: null };
    } };
    const sessao = sf.criarSessao();
    const [a, b, c] = await Promise.all([
      sf.registrarPresenca({ client, token: TOKEN, evento: EVENTO, sessao }),
      sf.registrarPresenca({ client, token: TOKEN, evento: EVENTO, sessao }),
      sf.registrarPresenca({ client, token: TOKEN, evento: EVENTO, sessao })
    ]);
    assert.strictEqual(vezes, 1);
    assert.ok(a.ok && b.ok && c.ok);
    assert.strictEqual(sessao.tamanho(), 1);
  });

  await ok("mesmo atleta em outro evento do dia é outra confirmação", async () => {
    const client = { rpc: async () => ({ data: { ok: true, atleta_nome: "Maria Exemplo", ja_registrado: false }, error: null }) };
    const sessao = sf.criarSessao();
    const jogo = { tipo: "jogo", id: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee", rotulo: "Jogo: Santa Força × Rival" };
    await sf.registrarPresenca({ client, token: TOKEN, evento: EVENTO, sessao });
    await sf.registrarPresenca({ client, token: TOKEN, evento: jogo, sessao });
    assert.strictEqual(sessao.tamanho(), 2);
  });

  await ok("recusa do servidor mostra a mensagem dele e não entra na lista", async () => {
    const client = { rpc: async () => ({ data: { ok: false, atleta_nome: null, ja_registrado: false, mensagem: "Carteirinha não reconhecida." }, error: null }) };
    const sessao = sf.criarSessao();
    const r = await sf.registrarPresenca({ client, token: TOKEN, evento: EVENTO, sessao });
    assert.strictEqual(r.ok, false);
    assert.strictEqual(r.mensagem, "Carteirinha não reconhecida.");
    assert.strictEqual(sessao.tamanho(), 0);
  });

  await ok("erros viram pt-BR honesto, sem texto técnico", async () => {
    const sessao = sf.criarSessao();
    const casos = [
      [{ rpc: async () => ({ data: null, error: { code: "PGRST202", message: "Could not find the function public.sf_registrar_presenca_qr in the schema cache" } }) }, /ainda não foi ativado/],
      [{ rpc: async () => ({ data: null, error: { code: "42501", message: "permission denied for function" } }) }, /não tem permissão/],
      [{ rpc: async () => { throw new Error("Failed to fetch"); } }, /Sem conexão/],
      [{ rpc: async () => ({ data: null, error: null }) }, /não confirmou/],
      [null, /conexão com a conta não carregou/]
    ];
    for (const [client, esperado] of casos) {
      const r = await sf.registrarPresenca({ client, token: TOKEN, evento: EVENTO, sessao });
      assert.strictEqual(r.ok, false);
      assert.ok(esperado.test(r.mensagem), r.mensagem);
      assert.ok(!/PGRST|schema|permission denied|Failed to fetch/i.test(r.mensagem), r.mensagem);
    }
    assert.strictEqual(sessao.tamanho(), 0);
  });

  console.log("\n" + passaram + " testes passaram" + (process.exitCode ? " (com falhas acima)" : ""));
})();
