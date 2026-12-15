/* ============================================================================
 * Santa Força — sf-controls.js
 * Controles customizados (tema preto / vermelho / branco, alvos de toque grandes)
 *
 * O que faz (enhancement progressivo, sem alterar os arquivos existentes):
 *   1. Substitui visualmente todo <select> por um dropdown customizado.
 *   2. Substitui visualmente <input type="date|time|datetime-local"> por um
 *      seletor de calendário / hora customizado.
 *   3. Expõe window.sfConfirm(...) e window.sfAlert(...) — modais que
 *      retornam Promise (substitutos assíncronos de confirm()/alert()).
 *
 * Como integrar: incluir DEPOIS dos demais scripts da página:
 *   <script src="sf-controls.js" defer></script>
 *
 * Garantias:
 *   - O elemento original continua no DOM (invisível, sobre o botão proxy):
 *     name/value/required/min/max continuam valendo para formulário,
 *     FormData e validação nativa do navegador.
 *   - Ao escolher um valor, o value do elemento original é atualizado e os
 *     eventos "input" e "change" (bubbles) são disparados nele, como no
 *     controle nativo. Código existente que lê .value ou escuta "change"
 *     continua funcionando sem alteração.
 *   - Mudanças programáticas (el.value = ..., el.selectedIndex = ...,
 *     opções adicionadas/removidas, reset de formulário) refletem no proxy.
 *   - Elementos criados depois (innerHTML, templates, modais) são
 *     aprimorados automaticamente via MutationObserver.
 *   - Opt-out por elemento: data-sf-native (mantém o controle nativo).
 *   - Se este script falhar/não carregar, os controles nativos seguem
 *     funcionando normalmente.
 *
 * sfConfirm / sfAlert:
 *   if (await sfConfirm('Excluir este jogo?')) { ... }
 *   await sfAlert('Jogo salvo com sucesso.');
 *   sfConfirm('...', { alwaysConfirm:true }) — pergunta SEMPRE, mesmo com
 *   "Confirmar ações importantes" desligado (restaurar cópia/preferências).
 *   sfConfirm({ title:'Excluir', message:'...', confirmText:'Excluir',
 *               cancelText:'Voltar', danger:true }) -> Promise<boolean>
 *   sfAlert({ title:'Aviso', message:'...', okText:'Entendi' }) -> Promise<true>
 *   Chamadas simultâneas entram numa fila e são exibidas uma por vez.
 *   OBS: window.confirm/alert NÃO são sobrescritos (são síncronos e o código
 *   atual depende disso); troque os pontos de uso por `await sfConfirm(...)`.
 * ==========================================================================*/
(function () {
  'use strict';

  /* ---------------- helpers puros (testáveis fora do navegador) --------- */
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function daysInMonth(year, month) { return new Date(year, month + 1, 0).getDate(); }
  function firstWeekday(year, month) { return new Date(year, month, 1).getDay(); }
  function addMonths(year, month, delta) {
    var total = year * 12 + month + delta;
    return { year: Math.floor(total / 12), month: ((total % 12) + 12) % 12 };
  }
  // "2026-12-14" -> {year,month(0-11),day} | null  (parse local, sem fuso)
  function parseDateValue(v) {
    var m = /^(\d{4})-(\d{2})-(\d{2})/.exec(v || '');
    if (!m) return null;
    var d = { year: +m[1], month: +m[2] - 1, day: +m[3] };
    if (d.month < 0 || d.month > 11 || d.day < 1 || d.day > daysInMonth(d.year, d.month)) return null;
    return d;
  }
  // "19:30" / "19:30:45" -> {hour,minute,second} | null
  function parseTimeValue(v) {
    var m = /(?:^|T)(\d{2}):(\d{2})(?::(\d{2}))?/.exec(v || '');
    if (!m) return null;
    var t = { hour: +m[1], minute: +m[2], second: m[3] ? +m[3] : 0 };
    if (t.hour > 23 || t.minute > 59 || t.second > 59) return null;
    return t;
  }
  function dateToValue(d) { return d.year + '-' + pad(d.month + 1) + '-' + pad(d.day); }
  function timeToValue(t, withSeconds) {
    return pad(t.hour) + ':' + pad(t.minute) + (withSeconds ? ':' + pad(t.second || 0) : '');
  }
  function formatDateBR(d) { return pad(d.day) + '/' + pad(d.month + 1) + '/' + d.year; }
  function compareDate(a, b) { return dateToValue(a) < dateToValue(b) ? -1 : dateToValue(a) > dateToValue(b) ? 1 : 0; }
  function isDateOutOfRange(d, min, max) {
    if (min && compareDate(d, min) < 0) return true;
    if (max && compareDate(d, max) > 0) return true;
    return false;
  }
  // "Hoje/agora" do seletor é a data/hora de parede em
  // America/Fortaleza (fuso do projeto), não a do aparelho: os
  // valores do formulário (treino/jogo/lembrete) são horários de lá.
  // month volta 0-11, como o resto dos helpers. Sem o fuso no
  // WebView, cai para o relógio do aparelho.
  var sfTzFmt = null;
  function fortalezaNow(ms) {
    var instant = typeof ms === 'number' ? ms
      : (typeof window !== 'undefined' && window.SF_SERVER_NOW_MS
          ? window.SF_SERVER_NOW_MS() : Date.now());
    var d = new Date(instant);
    try {
      sfTzFmt = sfTzFmt || new Intl.DateTimeFormat('en-US', {
        timeZone: 'America/Fortaleza', year: 'numeric', month: '2-digit',
        day: '2-digit', hour: '2-digit', minute: '2-digit',
        second: '2-digit', hourCycle: 'h23'
      });
      var out = {};
      sfTzFmt.formatToParts(d).forEach(function (part) {
        if (part.type !== 'literal') out[part.type] = Number(part.value);
      });
      if ([out.year, out.month, out.day].every(Number.isFinite)) {
        return { year: out.year, month: out.month - 1, day: out.day,
          hour: out.hour % 24, minute: out.minute, second: out.second };
      }
    } catch (e) { /* sem o fuso: relógio do aparelho */ }
    return { year: d.getFullYear(), month: d.getMonth(), day: d.getDate(),
      hour: d.getHours(), minute: d.getMinutes(), second: d.getSeconds() };
  }
  // step do input time é em segundos; devolve o passo em minutos (1..60)
  function stepMinutes(stepAttr) {
    var s = parseInt(stepAttr, 10);
    if (!s || s < 60) return 1;
    return Math.min(60, Math.max(1, Math.round(s / 60)));
  }
  var helpers = {
    pad: pad, daysInMonth: daysInMonth, firstWeekday: firstWeekday,
    addMonths: addMonths, parseDateValue: parseDateValue,
    parseTimeValue: parseTimeValue, dateToValue: dateToValue,
    timeToValue: timeToValue, formatDateBR: formatDateBR,
    compareDate: compareDate, isDateOutOfRange: isDateOutOfRange,
    stepMinutes: stepMinutes, fortalezaNow: fortalezaNow
  };

  if (typeof window === 'undefined' || typeof document === 'undefined') {
    if (typeof module !== 'undefined' && module.exports) module.exports = helpers;
    return;
  }
  if (window.__sfControlsLoaded) return;
  window.__sfControlsLoaded = true;

  var MONTHS = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho',
    'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
  var WEEKDAYS = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
  var ICON_CHEVRON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>';
  var ICON_CALENDAR = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><rect x="3" y="5" width="18" height="16" rx="3"/><path d="M3 10h18M8 3v4M16 3v4"/></svg>';
  var ICON_CLOCK = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>';
  var ICON_UPLOAD = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 16V4m0 0 4 4m-4-4L8 8"/><path d="M4 16v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3"/></svg>';
  var ICON_CHECK = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 12.5 9.5 18 20 6.5"/></svg>';

  /* ---------------- CSS embutido ---------------------------------------- */
  var CSS = [
    ':root{--sf-black:#000000;--sf-surface:#111111;--sf-surface2:#1a1a1a;',
    '--sf-line:#3d3d3d;--sf-orange:#da030a;--sf-orange-dark:#a80208;--sf-orange-light:#ff6b6b;',
    '--sf-cream:#ffffff;--sf-white:#fff;--sf-muted:#c9c9c9;--sf-radius:14px}',
    '.sf-ctl{position:relative;display:block;width:100%}',
    /* original invisível mas presente: mantém validação/FormData e ancora
       o balão de validação do navegador sobre o botão proxy */
    '.sf-ctl-native{position:absolute!important;inset:0!important;width:100%!important;',
    'height:100%!important;opacity:0!important;pointer-events:none!important;',
    'margin:0!important;padding:0!important;border:0!important}',
    '.sf-ctl-btn{display:flex;align-items:center;gap:10px;width:100%;min-height:52px;',
    'padding:12px 14px;background:var(--sf-surface);color:var(--sf-cream);',
    'border:1.5px solid var(--sf-line);border-radius:var(--sf-radius);',
    'font:inherit;font-size:16px;line-height:1.25;text-align:left;cursor:pointer;',
    '-webkit-tap-highlight-color:transparent;transition:border-color .15s,background .15s}',
    '.sf-ctl-btn:hover{border-color:var(--sf-orange)}',
    '.sf-ctl-btn:focus-visible,.sf-ctl-btn[aria-expanded="true"]{outline:2px solid var(--sf-cream);',
    'outline-offset:1px;border-color:var(--sf-orange)}',
    '.sf-ctl-btn:disabled{opacity:.45;cursor:not-allowed}',
    '.sf-ctl-btn.sf-invalid{border-color:var(--sf-cream);box-shadow:0 0 0 2px var(--sf-orange)}',
    '.sf-invalid-field{border-color:var(--sf-orange)!important;box-shadow:0 0 0 2px rgba(218,3,10,.45)}',
    '.sf-ctl-text{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
    '.sf-ctl-text.sf-placeholder{color:var(--sf-muted)}',
    '.sf-ctl-icon{flex:0 0 auto;width:22px;height:22px;color:var(--sf-orange-light);display:grid;place-items:center}',
    '.sf-ctl-icon svg{width:22px;height:22px}',
    '.sf-ctl-btn[aria-expanded="true"] .sf-ctl-icon.sf-chevron{transform:rotate(180deg)}',
    '.sf-chevron{transition:transform .18s}',
    /* painel (dropdown / calendário) */
    '.sf-panel{position:fixed;z-index:99990;background:var(--sf-black);color:var(--sf-cream);',
    'border:1.5px solid var(--sf-orange);border-radius:18px;overflow:hidden;',
    'box-shadow:0 22px 55px rgba(0,0,0,.75),0 0 0 1px rgba(218,3,10,.35);',
    'font-size:16px;animation:sf-pop .16s ease-out}',
    '@keyframes sf-pop{from{opacity:0;transform:translateY(6px)}to{opacity:1;transform:none}}',
    '@media (prefers-reduced-motion:reduce){.sf-panel,.sf-modal-card{animation:none}}',
    '.sf-panel.sf-sheet{left:12px!important;right:12px!important;top:auto!important;',
    'bottom:max(12px,env(safe-area-inset-bottom))!important;width:auto!important;',
    'max-height:74dvh;display:flex;flex-direction:column}',
    '.sf-search{padding:12px 12px 8px}',
    '.sf-search input{width:100%;min-height:48px;padding:10px 14px;font:inherit;font-size:16px;',
    'background:var(--sf-surface);color:var(--sf-cream);border:1.5px solid var(--sf-line);',
    'border-radius:12px;outline:none}',
    '.sf-search input:focus{border-color:var(--sf-orange)}',
    '.sf-list{overflow-y:auto;overscroll-behavior:contain;padding:6px;max-height:inherit}',
    '.sf-panel.sf-sheet .sf-list{flex:1}',
    '.sf-panel.sf-sheet .sf-cal,.sf-panel.sf-sheet .sf-time{overflow-y:auto;min-height:0}',
    '.sf-panel-foot{flex:0 0 auto}',
    '.sf-group{padding:12px 12px 4px;font-size:12px;font-weight:800;letter-spacing:1.4px;',
    'text-transform:uppercase;color:var(--sf-orange-light)}',
    '.sf-opt{display:flex;align-items:center;gap:12px;min-height:52px;padding:10px 12px;',
    'border-radius:12px;cursor:pointer;color:var(--sf-cream);outline:none}',
    '.sf-opt:hover,.sf-opt.sf-active{background:var(--sf-surface2)}',
    '.sf-opt[aria-selected="true"]{background:var(--sf-orange-dark);color:var(--sf-white);font-weight:700}',
    '.sf-opt.sf-disabled{opacity:.4;cursor:not-allowed}',
    '.sf-opt-label{flex:1;min-width:0;overflow-wrap:anywhere}',
    '.sf-opt-check{flex:0 0 auto;width:24px;height:24px;display:grid;place-items:center;',
    'border:1.5px solid var(--sf-line);border-radius:8px;color:transparent}',
    '.sf-opt-check svg{width:16px;height:16px}',
    '.sf-opt[aria-selected="true"] .sf-opt-check{background:var(--sf-cream);color:var(--sf-orange-dark);border-color:var(--sf-cream)}',
    '.sf-empty{padding:22px 14px;text-align:center;color:var(--sf-muted)}',
    '.sf-panel-foot{display:flex;gap:10px;padding:12px;border-top:1px solid var(--sf-line);background:var(--sf-surface)}',
    '.sf-btn{flex:1;min-height:52px;padding:12px 16px;border-radius:13px;font:inherit;',
    'font-size:16px;font-weight:700;cursor:pointer;border:1.5px solid var(--sf-line);',
    'background:var(--sf-surface2);color:var(--sf-cream);-webkit-tap-highlight-color:transparent}',
    '.sf-btn:active{transform:scale(.985)}',
    '.sf-btn:focus-visible{outline:2px solid var(--sf-cream);outline-offset:2px}',
    '.sf-btn-primary{background:var(--sf-orange);border-color:var(--sf-orange);color:var(--sf-white)}',
    '.sf-btn-primary:hover{background:var(--sf-orange-dark)}',
    '.sf-btn-danger{background:var(--sf-cream);border-color:var(--sf-cream);color:var(--sf-black)}',
    /* calendário */
    '.sf-cal{padding:14px 14px 6px}',
    '.sf-cal-head{display:flex;align-items:center;gap:8px;margin-bottom:8px}',
    '.sf-cal-title{flex:1;text-align:center;font-weight:800;font-size:17px;text-transform:capitalize}',
    '.sf-nav{width:48px;height:48px;flex:0 0 auto;display:grid;place-items:center;',
    'background:var(--sf-surface);color:var(--sf-cream);border:1.5px solid var(--sf-line);',
    'border-radius:12px;cursor:pointer;font-size:22px;line-height:1}',
    '.sf-nav:hover{border-color:var(--sf-orange)}',
    '.sf-nav:disabled{opacity:.35;cursor:not-allowed}',
    '.sf-week{display:grid;grid-template-columns:repeat(7,1fr);gap:4px;margin-bottom:4px}',
    '.sf-week span{text-align:center;font-size:12px;font-weight:800;letter-spacing:1px;color:var(--sf-orange-light);padding:6px 0}',
    '.sf-days{display:grid;grid-template-columns:repeat(7,1fr);gap:4px}',
    '.sf-day{min-height:48px;border:1.5px solid transparent;border-radius:12px;background:transparent;',
    'color:var(--sf-cream);font:inherit;font-size:16px;cursor:pointer;-webkit-tap-highlight-color:transparent}',
    '.sf-day:hover{background:var(--sf-surface2)}',
    '.sf-day.sf-today{border-color:var(--sf-orange);color:var(--sf-orange-light);font-weight:800}',
    '.sf-day.sf-selected{background:var(--sf-orange);color:var(--sf-white);font-weight:800}',
    '.sf-day:disabled{opacity:.28;cursor:not-allowed}',
    '.sf-day:focus-visible,.sf-nav:focus-visible,.sf-time-opt:focus-visible{outline:2px solid var(--sf-cream);outline-offset:1px}',
    /* hora */
    '.sf-time{display:flex;gap:12px;padding:12px 14px 6px}',
    '.sf-time-col{flex:1;min-width:0}',
    '.sf-time-col h4{margin:0 0 8px;text-align:center;font-size:12px;font-weight:800;',
    'letter-spacing:1.4px;text-transform:uppercase;color:var(--sf-orange-light)}',
    '.sf-time-list{max-height:196px;overflow-y:auto;overscroll-behavior:contain;',
    'display:grid;gap:4px;padding:2px;scrollbar-width:thin}',
    '.sf-time-opt{min-height:48px;border:1.5px solid transparent;border-radius:12px;',
    'background:var(--sf-surface);color:var(--sf-cream);font:inherit;font-size:17px;',
    'font-variant-numeric:tabular-nums;cursor:pointer}',
    '.sf-time-opt:hover{border-color:var(--sf-orange)}',
    '.sf-time-opt.sf-selected{background:var(--sf-orange);color:var(--sf-white);font-weight:800}',
    /* modal confirm/alert */
    '.sf-modal-overlay{position:fixed;inset:0;z-index:100000;display:grid;place-items:center;',
    'padding:18px;background:rgba(0,0,0,.78);backdrop-filter:blur(3px);animation:sf-fade .16s ease-out}',
    '@keyframes sf-fade{from{opacity:0}to{opacity:1}}',
    '.sf-modal-card{width:min(420px,100%);background:var(--sf-black);color:var(--sf-cream);',
    'border:1.5px solid var(--sf-orange);border-radius:22px;padding:26px 22px 20px;text-align:center;',
    'box-shadow:0 26px 60px rgba(0,0,0,.8);animation:sf-pop .18s ease-out}',
    '.sf-modal-icon{width:58px;height:58px;margin:0 auto 14px;display:grid;place-items:center;',
    'border-radius:50%;background:var(--sf-orange);color:var(--sf-white);font-size:28px;font-weight:900}',
    '.sf-modal-icon.sf-danger{background:var(--sf-cream);color:var(--sf-black)}',
    '.sf-modal-title{margin:0 0 8px;font-size:21px;font-weight:800}',
    '.sf-modal-msg{margin:0 0 22px;color:var(--sf-muted);font-size:16px;line-height:1.5;white-space:pre-wrap;overflow-wrap:anywhere}',
    '.sf-modal-actions{display:flex;gap:10px}',
    '@media (max-width:640px){.sf-modal-overlay{align-items:end;padding:12px;',
    'padding-bottom:max(12px,env(safe-area-inset-bottom))}',
    '.sf-modal-card{width:100%}.sf-modal-actions .sf-btn{min-height:56px}}'
  ].join('');

  function injectCSS() {
    if (document.getElementById('sf-controls-style')) return;
    var style = document.createElement('style');
    style.id = 'sf-controls-style';
    style.textContent = CSS;
    (document.head || document.documentElement).appendChild(style);
  }

  /* ---------------- utilidades DOM -------------------------------------- */
  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }
  function dispatchValueEvents(node) {
    node.dispatchEvent(new Event('input', { bubbles: true }));
    node.dispatchEvent(new Event('change', { bubbles: true }));
  }
  function labelText(node) {
    var aria = node.getAttribute('aria-label');
    if (aria) return aria.trim();
    var label = null;
    if (node.id) {
      var esc = (window.CSS && CSS.escape) ? CSS.escape(node.id) : node.id.replace(/"/g, '\\"');
      label = document.querySelector('label[for="' + esc + '"]');
    }
    if (!label) label = node.closest ? node.closest('label') : null;
    if (!label) return node.getAttribute('placeholder') || node.name || '';
    var parts = [];
    Array.prototype.forEach.call(label.childNodes, function (child) {
      if (child === node || (child.contains && child.contains(node))) return;
      var t = (child.textContent || '').trim();
      if (t) parts.push(t);
    });
    return parts.join(' ').replace(/\s+/g, ' ').trim();
  }
  // Reflete atribuições programáticas (el.value = ...) no botão proxy.
  function intercept(node, prop, sync) {
    try {
      var proto = Object.getPrototypeOf(node);
      var desc = proto && Object.getOwnPropertyDescriptor(proto, prop);
      if (!desc || !desc.get || !desc.set || !desc.configurable) return;
      Object.defineProperty(node, prop, {
        configurable: true, enumerable: true,
        get: function () { return desc.get.call(node); },
        set: function (v) { desc.set.call(node, v); sync(); }
      });
    } catch (e) { /* sem interceptação: sync ocorre ao abrir/change */ }
  }

  /* ---------------- painel único aberto --------------------------------- */
  var openState = null; // {node, button, panel, onKey}
  function closePanel(returnFocus) {
    if (!openState) return;
    var s = openState;
    openState = null;
    if (s.panel.parentNode) s.panel.parentNode.removeChild(s.panel);
    s.button.setAttribute('aria-expanded', 'false');
    if (returnFocus && document.contains(s.button)) s.button.focus();
  }
  function positionPanel() {
    if (!openState) return;
    var panel = openState.panel, rect = openState.button.getBoundingClientRect();
    if (window.innerWidth <= 640) { panel.classList.add('sf-sheet'); return; }
    panel.classList.remove('sf-sheet');
    var width = Math.max(rect.width, 300);
    width = Math.min(width, window.innerWidth - 24, 460);
    panel.style.width = width + 'px';
    panel.style.left = Math.max(12, Math.min(rect.left, window.innerWidth - width - 12)) + 'px';
    var spaceBelow = window.innerHeight - rect.bottom - 16;
    var spaceAbove = rect.top - 16;
    var list = panel.querySelector('.sf-list,.sf-time-list');
    panel.style.maxHeight = '';
    var wanted = Math.min(panel.scrollHeight || 420, 480);
    if (spaceBelow >= Math.min(wanted, 260) || spaceBelow >= spaceAbove) {
      panel.style.top = (rect.bottom + 8) + 'px';
      panel.style.maxHeight = Math.max(200, spaceBelow) + 'px';
    } else {
      panel.style.maxHeight = Math.max(200, spaceAbove) + 'px';
      panel.style.top = Math.max(12, rect.top - Math.min(wanted, spaceAbove) - 8) + 'px';
    }
    if (list && panel.querySelector('.sf-list')) {
      var others = panel.scrollHeight - list.scrollHeight;
      list.style.maxHeight = Math.max(140, parseFloat(panel.style.maxHeight) - others) + 'px';
    }
  }
  function openPanel(node, button, panel) {
    if (openState && openState.node === node) { closePanel(true); return false; }
    closePanel(false);
    var host = (button.closest && button.closest('dialog[open]')) ||
      document.querySelector('dialog[open]') || document.body;
    host.appendChild(panel);
    button.setAttribute('aria-expanded', 'true');
    openState = { node: node, button: button, panel: panel };
    positionPanel();
    return true;
  }
  document.addEventListener('pointerdown', function (e) {
    if (!openState) return;
    if (openState.panel.contains(e.target) || openState.button.contains(e.target)) return;
    closePanel(false);
  }, true);
  /* Toque longo na interface não pode selecionar texto nem abrir o menu
     nativo do Android (Copiar/Compartilhar/Traduzir): app de verdade não
     faz isso. Só preventDefault — cliques, botões, arrastar/zoom da foto,
     placar e controles customizados seguem intactos. Liberado onde copiar
     faz sentido: campo editável (colar/editar). */
  function sfTextoCopiavel(alvo) {
    if (!alvo || typeof alvo.closest !== 'function') return false;
    if (alvo.isContentEditable) return true;
    var campo = alvo.closest('input, textarea');
    if (!campo) return false;
    if (campo.tagName === 'TEXTAREA') return true;
    return ['', 'text', 'search', 'url', 'tel', 'email', 'password', 'number']
      .indexOf((campo.type || '').toLowerCase()) !== -1;
  }
  /* Sem zoom de página: pinça com dois dedos e toque duplo não ampliam
     o aplicativo/site (viewport maximum-scale=1/user-scalable=no +
     touch-action pan-x pan-y no CSS; esta guarda cobre WebView/navegador
     que ignore a meta). Rolagem normal de um dedo intacta; o recorte de
     foto (.sf-crop-view) mantém a pinça própria. Ampliar texto continua
     nas configurações de acessibilidade (Tamanho do texto). */
  document.addEventListener('touchmove', function (e) {
    if (!e.touches || e.touches.length < 2) return;
    var alvo = e.target;
    if (alvo && typeof alvo.closest === 'function' &&
        alvo.closest('.sf-crop-view')) return;
    e.preventDefault();
  }, { passive: false });
  document.addEventListener('gesturestart', function (e) {
    var alvo = e.target;
    if (alvo && typeof alvo.closest === 'function' &&
        alvo.closest('.sf-crop-view')) return;
    e.preventDefault();
  });
  ['contextmenu', 'selectstart'].forEach(function (tipo) {
    document.addEventListener(tipo, function (e) {
      if (!sfTextoCopiavel(e.target)) e.preventDefault();
    }, true);
  });
  document.addEventListener('keydown', function (e) {
    if (openState && e.key === 'Escape') { e.preventDefault(); closePanel(true); }
  }, true);
  document.addEventListener('close', function (e) {
    if (openState && e.target && e.target.tagName === 'DIALOG' &&
        e.target.contains(openState.panel)) closePanel(false);
  }, true);
  var repositionQueued = false;
  function queueReposition() {
    if (!openState || repositionQueued) return;
    repositionQueued = true;
    requestAnimationFrame(function () { repositionQueued = false; positionPanel(); });
  }
  window.addEventListener('resize', queueReposition);
  window.addEventListener('scroll', queueReposition, true);

  /* ---------------- base comum do proxy --------------------------------- */
  function buildProxy(node, iconHTML, hasPopup) {
    var wrap = el('span', 'sf-ctl');
    if (node.style && node.style.width) wrap.style.width = node.style.width;
    node.parentNode.insertBefore(wrap, node);
    wrap.appendChild(node);
    node.classList.add('sf-ctl-native');
    node.setAttribute('aria-hidden', 'true');
    node.tabIndex = -1;
    var button = el('button', 'sf-ctl-btn');
    button.type = 'button';
    button.setAttribute('aria-haspopup', hasPopup);
    button.setAttribute('aria-expanded', 'false');
    var text = el('span', 'sf-ctl-text');
    var icon = el('span', 'sf-ctl-icon' + (hasPopup === 'listbox' ? ' sf-chevron' : ''));
    icon.innerHTML = iconHTML;
    button.appendChild(text);
    button.appendChild(icon);
    wrap.appendChild(button);
    node.addEventListener('invalid', function () { button.classList.add('sf-invalid'); });
    ['change', 'input'].forEach(function (t) {
      node.addEventListener(t, function () {
        if (!node.willValidate || node.checkValidity()) button.classList.remove('sf-invalid');
      });
    });
    return { wrap: wrap, button: button, text: text };
  }
  function syncButton(node, ctl, display, isPlaceholder) {
    ctl.text.textContent = display;
    ctl.text.classList.toggle('sf-placeholder', !!isPlaceholder);
    ctl.button.disabled = !!node.disabled;
    var label = labelText(node);
    ctl.button.setAttribute('aria-label', (label ? label + ': ' : '') + display);
    ctl.button.title = display;
  }

  /* ================= SELECT ============================================= */
  function enhanceSelect(select) {
    var ctl = buildProxy(select, ICON_CHEVRON, 'listbox');
    var listId = 'sf-list-' + Math.random().toString(36).slice(2, 9);
    ctl.button.setAttribute('aria-controls', listId);

    function selectedOptions() {
      return Array.prototype.filter.call(select.options, function (o) { return o.selected; });
    }
    function placeholder() {
      var first = select.options[0];
      if (first && first.value === '') return first.textContent.trim() || 'Selecionar';
      return select.getAttribute('placeholder') || 'Selecionar';
    }
    function sync() {
      var sel = selectedOptions();
      if (select.multiple) {
        if (!sel.length) syncButton(select, ctl, placeholder(), true);
        else if (sel.length === 1) syncButton(select, ctl, sel[0].textContent.trim(), false);
        else syncButton(select, ctl, sel.length + ' selecionados', false);
        ctl.button.title = sel.map(function (o) { return o.textContent.trim(); }).join(', ');
      } else if (sel.length && sel[0].value !== '') {
        syncButton(select, ctl, sel[0].textContent.trim(), false);
      } else {
        syncButton(select, ctl, sel.length ? sel[0].textContent.trim() : placeholder(), true);
      }
    }
    select._sfSync = sync;
    intercept(select, 'value', sync);
    intercept(select, 'selectedIndex', sync);
    select.addEventListener('change', sync);
    select.addEventListener('input', sync);
    // Clique no <label> é encaminhado ao select oculto: abre o proxy.
    select.addEventListener('click', function (e) { e.preventDefault(); toggle(); });

    function commitSingle(option) {
      var changed = select.value !== option.value;
      select.value = option.value; // interceptado -> sync()
      if (changed) dispatchValueEvents(select);
      sync();
    }
    function toggleMultiple(option) {
      option.selected = !option.selected;
      dispatchValueEvents(select);
      sync();
    }

    function buildPanel() {
      var panel = el('div', 'sf-panel');
      var options = Array.prototype.slice.call(select.options);
      var searchInput = null;
      if (options.length > 8) {
        var searchWrap = el('div', 'sf-search');
        searchInput = document.createElement('input');
        searchInput.type = 'search';
        searchInput.placeholder = 'Buscar…';
        searchInput.setAttribute('aria-label', 'Buscar opção');
        searchWrap.appendChild(searchInput);
        panel.appendChild(searchWrap);
      }
      var list = el('div', 'sf-list');
      list.id = listId;
      list.setAttribute('role', 'listbox');
      if (select.multiple) list.setAttribute('aria-multiselectable', 'true');
      var label = labelText(select);
      if (label) list.setAttribute('aria-label', label);
      panel.appendChild(list);

      var items = []; // {option, node}
      function addOption(option, groupDisabled) {
        var item = el('div', 'sf-opt');
        item.setAttribute('role', 'option');
        item.tabIndex = -1;
        item.setAttribute('aria-selected', option.selected ? 'true' : 'false');
        var disabled = option.disabled || groupDisabled;
        if (disabled) { item.classList.add('sf-disabled'); item.setAttribute('aria-disabled', 'true'); }
        var check = el('span', 'sf-opt-check');
        check.innerHTML = ICON_CHECK;
        item.appendChild(check);
        item.appendChild(el('span', 'sf-opt-label', option.textContent.trim() || option.value));
        item.addEventListener('click', function () {
          if (disabled) return;
          if (select.multiple) {
            toggleMultiple(option);
            item.setAttribute('aria-selected', option.selected ? 'true' : 'false');
          } else {
            commitSingle(option);
            closePanel(true);
          }
        });
        list.appendChild(item);
        items.push({ option: option, node: item, disabled: disabled });
      }
      Array.prototype.forEach.call(select.children, function (child) {
        if (child.tagName === 'OPTGROUP') {
          list.appendChild(el('div', 'sf-group', child.label || ''));
          Array.prototype.forEach.call(child.children, function (o) {
            if (o.tagName === 'OPTION') addOption(o, child.disabled);
          });
        } else if (child.tagName === 'OPTION') addOption(child, false);
      });
      if (!items.length) list.appendChild(el('div', 'sf-empty', 'Nenhuma opção disponível'));

      if (select.multiple) {
        var foot = el('div', 'sf-panel-foot');
        var clear = el('button', 'sf-btn', 'Limpar');
        clear.type = 'button';
        clear.addEventListener('click', function () {
          var had = selectedOptions().length > 0;
          Array.prototype.forEach.call(select.options, function (o) { o.selected = false; });
          items.forEach(function (it) { it.node.setAttribute('aria-selected', 'false'); });
          if (had) dispatchValueEvents(select);
          sync();
        });
        var done = el('button', 'sf-btn sf-btn-primary', 'Pronto');
        done.type = 'button';
        done.addEventListener('click', function () { closePanel(true); });
        foot.appendChild(clear);
        foot.appendChild(done);
        panel.appendChild(foot);
      }

      if (searchInput) {
        searchInput.addEventListener('input', function () {
          var q = searchInput.value.trim().toLowerCase();
          var visible = 0;
          items.forEach(function (it) {
            var show = !q || it.option.textContent.toLowerCase().indexOf(q) !== -1;
            it.node.style.display = show ? '' : 'none';
            if (show) visible++;
          });
          Array.prototype.forEach.call(list.querySelectorAll('.sf-group'), function (g) {
            g.style.display = q ? 'none' : '';
          });
          var empty = list.querySelector('.sf-empty');
          if (!visible && !empty) list.appendChild(el('div', 'sf-empty', 'Nada encontrado'));
          if (visible && empty) empty.parentNode.removeChild(empty);
          positionPanel();
        });
      }

      // Teclado: setas/Home/End/Enter/Espaço + busca por digitação
      var typeBuffer = '', typeTimer = null;
      panel.addEventListener('keydown', function (e) {
        var visibleItems = items.filter(function (it) {
          return !it.disabled && it.node.style.display !== 'none';
        });
        var current = items.filter(function (it) { return it.node === document.activeElement; })[0];
        var idx = current ? visibleItems.indexOf(current) : -1;
        function focusItem(i) {
          if (!visibleItems.length) return;
          i = Math.max(0, Math.min(visibleItems.length - 1, i));
          visibleItems.forEach(function (it) { it.node.classList.remove('sf-active'); });
          visibleItems[i].node.classList.add('sf-active');
          visibleItems[i].node.focus();
          visibleItems[i].node.scrollIntoView({ block: 'nearest' });
        }
        if (e.key === 'ArrowDown') { e.preventDefault(); focusItem(idx + 1); }
        else if (e.key === 'ArrowUp') { e.preventDefault(); focusItem(idx <= 0 ? 0 : idx - 1); }
        else if (e.key === 'Home' && document.activeElement !== searchInput) { e.preventDefault(); focusItem(0); }
        else if (e.key === 'End' && document.activeElement !== searchInput) { e.preventDefault(); focusItem(visibleItems.length - 1); }
        else if (e.key === 'Enter' && searchInput && document.activeElement === searchInput) {
          e.preventDefault();
          if (visibleItems.length) visibleItems[0].node.click();
        }
        else if ((e.key === 'Enter' || e.key === ' ') && current) { e.preventDefault(); current.node.click(); }
        else if (e.key === 'Tab') { closePanel(false); }
        else if (e.key.length === 1 && document.activeElement !== searchInput) {
          typeBuffer += e.key.toLowerCase();
          clearTimeout(typeTimer);
          typeTimer = setTimeout(function () { typeBuffer = ''; }, 700);
          var match = visibleItems.filter(function (it) {
            return it.option.textContent.trim().toLowerCase().indexOf(typeBuffer) === 0;
          })[0];
          if (match) focusItem(visibleItems.indexOf(match));
        }
      });

      panel._sfFocusInitial = function () {
        if (searchInput && window.innerWidth > 640) { searchInput.focus(); return; }
        var target = items.filter(function (it) { return it.option.selected && !it.disabled; })[0] ||
          items.filter(function (it) { return !it.disabled; })[0];
        if (target) {
          target.node.classList.add('sf-active');
          target.node.focus();
          target.node.scrollIntoView({ block: 'nearest' });
        }
      };
      return panel;
    }

    function toggle() {
      if (select.disabled) return;
      sync();
      var panel = buildPanel();
      if (openPanel(select, ctl.button, panel)) panel._sfFocusInitial();
    }
    ctl.button.addEventListener('click', toggle);
    ctl.button.addEventListener('keydown', function (e) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); toggle(); }
    });
    sync();
  }

  /* ================= DATA / HORA ======================================== */
  function enhanceDateTime(input) {
    var type = input.type; // date | time | datetime-local
    var hasDate = type !== 'time';
    var hasTime = type !== 'date';
    var ctl = buildProxy(input, hasDate ? ICON_CALENDAR : ICON_CLOCK, 'dialog');

    function displayValue() {
      var d = parseDateValue(input.value), t = parseTimeValue(input.value);
      if (type === 'date') return d ? formatDateBR(d) : null;
      if (type === 'time') return t ? timeToValue(t, false) : null;
      if (d && t) return formatDateBR(d) + ' • ' + timeToValue(t, false);
      if (d) return formatDateBR(d);
      return null;
    }
    function sync() {
      var shown = displayValue();
      var fallback = type === 'date' ? 'Selecionar data'
        : type === 'time' ? 'Selecionar hora' : 'Selecionar data e hora';
      syncButton(input, ctl, shown || input.getAttribute('placeholder') || fallback, !shown);
    }
    input._sfSync = sync;
    intercept(input, 'value', sync);
    input.addEventListener('change', sync);
    input.addEventListener('input', sync);
    input.addEventListener('click', function (e) { e.preventDefault(); toggle(); });

    function commit(value) {
      var changed = input.value !== value;
      input.value = value; // interceptado -> sync()
      if (changed) dispatchValueEvents(input);
      sync();
    }

    function buildPanel() {
      var panel = el('div', 'sf-panel');
      panel.setAttribute('role', 'dialog');
      panel.setAttribute('aria-label', labelText(input) || 'Selecionar data e hora');
      var now = fortalezaNow();
      var curDate = parseDateValue(input.value);
      var curTime = parseTimeValue(input.value);
      var draftDate = curDate || { year: now.year, month: now.month, day: now.day };
      var draftTime = curTime || { hour: now.hour, minute: now.minute, second: 0 };
      var view = { year: draftDate.year, month: draftDate.month };
      var minDate = hasDate ? parseDateValue(input.min) : null;
      var maxDate = hasDate ? parseDateValue(input.max) : null;
      var withSeconds = /T?\d{2}:\d{2}:\d{2}/.test(input.value || '');

      var calBox = null, titleEl = null, daysBox = null, prevBtn = null, nextBtn = null;
      if (hasDate) {
        calBox = el('div', 'sf-cal');
        var head = el('div', 'sf-cal-head');
        prevBtn = el('button', 'sf-nav', '‹');
        prevBtn.type = 'button';
        prevBtn.setAttribute('aria-label', 'Mês anterior');
        titleEl = el('div', 'sf-cal-title');
        nextBtn = el('button', 'sf-nav', '›');
        nextBtn.type = 'button';
        nextBtn.setAttribute('aria-label', 'Próximo mês');
        prevBtn.addEventListener('click', function () { view = addMonths(view.year, view.month, -1); renderCal(); });
        nextBtn.addEventListener('click', function () { view = addMonths(view.year, view.month, 1); renderCal(); });
        head.appendChild(prevBtn);
        head.appendChild(titleEl);
        head.appendChild(nextBtn);
        calBox.appendChild(head);
        var week = el('div', 'sf-week');
        WEEKDAYS.forEach(function (w) { week.appendChild(el('span', null, w)); });
        calBox.appendChild(week);
        daysBox = el('div', 'sf-days');
        calBox.appendChild(daysBox);
        panel.appendChild(calBox);
      }

      function renderCal() {
        titleEl.textContent = MONTHS[view.month] + ' de ' + view.year;
        prevBtn.disabled = !!(minDate &&
          view.year * 12 + view.month <= minDate.year * 12 + minDate.month);
        nextBtn.disabled = !!(maxDate &&
          view.year * 12 + view.month >= maxDate.year * 12 + maxDate.month);
        daysBox.innerHTML = '';
        var offset = firstWeekday(view.year, view.month);
        for (var i = 0; i < offset; i++) daysBox.appendChild(el('span'));
        var total = daysInMonth(view.year, view.month);
        for (var day = 1; day <= total; day++) {
          (function (day) {
            var d = { year: view.year, month: view.month, day: day };
            var btn = el('button', 'sf-day', String(day));
            btn.type = 'button';
            btn.setAttribute('aria-label', formatDateBR(d));
            if (day === now.day && view.month === now.month && view.year === now.year) {
              btn.classList.add('sf-today');
            }
            if (compareDate(d, draftDate) === 0 && (curDate || type === 'datetime-local')) {
              btn.classList.add('sf-selected');
              btn.setAttribute('aria-pressed', 'true');
            }
            btn.disabled = isDateOutOfRange(d, minDate, maxDate);
            btn.addEventListener('click', function () {
              draftDate = d;
              if (type === 'date') {
                commit(dateToValue(d));
                closePanel(true);
              } else {
                renderCal();
              }
            });
            daysBox.appendChild(btn);
          })(day);
        }
        positionPanel();
      }

      var hourList = null, minuteList = null;
      if (hasTime) {
        var timeBox = el('div', 'sf-time');
        function timeColumn(title, values, get, set) {
          var col = el('div', 'sf-time-col');
          col.appendChild(el('h4', null, title));
          var list = el('div', 'sf-time-list');
          values.forEach(function (v) {
            var btn = el('button', 'sf-time-opt' + (get() === v ? ' sf-selected' : ''), pad(v));
            btn.type = 'button';
            btn.setAttribute('aria-label', title + ' ' + pad(v));
            btn.addEventListener('click', function () {
              set(v);
              Array.prototype.forEach.call(list.children, function (c) { c.classList.remove('sf-selected'); });
              btn.classList.add('sf-selected');
            });
            list.appendChild(btn);
          });
          col.appendChild(list);
          timeBox.appendChild(col);
          return list;
        }
        var hours = [], minutes = [], step = stepMinutes(input.getAttribute('step'));
        for (var h = 0; h < 24; h++) hours.push(h);
        for (var m = 0; m < 60; m += step) minutes.push(m);
        if (minutes.indexOf(draftTime.minute) === -1) { minutes.push(draftTime.minute); minutes.sort(function (a, b) { return a - b; }); }
        hourList = timeColumn('Hora', hours,
          function () { return draftTime.hour; },
          function (v) { draftTime.hour = v; });
        minuteList = timeColumn('Minutos', minutes,
          function () { return draftTime.minute; },
          function (v) { draftTime.minute = v; });
        panel.appendChild(timeBox);
      }

      var foot = el('div', 'sf-panel-foot');
      var todayBtn = el('button', 'sf-btn', hasTime && !hasDate ? 'Agora' : 'Hoje');
      todayBtn.type = 'button';
      todayBtn.addEventListener('click', function () {
        var n = fortalezaNow();
        draftDate = { year: n.year, month: n.month, day: n.day };
        draftTime = { hour: n.hour, minute: n.minute, second: 0 };
        if (type === 'date') { commit(dateToValue(draftDate)); closePanel(true); return; }
        view = { year: draftDate.year, month: draftDate.month };
        if (hasDate) renderCal();
        [hourList, minuteList].forEach(function (list, i) {
          if (!list) return;
          var wanted = pad(i === 0 ? draftTime.hour : draftTime.minute);
          Array.prototype.forEach.call(list.children, function (c) {
            var on = c.textContent === wanted;
            c.classList.toggle('sf-selected', on);
            if (on) c.scrollIntoView({ block: 'center' });
          });
        });
      });
      var clearBtn = el('button', 'sf-btn', 'Limpar');
      clearBtn.type = 'button';
      clearBtn.addEventListener('click', function () { commit(''); closePanel(true); });
      foot.appendChild(todayBtn);
      foot.appendChild(clearBtn);
      if (hasTime) {
        var doneBtn = el('button', 'sf-btn sf-btn-primary', 'Pronto');
        doneBtn.type = 'button';
        doneBtn.addEventListener('click', function () {
          var value = type === 'time'
            ? timeToValue(draftTime, withSeconds)
            : dateToValue(draftDate) + 'T' + timeToValue(draftTime, withSeconds);
          commit(value);
          closePanel(true);
        });
        foot.appendChild(doneBtn);
      }
      panel.appendChild(foot);

      panel.addEventListener('keydown', function (e) {
        if (e.key === 'Tab') {
          var focusables = panel.querySelectorAll('button:not(:disabled)');
          if (!focusables.length) return;
          var first = focusables[0], last = focusables[focusables.length - 1];
          if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
          else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
        }
      });

      if (hasDate) renderCal();
      panel._sfFocusInitial = function () {
        [hourList, minuteList].forEach(function (list) {
          if (!list) return;
          var sel = list.querySelector('.sf-selected');
          if (sel) sel.scrollIntoView({ block: 'center' });
        });
        var target = panel.querySelector('.sf-day.sf-selected') ||
          panel.querySelector('.sf-day.sf-today') ||
          panel.querySelector('.sf-time-opt.sf-selected') ||
          panel.querySelector('button:not(:disabled)');
        if (target) target.focus();
      };
      return panel;
    }

    function toggle() {
      if (input.disabled) return;
      sync();
      var panel = buildPanel();
      if (openPanel(input, ctl.button, panel)) panel._sfFocusInitial();
    }
    ctl.button.addEventListener('click', toggle);
    sync();
  }


  /* ================= ARQUIVO ============================================ */
  function enhanceFile(input) {
    var ctl = buildProxy(input, ICON_UPLOAD, 'dialog');
    ctl.button.removeAttribute('aria-expanded');
    function sync() {
      var files = input.files ? Array.prototype.slice.call(input.files) : [];
      if (!files.length) syncButton(input, ctl, input.multiple ? 'Escolher arquivos' : 'Escolher arquivo', true);
      else if (files.length === 1) syncButton(input, ctl, files[0].name, false);
      else syncButton(input, ctl, files.length + ' arquivos selecionados', false);
      if (files.length) ctl.button.title = files.map(function (f) { return f.name; }).join(', ');
    }
    input._sfSync = sync;
    input.addEventListener('change', sync);
    input.addEventListener('click', function (e) { e.stopPropagation(); });
    ctl.button.addEventListener('click', function (e) { e.preventDefault(); e.stopPropagation(); if (!input.disabled) input.click(); });
    sync();
  }

  /* ================= varredura + MutationObserver ======================= */
  var SELECTOR = 'input[type="number"]:not([data-sf-native]),' +
    'select:not([data-sf-native]),' +
    'input[type="date"]:not([data-sf-native]),' +
    'input[type="time"]:not([data-sf-native]),' +
    'input[type="datetime-local"]:not([data-sf-native]),' +
    'input[type="file"]:not([data-sf-native]):not([hidden])';

  function enhance(node) {
    if (!node || node._sfEnhanced || !node.parentNode) return;
    if (node.hasAttribute && node.hasAttribute('data-sf-native')) return;
    node._sfEnhanced = true;
    try {
      if (node.type === 'number') {
        var step = parseFloat(node.getAttribute('step'));
        if (!node.getAttribute('inputmode')) {
          node.setAttribute('inputmode',
            (step && step % 1 !== 0) ? 'decimal' : 'numeric');
        }
        node.classList.add('sf-number');
      }
      else if (node.tagName === 'SELECT') enhanceSelect(node);
      else if (node.type === 'file') enhanceFile(node);
      else enhanceDateTime(node);
    } catch (e) {
      node._sfEnhanced = false; // falhou: controle nativo continua visível
      if (window.console) console.warn('[sf-controls] não foi possível aprimorar', node, e);
    }
  }
  function takeOverValidation(form) {
    // Sem balão nativo: a conferência é de validateSubmit (pt-BR).
    // Formulário com novalidate do AUTOR fica fora (validação própria).
    if (form.noValidate && form.dataset.sfManualValidate !== '1') return;
    form.noValidate = true;
    form.dataset.sfManualValidate = '1';
  }
  function scan(root) {
    if (!root || root.nodeType !== 1 && root !== document) return;
    if (root.tagName === 'FORM') takeOverValidation(root);
    if (root.querySelectorAll) {
      Array.prototype.forEach.call(root.querySelectorAll('form'), takeOverValidation);
    }
    if (root !== document && root.matches && root.matches(SELECTOR)) enhance(root);
    if (root.querySelectorAll) {
      Array.prototype.forEach.call(root.querySelectorAll(SELECTOR), enhance);
    }
  }
  function refresh(root) {
    scan(root || document);
    Array.prototype.forEach.call(
      (root || document).querySelectorAll('.sf-ctl-native'),
      function (n) { if (n._sfSync) n._sfSync(); });
  }

  function init() {
    injectCSS();
    scan(document);
    var observer = new MutationObserver(function (mutations) {
      mutations.forEach(function (mut) {
        if (mut.type === 'attributes') {
          if (mut.target._sfSync) mut.target._sfSync();
          return;
        }
        // opções adicionadas/removidas num select já aprimorado
        if (mut.target && mut.target._sfSync) mut.target._sfSync();
        Array.prototype.forEach.call(mut.addedNodes, function (node) {
          if (node.nodeType === 1) scan(node);
        });
        if (openState && !document.contains(openState.node)) closePanel(false);
      });
    });
    observer.observe(document.documentElement, {
      childList: true, subtree: true,
      attributes: true, attributeFilter: ['disabled']
    });
    document.addEventListener('submit', validateSubmit, true);
    ['input', 'change'].forEach(function (t) {
      document.addEventListener(t, function (e) {
        var f = e.target;
        if (!f || !f.classList || !f.classList.contains('sf-invalid-field')) return;
        if (!f.willValidate || f.checkValidity()) f.classList.remove('sf-invalid-field');
      }, true);
    });
    document.addEventListener('invalid', function (e) {
      e.preventDefault();
    }, true);
    // reset de formulário restaura valores sem passar pelo setter
    document.addEventListener('reset', function (e) {
      setTimeout(function () { refresh(e.target); }, 0);
    }, true);
  }
  function validationMessage(field) {
    var label = labelText(field) || 'Este campo';
    var v = field.validity || {};
    if (v.valueMissing) return 'Preencha “' + label + '” para continuar.';
    if (v.typeMismatch && field.type === 'email')
      return 'Confira “' + label + '”: o e-mail parece incompleto.';
    if (v.typeMismatch && field.type === 'url')
      return 'Confira “' + label + '”: informe um link completo, começando com https://';
    if (v.badInput)
      return 'Confira “' + label + '”: o valor digitado não é um número válido.';
    if (v.tooLong)
      return '“' + label + '” está longo demais.';
    if (v.patternMismatch) return 'Confira “' + label + '”: use o formato pedido no campo.';
    if (v.tooShort) return '“' + label + '” está curto demais.';
    if (v.rangeUnderflow || v.rangeOverflow)
      return 'Confira “' + label + '”: o valor está fora do permitido.';
    if (v.stepMismatch) return 'Confira “' + label + '”: ajuste o valor.';
    return 'Confira “' + label + '” para continuar.';
  }
  function validateSubmit(e) {
    var form = e.target;
    if (!form || form.tagName !== 'FORM') return;
    // novalidate do autor (sem a nossa marca) = validação própria dele.
    // Antes, o scan marcava noValidate em tudo e esta função desistia
    // sempre: nenhum formulário era conferido.
    if (form.noValidate && form.dataset.sfManualValidate !== '1') return;
    form.noValidate = true;
    form.dataset.sfManualValidate = '1';
    var fields = Array.prototype.slice.call(
      form.querySelectorAll('input, select, textarea'));
    var invalid = fields.filter(function (f) {
      return !f.disabled && f.type !== 'hidden' && f.willValidate &&
        !f.checkValidity();
    });
    fields.forEach(function (f) {
      f.classList.toggle('sf-invalid-field', invalid.indexOf(f) !== -1);
      var proxy = f.closest && f.closest('.sf-ctl');
      var btn = proxy && proxy.querySelector('.sf-ctl-btn');
      if (btn) btn.classList.toggle('sf-invalid', invalid.indexOf(f) !== -1);
    });
    if (!invalid.length) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    var field = invalid[0];
    var message = validationMessage(field);
    var focusField = function () {
      var proxy = field.closest && field.closest('.sf-ctl');
      var btn = proxy && proxy.querySelector('.sf-ctl-btn');
      (btn || field).focus();
    };
    if (window.sfAlert) window.sfAlert(message).then(focusField);
    else focusField();
  }
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }

  /* ================= sfConfirm / sfAlert ================================ */
  var modalQueue = [];
  var modalOpen = false;

  function normalizeArgs(message, options, defaults) {
    var opts = {};
    if (message && typeof message === 'object') opts = message;
    else { opts.message = message; if (options) opts = Object.assign({}, options, { message: message }); }
    return Object.assign({}, defaults, opts);
  }
  function enqueueModal(kind, opts) {
    injectCSS();
    return new Promise(function (resolve) {
      modalQueue.push({ kind: kind, opts: opts, resolve: resolve });
      processModalQueue();
    });
  }
  function processModalQueue() {
    if (modalOpen || !modalQueue.length) return;
    if (!document.body) {
      document.addEventListener('DOMContentLoaded', processModalQueue, { once: true });
      return;
    }
    modalOpen = true;
    closePanel(false);
    var job = modalQueue.shift();
    var opts = job.opts;
    var isConfirm = job.kind === 'confirm';
    var danger = !!opts.danger ||
      (isConfirm && /excluir|apagar|remover|descartar/i.test(opts.message || ''));
    var previouslyFocused = document.activeElement;

    var overlay = el('div', 'sf-modal-overlay');
    var card = el('div', 'sf-modal-card');
    card.setAttribute('role', isConfirm ? 'alertdialog' : 'dialog');
    card.setAttribute('aria-modal', 'true');
    var titleId = 'sf-modal-title-' + Math.random().toString(36).slice(2, 9);
    var msgId = titleId + '-msg';
    card.setAttribute('aria-labelledby', titleId);
    card.setAttribute('aria-describedby', msgId);

    var icon = el('div', 'sf-modal-icon' + (danger ? ' sf-danger' : ''), danger ? '!' : (isConfirm ? '?' : '✓'));
    icon.setAttribute('aria-hidden', 'true');
    var title = el('h2', 'sf-modal-title', opts.title);
    title.id = titleId;
    var msg = el('p', 'sf-modal-msg', opts.message == null ? '' : String(opts.message));
    msg.id = msgId;
    var actions = el('div', 'sf-modal-actions');

    var settled = false;
    function finish(result) {
      if (settled) return;
      settled = true;
      document.removeEventListener('keydown', onKey, true);
      if (overlay.parentNode) overlay.parentNode.removeChild(overlay);
      modalOpen = false;
      if (previouslyFocused && document.contains(previouslyFocused)) previouslyFocused.focus();
      job.resolve(result);
      processModalQueue();
    }
    var buttons = [];
    if (isConfirm) {
      var cancelBtn = el('button', 'sf-btn', opts.cancelText);
      cancelBtn.type = 'button';
      cancelBtn.addEventListener('click', function () { finish(false); });
      actions.appendChild(cancelBtn);
      buttons.push(cancelBtn);
    }
    var okBtn = el('button', 'sf-btn ' + (danger ? 'sf-btn-danger' : 'sf-btn-primary'),
      isConfirm ? opts.confirmText : opts.okText);
    okBtn.type = 'button';
    okBtn.addEventListener('click', function () { finish(true); });
    actions.appendChild(okBtn);
    buttons.push(okBtn);

    card.appendChild(icon);
    card.appendChild(title);
    card.appendChild(msg);
    card.appendChild(actions);
    overlay.appendChild(card);
    overlay.addEventListener('pointerdown', function (e) {
      if (e.target === overlay) finish(isConfirm ? false : true);
    });
    function onKey(e) {
      if (e.key === 'Escape') { e.preventDefault(); finish(isConfirm ? false : true); }
      else if (e.key === 'Enter' && document.activeElement === card) {
        e.preventDefault(); finish(true);
      } else if (e.key === 'Tab') {
        var first = buttons[0], last = buttons[buttons.length - 1];
        if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
        else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
      }
    }
    document.addEventListener('keydown', onKey, true);
    (document.querySelector('dialog[open]') || document.body).appendChild(overlay);
    // ação destrutiva: foco inicial no Cancelar (evita toque acidental)
    (danger && isConfirm ? buttons[0] : okBtn).focus();
  }

  window.sfConfirm = function (message, options) {
    var opts = (message && typeof message === 'object') ? message : (options || {});
    // Configurações > "Confirmar ações importantes" desligado = sem pergunta,
    // EXCETO alwaysConfirm (restaurar cópia/preferências sempre confirma).
    if (!opts.alwaysConfirm && window.SF_NOTIFY_PREF && !window.SF_NOTIFY_PREF('confirmActions')) return Promise.resolve(true);
    return enqueueModal('confirm', normalizeArgs(message, options, {
      title: 'Confirmar', message: '', confirmText: 'Confirmar', cancelText: 'Cancelar'
    }));
  };
  window.sfAlert = function (message, options) {
    return enqueueModal('alert', normalizeArgs(message, options, {
      title: 'Aviso', message: '', okText: 'Entendi'
    }));
  };
  window.sfControls = {
    version: '1.0.0',
    refresh: refresh,
    enhance: enhance,
    closeAll: function () { closePanel(false); },
    confirm: window.sfConfirm,
    alert: window.sfAlert,
    _helpers: helpers
  };
})();

/* sfPrompt: entrada de texto no design do app (Promise<string|null>) */
(function(){
  if (window.sfPrompt) return;
  window.sfPrompt = function(message, options){
    options = options || {};
    return new Promise(function(resolve){
      var overlay=document.createElement('div');
      overlay.setAttribute('role','dialog');overlay.setAttribute('aria-modal','true');
      overlay.style.cssText='position:fixed;inset:0;z-index:9999;background:rgba(0,0,0,.72);display:grid;place-items:center;padding:20px';
      var box=document.createElement('div');
      box.style.cssText='width:min(420px,100%);background:#111111;border:1px solid #da030a;border-radius:18px;padding:22px;color:#ffffff;font-family:inherit';
      var title=document.createElement('p');title.textContent=message||'';
      title.style.cssText='margin:0 0 14px;font-size:16px;line-height:1.45';
      var input=document.createElement(options.multiline?'textarea':'input');
      if(!options.multiline) input.type=options.type||'text';
      input.value=options.value||'';input.placeholder=options.placeholder||'';
      input.style.cssText='width:100%;box-sizing:border-box;background:#000000;border:1px solid #3d3d3d;border-radius:12px;color:#ffffff;padding:13px 14px;font-size:16px;outline:none';
      var row=document.createElement('div');
      row.style.cssText='display:flex;gap:10px;margin-top:16px';
      var cancel=document.createElement('button');cancel.type='button';cancel.textContent=options.cancelText||'Cancelar';
      cancel.style.cssText='flex:1;min-height:48px;padding:13px;border-radius:12px;border:1px solid #3d3d3d;background:transparent;color:#ffffff;font-size:15px';
      var ok=document.createElement('button');ok.type='button';ok.textContent=options.confirmText||'Confirmar';
      ok.style.cssText='flex:1;min-height:48px;padding:13px;border-radius:12px;border:0;background:#b8020a;color:#fff;font-size:15px;font-weight:700';
      function done(v){overlay.remove();document.removeEventListener('keydown',onKey,true);resolve(v);}
      function onKey(e){if(e.key==='Escape'){e.preventDefault();done(null);}else if(e.key==='Enter'&&!options.multiline){e.preventDefault();done(input.value);}}
      cancel.onclick=function(){done(null);};
      ok.onclick=function(){done(input.value);};
      overlay.addEventListener('click',function(e){if(e.target===overlay)done(null);});
      document.addEventListener('keydown',onKey,true);
      row.append(cancel,ok);box.append(title,input,row);overlay.append(box);(document.querySelector('dialog[open]')||document.body).append(overlay);
      setTimeout(function(){input.focus();},30);
    });
  };
})();
