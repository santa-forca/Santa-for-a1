/* Correções incrementais Santa Força 2.2.4. Depende de SF_AUTH e SF_DATA já carregados.
 * Escopo: configurações do projeto em sf_project_settings (Supabase é a fonte oficial),
 * Central de Pendências do Elenco e campos ausentes do diálogo de atleta.
 * Não cria avisos locais, não assina canais Realtime e não aplica tema próprio:
 * avisos compartilhados continuam em sf-cloud-app.js (public.notices) e o visual
 * usa apenas as classes já existentes do aplicativo. */
(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const admin = () => window.SF_AUTH_USER?.role === 'admin' && !window.SF_AUTH_USER.demo;
  const client = () => window.SF_AUTH.getClient();

  let toastTimer = null;
  const notify = msg => {
    const t = $('toast');
    if (!t) { console.warn(msg); return; }
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove('show'), 3200);
  };

  /* Limite de atletas ativos: opções rápidas (30/40/50/sem limite) ou
   * "Outro número…" com campo livre para o ADM digitar qualquer valor.
   * Um limite remoto fora das opções rápidas cai no campo livre já
   * preenchido, senão o select ficaria vazio e o próximo salvamento
   * trocaria o limite silenciosamente. */
  function syncCapacityCustom() {
    const select = $('projectCapacity'), wrap = $('projectCapacityCustomWrap');
    if (select && wrap) wrap.hidden = select.value !== '__custom__';
  }
  function setCapacity(limit) {
    const select = $('projectCapacity');
    if (!select) return;
    // Limite 0/negativo = sem limite, igual ao servidor.
    const label = limit == null || !(Number(limit) > 0) ? 'Sem limite definido' : `${limit} atletas`;
    if ([...select.options].some(option => option.value === label)) {
      select.value = label;
    } else if (limit != null && Number(limit) > 0 && Number.isFinite(Number(limit))) {
      select.value = '__custom__';
      const custom = $('projectCapacityCustom');
      if (custom) custom.value = Number(limit);
    }
    syncCapacityCustom();
  }

  /* Publica o que o Supabase confirmou na forma normalizada que o
   * núcleo consome (checagem de capacidade do cadastro de atleta):
   * window.SF_PROJECT_SETTINGS + espelho local + evento. athleteLimit
   * null = sem limite; ausência da publicação = limite desconhecido. */
  function publishSettings(data) {
    const settings = {
      name: data.project_name || 'Santa Força',
      description: data.project_description || '',
      athleteLimit: data.athlete_limit == null || !Number.isFinite(Number(data.athlete_limit)) || Number(data.athlete_limit) <= 0
        ? null
        : Number(data.athlete_limit)
    };
    window.SF_PROJECT_SETTINGS = settings;
    try {
      localStorage.setItem('sf-project-name', settings.name);
      localStorage.setItem('sf-project-description', settings.description);
      localStorage.setItem('sf-project-capacity', settings.athleteLimit == null ? 'Sem limite definido' : `${settings.athleteLimit} atletas`);
    } catch { /* espelho local é só pré-preenchimento; a fonte é a nuvem */ }
    window.dispatchEvent(new CustomEvent('sf:project-settings', { detail: settings }));
    return settings;
  }

  /* null = sem limite; undefined = número livre inválido (não salvar). */
  const limitValue = () => {
    const value = $('projectCapacity')?.value || '';
    if (value === 'Sem limite definido') return null;
    if (value === '__custom__') {
      const parsed = Number.parseInt($('projectCapacityCustom')?.value || '', 10);
      return Number.isInteger(parsed) && parsed >= 1 && parsed <= 9999 ? parsed : undefined;
    }
    const parsed = Number.parseInt(value.match(/\d+/)?.[0] || '', 10);
    // "0 atletas" gravado por versão antiga vira sem limite (null),
    // nunca teto zero: é a mesma leitura da trava no servidor.
    return Number.isInteger(parsed) && parsed >= 1 ? parsed : null;
  };

  async function loadSettings() {
    if (!window.SF_AUTH_USER || window.SF_AUTH_USER.demo || !window.SF_AUTH) return;
    try {
      /* SF_DATA.list não libera sf_project_settings para leitura; a consulta vai
       * direto ao cliente autenticado e continua sujeita à RLS da tabela. */
      const sb = await client();
      const { data, error } = await sb.from('sf_project_settings')
        .select('project_name,project_description,athlete_limit')
        .eq('id', true)
        .maybeSingle();
      if (error) throw error;
      if (!data) return;
      if ($('projectName')) $('projectName').value = data.project_name || 'Santa Força';
      if ($('projectDescription')) $('projectDescription').value = data.project_description || '';
      setCapacity(data.athlete_limit);
      publishSettings(data);
    } catch (e) { console.warn('Configurações remotas indisponíveis:', e.message || e); }
  }

  async function saveSettings() {
    if (!admin()) return notify('Somente o administrador pode alterar as configurações do projeto.');
    const button = $('saveProjectSettings');
    const name = $('projectName')?.value.trim() || '';
    if (!name) return notify('Informe o nome do projeto antes de salvar.');
    if (limitValue() === undefined) {
      notify('Informe um número válido de atletas ativos (1 ou mais) ou escolha outra opção de limite.');
      $('projectCapacityCustom')?.focus();
      return;
    }
    if (button) button.disabled = true;
    try {
      const sb = await client();
      const payload = {
        id: true,
        project_name: name,
        project_description: $('projectDescription')?.value.trim() || '',
        athlete_limit: limitValue(),
        updated_at: new Date().toISOString(),
        updated_by: window.SF_AUTH_USER.id
      };
      const { data, error } = await sb.from('sf_project_settings').upsert(payload, { onConflict: 'id' }).select().single();
      if (error) throw error;
      if (!data) throw new Error('O servidor não confirmou a gravação.');
      setCapacity(data.athlete_limit);
      /* Espelho apenas do que o Supabase confirmou: o index.html pré-preenche os
       * campos a partir dessas chaves antes da sessão ser restaurada, e o
       * núcleo lê SF_PROJECT_SETTINGS para a checagem de capacidade. */
      publishSettings(data);
      notify('Configurações do projeto salvas.');
    } catch (e) { notify(`Não foi possível salvar as configurações: ${e.message || e}`); }
    finally { if (button) button.disabled = false; }
  }

  /* O diálogo de atleta do index.html não tem nascimento, categoria nem modalidade,
   * mas sf-cloud-app.js lê athleteAge/athleteCategory/athleteModality ao salvar:
   * sem esses campos, salvar qualquer ficha online quebra. Eles são criados aqui,
   * sem estilo próprio, herdando o tema vigente. */
  function ensureAthleteFields() {
    const form = $('athleteForm');
    if (!form) return;
    const fields = [
      ['athleteAge', 'Data de nascimento', 'date', ''],
      ['athleteCategory', 'Categoria esportiva', 'text', 'Ex.: Sub-15, adulto'],
      ['athleteModality', 'Modalidade', 'text', 'Basquete']
    ];
    const actions = form.querySelector('.dialog-actions');
    for (const [id, labelText, type, placeholder] of fields) {
      if ($(id)) continue;
      const label = document.createElement('label');
      label.textContent = labelText;
      const input = document.createElement('input');
      input.id = id;
      input.type = type;
      if (placeholder) input.placeholder = placeholder;
      if (type === 'text') input.maxLength = 60;
      label.append(input);
      if (actions) actions.before(label); else form.append(label);
    }
  }

  function openAthleteForEdit(row) {
    ensureAthleteFields();
    window.showPage?.('athletes');
    /* O botão "Novo atleta" reseta o formulário e já abre o diálogo
     * (openAthlete no index.html); preencher depois do clique e só abrir
     * se ainda estiver fechado evita InvalidStateError do showModal. */
    document.querySelector('[data-add-athlete],#addAthlete')?.click();
    const set = (id, value) => { const el = $(id); if (el) el.value = value ?? ''; };
    set('athleteId', row.id);
    set('athleteName', row.name);
    set('athleteAge', row.birth_date);
    set('athleteContact', row.contact);
    set('athleteHeight', row.height);
    set('athleteWeight', row.weight_kg);
    set('athleteCategory', row.category);
    set('athleteModality', row.modality || 'Basquete');
    set('athletePosition', row.position);
    set('athleteJerseyNumber', row.jersey_number);
    set('athleteNotes', row.notes);
    if ($('athleteDialogTitle')) $('athleteDialogTitle').textContent = 'Editar atleta';
    const dialog = $('athleteDialog');
    if (dialog && !dialog.open) dialog.showModal();
  }

  function mountPending() {
    if (!admin()) { $('sfRosterPending')?.remove(); return; }
    if ($('sfRosterPending')) return;
    const stack = document.querySelector('#page-settings .settings-stack');
    if (!stack) return;
    const details = document.createElement('details');
    details.className = 'settings-accordion';
    details.id = 'sfRosterPending';
    details.innerHTML = '<summary class="settings-summary">Central de Pendências do Elenco</summary><div class="panel"><p class="eyebrow">QUALIDADE DAS FICHAS</p><h3>Central de Pendências do Elenco</h3><p id="sfPendingCount" class="muted">Carregando fichas...</p><div id="sfPendingList"></div><button type="button" class="secondary-btn" id="sfPendingRefresh">Atualizar pendências</button></div>';
    stack.append(details);

    let loading = false;
    const refresh = async () => {
      if (loading || !admin()) return;
      const list = $('sfPendingList'), count = $('sfPendingCount'), button = $('sfPendingRefresh');
      if (!list || !count) return;
      loading = true;
      if (button) button.disabled = true;
      list.textContent = 'Consultando fichas da equipe...';
      try {
        let rows;
        try {
          rows = await window.SF_DATA.list('athletes', {
            select: 'id,name,birth_date,contact,height,weight_kg,category,modality,position,jersey_number,notes,archived_at'
          });
        } catch (error) {
          // Coluna nova ainda sem migração: consulta antiga em vez de quebrar o painel.
          if (!/PGRST204|42703|column/i.test(`${error?.code || ''} ${error?.message || ''}`)) throw error;
          rows = await window.SF_DATA.list('athletes', {
            select: 'id,name,birth_date,contact,height,category,modality,position,jersey_number,notes'
          });
        }
        rows = rows.filter(row => !row.archived_at); // arquivado não é pendência
        const blank = value => value == null || String(value).trim() === '';
        const missing = row => {
          const items = [];
          if (blank(row.birth_date)) items.push('Data de nascimento');
          if (blank(row.contact)) items.push('Contato');
          if (blank(row.height)) items.push('Altura');
          if (blank(row.category) || row.category === 'A definir') items.push('Categoria esportiva');
          if (blank(row.position)) items.push('Posição');
          return items;
        };
        const incomplete = rows.map(row => ({ row, missing: missing(row) })).filter(item => item.missing.length);
        if (!$('sfPendingList')) return; // painel removido (logout) durante a consulta
        count.textContent = `${incomplete.length} de ${rows.length} fichas com pendências.`;
        list.innerHTML = incomplete.length
          ? incomplete.map(({ row, missing: items }) => `<article class="person-card"><div class="card-main"><strong>${esc(row.name || 'Atleta')}</strong><small>Faltando: ${esc(items.join(', '))}</small></div><button class="secondary-btn" type="button" data-pending-edit="${esc(row.id)}">Editar ficha</button></article>`).join('')
          : '<div class="empty-state">Todas as fichas estão completas nos campos monitorados.</div>';
        list.querySelectorAll('[data-pending-edit]').forEach(editButton => {
          editButton.onclick = () => {
            const row = rows.find(item => String(item.id) === editButton.dataset.pendingEdit);
            if (row) openAthleteForEdit(row);
          };
        });
      } catch (e) {
        if ($('sfPendingList')) {
          count.textContent = 'Não foi possível consultar as fichas.';
          list.textContent = e.message || String(e);
        }
      } finally {
        loading = false;
        if (button && button.isConnected) button.disabled = false;
      }
    };
    $('sfPendingRefresh').onclick = refresh;
    details.addEventListener('toggle', () => { if (details.open) refresh(); });
  }

  function init() {
    ensureAthleteFields();
    /* Substitui o salvamento apenas local do index.html pelo salvamento
     * confirmado no Supabase; nenhum outro handler é tocado. */
    if ($('saveProjectSettings')) $('saveProjectSettings').onclick = saveSettings;
    $('projectCapacity')?.addEventListener('change', syncCapacityCustom);
    syncCapacityCustom();
    mountPending();
    loadSettings();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, { once: true });
  else init();

  window.addEventListener('sf:authenticated', () => { ensureAthleteFields(); loadSettings(); mountPending(); });
  /* Sem a sessão do administrador, a Central sai do DOM para não expor as
   * pendências do elenco à próxima conta no mesmo aparelho. */
  window.addEventListener('sf:signed-out', () => { $('sfRosterPending')?.remove(); delete window.SF_PROJECT_SETTINGS; });
})();
