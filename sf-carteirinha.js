/* Santa Força — sf-carteirinha.js
 * Carteirinha digital do atleta (novidade "carteirinha", público: ambos).
 *
 * - Atleta vê a própria carteirinha; ADM escolhe um atleta da lista.
 * - QR Code gerado NO APARELHO, sem serviço externo: encoder QR próprio
 *   (byte mode, correção de erro nível M, versões 1–10) embutido abaixo,
 *   implementado a partir da especificação ISO/IEC 18004.
 * - Payload do QR: "SF1:" + token opaco (uuid) vindo do servidor pela RPC
 *   sf_meu_qr_token(p_athlete_id uuid default null). O token não carrega
 *   dado pessoal; quem lê o QR (chamada) resolve o atleta no servidor.
 *   Se a RPC ainda não existir/falhar, a tela mostra o erro honestamente
 *   e NÃO desenha QR falso.
 * - Foto: profiles.photo_data ou foto da ficha (photoUrl/photo assinada);
 *   sem foto, iniciais do nome.
 * - Demonstração (ctx.isDemo): exemplo rotulado "(exemplo)", sem rede.
 * - Resultado de busca é descartado se a conta trocar durante a espera.
 *
 * Integração: registrar em window.SF_NOVIDADES (contrato comum) e carregar
 * este arquivo no index. Depende do SQL da integração:
 *   athletes.qr_token + RPC sf_meu_qr_token (só o próprio atleta ou ADM).
 * Nota: window.SF_DATA.rpc tem whitelist só do placar e exige ADM, por isso
 * a RPC é chamada pelo cliente Supabase (ctx.client() ou SF_AUTH.getClient()).
 */
(function () {
  "use strict";

  var root = typeof window !== "undefined" ? window : globalThis;

  /* ================= QR Code (byte mode, ECC M, versões 1–10) =================
   * Implementação própria a partir da especificação do QR Code:
   * Reed–Solomon sobre GF(256) com polinômio primitivo x^8+x^4+x^3+x^2+1,
   * blocos/intercalação do nível M, máscaras 0–7 com avaliação de penalidade,
   * format/version information com BCH. Sem dependência externa. */

  // Nível M por versão: bytes de correção por bloco e grupos [nº blocos, dados/bloco].
  var QR_M = [null,
    { ec: 10, groups: [[1, 16]] },
    { ec: 16, groups: [[1, 28]] },
    { ec: 26, groups: [[1, 44]] },
    { ec: 18, groups: [[2, 32]] },
    { ec: 24, groups: [[2, 43]] },
    { ec: 16, groups: [[4, 27]] },
    { ec: 18, groups: [[4, 31]] },
    { ec: 22, groups: [[2, 38], [2, 39]] },
    { ec: 22, groups: [[3, 36], [2, 37]] },
    { ec: 26, groups: [[4, 43], [1, 44]] }
  ];
  var QR_ALIGN = [null, [], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34],
    [6, 22, 38], [6, 24, 42], [6, 26, 46], [6, 28, 50]];
  var QR_REMAINDER = [0, 0, 7, 7, 7, 7, 7, 0, 0, 0, 0];

  var GF_EXP = new Array(512), GF_LOG = new Array(256);
  (function initGf() {
    var x = 1;
    for (var i = 0; i < 255; i++) {
      GF_EXP[i] = x; GF_LOG[x] = i;
      x <<= 1; if (x & 0x100) x ^= 0x11d;
    }
    for (var j = 255; j < 512; j++) GF_EXP[j] = GF_EXP[j - 255];
  })();
  function gfMul(a, b) { return a && b ? GF_EXP[GF_LOG[a] + GF_LOG[b]] : 0; }

  function rsGenerator(deg) {
    var poly = [1];
    for (var i = 0; i < deg; i++) {
      var next = new Array(poly.length + 1).fill(0);
      for (var j = 0; j < poly.length; j++) {
        next[j] ^= gfMul(poly[j], GF_EXP[i]); // raiz alpha^i
        next[j + 1] ^= poly[j];
      }
      poly = next;
    }
    return poly; // coeficientes do menor para o maior grau; último é 1
  }
  function rsRemainder(data, gen) {
    var ecLen = gen.length - 1;
    var rem = new Array(ecLen).fill(0);
    for (var i = 0; i < data.length; i++) {
      var factor = data[i] ^ rem.shift();
      rem.push(0);
      if (factor) {
        for (var j = 0; j < ecLen; j++) rem[j] ^= gfMul(gen[ecLen - 1 - j], factor);
      }
    }
    return rem;
  }

  function utf8Bytes(text) {
    if (typeof TextEncoder !== "undefined") return Array.from(new TextEncoder().encode(text));
    var encoded = unescape(encodeURIComponent(text)), out = [];
    for (var i = 0; i < encoded.length; i++) out.push(encoded.charCodeAt(i));
    return out;
  }

  function qrDataCodewords(bytes, version) {
    var spec = QR_M[version];
    var dataCapacity = spec.groups.reduce(function (s, g) { return s + g[0] * g[1]; }, 0);
    var bits = [];
    function push(value, length) {
      for (var i = length - 1; i >= 0; i--) bits.push((value >>> i) & 1);
    }
    push(0x4, 4); // byte mode
    push(bytes.length, version >= 10 ? 16 : 8);
    bytes.forEach(function (b) { push(b, 8); });
    if (bits.length > dataCapacity * 8) return null;
    var terminator = Math.min(4, dataCapacity * 8 - bits.length);
    for (var i = 0; i < terminator; i++) bits.push(0);
    while (bits.length % 8) bits.push(0);
    var codewords = [];
    for (var k = 0; k < bits.length; k += 8) {
      var byte = 0;
      for (var m = 0; m < 8; m++) byte = (byte << 1) | bits[k + m];
      codewords.push(byte);
    }
    var pads = [0xec, 0x11], p = 0;
    while (codewords.length < dataCapacity) codewords.push(pads[p++ % 2]);
    return codewords;
  }

  function qrFinalBits(bytes, version) {
    var spec = QR_M[version];
    var data = qrDataCodewords(bytes, version);
    if (!data) return null;
    var gen = rsGenerator(spec.ec);
    var blocks = [], offset = 0;
    spec.groups.forEach(function (group) {
      for (var i = 0; i < group[0]; i++) {
        var blockData = data.slice(offset, offset + group[1]);
        offset += group[1];
        blocks.push({ data: blockData, ec: rsRemainder(blockData, gen) });
      }
    });
    var bits = [];
    function interleave(key) {
      var max = Math.max.apply(null, blocks.map(function (b) { return b[key].length; }));
      for (var i = 0; i < max; i++) {
        blocks.forEach(function (b) {
          if (i < b[key].length) {
            for (var j = 7; j >= 0; j--) bits.push((b[key][i] >>> j) & 1);
          }
        });
      }
    }
    interleave("data");
    interleave("ec");
    for (var r = 0; r < QR_REMAINDER[version]; r++) bits.push(0);
    return bits;
  }

  function qrFormatBits(mask) {
    var data = mask; // nível M = 00 nos 2 bits altos dos 5 bits de dados
    var rem = data;
    for (var i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
    return ((data << 10) | rem) ^ 0x5412;
  }
  function qrVersionBits(version) {
    var rem = version;
    for (var i = 0; i < 12; i++) rem = (rem << 1) ^ ((rem >>> 11) * 0x1f25);
    return (version << 12) | rem;
  }

  function qrBaseMatrix(version) {
    var size = version * 4 + 17;
    var modules = [], isFunction = [];
    for (var y = 0; y < size; y++) {
      modules.push(new Array(size).fill(false));
      isFunction.push(new Array(size).fill(false));
    }
    function set(x, yy, dark) {
      if (x >= 0 && x < size && yy >= 0 && yy < size) {
        modules[yy][x] = !!dark; isFunction[yy][x] = true;
      }
    }
    // Timing
    for (var i = 0; i < size; i++) {
      set(6, i, i % 2 === 0);
      set(i, 6, i % 2 === 0);
    }
    // Finders + separadores
    [[3, 3], [size - 4, 3], [3, size - 4]].forEach(function (c) {
      for (var dy = -4; dy <= 4; dy++) {
        for (var dx = -4; dx <= 4; dx++) {
          var dist = Math.max(Math.abs(dx), Math.abs(dy));
          set(c[0] + dx, c[1] + dy, dist !== 2 && dist !== 4);
        }
      }
    });
    // Alinhamento
    var centers = QR_ALIGN[version];
    centers.forEach(function (cy) {
      centers.forEach(function (cx) {
        var corner = (cx === centers[0] && cy === centers[0]) ||
          (cx === centers[0] && cy === centers[centers.length - 1]) ||
          (cx === centers[centers.length - 1] && cy === centers[0]);
        if (corner) return;
        for (var dy = -2; dy <= 2; dy++) {
          for (var dx = -2; dx <= 2; dx++) {
            set(cx + dx, cy + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
          }
        }
      });
    });
    // Reserva format info (preenchida por máscara) + módulo escuro.
    // (8,6) e (6,8) são timing, não format: não reservar por cima.
    for (var f = 0; f < 9; f++) {
      if (f !== 6) { set(8, f, false); set(f, 8, false); }
    }
    for (var g = 0; g < 8; g++) { set(size - 1 - g, 8, false); set(8, size - 1 - g, false); }
    set(8, size - 8, true);
    // Version info (versão >= 7)
    if (version >= 7) {
      var vbits = qrVersionBits(version);
      for (var v = 0; v < 18; v++) {
        var bit = ((vbits >>> v) & 1) === 1;
        set(size - 11 + (v % 3), Math.floor(v / 3), bit);
        set(Math.floor(v / 3), size - 11 + (v % 3), bit);
      }
    }
    return { size: size, modules: modules, isFunction: isFunction };
  }

  function qrDrawFormat(modules, size, mask) {
    var bits = qrFormatBits(mask);
    function bit(i) { return ((bits >>> i) & 1) === 1; }
    var i;
    for (i = 0; i <= 5; i++) modules[i][8] = bit(i);
    modules[7][8] = bit(6);
    modules[8][8] = bit(7);
    modules[8][7] = bit(8);
    for (i = 9; i < 15; i++) modules[8][14 - i] = bit(i);
    for (i = 0; i < 8; i++) modules[8][size - 1 - i] = bit(i);
    for (i = 8; i < 15; i++) modules[size - 15 + i][8] = bit(i);
    modules[size - 8][8] = true; // módulo escuro
  }

  function qrMaskBit(mask, x, y) {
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

  function qrPenalty(modules, size) {
    var score = 0, x, y, run, color;
    // Regra 1: sequências de 5+ módulos iguais (linhas e colunas)
    for (y = 0; y < size; y++) {
      run = 1; color = modules[y][0];
      for (x = 1; x < size; x++) {
        if (modules[y][x] === color) run++;
        else { if (run >= 5) score += run - 2; run = 1; color = modules[y][x]; }
      }
      if (run >= 5) score += run - 2;
    }
    for (x = 0; x < size; x++) {
      run = 1; color = modules[0][x];
      for (y = 1; y < size; y++) {
        if (modules[y][x] === color) run++;
        else { if (run >= 5) score += run - 2; run = 1; color = modules[y][x]; }
      }
      if (run >= 5) score += run - 2;
    }
    // Regra 2: blocos 2x2 da mesma cor
    for (y = 0; y < size - 1; y++) {
      for (x = 0; x < size - 1; x++) {
        var c = modules[y][x];
        if (c === modules[y][x + 1] && c === modules[y + 1][x] && c === modules[y + 1][x + 1]) score += 3;
      }
    }
    // Regra 3: padrão tipo finder com 4 módulos claros ao lado
    var patterns = ["00001011101", "10111010000"];
    function scanLine(line) {
      patterns.forEach(function (pat) {
        var idx = line.indexOf(pat);
        while (idx !== -1) { score += 40; idx = line.indexOf(pat, idx + 1); }
      });
    }
    for (y = 0; y < size; y++) scanLine(modules[y].map(function (m) { return m ? "1" : "0"; }).join(""));
    for (x = 0; x < size; x++) {
      var col = "";
      for (y = 0; y < size; y++) col += modules[y][x] ? "1" : "0";
      scanLine(col);
    }
    // Regra 4: proporção de módulos escuros
    var dark = 0;
    modules.forEach(function (row) { row.forEach(function (m) { if (m) dark++; }); });
    var percent = dark * 100 / (size * size);
    score += Math.floor(Math.abs(percent - 50) / 5) * 10;
    return score;
  }

  /* Gera a matriz do QR (true = módulo escuro) ou null se não couber. */
  function qrMatrix(text) {
    var bytes = utf8Bytes(String(text == null ? "" : text));
    if (!bytes.length) return null;
    for (var version = 1; version <= 10; version++) {
      var bits = qrFinalBits(bytes, version);
      if (!bits) continue;
      var base = qrBaseMatrix(version);
      var size = base.size;
      // Posiciona os bits em zigue-zague a partir do canto inferior direito.
      var placed = base.modules.map(function (row) { return row.slice(); });
      var i = 0, upward = true;
      for (var right = size - 1; right >= 1; right -= 2) {
        if (right === 6) right = 5;
        for (var vert = 0; vert < size; vert++) {
          var y = upward ? size - 1 - vert : vert;
          for (var j = 0; j < 2; j++) {
            var x = right - j;
            if (!base.isFunction[y][x]) {
              placed[y][x] = i < bits.length ? bits[i] === 1 : false;
              i++;
            }
          }
        }
        upward = !upward;
      }
      var best = null, bestScore = Infinity;
      for (var mask = 0; mask < 8; mask++) {
        var candidate = placed.map(function (row) { return row.slice(); });
        for (var yy = 0; yy < size; yy++) {
          for (var xx = 0; xx < size; xx++) {
            if (!base.isFunction[yy][xx] && qrMaskBit(mask, xx, yy)) candidate[yy][xx] = !candidate[yy][xx];
          }
        }
        qrDrawFormat(candidate, size, mask);
        var score = qrPenalty(candidate, size);
        if (score < bestScore) { bestScore = score; best = candidate; }
      }
      return { version: version, size: size, modules: best };
    }
    return null;
  }

  function qrSvg(text, label) {
    var qr = qrMatrix(text);
    if (!qr) return null;
    /* Quiet zone enxuta (2 módulos) + padding pequeno do cartão branco:
     * margem branca pequena e igual dos quatro lados, sem o QR ficar
     * perdido no meio de um quadrado branco enorme; 2 módulos em volta,
     * somados ao padding do cartão, bastam para a câmera da chamada ler. */
    var quiet = 2, total = qr.size + quiet * 2, path = "";
    for (var y = 0; y < qr.size; y++) {
      for (var x = 0; x < qr.size; x++) {
        if (qr.modules[y][x]) path += "M" + (x + quiet) + " " + (y + quiet) + "h1v1h-1z";
      }
    }
    return '<svg class="sfct-qr-svg" viewBox="0 0 ' + total + " " + total + '" role="img" aria-label="' +
      escapeHtml(label || "QR Code da carteirinha") + '" shape-rendering="crispEdges">' +
      '<rect width="' + total + '" height="' + total + '" fill="#ffffff"/>' +
      '<path d="' + path + '" fill="#000000"/></svg>';
  }

  /* ================= utilidades ================= */

  function escapeHtml(value) {
    return String(value == null ? "" : value).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }

  function iniciais(nome) {
    var partes = String(nome || "").trim().split(/\s+/).filter(Boolean);
    if (!partes.length) return "?";
    var primeira = partes[0].charAt(0);
    var ultima = partes.length > 1 ? partes[partes.length - 1].charAt(0) : "";
    return (primeira + ultima).toUpperCase();
  }

  /* Só aceita foto em esquemas seguros; qualquer outra coisa vira iniciais. */
  function fotoSegura(url) {
    var value = String(url || "").trim();
    if (!value) return "";
    if (/^data:image\/(png|jpe?g|webp|gif);base64,/i.test(value)) return value;
    if (/^(https?:\/\/|blob:|\.\/|\/)/i.test(value)) return value;
    return "";
  }

  var TOKEN_RE = /^[A-Za-z0-9][A-Za-z0-9._~-]{7,127}$/;
  function payloadDeToken(token) {
    var value = String(token == null ? "" : token).trim();
    return TOKEN_RE.test(value) ? "SF1:" + value : null;
  }
  /* Aceita retorno escalar (uuid/texto) ou objeto/array com o token. */
  function extrairToken(data) {
    if (typeof data === "string") return data;
    if (Array.isArray(data) && data.length) return extrairToken(data[0]);
    if (data && typeof data === "object") {
      var keys = ["token", "qr_token", "sf_meu_qr_token", "value"];
      for (var i = 0; i < keys.length; i++) {
        if (typeof data[keys[i]] === "string") return data[keys[i]];
      }
    }
    return null;
  }

  function textoLimpo(value) {
    var text = String(value == null ? "" : value).trim();
    return text || "";
  }
  function campo(value) {
    var text = textoLimpo(value);
    return text && text !== "A definir" ? text : "Não informado";
  }

  /* ================= CSS próprio (prefixo sfct-, sem vazar) ================= */

  var CSS = [
    ".sfct{box-sizing:border-box;max-width:460px;margin:0 auto;padding:4px 2px 18px;color:#fff;overflow-x:hidden;",
    "font-family:inherit;-webkit-user-select:none;user-select:none;-webkit-touch-callout:none}",
    ".sfct *{box-sizing:border-box}",
    ".sfct-tools{background:#111;border:1px solid #333;border-radius:16px;padding:14px;margin:0 0 14px}",
    ".sfct-tools label{display:block;font-size:13px;font-weight:700;letter-spacing:.04em;",
    "text-transform:uppercase;color:#ffb3b3;margin:0 0 8px}",
    ".sfct-tools select{width:100%;min-height:48px;border-radius:12px;border:1px solid #444;",
    "background:#1b1b1b;color:#fff;font-size:16px;padding:0 12px}",
    ".sfct-hint{font-size:13px;color:#cfcfcf;margin:10px 0 0;line-height:1.45}",
    ".sfct-card{position:relative;overflow:hidden;border-radius:22px;padding:20px 18px 18px;",
    "background:linear-gradient(150deg,#1a1a1a 0%,#000 55%,#2b0505 130%);border:1px solid #3a3a3a;",
    "box-shadow:0 14px 34px rgba(0,0,0,.45)}",
    ".sfct-card::before{content:'';position:absolute;inset:0 0 auto 0;height:6px;",
    "background:linear-gradient(90deg,#e10600,#ff4d42,#e10600)}",
    ".sfct-head{display:flex;align-items:center;gap:12px;margin:4px 0 16px}",
    ".sfct-logo{width:54px;height:54px;object-fit:contain;flex:0 0 auto}",
    ".sfct-brand{font-weight:900;letter-spacing:.08em;font-size:17px;line-height:1.15}",
    ".sfct-brand small{display:block;font-weight:700;letter-spacing:.22em;font-size:10px;color:#ff6b61;margin-top:3px}",
    ".sfct-badge{margin-left:auto;flex:0 0 auto;background:#e10600;color:#fff;font-size:11px;",
    "font-weight:800;letter-spacing:.08em;padding:5px 9px;border-radius:999px;text-transform:uppercase}",
    ".sfct-badge-demo{background:#fff;color:#b00500}",
    ".sfct-person{display:flex;align-items:center;gap:14px}",
    ".sfct-photo{width:84px;height:84px;border-radius:50%;object-fit:cover;flex:0 0 auto;",
    "border:3px solid #e10600;background:#222}",
    ".sfct-initials{width:84px;height:84px;border-radius:50%;flex:0 0 auto;display:flex;",
    "align-items:center;justify-content:center;font-size:30px;font-weight:900;color:#fff;",
    "background:radial-gradient(circle at 32% 28%,#ff4d42,#b00500 72%);border:3px solid #fff3}",
    ".sfct-name{font-size:22px;font-weight:900;line-height:1.2;overflow-wrap:anywhere}",
    ".sfct-nick{color:#ff8a80;font-weight:700;margin-top:3px;overflow-wrap:anywhere}",
    ".sfct-grid{display:grid;grid-template-columns:1fr 1fr;gap:10px;margin:18px 0 0}",
    ".sfct-cell{background:rgba(255,255,255,.07);border:1px solid rgba(255,255,255,.12);",
    "border-radius:14px;padding:10px 12px;min-width:0}",
    ".sfct-cell small{display:block;font-size:10px;font-weight:800;letter-spacing:.16em;",
    "text-transform:uppercase;color:#ffb3b3;margin-bottom:4px}",
    ".sfct-cell strong{font-size:16px;overflow-wrap:anywhere}",
    /* Cartão branco do QR: ocupa a largura útil do cartão, padding mínimo
     * e igual; o QR preenche o branco (quiet zone de 2 módulos no SVG). */
    ".sfct-qr{margin:18px auto 0;background:#fff;color:#111;border-radius:16px;",
    "padding:6px;width:min(100%,320px);max-width:100%;text-align:center}",
    ".sfct-qr-svg{display:block;width:100%;height:auto;max-width:100%}",
    /* Texto/código SEMPRE escuros sobre o branco (antes o código herdava o
     * branco do cartão e sumia no fundo branco). */
    ".sfct-qr-caption{color:#111;font-size:13px;font-weight:700;margin:6px 2px 0;line-height:1.35}",
    ".sfct-qr-code{color:#7a0300;font-family:ui-monospace,monospace;font-size:12px;",
    "font-weight:700;letter-spacing:.02em;word-break:break-all;text-align:center;margin:3px 2px 2px;line-height:1.4}",
    /* Esconder/mostrar: some o cartão branco inteiro, fica o aviso no lugar. */
    ".sfct-qr-escondido{display:none;margin:18px 0 0;border:1px dashed #555;border-radius:16px;",
    "padding:22px 14px;text-align:center;color:#cfcfcf;font-size:14px;line-height:1.5}",
    ".sfct-qr-oculto [data-sfct-card]>.sfct-qr{display:none}",
    ".sfct-qr-oculto .sfct-qr-escondido{display:block}",
    /* Ampliar: overlay fixo centrado na tela (nunca cresce dentro do cartão,
     * que cortava o QR e jogava para o canto parecendo zoom na tela). */
    ".sfct-qr-overlay{position:fixed;inset:0;z-index:99990;display:none;align-items:center;",
    "justify-content:center;padding:16px;box-sizing:border-box;overflow-x:hidden;",
    "background:rgba(0,0,0,.88)}",
    ".sfct-qr-overlay.sfct-aberto{display:flex}",
    ".sfct-qr-overlay[hidden]{display:none}",
    ".sfct-qr-overlay-card{box-sizing:border-box;width:min(420px,calc(100vw - 32px));",
    "max-width:100%;max-height:calc(100dvh - 32px);overflow-y:auto;overflow-x:hidden;margin:auto;",
    "background:linear-gradient(150deg,#1a1a1a 0%,#000 55%,#2b0505 130%);color:#fff;",
    "border:1px solid #e10600;border-radius:20px;padding:14px;",
    "box-shadow:0 18px 44px rgba(0,0,0,.6)}",
    ".sfct-qr-overlay-head{display:flex;align-items:center;gap:10px;margin:0 0 12px}",
    ".sfct-qr-overlay-head strong{font-size:16px;letter-spacing:.04em}",
    ".sfct-qr-overlay-head .sfct-btn{flex:0 0 auto;margin-left:auto}",
    ".sfct-qr-grande{margin:0 auto;width:100%;max-width:100%}",
    ".sfct-qr-overlay .sfct-btn{width:100%;margin-top:12px}",
    ".sfct-qr-overlay-head .sfct-btn{width:auto;margin-top:0}",
    ".sfct-qr-erro{margin:18px 0 0;background:rgba(225,6,0,.14);border:1px solid rgba(255,107,97,.55);",
    "border-radius:14px;padding:14px;font-size:14px;line-height:1.5;color:#ffe1de}",
    ".sfct-actions{display:flex;gap:10px;flex-wrap:wrap;margin:16px 0 0;max-width:100%}",
    ".sfct-btn{flex:1 1 100px;min-width:0;min-height:48px;border-radius:12px;border:1px solid #e10600;",
    "background:#e10600;color:#fff;font-size:15px;font-weight:800;cursor:pointer;padding:0 10px}",
    ".sfct-btn-sec{background:transparent;color:#fff;border-color:#555}",
    ".sfct-btn:active{transform:scale(.98)}",
    ".sfct-btn[disabled]{opacity:.45;cursor:default;transform:none}",
    ".sfct-note{font-size:13px;color:#cfcfcf;line-height:1.5;margin:14px 2px 0}",
    ".sfct-status{background:#111;border:1px solid #333;border-radius:16px;padding:22px 18px;",
    "font-size:15px;line-height:1.55;color:#eee}",
    ".sfct-status strong{display:block;font-size:17px;margin-bottom:6px;color:#fff}",
    "@media (max-width:380px){.sfct-name{font-size:19px}.sfct-photo,.sfct-initials{width:70px;height:70px}}"
  ].join("");

  function injetarCss() {
    if (typeof document === "undefined" || !document.head) return;
    if (document.getElementById && document.getElementById("sf-carteirinha-css")) return;
    var style = document.createElement("style");
    style.id = "sf-carteirinha-css";
    style.textContent = CSS;
    document.head.appendChild(style);
  }

  /* ================= contexto (com fallbacks honestos) ================= */

  function syncUser(ctx) {
    try {
      if (ctx && typeof ctx.user === "function") {
        var u = ctx.user();
        if (u && typeof u === "object" && typeof u.then !== "function") return u;
      }
    } catch (e) { /* cai para o global */ }
    return root.SF_AUTH_USER || null;
  }
  function flag(ctx, name, fallback) {
    try {
      if (ctx && typeof ctx[name] === "function") return !!ctx[name]();
    } catch (e) { /* fallback abaixo */ }
    return fallback;
  }
  async function obterCliente(ctx) {
    try {
      if (ctx && typeof ctx.client === "function") {
        var fromCtx = await ctx.client();
        if (fromCtx) return fromCtx;
      }
    } catch (e) { /* tenta o global */ }
    try {
      if (root.SF_AUTH && typeof root.SF_AUTH.getClient === "function") {
        return await root.SF_AUTH.getClient();
      }
    } catch (e) { /* sem cliente */ }
    return null;
  }
  async function obterAthleteId(ctx, user) {
    try {
      if (ctx && typeof ctx.athleteId === "function") {
        var id = await ctx.athleteId();
        if (id) return String(id);
      }
    } catch (e) { /* fallback abaixo */ }
    return user && user.athleteId ? String(user.athleteId) : null;
  }
  function comTimeout(promise, ms) {
    return Promise.race([
      promise,
      new Promise(function (_, reject) {
        var timer = setTimeout(function () {
          var err = new Error("Tempo esgotado aguardando o servidor.");
          err.code = "SFCT_TIMEOUT";
          reject(err);
        }, ms);
        if (timer && typeof timer.unref === "function") timer.unref();
      })
    ]);
  }

  /* ================= dados ================= */

  function atletasDoEstado() {
    var state = root.SF_APP_DATA;
    if (!state) return [];
    var ativos = Array.isArray(state.athletes) ? state.athletes : [];
    var arquivados = Array.isArray(state.archivedAthletes) ? state.archivedAthletes : [];
    return ativos.map(function (a) { return normalizarAtleta(a, false); })
      .concat(arquivados.map(function (a) { return normalizarAtleta(a, true); }))
      .filter(function (a) { return a.id && a.nome; });
  }
  function normalizarAtleta(row, arquivado) {
    if (!row || typeof row !== "object") return { id: "", nome: "" };
    return {
      id: row.id != null ? String(row.id) : "",
      nome: textoLimpo(row.name || row.nome),
      categoria: textoLimpo(row.category || row.categoria),
      modalidade: textoLimpo(row.modality || row.modalidade),
      posicao: textoLimpo(row.position || row.posicao),
      camisa: row.jerseyNumber != null && row.jerseyNumber !== "" ? row.jerseyNumber
        : (row.jersey_number != null ? row.jersey_number : ""),
      foto: fotoSegura(row.photoUrl || row.photo || ""),
      photoPath: textoLimpo(row.photoPath || row.photo_path),
      arquivado: arquivado || !!row.archivedAt || !!row.archived_at
    };
  }

  async function buscarAtletas(client) {
    var doEstado = atletasDoEstado();
    if (doEstado.length) return doEstado;
    if (!client || typeof client.from !== "function") return [];
    var resp = await comTimeout(
      client.from("athletes").select("*").order("name", { ascending: true }), 15000);
    if (resp && resp.error) throw resp.error;
    var rows = resp && Array.isArray(resp.data) ? resp.data : [];
    return rows.map(function (r) { return normalizarAtleta(r, false); })
      .filter(function (a) { return a.id && a.nome; });
  }

  async function buscarAtleta(client, athleteId) {
    var doEstado = atletasDoEstado().filter(function (a) { return a.id === String(athleteId); })[0];
    if (doEstado) return doEstado;
    if (!client || typeof client.from !== "function" || !athleteId) return null;
    var resp = await comTimeout(
      client.from("athletes").select("*").eq("id", athleteId).maybeSingle(), 15000);
    if (resp && resp.error) throw resp.error;
    return resp && resp.data ? normalizarAtleta(resp.data, false) : null;
  }

  async function buscarPerfil(client, filtro) {
    if (!client || typeof client.from !== "function") return null;
    var colunas = "nickname,full_name,display_name,jersey_number,position,photo_data";
    var resp = await comTimeout(
      client.from("profiles").select(colunas).eq(filtro.coluna, filtro.valor).maybeSingle(), 15000);
    if (resp && resp.error && /photo_data|column/i.test(String(resp.error.message || ""))) {
      resp = await comTimeout(client.from("profiles")
        .select("nickname,full_name,display_name,jersey_number,position")
        .eq(filtro.coluna, filtro.valor).maybeSingle(), 15000);
    }
    if (resp && resp.error) throw resp.error;
    return resp && resp.data ? resp.data : null;
  }

  function mensagemErroToken(error) {
    var code = String((error && error.code) || "");
    var message = String((error && error.message) || "");
    if (code === "PGRST202" || code === "42883" ||
        /could not find the function|function .* does not exist/i.test(message)) {
      return "O QR Code ainda não foi liberado no servidor do projeto. " +
        "A carteirinha aparece aqui assim que a administração ativar o código; " +
        "por enquanto, confirme a presença do jeito combinado com a equipe.";
    }
    if (code === "42501" || /permission|not authorized|sem permiss/i.test(message)) {
      return "O servidor não liberou o QR desta carteirinha para a sua conta. " +
        "Se você é o atleta, fale com a administração para conferir o vínculo da conta.";
    }
    if (code === "SFCT_TIMEOUT" || /fetch|network|tempo esgotado/i.test(message)) {
      return "Não foi possível buscar o QR agora (conexão). Toque em Atualizar para tentar de novo.";
    }
    return "Não foi possível gerar o QR agora. Toque em Atualizar para tentar de novo; " +
      "se continuar, avise a administração.";
  }

  /* Carrega dados + token de uma carteirinha. Nunca inventa QR: sem token
   * válido do servidor, qrPayload fica null e qrErro explica o motivo. */
  async function carregarCarteirinha(ctx, opcoes) {
    var user = syncUser(ctx);
    var admin = flag(ctx, "isAdmin", !!(user && user.role === "admin"));
    var client = await obterCliente(ctx);
    var athleteId = opcoes && opcoes.athleteId ? String(opcoes.athleteId)
      : await obterAthleteId(ctx, user);

    var atleta = athleteId ? await buscarAtleta(client, athleteId).catch(function () { return null; }) : null;
    var perfil = null;
    try {
      if (admin && athleteId) perfil = await buscarPerfil(client, { coluna: "athlete_id", valor: athleteId });
      else if (user && user.id) perfil = await buscarPerfil(client, { coluna: "user_id", valor: user.id });
    } catch (e) { perfil = null; }

    var foto = fotoSegura(perfil && perfil.photo_data) || (atleta && atleta.foto) || "";
    if (!foto && atleta && atleta.photoPath && root.SF_DATA &&
        typeof root.SF_DATA.createSignedUrl === "function") {
      try { foto = fotoSegura(await root.SF_DATA.createSignedUrl(atleta.photoPath, 3600)); }
      catch (e) { foto = ""; }
    }

    var dados = {
      athleteId: athleteId,
      nome: textoLimpo(perfil && (perfil.full_name || perfil.display_name)) ||
        (atleta && atleta.nome) || "",
      apelido: textoLimpo(perfil && perfil.nickname),
      posicao: textoLimpo(perfil && perfil.position) || (atleta && atleta.posicao) || "",
      camisa: perfil && perfil.jersey_number != null ? perfil.jersey_number
        : (atleta ? atleta.camisa : ""),
      categoria: atleta ? atleta.categoria : "",
      modalidade: atleta ? atleta.modalidade : "",
      arquivado: !!(atleta && atleta.arquivado),
      foto: foto,
      qrPayload: null,
      qrErro: null
    };

    if (!client || typeof client.rpc !== "function") {
      dados.qrErro = "A conexão com a conta não está disponível neste aparelho agora, " +
        "então o QR não pôde ser buscado. Reabra o aplicativo conectado e toque em Atualizar.";
      return dados;
    }
    try {
      var resp = await comTimeout(
        client.rpc("sf_meu_qr_token", { p_athlete_id: athleteId || null }), 15000);
      if (resp && resp.error) throw resp.error;
      var payload = payloadDeToken(extrairToken(resp && resp.data));
      if (!payload) {
        dados.qrErro = athleteId
          ? "O servidor não devolveu um código válido para esta carteirinha. " +
            "Avise a administração para conferir o cadastro do atleta."
          : "Sua conta ainda não está vinculada a uma ficha de atleta, então não há " +
            "carteirinha para gerar. Fale com a administração do projeto.";
      } else {
        dados.qrPayload = payload;
      }
    } catch (error) {
      dados.qrErro = mensagemErroToken(error);
    }
    return dados;
  }

  /* ================= HTML ================= */

  function cardHtml(dados, esc, opcoes) {
    var demo = !!(opcoes && opcoes.demo);
    var nome = dados.nome || "Atleta Santa Força";
    var fotoHtml = dados.foto
      ? '<img class="sfct-photo" src="' + esc(dados.foto) + '" alt="Foto de ' + esc(nome) + '">'
      : '<div class="sfct-initials" aria-hidden="true">' + esc(iniciais(nome)) + "</div>";
    var celula = function (rotulo, valor) {
      return '<div class="sfct-cell"><small>' + rotulo + "</small><strong>" +
        esc(campo(valor)) + "</strong></div>";
    };
    var qrHtml, overlayHtml = "";
    if (dados.qrPayload) {
      var svg = qrSvg(dados.qrPayload, "QR Code da carteirinha de " + nome);
      if (svg) {
        /* Mesmo payload no cartão e no ampliado: a leitura da presença
         * continua resolvendo o mesmo token, sem código novo. */
        var caixaQr = function (classe, atributo) {
          return '<div class="sfct-qr' + classe + '"' + atributo + ">" + svg +
            '<p class="sfct-qr-caption">' +
            (demo ? "QR de exemplo: não vale para chamada."
              : "Mostre este código na chamada do treino.") + "</p>" +
            (demo ? "" : '<p class="sfct-qr-code">' + esc(dados.qrPayload) + "</p>") + "</div>";
        };
        qrHtml = caixaQr("", " data-sfct-qr-box") +
          '<div class="sfct-qr-escondido" data-sfct-qr-escondido hidden>' +
          "QR escondido.<br>Toque em <strong>Mostrar QR</strong> para ver de novo.</div>";
        overlayHtml =
          '<div class="sfct-qr-overlay" data-sfct-qr-overlay hidden role="dialog" ' +
          'aria-modal="true" aria-label="QR Code ampliado da carteirinha de ' + esc(nome) + '">' +
          '<div class="sfct-qr-overlay-card">' +
          '<div class="sfct-qr-overlay-head"><strong>QR DA CARTEIRINHA</strong>' +
          '<button type="button" class="sfct-btn sfct-btn-sec" data-sfct-zoom-close ' +
          'aria-label="Fechar QR ampliado">Fechar ×</button></div>' +
          caixaQr(" sfct-qr-grande", "") +
          '<button type="button" class="sfct-btn" data-sfct-zoom-reduzir>Reduzir QR</button>' +
          "</div></div>";
      } else {
        qrHtml = '<div class="sfct-qr-erro" role="alert">O código recebido não coube no QR Code. ' +
          "Avise a administração.</div>";
      }
    } else {
      qrHtml = '<div class="sfct-qr-erro" role="alert">' +
        esc(dados.qrErro || "QR Code indisponível agora.") + "</div>";
    }
    return '<section class="sfct-card" data-sfct-card aria-label="Carteirinha de ' + esc(nome) + '">' +
      '<div class="sfct-head">' +
      '<img class="sfct-logo" src="./santa-forca-simbolo.png" alt="Símbolo Santa Força">' +
      '<div class="sfct-brand">SANTA FORÇA<small>CARTEIRINHA DO ATLETA</small></div>' +
      '<span class="sfct-badge' + (demo ? " sfct-badge-demo" : "") + '">' +
      (demo ? "Exemplo" : "Atleta") + "</span></div>" +
      '<div class="sfct-person">' + fotoHtml + "<div>" +
      '<div class="sfct-name">' + esc(nome) + (demo ? " (exemplo)" : "") + "</div>" +
      (dados.apelido ? '<div class="sfct-nick">“' + esc(dados.apelido) + "”</div>" : "") +
      (dados.arquivado ? '<div class="sfct-nick">Atleta arquivado</div>' : "") +
      "</div></div>" +
      '<div class="sfct-grid">' +
      celula("Posição", dados.posicao) +
      celula("Camisa", dados.camisa === "" || dados.camisa == null ? "" : "Nº " + dados.camisa) +
      celula("Categoria", dados.categoria) +
      celula("Modalidade", dados.modalidade || "Basquete") +
      "</div>" + qrHtml + "</section>" + overlayHtml;
  }

  function acoesHtml(comQr) {
    return '<div class="sfct-actions">' +
      (comQr ? '<button type="button" class="sfct-btn sfct-btn-sec" data-sfct-toggle-qr ' +
        'aria-pressed="false">Esconder QR</button>' +
        '<button type="button" class="sfct-btn sfct-btn-sec" data-sfct-zoom ' +
        'aria-pressed="false" aria-haspopup="dialog">Ampliar QR</button>' : "") +
      '<button type="button" class="sfct-btn" data-sfct-refresh>Atualizar</button></div>';
  }

  /* ================= montar ================= */

  var montagens = typeof WeakMap !== "undefined" ? new WeakMap() : null;

  async function montar(el, ctx) {
    if (!el) return;
    ctx = ctx || {};
    injetarCss();
    var esc = typeof ctx.esc === "function" ? ctx.esc
      : (typeof root.esc === "function" ? root.esc : escapeHtml);
    var toast = typeof ctx.toast === "function" ? ctx.toast
      : (typeof root.toast === "function" ? root.toast : function () {});

    var estado = montagens && montagens.get(el);
    if (!estado) { estado = { gen: 0, cache: {} }; if (montagens) montagens.set(el, estado); }
    estado.gen += 1;
    var gen = estado.gen;
    estado.cache = {};

    var user = syncUser(ctx);
    var uidInicial = user && user.id ? String(user.id) : null;
    var demo = flag(ctx, "isDemo", !!(user && user.demo));
    var admin = flag(ctx, "isAdmin", !!(user && user.role === "admin"));

    function vigente() {
      if (estado.gen !== gen) return false;
      if (uidInicial) {
        var atual = syncUser(ctx);
        if (!atual || String(atual.id || "") !== uidInicial) return false;
      }
      return true;
    }

    function definirClasse(node, classe, ligado) {
      if (!node || !node.classList) return;
      if (ligado && node.classList.add) node.classList.add(classe);
      else if (!ligado && node.classList.remove) node.classList.remove(classe);
      else if (!!node.classList.contains(classe) !== !!ligado) node.classList.toggle(classe);
    }
    function buscar(sel) { return el.querySelector ? el.querySelector(sel) : null; }

    function ligarAcoes(aoAtualizar) {
      var refresh = buscar("[data-sfct-refresh]");
      if (refresh && refresh.addEventListener) {
        refresh.addEventListener("click", function () { aoAtualizar(); });
      }
      var wrap = buscar("[data-sfct-wrap]");
      var alternar = buscar("[data-sfct-toggle-qr]");
      var zoom = buscar("[data-sfct-zoom]");
      var overlay = buscar("[data-sfct-qr-overlay]");
      var escondido = buscar("[data-sfct-qr-escondido]");
      var fecharBtn = buscar("[data-sfct-zoom-close]");
      var reduzirBtn = buscar("[data-sfct-zoom-reduzir]");
      var ampliado = false;

      function aplicarOculto() {
        definirClasse(wrap, "sfct-qr-oculto", !!estado.qrOculto);
        if (escondido) escondido.hidden = !estado.qrOculto;
        if (alternar) {
          alternar.textContent = estado.qrOculto ? "Mostrar QR" : "Esconder QR";
          if (alternar.setAttribute) {
            alternar.setAttribute("aria-pressed", estado.qrOculto ? "true" : "false");
          }
        }
        if (zoom) {
          zoom.disabled = !!estado.qrOculto;
          if (zoom.setAttribute) {
            if (estado.qrOculto) zoom.setAttribute("disabled", "");
            else if (zoom.removeAttribute) zoom.removeAttribute("disabled");
          }
        }
      }

      function fecharOverlay(devolverFoco) {
        if (!ampliado && !(overlay && overlay.classList &&
            overlay.classList.contains("sfct-aberto"))) return;
        ampliado = false;
        definirClasse(overlay, "sfct-aberto", false);
        if (overlay) overlay.hidden = true;
        if (zoom) {
          zoom.textContent = "Ampliar QR";
          if (zoom.setAttribute) zoom.setAttribute("aria-pressed", "false");
          if (devolverFoco && zoom.focus) zoom.focus();
        }
        if (estado.sfctEsc && typeof document !== "undefined" &&
            document.removeEventListener) {
          document.removeEventListener("keydown", estado.sfctEsc);
          estado.sfctEsc = null;
        }
      }
      function abrirOverlay() {
        if (!overlay || estado.qrOculto) return;
        ampliado = true;
        overlay.hidden = false;
        definirClasse(overlay, "sfct-aberto", true);
        if (zoom) {
          zoom.textContent = "Reduzir QR";
          if (zoom.setAttribute) zoom.setAttribute("aria-pressed", "true");
        }
        if (typeof document !== "undefined" && document.addEventListener) {
          if (estado.sfctEsc && document.removeEventListener) {
            document.removeEventListener("keydown", estado.sfctEsc);
          }
          estado.sfctEsc = function (ev) {
            if (ev && (ev.key === "Escape" || ev.key === "Esc")) fecharOverlay(true);
          };
          document.addEventListener("keydown", estado.sfctEsc);
        }
        if (fecharBtn && fecharBtn.focus) fecharBtn.focus();
      }

      aplicarOculto();
      if (alternar && alternar.addEventListener) {
        alternar.addEventListener("click", function () {
          estado.qrOculto = !estado.qrOculto;
          if (estado.qrOculto) fecharOverlay(false);
          aplicarOculto();
        });
      }
      if (zoom && zoom.addEventListener) {
        zoom.addEventListener("click", function () {
          if (ampliado) fecharOverlay(true); else abrirOverlay();
        });
      }
      [fecharBtn, reduzirBtn].forEach(function (btn) {
        if (btn && btn.addEventListener) {
          btn.addEventListener("click", function () { fecharOverlay(true); });
        }
      });
      if (overlay && overlay.addEventListener) {
        /* Toque no fundo escuro (fora do cartão) também reduz. */
        overlay.addEventListener("click", function (ev) {
          if (ev && ev.target === overlay) fecharOverlay(true);
        });
      }
    }

    /* Demonstração: exemplo rotulado, nenhuma rede. */
    if (demo) {
      var exemplo = {
        nome: "Maria Exemplo", apelido: "Exemplo", posicao: "Ala", camisa: 10,
        categoria: "Sub-15", modalidade: "Basquete", foto: "",
        qrPayload: "SF1:exemplo-demonstracao", qrErro: null
      };
      el.innerHTML = '<div class="sfct" data-sfct-wrap>' + cardHtml(exemplo, esc, { demo: true }) +
        '<p class="sfct-note">Demonstração somente leitura: esta é uma carteirinha de exemplo. ' +
        "Na conta real, o QR é gerado neste aparelho a partir do código do atleta no servidor.</p>" +
        acoesHtml(true) + "</div>";
      ligarAcoes(function () {
        toast("Demonstração somente leitura: nada é buscado nem salvo.");
      });
      return;
    }

    if (!user || !user.id) {
      el.innerHTML = '<div class="sfct"><div class="sfct-status" role="status">' +
        "<strong>Entre com a sua conta</strong>" +
        "A carteirinha é pessoal: entre com a conta do atleta (ou do administrador) " +
        "para ver o QR Code.</div></div>";
      return;
    }

    var atletas = [];
    var selecionado = null;

    function ferramentasHtml() {
      if (!admin) return "";
      if (!atletas.length) {
        return '<div class="sfct-tools"><label>Atleta</label>' +
          '<p class="sfct-hint">Nenhum atleta encontrado na lista ainda. ' +
          "Toque em Atualizar depois que o elenco carregar.</p></div>";
      }
      var opcoes = atletas.map(function (a) {
        return '<option value="' + esc(a.id) + '"' +
          (a.id === selecionado ? " selected" : "") + ">" + esc(a.nome) +
          (a.arquivado ? " (arquivado)" : "") + "</option>";
      }).join("");
      return '<div class="sfct-tools"><label for="sfct-atleta">Carteirinha do atleta</label>' +
        '<select id="sfct-atleta" data-sfct-select>' + opcoes + "</select>" +
        '<p class="sfct-hint">Você está como administrador: escolha o atleta para ver a ' +
        "carteirinha dele. O atleta vê a dele na própria conta.</p></div>";
    }

    function pintar(corpoHtml, comZoom) {
      el.innerHTML = '<div class="sfct" data-sfct-wrap>' + ferramentasHtml() + corpoHtml +
        acoesHtml(comZoom) + "</div>";
      var select = el.querySelector && el.querySelector("[data-sfct-select]");
      if (select && select.addEventListener) {
        select.addEventListener("change", function () {
          selecionado = select.value ? String(select.value) : null;
          carregar(false);
        });
      }
      ligarAcoes(function () { carregar(true); });
    }

    async function carregar(forcar) {
      var minhaGen = ++estado.gen;
      gen = minhaGen;
      pintar('<div class="sfct-status" role="status"><strong>Carregando a carteirinha…</strong>' +
        "Buscando os dados e o código do atleta.</div>", false);
      try {
        if (admin && !atletas.length) {
          var client = await obterCliente(ctx);
          if (!vigente()) return;
          atletas = await buscarAtletas(client);
          if (!vigente()) return;
          if (!selecionado) {
            var primeiroAtivo = atletas.filter(function (a) { return !a.arquivado; })[0] || atletas[0];
            selecionado = primeiroAtivo ? primeiroAtivo.id : null;
          }
        }
        if (admin && !selecionado) {
          pintar('<div class="sfct-status" role="status"><strong>Nenhum atleta na lista</strong>' +
            "Cadastre um atleta no elenco para gerar a carteirinha dele.</div>", false);
          return;
        }
        var chave = uidInicial + ":" + (admin ? selecionado : "propria");
        var dados = !forcar && estado.cache[chave];
        if (!dados) {
          dados = await carregarCarteirinha(ctx, { athleteId: admin ? selecionado : null });
          if (!vigente()) return; // trocou de conta ou remontou: descarta
          estado.cache[chave] = dados;
        }
        if (!dados.nome && !dados.qrPayload) {
          pintar('<div class="sfct-status" role="alert"><strong>Carteirinha indisponível</strong>' +
            esc(dados.qrErro || "Não foi possível carregar os dados agora.") + "</div>", false);
          return;
        }
        pintar(cardHtml(dados, esc, { demo: false }) +
          '<p class="sfct-note">O QR é gerado neste aparelho e não guarda dados pessoais: ' +
          "ele só aponta para o cadastro do atleta no servidor. Não compartilhe foto do QR.</p>",
          !!dados.qrPayload);
      } catch (error) {
        if (!vigente()) return;
        pintar('<div class="sfct-status" role="alert"><strong>Não foi possível carregar</strong>' +
          "Confira a conexão e toque em Atualizar. Se continuar, avise a administração.</div>", false);
      }
    }

    await carregar(false);
  }

  /* ================= registro (contrato SF_NOVIDADES) ================= */

  var icone = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" ' +
    'stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
    '<rect x="2.5" y="5" width="19" height="14" rx="2.5"/>' +
    '<circle cx="8" cy="11" r="2.2"/><path d="M4.8 17c.7-1.6 1.9-2.4 3.2-2.4s2.5.8 3.2 2.4"/>' +
    '<path d="M14.5 9.5h4M14.5 13h4M14.5 16.5h2.5"/></svg>';

  root.SF_NOVIDADES = root.SF_NOVIDADES || [];
  if (!root.SF_NOVIDADES.some(function (n) { return n && n.id === "carteirinha"; })) {
    root.SF_NOVIDADES.push({
      id: "carteirinha",
      titulo: "Carteirinha do atleta",
      descricao: "Carteirinha digital com foto, dados do atleta e QR Code para a chamada.",
      icone: icone,
      publico: "ambos",
      montar: montar
    });
  }

  root.SF_CARTEIRINHA = {
    montar: montar,
    qrMatrix: qrMatrix,
    qrSvg: qrSvg,
    payloadDeToken: payloadDeToken
  };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = {
      montar: montar,
      qrMatrix: qrMatrix,
      qrSvg: qrSvg,
      payloadDeToken: payloadDeToken,
      extrairToken: extrairToken,
      iniciais: iniciais,
      fotoSegura: fotoSegura,
      escapeHtml: escapeHtml,
      cardHtml: cardHtml,
      carregarCarteirinha: carregarCarteirinha,
      mensagemErroToken: mensagemErroToken,
      _css: CSS,
      _qr: { QR_M: QR_M, QR_ALIGN: QR_ALIGN, QR_REMAINDER: QR_REMAINDER,
        qrFormatBits: qrFormatBits, qrVersionBits: qrVersionBits }
    };
  }
})();
