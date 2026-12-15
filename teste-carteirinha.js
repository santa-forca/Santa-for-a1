/* Teste da carteirinha (node teste-carteirinha.js).
 * Inclui um DECODIFICADOR QR de teste, escrito pelo caminho inverso do
 * encoder: lê format info (confere BCH), desmascara, lê o zigue-zague,
 * deintercala os blocos, confere a síndrome Reed–Solomon (zero) e
 * reconstrói o payload byte-mode. Se o QR gerado não decodificar de
 * volta para o texto original, o teste falha. */
"use strict";
const assert = require("assert");

global.window = globalThis;
global.document = {
  head: { appendChild() {} },
  getElementById: () => null,
  createElement: () => ({})
};

const cart = require("./sf-carteirinha.js");

let passed = 0;
function ok(name, fn) {
  return Promise.resolve().then(fn).then(() => {
    passed++; console.log("PASS", name);
  });
}

/* ============ decodificador QR (teste) ============ */
const GF_EXP = new Array(512), GF_LOG = new Array(256);
(() => {
  let x = 1;
  for (let i = 0; i < 255; i++) { GF_EXP[i] = x; GF_LOG[x] = i; x <<= 1; if (x & 0x100) x ^= 0x11d; }
  for (let j = 255; j < 512; j++) GF_EXP[j] = GF_EXP[j - 255];
})();
const gfMul = (a, b) => (a && b ? GF_EXP[GF_LOG[a] + GF_LOG[b]] : 0);

// Tabela nível M conferida contra os totais conhecidos de codewords/versão.
const TOTAL_CW = [null, 26, 44, 70, 100, 134, 172, 196, 242, 292, 346];
const ALIGN = [null, [], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34],
  [6, 22, 38], [6, 24, 42], [6, 26, 46], [6, 28, 50]];

function functionMap(version, size) {
  const fn = Array.from({ length: size }, () => new Array(size).fill(false));
  const mark = (x, y) => { if (x >= 0 && x < size && y >= 0 && y < size) fn[y][x] = true; };
  for (let i = 0; i < size; i++) { mark(6, i); mark(i, 6); }
  for (const [cx, cy] of [[3, 3], [size - 4, 3], [3, size - 4]])
    for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) mark(cx + dx, cy + dy);
  const centers = ALIGN[version];
  for (const cy of centers) for (const cx of centers) {
    const corner = (cx === centers[0] && cy === centers[0]) ||
      (cx === centers[0] && cy === centers[centers.length - 1]) ||
      (cx === centers[centers.length - 1] && cy === centers[0]);
    if (corner) continue;
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) mark(cx + dx, cy + dy);
  }
  for (let i = 0; i < 9; i++) { mark(8, i); mark(i, 8); }
  for (let i = 0; i < 8; i++) { mark(size - 1 - i, 8); mark(8, size - 1 - i); }
  mark(8, size - 8);
  if (version >= 7)
    for (let i = 0; i < 18; i++) {
      mark(size - 11 + (i % 3), Math.floor(i / 3));
      mark(Math.floor(i / 3), size - 11 + (i % 3));
    }
  return fn;
}

function maskBit(mask, x, y) {
  switch (mask) {
    case 0: return (x + y) % 2 === 0;
    case 1: return y % 2 === 0;
    case 2: return x % 3 === 0;
    case 3: return (x + y) % 3 === 0;
    case 4: return (Math.floor(y / 2) + Math.floor(x / 3)) % 2 === 0;
    case 5: return ((x * y) % 2 + (x * y) % 3) === 0;
    case 6: return (((x * y) % 2 + (x * y) % 3) % 2) === 0;
    default: return (((x + y) % 2 + (x * y) % 3) % 2) === 0;
  }
}

function bchRemainder(value, generator, deg) {
  let rem = value;
  for (let i = 0; i < deg; i++) rem = (rem << 1) ^ ((rem >>> (deg - 1)) * generator);
  return rem;
}

function decodeQr(qr) {
  const { version, size, modules } = qr;
  assert.strictEqual(size, version * 4 + 17);
  // Finders, timing e módulo escuro
  for (const [cx, cy] of [[3, 3], [size - 4, 3], [3, size - 4]]) {
    assert.strictEqual(modules[cy][cx], true, "centro do finder escuro");
    assert.strictEqual(modules[cy - 3][cx - 3], true, "borda do finder escura");
    assert.strictEqual(modules[cy - 2][cx], false, "anel do finder claro");
  }
  for (let i = 8; i < size - 8; i++) {
    // onde um padrão de alinhamento cruza a linha de timing, ele manda
    if (ALIGN[version].some(c => c !== 6 && Math.abs(i - c) <= 2)) continue;
    assert.strictEqual(modules[6][i], i % 2 === 0, "timing em x=" + i);
    assert.strictEqual(modules[i][6], i % 2 === 0, "timing em y=" + i);
  }
  assert.strictEqual(modules[size - 8][8], true, "módulo escuro");
  // Format info: duas cópias iguais, BCH válido, nível M (00)
  let fmt = 0;
  for (let i = 0; i <= 5; i++) if (modules[i][8]) fmt |= 1 << i;
  if (modules[7][8]) fmt |= 1 << 6;
  if (modules[8][8]) fmt |= 1 << 7;
  if (modules[8][7]) fmt |= 1 << 8;
  for (let i = 9; i < 15; i++) if (modules[8][14 - i]) fmt |= 1 << i;
  let fmt2 = 0;
  for (let i = 0; i < 8; i++) if (modules[8][size - 1 - i]) fmt2 |= 1 << i;
  for (let i = 8; i < 15; i++) if (modules[size - 15 + i][8]) fmt2 |= 1 << i;
  assert.strictEqual(fmt, fmt2, "cópias do format info iguais");
  const unmasked = fmt ^ 0x5412;
  assert.strictEqual(bchRemainder(unmasked >>> 10, 0x537, 10), unmasked & 0x3ff, "BCH do format info");
  const data5 = unmasked >>> 10;
  assert.strictEqual(data5 >>> 3, 0, "nível de correção M (00)");
  const mask = data5 & 7;
  // Version info
  if (version >= 7) {
    let vbits = 0;
    for (let i = 0; i < 18; i++)
      if (modules[Math.floor(i / 3)][size - 11 + (i % 3)]) vbits |= 1 << i;
    assert.strictEqual(vbits >>> 12, version, "version info = versão");
    assert.strictEqual(bchRemainder(version, 0x1f25, 12), vbits & 0xfff, "BCH do version info");
  }
  // Lê bits de dados desmascarando, em zigue-zague
  const fn = functionMap(version, size);
  const bits = [];
  let upward = true;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let vert = 0; vert < size; vert++) {
      const y = upward ? size - 1 - vert : vert;
      for (let j = 0; j < 2; j++) {
        const x = right - j;
        if (!fn[y][x]) bits.push(modules[y][x] !== maskBit(mask, x, y) ? 1 : 0);
      }
    }
    upward = !upward;
  }
  const spec = cart._qr.QR_M[version];
  const totalData = spec.groups.reduce((s, g) => s + g[0] * g[1], 0);
  const nBlocks = spec.groups.reduce((s, g) => s + g[0], 0);
  assert.strictEqual(totalData + nBlocks * spec.ec, TOTAL_CW[version],
    "tabela M fecha com o total de codewords da versão " + version);
  const codewords = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) {
    let b = 0; for (let k = 0; k < 8; k++) b = (b << 1) | bits[i + k];
    codewords.push(b);
  }
  assert.strictEqual(codewords.length, TOTAL_CW[version], "nº de codewords lidos");
  assert.ok(bits.slice(codewords.length * 8).every(b => b === 0), "remainder bits zerados");
  // Deintercala blocos
  const blocks = [];
  spec.groups.forEach(([count, len]) => { for (let i = 0; i < count; i++) blocks.push({ len, data: [], ec: [] }); });
  let p = 0;
  const maxLen = Math.max(...blocks.map(b => b.len));
  for (let i = 0; i < maxLen; i++)
    for (const b of blocks) if (i < b.len) b.data.push(codewords[p++]);
  for (let i = 0; i < spec.ec; i++)
    for (const b of blocks) b.ec.push(codewords[p++]);
  // Síndrome Reed–Solomon zero em cada bloco (raízes alpha^0..alpha^(ec-1))
  for (const b of blocks) {
    const all = b.data.concat(b.ec);
    for (let r = 0; r < spec.ec; r++) {
      let acc = 0;
      for (const cw of all) acc = gfMul(acc, GF_EXP[r]) ^ cw;
      assert.strictEqual(acc, 0, "síndrome RS zero (raiz " + r + ")");
    }
  }
  // Reconstrói o bitstream de dados
  const dataCw = blocks.flatMap(b => b.data);
  const dbits = [];
  dataCw.forEach(cw => { for (let k = 7; k >= 0; k--) dbits.push((cw >>> k) & 1); });
  let pos = 0;
  const read = n => { let v = 0; for (let i = 0; i < n; i++) v = (v << 1) | dbits[pos++]; return v; };
  assert.strictEqual(read(4), 0x4, "modo byte (0100)");
  const count = read(version >= 10 ? 16 : 8);
  const bytes = [];
  for (let i = 0; i < count; i++) bytes.push(read(8));
  return Buffer.from(bytes).toString("utf8");
}

/* ============ DOM falso mínimo ============ */
class Stub {
  constructor() {
    this.value = ""; this.textContent = ""; this.listeners = {}; this.attrs = {};
    this.hidden = false; this.disabled = false; this.focused = false;
    const set = new Set();
    this.classList = {
      toggle: (c, force) => {
        const on = force === undefined ? !set.has(c) : !!force;
        if (on) set.add(c); else set.delete(c);
        return on;
      },
      contains: c => set.has(c), add: c => set.add(c), remove: c => set.delete(c)
    };
  }
  addEventListener(ev, fn) { this.listeners[ev] = fn; }
  setAttribute(k, v) { this.attrs[k] = v; }
  removeAttribute(k) { delete this.attrs[k]; }
  focus() { this.focused = true; }
  click(ev) { if (this.listeners.click) this.listeners.click(ev); }
}
class FakeEl {
  constructor() { this._html = ""; this.stubs = {}; }
  set innerHTML(html) { this._html = html; this.stubs = {}; }
  get innerHTML() { return this._html; }
  querySelector(sel) {
    const attr = sel.replace(/^\[|\]$/g, "");
    if (!this._html.includes(attr)) return null;
    if (!this.stubs[sel]) {
      const stub = new Stub();
      if (attr === "data-sfct-select") {
        const m = this._html.match(/<option value="([^"]*)" selected>/);
        stub.value = m ? m[1] : "";
      }
      this.stubs[sel] = stub;
    }
    return this.stubs[sel];
  }
}

/* ============ cliente Supabase falso ============ */
function fakeClient({ athletes = [], profiles = [], rpc } = {}) {
  const calls = { rpc: [], from: [] };
  function result(table, filters, single) {
    let rows = table === "athletes" ? athletes : profiles;
    for (const [col, val] of Object.entries(filters))
      rows = rows.filter(r => String(r[col]) === String(val));
    return single ? { data: rows[0] || null, error: null } : { data: rows, error: null };
  }
  return {
    calls,
    from(table) {
      calls.from.push(table);
      const filters = {};
      const q = {
        select: () => q,
        eq: (c, v) => { filters[c] = v; return q; },
        order: () => q,
        maybeSingle: () => Promise.resolve(result(table, filters, true)),
        then: (res, rej) => Promise.resolve(result(table, filters, false)).then(res, rej)
      };
      return q;
    },
    rpc(name, params) {
      calls.rpc.push([name, params]);
      return rpc ? rpc(name, params) : Promise.resolve({ data: null, error: null });
    }
  };
}

const TOKEN1 = "3f6b2a90-1111-4aaa-8bbb-0123456789ab";
const TOKEN2 = "9c1d77e0-2222-4ccc-9ddd-fedcba987654";
const ATLETA1 = { id: "atl-1", name: "João Silva", category: "Sub-17", modality: "Basquete",
  position: "Armador", jerseyNumber: 7, photoUrl: "", photoPath: "" };
const ATLETA2 = { id: "atl-2", name: "Ana Souza", category: "Sub-15", modality: "Basquete",
  position: "Ala", jerseyNumber: 10, photoUrl: "", photoPath: "" };

function resetGlobals() {
  delete global.SF_AUTH_USER; delete global.SF_APP_DATA;
  delete global.SF_AUTH; delete global.SF_DATA;
}

(async () => {
  /* ---- QR: gera e decodifica de volta ---- */
  await ok("QR payload SF1:+uuid decodifica de volta (versão 3, ECC M)", () => {
    const payload = "SF1:" + TOKEN1;
    const qr = cart.qrMatrix(payload);
    assert.strictEqual(qr.version, 3);
    assert.strictEqual(qr.size, 29);
    assert.strictEqual(decodeQr(qr), payload);
  });
  await ok("QR textos variados decodificam (curto, longo v10, UTF-8)", () => {
    for (const text of ["SF1:abc12345", "SF1:" + "x".repeat(120),
      "SF1:ação-coração-123456", "A".repeat(213)]) {
      assert.strictEqual(decodeQr(cart.qrMatrix(text)), text, text.slice(0, 24));
    }
    assert.strictEqual(cart.qrMatrix("A".repeat(213)).version, 10);
    assert.strictEqual(cart.qrMatrix("A".repeat(214)), null, "acima da capacidade v10-M: null");
    assert.strictEqual(cart.qrMatrix(""), null);
  });
  await ok("format info M/máscara 0 bate com a tabela conhecida", () => {
    assert.strictEqual(cart._qr.qrFormatBits(0), 0b101010000010010);
  });
  await ok("qrSvg tem quiet zone enxuta (2 módulos) e só preto/branco", () => {
    const svg = cart.qrSvg("SF1:" + TOKEN1, "teste");
    assert.ok(svg.includes('viewBox="0 0 33 33"')); // 29 + 2*2, margem pequena e igual
    assert.ok(svg.includes('fill="#ffffff"') && svg.includes('fill="#000000"'));
    // payload continua decodificando igual (leitura da presença preservada)
    assert.strictEqual(decodeQr(cart.qrMatrix("SF1:" + TOKEN1)), "SF1:" + TOKEN1);
  });
  await ok("CSS: código escuro no branco, QR preenche o cartão, ampliar é overlay centrado", () => {
    const css = cart._css;
    assert.ok(/\.sfct-qr-code\{color:#7a0300/.test(css), "código escuro sobre o branco");
    assert.ok(/\.sfct-qr-caption\{color:#111/.test(css), "legenda escura sobre o branco");
    assert.ok(css.includes(".sfct-qr{margin:18px auto 0;background:#fff;color:#111"));
    assert.ok(css.includes("padding:6px;width:min(100%,320px)"), "padding mínimo, largura útil");
    assert.ok(!css.includes(".sfct-zoom"), "sem o zoom antigo que vazava para o canto");
    assert.ok(css.includes(".sfct-qr-overlay{position:fixed;inset:0"), "overlay fixo na tela");
    assert.ok(css.includes("align-items:center;") && css.includes("justify-content:center"),
      "overlay centrado nos dois eixos");
    assert.ok(css.includes("width:min(420px,calc(100vw - 32px))"), "cabe na largura do celular");
    assert.ok(css.includes("overflow-x:hidden"), "sem rolagem horizontal");
    assert.ok(css.includes(".sfct-qr-oculto [data-sfct-card]>.sfct-qr{display:none}"),
      "esconder some com o cartão branco");
  });

  /* ---- token / payload ---- */
  await ok("payloadDeToken valida token opaco e rejeita lixo", () => {
    assert.strictEqual(cart.payloadDeToken(TOKEN1), "SF1:" + TOKEN1);
    for (const bad of ["", "curto", "com espaço no meio!!", '"><script>', null, undefined, 42])
      assert.strictEqual(cart.payloadDeToken(bad), null, JSON.stringify(bad));
  });
  await ok("extrairToken aceita escalar/objeto/array", () => {
    assert.strictEqual(cart.extrairToken(TOKEN1), TOKEN1);
    assert.strictEqual(cart.extrairToken({ token: TOKEN1 }), TOKEN1);
    assert.strictEqual(cart.extrairToken([{ qr_token: TOKEN1 }]), TOKEN1);
    assert.strictEqual(cart.extrairToken(null), null);
  });

  /* ---- escape / foto / iniciais ---- */
  await ok("cardHtml escapa nome/apelido (sem HTML injetado)", () => {
    const html = cart.cardHtml({
      nome: '<script>alert(1)</script>', apelido: '"><img src=x onerror=alert(1)>',
      posicao: "Ala", camisa: 5, categoria: "Sub-15", modalidade: "Basquete",
      foto: "", qrPayload: null, qrErro: "erro <b>teste</b>"
    }, cart.escapeHtml, {});
    assert.ok(!html.includes("<script>") && html.includes("&lt;script&gt;"));
    assert.ok(!html.includes('onerror=alert(1)>'));
    assert.ok(html.includes("erro &lt;b&gt;teste&lt;/b&gt;"));
  });
  await ok("fotoSegura só aceita esquemas seguros; iniciais corretas", () => {
    assert.strictEqual(cart.fotoSegura("javascript:alert(1)"), "");
    assert.strictEqual(cart.fotoSegura("data:text/html;base64,PHNjcmlwdD4="), "");
    assert.ok(cart.fotoSegura("data:image/png;base64,iVBORw0KGgo="));
    assert.ok(cart.fotoSegura("https://exemplo.supabase.co/foto.jpg"));
    assert.strictEqual(cart.iniciais("João Carlos Silva"), "JS");
    assert.strictEqual(cart.iniciais("Ana"), "A");
    assert.strictEqual(cart.iniciais(""), "?");
  });

  /* ---- registro ---- */
  await ok("registro SF_NOVIDADES conforme contrato", () => {
    const entries = global.SF_NOVIDADES.filter(n => n.id === "carteirinha");
    assert.strictEqual(entries.length, 1);
    const e = entries[0];
    assert.strictEqual(e.publico, "ambos");
    assert.ok(e.titulo && e.descricao && typeof e.montar === "function");
    assert.ok(e.icone.includes("<svg") && e.icone.includes("currentColor"));
    assert.ok(!/[\u{1F300}-\u{1FAFF}]/u.test(e.icone), "ícone sem emoji");
  });

  /* ---- demo sem rede ---- */
  await ok("demo: exemplo rotulado, QR de exemplo, zero rede", async () => {
    resetGlobals();
    let network = 0;
    const el = new FakeEl();
    await cart.montar(el, {
      isDemo: () => true, isAdmin: () => false,
      user: () => ({ id: "demo", role: "student", demo: true }),
      client: async () => { network++; throw new Error("demo não pode usar rede"); },
      athleteId: async () => { network++; return "x"; }
    });
    assert.strictEqual(network, 0);
    assert.ok(el.innerHTML.includes("(exemplo)"));
    assert.ok(el.innerHTML.includes("QR de exemplo: não vale para chamada."));
    assert.ok(el.innerHTML.includes("sfct-qr-svg"));
    assert.strictEqual(decodeQr(cart.qrMatrix("SF1:exemplo-demonstracao")),
      "SF1:exemplo-demonstracao");
  });

  /* ---- atleta: própria carteirinha ---- */
  await ok("atleta vê a dele: dados, foto do perfil, QR do token, token não impresso", async () => {
    resetGlobals();
    global.SF_AUTH_USER = { id: "uid-1", role: "student", athleteId: "atl-1" };
    global.SF_APP_DATA = { athletes: [ATLETA1], archivedAthletes: [] };
    const client = fakeClient({
      profiles: [{ user_id: "uid-1", athlete_id: "atl-1", nickname: "Jota",
        full_name: "João Silva", jersey_number: 7, position: "Armador",
        photo_data: "data:image/png;base64,iVBORw0KGgo=" }],
      rpc: () => Promise.resolve({ data: TOKEN1, error: null })
    });
    const el = new FakeEl();
    await cart.montar(el, {
      esc: cart.escapeHtml, toast: () => {},
      isAdmin: () => false, isDemo: () => false,
      user: () => global.SF_AUTH_USER,
      client: async () => client,
      athleteId: async () => "atl-1"
    });
    assert.deepStrictEqual(client.calls.rpc, [["sf_meu_qr_token", { p_athlete_id: "atl-1" }]]);
    for (const trecho of ["João Silva", "Jota", "Armador", "Nº 7", "Sub-17",
      "data:image/png;base64", "sfct-qr-svg", "santa-forca-simbolo.png"])
      assert.ok(el.innerHTML.includes(trecho), trecho);
    assert.ok(el.innerHTML.includes("SF1:" + TOKEN1), "código impresso sob o QR para entrada manual");
    // mesmo payload no cartão e no ampliado (presença lê o mesmo token)
    assert.strictEqual(el.innerHTML.split("SF1:" + TOKEN1).length - 1, 2,
      "payload igual no QR normal e no ampliado");
    assert.ok(el.innerHTML.includes('data-sfct-qr-overlay hidden'), "overlay começa fechado");
    assert.ok(el.innerHTML.includes('role="dialog"') && el.innerHTML.includes('aria-modal="true"'));
    // Esconder QR / Mostrar QR de volta
    const wrap = el.querySelector("[data-sfct-wrap]");
    const alternar = el.querySelector("[data-sfct-toggle-qr]");
    const zoom = el.querySelector("[data-sfct-zoom]");
    assert.ok(alternar && zoom, "botões esconder e ampliar presentes");
    alternar.click();
    assert.ok(wrap.classList.contains("sfct-qr-oculto"), "QR escondido");
    assert.strictEqual(alternar.textContent, "Mostrar QR");
    assert.strictEqual(alternar.attrs["aria-pressed"], "true");
    assert.strictEqual(zoom.disabled, true, "ampliar desativado com QR escondido");
    assert.strictEqual(el.querySelector("[data-sfct-qr-escondido]").hidden, false,
      "aviso de QR escondido aparece");
    alternar.click();
    assert.ok(!wrap.classList.contains("sfct-qr-oculto"), "QR de volta");
    assert.strictEqual(alternar.textContent, "Esconder QR");
    assert.strictEqual(zoom.disabled, false);
    // Ampliar abre o overlay centrado; Reduzir fecha e volta ao normal
    const overlay = el.querySelector("[data-sfct-qr-overlay]");
    zoom.click();
    assert.ok(overlay.classList.contains("sfct-aberto"), "overlay aberto");
    assert.strictEqual(overlay.hidden, false);
    assert.strictEqual(zoom.textContent, "Reduzir QR");
    assert.strictEqual(zoom.attrs["aria-pressed"], "true");
    el.querySelector("[data-sfct-zoom-reduzir]").click();
    assert.ok(!overlay.classList.contains("sfct-aberto"), "reduzir fecha o overlay");
    assert.strictEqual(overlay.hidden, true);
    assert.strictEqual(zoom.textContent, "Ampliar QR");
    assert.strictEqual(zoom.focused, true, "foco volta ao botão ampliar");
    // Ampliar de novo e fechar pelo Fechar; e pelo toque no fundo
    zoom.click();
    el.querySelector("[data-sfct-zoom-close]").click();
    assert.ok(!overlay.classList.contains("sfct-aberto"), "fechar fecha o overlay");
    zoom.click();
    overlay.click({ target: overlay });
    assert.ok(!overlay.classList.contains("sfct-aberto"), "toque no fundo fecha");
    assert.ok(!wrap.classList.contains("sfct-zoom"), "sem classe do zoom antigo");
  });

  /* ---- RPC ainda não aplicada: erro honesto, sem QR falso ---- */
  await ok("RPC ausente (PGRST202): mensagem honesta e nenhum QR", async () => {
    resetGlobals();
    global.SF_AUTH_USER = { id: "uid-1", role: "student", athleteId: "atl-1" };
    global.SF_APP_DATA = { athletes: [ATLETA1], archivedAthletes: [] };
    const client = fakeClient({
      profiles: [],
      rpc: () => Promise.resolve({ data: null,
        error: { code: "PGRST202", message: "Could not find the function public.sf_meu_qr_token" } })
    });
    const el = new FakeEl();
    await cart.montar(el, {
      isAdmin: () => false, isDemo: () => false,
      user: () => global.SF_AUTH_USER, client: async () => client,
      athleteId: async () => "atl-1"
    });
    assert.ok(el.innerHTML.includes("João Silva"), "cartão com dados continua");
    assert.ok(el.innerHTML.includes("ainda não foi liberado no servidor"));
    assert.ok(!el.innerHTML.includes("sfct-qr-svg"), "sem QR falso");
  });

  /* ---- ADM escolhe atleta ---- */
  await ok("ADM: lista, troca de atleta busca token dele", async () => {
    resetGlobals();
    global.SF_AUTH_USER = { id: "uid-adm", role: "admin" };
    global.SF_APP_DATA = { athletes: [ATLETA1, ATLETA2], archivedAthletes: [] };
    const client = fakeClient({
      profiles: [{ athlete_id: "atl-2", nickname: "Aninha", full_name: "Ana Souza",
        jersey_number: 10, position: "Ala", photo_data: "" }],
      rpc: (name, params) => Promise.resolve({
        data: params.p_athlete_id === "atl-2" ? TOKEN2 : TOKEN1, error: null })
    });
    const el = new FakeEl();
    await cart.montar(el, {
      isAdmin: () => true, isDemo: () => false,
      user: () => global.SF_AUTH_USER, client: async () => client,
      athleteId: async () => null
    });
    assert.ok(el.innerHTML.includes("data-sfct-select"));
    assert.ok(el.innerHTML.includes("João Silva"), "primeiro atleta por padrão");
    const select = el.querySelector("[data-sfct-select]");
    select.value = "atl-2";
    await select.listeners.change();
    // carregar é assíncrono disparado pelo handler; espera assentar
    await new Promise(r => setTimeout(r, 20));
    assert.ok(el.innerHTML.includes("Ana Souza") && el.innerHTML.includes("Aninha"));
    assert.ok(client.calls.rpc.some(([, p]) => p.p_athlete_id === "atl-2"));
    assert.ok(el.innerHTML.includes("SF1:" + TOKEN2));
  });

  /* ---- troca de conta durante a busca descarta resultado ---- */
  await ok("troca de conta durante RPC: resultado descartado", async () => {
    resetGlobals();
    let user = { id: "uid-1", role: "student", athleteId: "atl-1" };
    global.SF_AUTH_USER = user;
    global.SF_APP_DATA = { athletes: [ATLETA1], archivedAthletes: [] };
    let resolveRpc;
    const client = fakeClient({
      profiles: [],
      rpc: () => new Promise(res => { resolveRpc = () => res({ data: TOKEN1, error: null }); })
    });
    const el = new FakeEl();
    const mounting = cart.montar(el, {
      isAdmin: () => false, isDemo: () => false,
      user: () => user, client: async () => client,
      athleteId: async () => "atl-1"
    });
    await new Promise(r => setTimeout(r, 10));
    user = { id: "uid-2", role: "student", athleteId: "atl-2" };
    global.SF_AUTH_USER = user;
    resolveRpc();
    await mounting;
    assert.ok(!el.innerHTML.includes("João Silva"), "dados da conta anterior não pintam");
    assert.ok(!el.innerHTML.includes("sfct-qr-svg"));
  });

  /* ---- ctx parcial: fallbacks pelos globals ---- */
  await ok("ctx parcial {} funciona pelos globals (SF_AUTH_USER/SF_AUTH)", async () => {
    resetGlobals();
    global.SF_AUTH_USER = { id: "uid-1", role: "student", athleteId: "atl-1" };
    global.SF_APP_DATA = { athletes: [ATLETA1], archivedAthletes: [] };
    const client = fakeClient({ profiles: [],
      rpc: () => Promise.resolve({ data: TOKEN1, error: null }) });
    global.SF_AUTH = { getClient: async () => client };
    const el = new FakeEl();
    await cart.montar(el, {});
    assert.ok(el.innerHTML.includes("João Silva"));
    assert.ok(el.innerHTML.includes("sfct-qr-svg"));
    assert.ok(el.innerHTML.includes(">JS<"), "sem foto: iniciais");
  });

  /* ---- sem conta / sem vínculo ---- */
  await ok("sem conta pede login; sem vínculo explica sem QR", async () => {
    resetGlobals();
    const el1 = new FakeEl();
    await cart.montar(el1, { isDemo: () => false, isAdmin: () => false, user: () => null });
    assert.ok(el1.innerHTML.includes("Entre com a sua conta"));

    global.SF_AUTH_USER = { id: "uid-9", role: "student", athleteId: null };
    global.SF_APP_DATA = { athletes: [], archivedAthletes: [] };
    const client = fakeClient({ profiles: [{ user_id: "uid-9", full_name: "Sem Ficha" }],
      rpc: () => Promise.resolve({ data: null, error: null }) });
    const el2 = new FakeEl();
    await cart.montar(el2, {
      isAdmin: () => false, isDemo: () => false,
      user: () => global.SF_AUTH_USER, client: async () => client,
      athleteId: async () => null
    });
    assert.ok(el2.innerHTML.includes("ainda não está vinculada"));
    assert.ok(!el2.innerHTML.includes("sfct-qr-svg"));
  });

  console.log("\n" + passed + " testes passaram.");
})().catch(err => { console.error("FALHOU:", err); process.exit(1); });
