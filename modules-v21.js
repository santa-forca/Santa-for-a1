/* Santa Força 2.1 — módulos esportivos locais (sem premiações/conquistas) */
(()=>{
 'use strict';
 if(window.sfModulesV21)return; // cópia inline + arquivo não podem registrar listeners em dobro
 const $=id=>document.getElementById(id);
 const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 const read=(k,d)=>{try{const v=JSON.parse(localStorage.getItem(k));if(v==null)return d;if(Array.isArray(d)&&!Array.isArray(v))return d;return v}catch{return d}};
 const write=(k,v)=>{try{localStorage.setItem(k,JSON.stringify(v));return true}catch(e){notify('Não foi possível salvar. O armazenamento local pode estar cheio.');return false}};
 const notify=m=>{if(typeof window.toast==='function')window.toast(m);else{const t=$('toast');if(t){t.textContent=m;t.classList.add('show');setTimeout(()=>t.classList.remove('show'),2200)}}};

 // Confirmação sem confirm()/alert() nativos: usa window.sfConfirm se o app
 // fornecer um (string -> boolean|Promise<boolean>); senão, diálogo próprio.
 async function askConfirm(message){
  if(typeof window.sfConfirm==='function'){try{return !!(await window.sfConfirm(message))}catch{/* cai para o diálogo próprio */}}
  return new Promise(resolve=>{
   const overlay=document.createElement('div');overlay.className='sf-confirm-overlay';
   overlay.innerHTML=`<div class="sf-confirm-box" role="alertdialog" aria-modal="true" aria-label="Confirmação"><p></p><div class="sf-confirm-actions"><button type="button" data-sf-confirm="0">Cancelar</button><button type="button" class="sf-confirm-ok" data-sf-confirm="1">Confirmar</button></div></div>`;
   overlay.querySelector('p').textContent=message;
   const done=v=>{document.removeEventListener('keydown',onKey,true);overlay.remove();resolve(v)};
   const onKey=e=>{if(e.key==='Escape'){e.preventDefault();done(false)}};
   overlay.addEventListener('click',e=>{const b=e.target.closest('[data-sf-confirm]');if(b)done(b.dataset.sfConfirm==='1');else if(e.target===overlay)done(false)});
   document.addEventListener('keydown',onKey,true);
   document.body.append(overlay);
   overlay.querySelector('[data-sf-confirm="0"]')?.focus();
  });
 }
 // Controles customizados: o conteúdo dos módulos é gerado depois do load,
 // então o aprimoramento global (que roda uma vez) não alcança estes campos.
 // Chamamos o aprimorador do app, se existir, mantendo sempre o input/select
 // original no DOM (name/valor/FormData intactos). Selects multiple ficam
 // nativos: um menu de escolha única quebraria a seleção de vários itens.
 function enhanceControls(root){
  if(!root||!root.querySelectorAll)return;
  try{
   if(typeof window.sfEnhanceControls==='function')window.sfEnhanceControls(root);
   else if(typeof window.enhanceControls==='function')window.enhanceControls(root);
  }catch{/* controle nativo continua utilizável */}
  root.querySelectorAll('select[multiple]').forEach(sel=>{sel.dataset.sfKeepNative='1';sel.setAttribute('data-no-custom-select','')});
  root.querySelectorAll('select:not([multiple])').forEach(sel=>{
   if(sel.dataset.enhanced||sel.closest('.custom-select'))return;
   try{
    if(typeof window.sfEnhanceSelect==='function')window.sfEnhanceSelect(sel);
    else if(typeof window.enhanceSelect==='function')window.enhanceSelect(sel);
   }catch{/* idem */}
  });
  root.querySelectorAll('input[type="date"],input[type="time"]').forEach(inp=>{
   try{
    if(typeof window.sfEnhanceDateTime==='function')window.sfEnhanceDateTime(inp);
    else if(typeof window.enhanceDateTime==='function')window.enhanceDateTime(inp);
   }catch{/* idem */}
  });
  // Campo original oculto pelo controle customizado + required = submit
  // bloqueado sem foco visível ("not focusable"). A validação desses campos
  // é feita manualmente em forms(), então o required pode sair só aqui.
  root.querySelectorAll('select,input[type="date"],input[type="time"]').forEach(el=>{
   if(!el.required)return;
   const cs=getComputedStyle(el);
   if(cs.display==='none'||cs.visibility==='hidden'||cs.opacity==='0')el.required=false;
  });
 }
 const uid=()=>Date.now().toString(36)+Math.random().toString(36).slice(2,7);
 const dateNow=()=>{const d=new Date();return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`};
 const getCore=()=>window.SF_APP_DATA||read('santa-forca-demo-v1',{athletes:[],trainings:[],attendance:{}})||{};
 const athletes=()=>Array.isArray(getCore().athletes)?getCore().athletes:[];
 const games=()=>isCloudUser()?(Array.isArray(window.SF_APP_DATA?.games)?window.SF_APP_DATA.games:[]):(Array.isArray(getCore().games)&&getCore().games.length?getCore().games:read('sf-games',[]).filter(Boolean));
 // =====================================================================
 // MÓDULOS NA NUVEM (Supabase) — estatísticas, avaliações, planos,
 // competições, lembretes, galeria, documentos e placar ao vivo.
 // Conta real (ADM/atleta): a fonte oficial é o Supabase (SF_DATA/RLS).
 // O localStorage guarda apenas CACHE de leitura (chaves sf-cache-*) e a
 // fila de gravações feitas sem internet (sf-modules-pending-v1), sempre
 // avisando na tela quando algo está só em cache ou pendente — nunca
 // fingimos que salvou. Sem conta (demonstração), os módulos seguem
 // locais nas chaves originais, rotulados como demonstração.
 // Migração do banco: MIGRACAO-MODULOS-NUVEM.sql.
 // =====================================================================
 const MODULES={
  stats:{key:'sf-player-stats',table:'player_game_stats',page:'performance',label:'estatísticas',order:'game_date'},
  assessments:{key:'sf-assessments',table:'physical_assessments',page:'assessments',label:'avaliações físicas',order:'measured_on'},
  plans:{key:'sf-training-plans',table:'training_plans',page:'training-plans',label:'planos de treino',order:'created_at'},
  competitions:{key:'sf-competitions',table:'competitions',page:'competitions',label:'competições',order:'created_at'},
  reminders:{key:'sf-reminders',table:'sf_reminders',page:'reminders',label:'lembretes',order:'remind_at'},
  gallery:{key:'sf-gallery',table:'team_media',page:'gallery',label:'galeria',order:'created_at'},
  documents:{key:'sf-documents',table:'team_documents',page:'documents',label:'documentos',order:'created_at'}
 };
 const PAGE_MODULE={performance:'stats',assessments:'assessments','training-plans':'plans',competitions:'competitions',reminders:'reminders',gallery:'gallery',documents:'documents'};
 const cloudState={status:'idle',errors:{},data:{},signed:{},gameExtra:{},exerciseNames:{},live:null,subs:[],userKey:'',loading:null,errorNotified:false};
 const isCloudUser=()=>!!(window.SF_AUTH_USER&&!window.SF_AUTH_USER.demo);
 const isAdminUser=()=>window.SF_AUTH_USER?.role==='admin';
 const canWrite=()=>window.SF_AUTH_USER?.demo?false:(!isCloudUser()||isAdminUser());
 const isUuid=v=>/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(v||''));
 const newUuid=()=>{try{return crypto.randomUUID()}catch{return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g,c=>{const r=Math.random()*16|0;return (c==='x'?r:(r&0x3|0x8)).toString(16)})}};
 const cacheKey=name=>'sf-cache-'+MODULES[name].key;
 // Regra do dono: lembrete dura 24 horas a partir do momento em que o ADM
 // manda (created_at) e depois some sozinho para todo mundo.
 const REMINDER_TTL_MS=24*60*60*1000;
 function reminderAlive(x,now=Date.now()){
  const sent=Date.parse(x?.createdAt||'');
  if(!isNaN(sent))return now-sent<REMINDER_TTL_MS;
  const when=Date.parse(`${x?.date||''}T${x?.time||'09:00'}:00`);
  return isNaN(when)?false:now-when<REMINDER_TTL_MS;
 }
 function moduleData(name){
  const rows=!isCloudUser()?read(MODULES[name].key,[])
   :Array.isArray(cloudState.data[name])?cloudState.data[name]
   :read(cacheKey(name),[]);
  return name==='reminders'?(rows||[]).filter(x=>reminderAlive(x)):rows;
 }
 function setModuleData(name,rows){
  cloudState.data[name]=rows;
  // Cache sem URLs assinadas nem binários: só metadados p/ leitura offline.
  write(cacheKey(name),rows.map(({signedUrl,data,...rest})=>rest));
 }
 const pendingQueue=()=>read('sf-modules-pending-v1',[]);
 const savePending=q=>{if(q.length>200)notify('Fila offline cheia (200 gravações). Conecte na internet para sincronizar antes de continuar.');return write('sf-modules-pending-v1',q.slice(-200))};
 const isNetworkError=e=>!navigator.onLine||(!e?.code&&/failed to fetch|network|load failed|fetch/i.test(String(e?.message||e||'')));
 function queuePending(op){const q=pendingQueue();q.push({...op,queuedAt:new Date().toISOString()});savePending(q)}
 // Linha da nuvem -> formato que as telas já usam.
 const MAP_FROM_CLOUD={
  stats:r=>({id:r.id,athleteId:r.athlete_id,gameId:r.game_id||'',date:r.game_date,pts:r.points,ast:r.assists,reb:r.rebounds,stl:r.steals,blk:r.blocks,fouls:r.fouls,fgm:r.field_goals_made,fga:r.field_goals_attempted,tpm:r.threes_made,tpa:r.threes_attempted,createdAt:r.created_at,cloud:true}),
  assessments:r=>({id:r.id,athleteId:r.athlete_id,date:r.measured_on,height:r.height_cm,weight:r.weight_kg,wingspan:r.wingspan_cm,vertical:r.vertical_jump_cm,sprint:r.sprint_20m_seconds,agility:r.agility_seconds,notes:r.notes||'',createdAt:r.created_at,cloud:true}),
  plans:r=>({id:r.id,title:r.title,position:r.position,goal:r.goal,frequency:r.sessions_per_week,sessions:r.session_notes,drills:Array.isArray(r.exercise_ids)?r.exercise_ids:[],createdAt:r.created_at,cloud:true}),
  competitions:r=>({id:r.id,title:r.title,season:r.season||'',format:r.format,status:r.status,teams:Array.isArray(r.teams)?r.teams:[],createdAt:r.created_at,cloud:true}),
  reminders:r=>{const d=new Date(r.remind_at);const pad=n=>String(n).padStart(2,'0');return{id:r.id,title:r.title,kind:r.kind,date:isNaN(d)?'':`${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())}`,time:isNaN(d)?'':`${pad(d.getHours())}:${pad(d.getMinutes())}`,body:r.body||'',related:r.related||'',athleteId:r.athlete_id||'',createdAt:r.created_at,cloud:true}},
  gallery:r=>({id:r.id,kind:r.kind||'image',name:r.caption||r.file_name||'Foto',url:r.external_url||'',storagePath:r.storage_path||'',fileName:r.file_name||'',mimeType:r.mime_type||'',size:r.file_size||0,createdAt:r.created_at,cloud:true}),
  documents:r=>({id:r.id,name:r.file_name,type:r.mime_type||'',size:r.file_size||0,date:String(r.created_at||'').slice(0,10),storagePath:r.storage_path||'',description:r.description||'',createdAt:r.created_at,cloud:true})
 };
 // Reaplica gravações pendentes (offline) sobre a lista vinda da nuvem,
 // para um registro ainda não sincronizado não sumir da tela.
 function applyPending(name,rows){
  const table=MODULES[name].table;let out=rows.slice();
  pendingQueue().filter(op=>op.table===table).forEach(op=>{
   if(op.op==='upsert'&&op.row&&!out.some(x=>x.id===op.row.id))out.push({...MAP_FROM_CLOUD[name](op.row),pending:true});
   if(op.op==='remove')out=out.filter(x=>x.id!==op.id);
  });
  return out;
 }
 let flushPromise=null;
 async function flushPending(){
  if(flushPromise)return flushPromise;
  flushPromise=(async()=>{
  if(!isCloudUser()||!window.SF_DATA||!navigator.onLine)return{done:0,left:pendingQueue().length};
  let done=0;
  while(pendingQueue().length){
   const op=pendingQueue()[0];
   try{
    if(op.op==='upsert')await window.SF_DATA.upsert(op.table,op.row,'id');
    else if(op.op==='remove'){try{await window.SF_DATA.remove(op.table,op.id)}catch(e){if(e?.code!=='SF_NO_ROWS')throw e}}
    else if(op.op==='update')await window.SF_DATA.update(op.table,op.id,op.changes);
    savePending(pendingQueue().slice(1));done++;
   }catch(e){
    if(isNetworkError(e))break;
    notify(`Uma gravação pendente (${op.label||op.table}) foi recusada pelo Supabase e continua na fila: ${e.message||e}`);
    break;
   }
  }
  if(done)notify(`${done} gravação(ões) pendente(s) sincronizada(s) com a nuvem.`);
  return{done,left:pendingQueue().length};
  })().finally(()=>{flushPromise=null});
  return flushPromise;
 }
 // Grava na nuvem; sem internet, entra na fila pendente (avisado).
 // Erro do servidor (RLS, tabela ausente, validação) NÃO vira fila:
 // é lançado para a tela mostrar e nada é dado como salvo.
 async function cloudUpsert(name,row,label){
  try{await window.SF_DATA.upsert(MODULES[name].table,row,'id');return'cloud'}
  catch(e){if(isNetworkError(e)){queuePending({op:'upsert',table:MODULES[name].table,row,label});return'queued'}throw e}
 }
 async function cloudRemove(name,id,label){
  try{await window.SF_DATA.remove(MODULES[name].table,id);return'cloud'}
  catch(e){if(isNetworkError(e)){queuePending({op:'remove',table:MODULES[name].table,id,label});return'queued'}throw e}
 }
 function requireCloudAdmin(action){
  if(!isAdminUser())throw new Error(`Somente o administrador pode ${action}. Nada foi salvo.`);
  if(!window.SF_DATA)throw new Error('A camada de dados do Supabase não carregou. Recarregue o app; nada foi salvo.');
 }
 const savedMessage=(where,label)=>where==='queued'
  ?`${label} guardado neste aparelho SEM internet — pendente de sincronização. Ele sobe para a nuvem quando a conexão voltar.`
  :`${label} salvo na nuvem.`;
 // Jogos: competição/estado ao vivo vêm de colunas que o núcleo ainda
 // não mapeia; buscamos e mesclamos nos objetos já carregados.
 async function mergeGamesExtra(){
  if(!isCloudUser()||!window.SF_DATA)return;
  let rows;
  try{
   rows=await window.SF_DATA.list('games',{select:'id,competition_id,status,current_period,home_score,away_score,live_base_home,live_base_away',limit:500});
  }catch(e){cloudState.errors.games=e.message||String(e);return}
  delete cloudState.errors.games;
  cloudState.gameExtra={};
  (rows||[]).forEach(r=>{cloudState.gameExtra[r.id]=r});
  (window.SF_APP_DATA?.games||[]).forEach(g=>{
   const r=cloudState.gameExtra[g.id];if(!r)return;
   g.competitionId=r.competition_id||'';g.status=r.status||'Agendada';g.period=r.current_period||'';
   if(r.home_score!=null)g.us=r.home_score;if(r.away_score!=null)g.them=r.away_score;
   g.liveBaseHome=r.live_base_home;g.liveBaseAway=r.live_base_away;
  });
 }
 async function signModuleFiles(){
  const jobs=[];
  ['gallery','documents'].forEach(name=>{
   (cloudState.data[name]||[]).forEach(item=>{
    if(item.storagePath&&!cloudState.signed[item.id])jobs.push(
     window.SF_DATA.createSignedUrl(item.storagePath,3600)
      .then(url=>{if(url)cloudState.signed[item.id]=url}).catch(()=>{}));
   });
  });
  await Promise.all(jobs);
  ['gallery','documents'].forEach(name=>{
   if(Array.isArray(cloudState.data[name]))cloudState.data[name]=cloudState.data[name].map(x=>({...x,signedUrl:cloudState.signed[x.id]||''}));
  });
 }
 function checkDueReminders(){
  const nowTime=`${String(new Date().getHours()).padStart(2,'0')}:${String(new Date().getMinutes()).padStart(2,'0')}`;
  const seen=read('sf-reminders-seen',[]);
  const due=moduleData('reminders').filter(x=>x.date===dateNow()&&(!x.time||x.time<=nowTime)&&!seen.includes(x.id));
  if(due.length&&(!window.SF_NOTIFY_PREF||window.SF_NOTIFY_PREF('notifyTraining')))setTimeout(()=>{notify(`${due.length} lembrete(s) para hoje: ${due.map(x=>x.title).slice(0,2).join(', ')}`);write('sf-reminders-seen',[...read('sf-reminders-seen',[]),...due.map(x=>x.id)])},600);
 }
 async function loadModulesCloud(){
  if(!isCloudUser()||!window.SF_DATA)return;
  if(cloudState.loading)return cloudState.loading;
  const userKey=String(window.SF_AUTH_USER.id||window.SF_AUTH_USER.email||'');
  if(cloudState.userKey!==userKey){cloudState.data={};cloudState.signed={};cloudState.live=null;cloudState.userKey=userKey;cloudState.errorNotified=false}
  cloudState.status='loading';
  const prevReminderIds=Array.isArray(cloudState.data.reminders)
   ?new Set(cloudState.data.reminders.map(x=>x.id)):null;
  cloudState.loading=(async()=>{
   await flushPending();
   const names=Object.keys(MODULES);
   const results=await Promise.allSettled(names.map(name=>
    window.SF_DATA.list(MODULES[name].table,{order:{column:MODULES[name].order,ascending:false},limit:500})));
   const failed=[];
   results.forEach((res,i)=>{
    const name=names[i];
    if(res.status==='fulfilled'){delete cloudState.errors[name];setModuleData(name,applyPending(name,(res.value||[]).slice().reverse().map(MAP_FROM_CLOUD[name])))}
    else{cloudState.errors[name]=res.reason?.message||String(res.reason);failed.push(MODULES[name].label);
     if(!Array.isArray(cloudState.data[name]))cloudState.data[name]=applyPending(name,read(cacheKey(name),[]));}
   });
   // Nomes dos exercícios da biblioteca p/ os planos (best effort).
   try{const ex=await window.SF_DATA.list('exercise_library',{select:'id,name',limit:500});
    cloudState.exerciseNames={};(ex||[]).forEach(x=>{cloudState.exerciseNames[x.id]=x.name});}catch{/* planos seguem sem nomes */}
   await mergeGamesExtra();
   await signModuleFiles();
   cloudState.status=failed.length?'error':'ready';
   if(failed.length&&!cloudState.errorNotified){
    cloudState.errorNotified=true;
    notify(`Não foi possível carregar da nuvem: ${failed.join(', ')}. A tela mostra o cache deste aparelho (pode estar desatualizado). Confira a conexão e se MIGRACAO-MODULOS-NUVEM.sql foi aplicada no Supabase.`);
   }
   startModulesRealtime();
   if(!window.SF_AUTH_USER?.demo)window.SF_REMINDERS=moduleData('reminders');
   window.dispatchEvent(new CustomEvent('sf:reminders-updated',{detail:{count:window.SF_REMINDERS.length}}));
   if(prevReminderIds&&window.SF_AUTH_USER?.role==='student'){
    const fresh=moduleData('reminders').filter(x=>!prevReminderIds.has(x.id));
    if(fresh.length&&(!window.SF_NOTIFY_PREF||window.SF_NOTIFY_PREF('notifyTraining')))notify(`Novo lembrete: ${fresh.map(x=>x.title).slice(0,2).join(', ')}`);
   }
   checkDueReminders();
   const active=document.querySelector('.sf-module-page.active');
   if(active)render(active.id.replace('page-',''));
  })().catch(e=>{cloudState.status='error';console.error('Santa Força: módulos da nuvem',e)})
    .finally(()=>{cloudState.loading=null});
  return cloudState.loading;
 }
 // Realtime dos módulos (placar é o crítico; os demais só recarregam a
 // lista afetada). Uma assinatura por tabela e por sessão.
 function startModulesRealtime(){
  if(!isCloudUser()||!window.SF_DATA?.subscribe)return;cloudState.subbed=cloudState.subbed||new Set();
  // Só assina tabela que carregou (sem a migração aplicada, assinar
  // tudo geraria erro em cascata); a próxima carga tenta de novo.
  const tables=[...Object.entries(MODULES).filter(([name])=>!cloudState.errors[name]).map(([,m])=>m.table),
   ...(cloudState.errors.games?[]:['game_score_events','games'])];
  tables.filter(table=>!cloudState.subbed.has(table)).forEach(table=>{
   cloudState.subbed.add(table);
   window.SF_DATA.subscribe(table,payload=>{onModuleRealtime(table,payload)})
    .then(unsub=>{if(isCloudUser())cloudState.subs.push(unsub);else{cloudState.subbed.delete(table);unsub()}})
    .catch(e=>{cloudState.subbed.delete(table);console.warn(`Santa Força: Realtime de ${table} indisponível`,e);
     if(table==='game_score_events')notify('Placar ao vivo sem Realtime neste aparelho: os pontos de outro aparelho só aparecem ao reabrir a área. Confira se MIGRACAO-MODULOS-NUVEM.sql foi aplicada.');});
  });
 }
 let realtimeReloadTimer=null;
 function onModuleRealtime(table,payload){
  if(table==='game_score_events'||table==='games'){
   refreshLiveFromCloud().catch(()=>{});
   if(table==='games')mergeGamesExtra().then(()=>{
    const active=document.querySelector('.sf-module-page.active');
    if(active&&(active.id==='page-live-score'||active.id==='page-competitions'))render(active.id.replace('page-',''));
   }).catch(()=>{});
   return;
  }
  clearTimeout(realtimeReloadTimer);
  realtimeReloadTimer=setTimeout(()=>loadModulesCloud(),600);
 }
 function stopModulesRealtime(){
  cloudState.subs.forEach(u=>{try{u()}catch{/* já encerrada */}});
  cloudState.subs=[];cloudState.subbed=new Set();cloudState.data={};cloudState.signed={};cloudState.live=null;
  cloudState.status='idle';cloudState.userKey='';cloudState.errors={};
 }
 // Nota de estado no topo de cada módulo (cache/pendente/erro honesto).
 function moduleStatusNote(pageId){
  const name=PAGE_MODULE[pageId];
  if(!isCloudUser())return'<div class="sf-module-note">Demonstração local: estes registros ficam só neste aparelho. Entre com a conta da equipe para usar a nuvem.</div>';
  const parts=[];
  if(cloudState.status==='loading')parts.push('Carregando da nuvem…');
  if(name&&cloudState.errors[name])parts.push(`Sem confirmação da nuvem para ${MODULES[name].label}: mostrando o cache deste aparelho, que pode estar desatualizado. (${esc(cloudState.errors[name])})`);
  else if(pageId==='live-score'&&cloudState.errors.games)parts.push(`Estado ao vivo sem confirmação da nuvem (${esc(cloudState.errors.games)}). Aplique MIGRACAO-MODULOS-NUVEM.sql no Supabase.`);
  const pending=pendingQueue().length;
  if(pending)parts.push(`${pending} gravação(ões) feita(s) sem internet aguardando sincronização — ainda NÃO estão na nuvem.`);
  if(!navigator.onLine)parts.push('Você está offline: leitura pelo cache; gravações novas entram na fila pendente.');
  return parts.length?`<div class="sf-module-note" role="status">${parts.map(esc).join(' ')}</div>`:'';
 }
 // ---- Placar ao vivo na nuvem ---------------------------------------
 // Placar atual = base (games.live_base_*) + soma de game_score_events.
 function liveMatchLocal(){
  const m=read('sf-live-match',null);
  return m&&m.gameId?m:null;
 }
 function currentLiveMatch(){
  if(cloudState.live)return cloudState.live;
  const liveGame=games().find(g=>g.status==='Ao vivo');
  if(liveGame)return{gameId:liveGame.id,opponent:liveGame.opponent,place:liveGame.place||'',date:liveGame.date,period:liveGame.period||'1º quarto',competitionId:liveGame.competitionId||'',home:Number(liveGame.us)||0,away:Number(liveGame.them)||0,baseHome:liveGame.liveBaseHome??null,baseAway:liveGame.liveBaseAway??null};
  return liveMatchLocal();
 }
 function setLiveMatch(m){
  cloudState.live=m;
  if(m)write('sf-live-match',m);else localStorage.removeItem('sf-live-match');
  const g=(window.SF_APP_DATA?.games||[]).find(x=>x.id===m?.gameId);
  if(g&&m){g.us=m.home;g.them=m.away;g.status='Ao vivo';g.period=m.period;g.competitionId=m.competitionId||g.competitionId||''}
 }
 async function fetchLiveScore(gameId){
  const extra=cloudState.gameExtra[gameId]||{};
  const events=await window.SF_DATA.list('game_score_events',{filters:{game_id:gameId},order:{column:'created_at',ascending:true},limit:500});
  const baseHome=extra.live_base_home??null,baseAway=extra.live_base_away??null;
  let home=baseHome||0,away=baseAway||0;
  (events||[]).forEach(e=>{if(e.side==='home')home+=Number(e.points)||0;else away+=Number(e.points)||0});
  // Pontos ainda na fila offline entram na conta exibida (marcados).
  let pending=0;
  pendingQueue().filter(op=>op.table==='game_score_events'&&op.row?.game_id===gameId)
   .forEach(op=>{pending++;if(op.row.side==='home')home+=Number(op.row.points)||0;else away+=Number(op.row.points)||0});
  return{home:Math.max(0,Math.min(300,home)),away:Math.max(0,Math.min(300,away)),baseHome,baseAway,pending,events:events||[]};
 }
 async function refreshLiveFromCloud(){
  if(!isCloudUser()||!window.SF_DATA)return;
  await mergeGamesExtra();
  const m=currentLiveMatch();
  if(m&&isUuid(m.gameId)){
   const extra=cloudState.gameExtra[m.gameId];
   if(extra&&extra.status!=='Ao vivo'&&cloudState.live?.gameId===m.gameId){
    // Outro aparelho finalizou/cancelou: limpa o estado local.
    setLiveMatch(null);notify('O placar ao vivo foi encerrado em outro aparelho.');
   }else{
    const score=await fetchLiveScore(m.gameId);
    setLiveMatch({...m,home:score.home,away:score.away,baseHome:score.baseHome,baseAway:score.baseAway,period:extra?.current_period||m.period,pending:score.pending>0});
   }
  }
  const active=document.querySelector('.sf-module-page.active');
  if(active?.id==='page-live-score')renderLiveScore();
 }
 function hubSyncNote(){
  if(!isCloudUser())return'<div class="sf-module-note">Demonstração local: sem conta, estes módulos ficam só neste aparelho. Entre com a conta da equipe para sincronizar com a nuvem.</div>';
  const parts=[];
  if(cloudState.status==='ready')parts.push('Módulos sincronizados com a nuvem.');
  else if(cloudState.status==='loading')parts.push('Sincronizando módulos com a nuvem…');
  else if(cloudState.status==='error')parts.push('Parte dos módulos não confirmou na nuvem; as telas mostram o cache deste aparelho e avisam onde.');
  const pending=pendingQueue().length;
  if(pending)parts.push(`${pending} gravação(ões) sem internet aguardando sincronização.`);
  const legacy=isAdminUser()?legacyCount():0;
  if(legacy)parts.push(`${legacy} registro(s) antigo(s) só neste aparelho ainda não subiram para a nuvem.`);
  const buttons=[
   pending?'<button type="button" class="sf-module-chip" data-sf-action="sync-pending">Sincronizar pendentes agora</button>':'',
   legacy?'<button type="button" class="sf-module-chip" data-sf-action="migrate-legacy">Enviar registros locais antigos para a nuvem</button>':''
  ].filter(Boolean).join(' ');
  return`<div class="sf-module-note" role="status">${esc(parts.join(' '))}${buttons?`<div style="margin-top:8px;display:flex;gap:7px;flex-wrap:wrap">${buttons}</div>`:''}</div>`;
 }
 function competitionLinkPanel(all,allGames){
  if(!all.length||!allGames.length)return'';
  return panel('Vincular partida a uma competição',`<form data-sf-form="competition-link" class="sf-module-form-grid"><label>Partida do calendário<select name="gameId" required>${allGames.map(g=>`<option value="${esc(g.id)}">${esc(g.date||'')} · ${esc(g.opponent||'Partida')}${g.competitionId?' (já vinculada)':''}</option>`).join('')}</select></label><label>Competição<select name="competitionId"><option value="">Sem competição (desvincular)</option>${all.map(c=>`<option value="${esc(c.id)}">${esc(c.title)} · ${esc(c.season||'')}</option>`).join('')}</select></label><div class="wide"><button class="sf-module-action">Salvar vínculo</button></div></form><div class="sf-module-note">O vínculo fica gravado na partida (games.competition_id) e alimenta a classificação acima.</div>`);
 }
 // ---- Registros locais antigos -> nuvem (ação explícita do ADM) -----
 const legacyMigrated=()=>read('sf-modules-legacy-migrated',[]);
 function legacyRecords(){
  const done=new Set(legacyMigrated());const out={};
  Object.entries(MODULES).forEach(([name,mod])=>{
   out[name]=read(mod.key,[]).filter(x=>x&&!done.has(`${name}:${x.id}`)&&(!isUuid(x.id)||x.data));
  });
  return out;
 }
 const legacyCount=()=>Object.values(legacyRecords()).reduce((n,list)=>n+list.length,0);
 function dataUrlToBlob(dataUrl){
  const[head,b64]=String(dataUrl).split(',');
  const mime=(head.match(/data:([^;]+)/)||[])[1]||'application/octet-stream';
  const bin=atob(b64||'');const bytes=new Uint8Array(bin.length);
  for(let i=0;i<bin.length;i++)bytes[i]=bin.charCodeAt(i);
  return new Blob([bytes],{type:mime});
 }
 async function migrateLegacy(){
  requireCloudAdmin('enviar registros locais antigos');
  const legacy=legacyRecords();const total=Object.values(legacy).reduce((n,l)=>n+l.length,0);
  if(!total){notify('Não há registros locais antigos pendentes neste aparelho.');return}
  if(!(await askConfirm(`Enviar ${total} registro(s) que estão só neste aparelho para a nuvem? Eles passam a valer para toda a equipe. Registros sem atleta da nuvem vinculado serão pulados e avisados.`)))return;
  const done=new Set(legacyMigrated());let sent=0;const skipped=[];
  const mark=(name,x)=>done.add(`${name}:${x.id}`);
  for(const x of legacy.stats){
   if(!isUuid(x.athleteId)){skipped.push('estatística sem atleta da nuvem');continue}
   await window.SF_DATA.upsert('player_game_stats',{id:newUuid(),athlete_id:x.athleteId,game_id:isUuid(x.gameId)?x.gameId:null,game_date:x.date||dateNow(),points:+x.pts||0,assists:+x.ast||0,rebounds:+x.reb||0,steals:+x.stl||0,blocks:+x.blk||0,fouls:+x.fouls||0,field_goals_made:+x.fgm||0,field_goals_attempted:+x.fga||0,threes_made:+x.tpm||0,threes_attempted:+x.tpa||0},'id');
   mark('stats',x);sent++;
  }
  for(const x of legacy.assessments){
   if(!isUuid(x.athleteId)){skipped.push('avaliação sem atleta da nuvem');continue}
   await window.SF_DATA.upsert('physical_assessments',{id:newUuid(),athlete_id:x.athleteId,measured_on:x.date||dateNow(),height_cm:x.height??null,weight_kg:x.weight??null,wingspan_cm:x.wingspan??null,vertical_jump_cm:x.vertical??null,sprint_20m_seconds:x.sprint??null,agility_seconds:x.agility??null,notes:x.notes||'',recorded_by:window.SF_AUTH_USER.id},'id');
   mark('assessments',x);sent++;
  }
  for(const x of legacy.plans){
   await window.SF_DATA.upsert('training_plans',{id:newUuid(),title:x.title||'Plano',position:x.position||'Todas as posições',goal:x.goal||'Fundamentos',sessions_per_week:Math.min(7,Math.max(1,+x.frequency||3)),session_notes:x.sessions||'',exercise_ids:x.drills||[],created_by:window.SF_AUTH_USER.id},'id');
   mark('plans',x);sent++;
  }
  for(const x of legacy.competitions){
   await window.SF_DATA.upsert('competitions',{id:newUuid(),title:x.title||'Competição',season:x.season||'',format:x.format||'Fase de grupos',status:['Programada','Em andamento','Encerrada'].includes(x.status)?x.status:'Programada',teams:Array.isArray(x.teams)?x.teams:[]},'id');
   mark('competitions',x);sent++;
  }
  for(const x of legacy.reminders){
   const when=new Date(`${x.date||dateNow()}T${x.time||'09:00'}:00`);
   await window.SF_DATA.upsert('sf_reminders',{id:newUuid(),title:x.title||'Lembrete',kind:x.kind||'Outro',remind_at:when.toISOString(),body:x.body||'',related:x.related||'',athlete_id:isUuid(x.athleteId)?x.athleteId:null,created_by:window.SF_AUTH_USER.id},'id');
   mark('reminders',x);sent++;
  }
  for(const x of legacy.gallery){
   if(x.kind==='video'&&x.url){
    await window.SF_DATA.upsert('team_media',{id:newUuid(),kind:'video',storage_path:null,external_url:x.url,file_name:x.name||'Vídeo',mime_type:'',file_size:0,caption:x.name||'Vídeo',uploaded_by:window.SF_AUTH_USER.id},'id');
   }else if(x.data){
    const blob=dataUrlToBlob(x.data);const file=new File([blob],(x.name||'foto').replace(/\.[^.]+$/,'')+'.jpg',{type:blob.type||'image/jpeg'});
    const up=await window.SF_DATA.uploadPrivate(file,'gallery');
    try{await window.SF_DATA.upsert('team_media',{id:newUuid(),kind:'image',storage_path:up.path,external_url:null,file_name:up.fileName,mime_type:up.mimeType,file_size:up.fileSize,caption:x.name||up.fileName,uploaded_by:window.SF_AUTH_USER.id},'id')}
    catch(e){await window.SF_DATA.removePrivate(up.path).catch(()=>{});throw e}
   }else{skipped.push('item de galeria sem arquivo/link');continue}
   mark('gallery',x);sent++;
  }
  for(const x of legacy.documents){
   if(!x.data){skipped.push('documento sem arquivo local');continue}
   const blob=dataUrlToBlob(x.data);
   if(blob.size>10*1024*1024){skipped.push(`documento "${x.name}" acima de 10 MB`);continue}
   const file=new File([blob],x.name||'documento',{type:x.type||blob.type});
   const up=await window.SF_DATA.uploadPrivate(file,'documents');
   try{await window.SF_DATA.upsert('team_documents',{id:newUuid(),storage_path:up.path,file_name:up.fileName,mime_type:up.mimeType,file_size:up.fileSize,description:'',uploaded_by:window.SF_AUTH_USER.id},'id')}
   catch(e){await window.SF_DATA.removePrivate(up.path).catch(()=>{});throw e}
   mark('documents',x);sent++;
  }
  write('sf-modules-legacy-migrated',[...done]);
  await loadModulesCloud();
  notify(`${sent} registro(s) local(is) enviado(s) para a nuvem.${skipped.length?` Pulados: ${[...new Set(skipped)].join('; ')}.`:' '}`);
 }
 const exerciseSeed=[
  ['Drible de controle','Fundamentos','15 min','Controle baixo, alternância de mãos e proteção da bola.','Todas'],
  ['Mudança de direção','Drible','12 min','Cones em zigue-zague com aceleração após cada mudança.','Armador · Ala'],
  ['Passe em movimento','Passe','12 min','Duplas avançam pela quadra trocando passes sem parar.','Todas'],
  ['Bandeja dos dois lados','Finalização','15 min','Sequências de bandejas alternando mão e lado da tabela.','Todas'],
  ['Arremesso de média distância','Arremesso','18 min','Séries por cinco posições, registrando tentativas e acertos.','Ala · Ala-pivô'],
  ['Lance livre sob fadiga','Arremesso','10 min','Séries de lances livres após deslocamento curto.','Todas'],
  ['Closeout defensivo','Defesa','12 min','Aproximação controlada, mãos ativas e contenção lateral.','Todas'],
  ['Deslocamento defensivo','Defesa','10 min','Deslocamento lateral em postura baixa, sem cruzar os pés.','Todas'],
  ['Bloqueio e continuação','Tática','15 min','Treinar ângulo do bloqueio, leitura e continuação.','Armador · Pivô'],
  ['Rebote e primeiro passe','Rebote','12 min','Bloqueio de rebote, captura firme e passe de saída.','Ala · Pivô'],
  ['Transição 3 contra 2','Jogo coletivo','15 min','Tomada de decisão rápida em superioridade numérica.','Todas'],
  ['Pés e equilíbrio','Preparação física','8 min','Ativação, equilíbrio unilateral e aterrissagem controlada.','Todas']
 ].map((x,i)=>({id:'seed-'+i,name:x[0],category:x[1],duration:x[2],description:x[3],positions:x[4],seed:true}));
 const navItems=[
  ['performance','chart-no-axes-combined','Estatísticas individuais','Dados por atleta e por partida'],
  ['assessments','activity','Avaliações físicas','Histórico de medidas e testes'],
  ['training-plans','clipboard-list','Planos de treino','Rotinas por objetivo e posição, salvas na nuvem'],
  ['exercises','dumbbell','Biblioteca de exercícios','Vídeos e instruções publicados pela equipe do Santa Força'],
  ['lineup','users','Escalação por evento','Titulares e reservas vinculados a uma partida do calendário'],
  ['live-score','timer','Placar ao vivo','Pontos em tempo real para toda a equipe'],
  ['competitions','trophy','Competições','Cadastre campeonatos e acompanhe classificações'],
  ['gallery','images','Galeria da equipe','Fotos e registros dos eventos'],
  ['documents','folder-open','Documentos','Arquivos e materiais da equipe'],
  ['assistant','brain-circuit','Assistente esportivo','Consulte exercícios, treinamentos e eventos oficiais'],
  ['reminders','bell-ring','Lembretes','Avisos da equipe salvos na nuvem']
 ];
 const svgIcons={
  'user-round':'<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
  'trophy':'<path d="M8 4h8v4a4 4 0 0 1-8 0zM8 6H4v2a4 4 0 0 0 4 4M16 6h4v2a4 4 0 0 1-4 4M12 12v5M8 21h8M9 17h6v4H9z"/>',
  'chart-no-axes-combined':'<path d="M3 3v18h18"/><path d="m7 14 4-4 4 3 6-7"/>',activity:'<path d="M22 12h-4l-3 8L9 4l-3 8H2"/>','clipboard-list':'<rect x="5" y="4" width="14" height="17" rx="2"/><path d="M9 4.5h6M9 10h6M9 14h6M9 18h3"/>',dumbbell:'<path d="M6 6v12M3 8v8M18 6v12M21 8v8M6 12h12"/>',users:'<path d="M16 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="10" cy="7" r="4"/><path d="M20 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75"/>',workflow:'<rect x="3" y="3" width="6" height="6" rx="1"/><rect x="15" y="15" width="6" height="6" rx="1"/><path d="M6 9v3a3 3 0 0 0 3 3h6M18 15v-3a3 3 0 0 0-3-3H9"/>',timer:'<circle cx="12" cy="13" r="8"/><path d="M12 9v4l3 2M9 2h6M12 2v3"/>',images:'<rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="m21 15-5-5L5 21"/>','folder-open':'<path d="M3 6a2 2 0 0 1 2-2h5l2 2h7a2 2 0 0 1 2 2v2H3z"/><path d="m3 10 2 9h14l2-9z"/>','brain-circuit':'<path d="M12 18V5M8 8a3 3 0 1 1 0-6 3 3 0 0 1 3 3v13a3 3 0 1 1-3-3M16 8a3 3 0 1 0 0-6 3 3 0 0 0-3 3v13a3 3 0 1 0 3-3"/><path d="M8 8h3M13 8h3M8 15h3M13 15h3"/>', 'bell-ring':'<path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9M10 21h4"/><path d="M2 8a10 10 0 0 1 2-5M22 8a10 10 0 0 0-2-5"/>'
 };
 const icon=(name)=>`<svg class="sf-module-icon" viewBox="0 0 24 24" aria-hidden="true">${svgIcons[name]||'<circle cx="12" cy="12" r="8"/>'}</svg>`;
 const style=document.getElementById('sf-modules-v21-style')||document.createElement('style');style.id='sf-modules-v21-style';style.textContent=`
 /* Tema preto/azul/branco via variáveis do app (--sf-*), com fallback. */
 .sf-module-hub{margin:22px 0 26px}.sf-module-hub-head{display:flex;align-items:end;justify-content:space-between;gap:12px;margin-bottom:13px}.sf-module-hub h2{font-size:22px;margin:4px 0;color:var(--sf-text,#fff)}
 .sf-module-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:11px}
 .sf-module-card{display:flex;align-items:flex-start;gap:12px;text-align:left;padding:14px 12px;min-height:92px;border:1px solid var(--sf-border,rgba(59,130,246,.28));border-radius:17px;background:linear-gradient(145deg,var(--sf-surface,#0b1220),var(--sf-bg,#05070a));color:var(--sf-text,#fff);cursor:pointer}
 .sf-module-card:active{transform:scale(.985)}
 .sf-module-card .sf-module-icon{width:24px;height:24px;stroke:var(--sf-accent,#2f7bff);fill:none;stroke-width:1.7;stroke-linecap:round;stroke-linejoin:round;flex:0 0 24px}
 .sf-module-card strong{display:block;font-size:12px;line-height:1.3}
 .sf-module-card small{display:block;color:var(--sf-text-muted,#a8b6cc);font-size:10px;line-height:1.4;margin-top:5px}
 .sf-module-page{padding-bottom:28px}.sf-module-page .page-heading{align-items:flex-start}.sf-module-page .page-heading h1{margin:3px 0 5px}
 .sf-module-tools{display:flex;flex-wrap:wrap;gap:9px;margin:12px 0 16px}.sf-module-tools>*{flex:1 1 145px;min-width:0}
 .sf-module-panel{background:linear-gradient(145deg,var(--sf-surface,#0b1220),var(--sf-bg,#05070a));border:1px solid var(--sf-border,rgba(59,130,246,.28));border-radius:18px;padding:16px;margin:12px 0;color:var(--sf-text,#fff)}
 .sf-module-panel h3{font-size:16px;margin:2px 0 12px}
 .sf-module-panel label{display:block;font-size:11px;color:var(--sf-text,#fff);margin:10px 0}
 /* Inputs originais sempre presentes e utilizáveis (o controle customizado
    apenas os envolve/oculta visualmente); fundo escuro mantém o ícone
    nativo de data/hora visível. */
 .sf-module-panel input,.sf-module-panel select,.sf-module-panel textarea,.sf-module-tools input,.sf-module-tools select{display:block;width:100%;margin-top:6px;background:#05070a;border:1px solid rgba(59,130,246,.45);border-radius:10px;color:#fff;padding:11px;font:inherit;font-size:13px;min-width:0;color-scheme:dark}
 .sf-module-tools input,.sf-module-tools select{margin-top:0}
 .sf-module-panel input:focus,.sf-module-panel select:focus,.sf-module-panel textarea:focus{outline:2px solid var(--sf-accent,#2f7bff);outline-offset:1px;border-color:var(--sf-accent,#2f7bff)}
 .sf-module-panel input[type="date"]::-webkit-calendar-picker-indicator,.sf-module-panel input[type="time"]::-webkit-calendar-picker-indicator{opacity:.9;cursor:pointer}
 .sf-module-panel select[multiple]{min-height:104px;padding:6px}
 .sf-module-panel select[multiple] option{padding:7px 8px;border-radius:6px}
 .sf-module-panel select[multiple] option:checked{background:var(--sf-accent,#2f7bff);color:#fff}
 .sf-module-panel textarea{min-height:82px;resize:vertical}
 /* Select customizado do app dentro dos módulos: mesmo tema, sem dourado. */
 .sf-module-panel .custom-select,.sf-module-tools .custom-select{margin:6px 0 0;width:100%}
 .sf-module-tools .custom-select{margin-top:0}
 .sf-module-page .custom-select-trigger,.sf-module-hub .custom-select-trigger{background:#05070a;border:1px solid rgba(59,130,246,.45);color:#fff}
 .sf-module-page .custom-select.open .custom-select-trigger{border-color:var(--sf-accent,#2f7bff);box-shadow:0 0 0 3px rgba(47,123,255,.22)}
 .sf-module-page .custom-select-trigger:after{color:var(--sf-accent,#2f7bff)}
 .sf-module-page .custom-select-menu{background:#0b1220;border:1px solid rgba(59,130,246,.45);box-shadow:0 16px 38px rgba(0,0,0,.7)}
 .sf-module-page .custom-option{color:#fff}
 .sf-module-page .custom-option:hover,.sf-module-page .custom-option.selected{background:rgba(47,123,255,.22);color:#fff}
 .sf-module-page .custom-option.selected:after{color:var(--sf-accent,#2f7bff)}
 .sf-module-form-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}.sf-module-form-grid .wide{grid-column:1/-1}
 .sf-module-row{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:12px 0;border-bottom:1px solid var(--sf-border,rgba(59,130,246,.28))}
 .sf-module-row:last-child{border-bottom:0}.sf-module-row strong{display:block;font-size:12px}
 .sf-module-row small{display:block;color:var(--sf-text-muted,#a8b6cc);font-size:10px;margin-top:3px}
 .sf-module-row-actions{display:flex;gap:6px;flex-wrap:wrap}
 .sf-module-row button,.sf-module-chip{border:1px solid rgba(59,130,246,.55);background:rgba(47,123,255,.14);color:#fff;border-radius:9px;padding:8px 10px;font-size:10px;cursor:pointer}
 .sf-module-metrics{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px}
 .sf-module-metric{background:var(--sf-bg,#05070a);border:1px solid var(--sf-border,rgba(59,130,246,.28));border-radius:14px;padding:12px}
 .sf-module-metric small{display:block;color:var(--sf-text-muted,#a8b6cc);font-size:9px;letter-spacing:.8px}
 .sf-module-metric strong{display:block;color:var(--sf-accent,#2f7bff);font-size:22px;margin-top:5px}
 .sf-module-empty{padding:18px;border:1px dashed rgba(59,130,246,.5);border-radius:14px;text-align:center;color:var(--sf-text-muted,#a8b6cc);font-size:12px;line-height:1.5}
 .sf-module-note{font-size:10px;line-height:1.5;color:var(--sf-text,#fff);background:rgba(47,123,255,.12);border:1px solid rgba(59,130,246,.45);border-radius:11px;padding:10px;margin:12px 0}
 .sf-module-action{background:linear-gradient(135deg,var(--sf-accent,#2f7bff),#1663d9);border:0;border-radius:11px;color:#fff;padding:11px 14px;font-weight:800;font-size:12px;cursor:pointer}
 .sf-module-action:disabled,.sf-module-row button:disabled{opacity:.45;cursor:not-allowed}
 .sf-module-danger{border-color:rgba(255,255,255,.55)!important;color:#fff!important;background:rgba(255,255,255,.06)!important}
 .sf-module-table-wrap{overflow-x:auto}.sf-module-table{width:100%;border-collapse:collapse;font-size:11px;min-width:520px}
 .sf-module-table th,.sf-module-table td{padding:10px 8px;border-bottom:1px solid var(--sf-border,rgba(59,130,246,.28));text-align:left}
 .sf-module-table th{color:var(--sf-accent,#2f7bff);font-size:9px;letter-spacing:.7px}
 .sf-court-wrap{background:var(--sf-bg,#05070a);border:1px solid rgba(59,130,246,.5);border-radius:16px;padding:9px;touch-action:manipulation}
 .sf-court{display:block;width:100%;height:auto;max-height:520px}.sf-court-player{cursor:pointer}
 .sf-gallery-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px}
 .sf-gallery-item{position:relative;aspect-ratio:1;border-radius:12px;overflow:hidden;background:#0b1220;border:1px solid rgba(59,130,246,.4)}
 .sf-gallery-item img{width:100%;height:100%;object-fit:cover}
 .sf-gallery-video{display:grid;place-items:center;background:radial-gradient(circle at 50% 35%,rgba(47,123,255,.45),#05070a 65%)}
 .sf-gallery-video>a{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:8px;width:100%;height:100%;padding:8px;text-decoration:none;color:#fff;text-align:center}
 .sf-gallery-video>a span{display:grid;place-items:center;width:42px;height:42px;border:1px solid var(--sf-accent,#2f7bff);border-radius:50%;background:rgba(47,123,255,.2);font-size:20px}
 .sf-gallery-video>a small{font-size:10px;overflow-wrap:anywhere}
 .sf-performance-bars{display:grid;gap:11px}
 .sf-performance-bar-row{display:grid;grid-template-columns:minmax(72px,110px) 1fr 32px;align-items:center;gap:9px;font-size:11px}
 .sf-performance-bar-row span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--sf-text,#fff)}
 .sf-performance-bar-row>div{height:9px;border-radius:10px;background:rgba(255,255,255,.14);overflow:hidden}
 .sf-performance-bar-row i{display:block;height:100%;border-radius:10px;background:linear-gradient(90deg,#1663d9,var(--sf-accent,#2f7bff))}
 .sf-performance-bar-row b{color:var(--sf-accent,#2f7bff);text-align:right}
 .sf-gallery-item button{position:absolute;top:4px;right:4px;background:rgba(5,7,10,.85);color:#fff;border:1px solid var(--sf-accent,#2f7bff);border-radius:50%;width:27px;height:27px;cursor:pointer}
 .sf-doc-link{color:#7db4ff;text-decoration:none;font-size:12px;overflow-wrap:anywhere}
 .sf-scoreboard{display:grid;grid-template-columns:1fr 1fr;gap:10px}
 .sf-score-side{text-align:center;padding:18px 10px;background:var(--sf-bg,#05070a);border:1px solid rgba(59,130,246,.5);border-radius:17px}
 .sf-score-side strong{font-size:48px;color:#fff;display:block}
 .sf-score-side small{color:var(--sf-text-muted,#a8b6cc);letter-spacing:1px}
 .sf-score-actions{display:flex;justify-content:center;gap:7px;flex-wrap:wrap;margin-top:10px}
 .sf-score-actions button{border:1px solid rgba(59,130,246,.55);border-radius:10px;background:rgba(47,123,255,.14);color:#fff;padding:8px 11px;cursor:pointer}
 .sf-plan-session{padding:10px;border-left:3px solid var(--sf-accent,#2f7bff);background:rgba(47,123,255,.08);border-radius:0 10px 10px 0;margin:8px 0;font-size:11px}
 .sf-court-instructions,.sf-module-instructions{font-size:10px;color:var(--sf-text-muted,#a8b6cc);margin:10px 2px;line-height:1.5}
 .sf-assistant-answer,.sf-module-answer{white-space:pre-wrap;line-height:1.6;color:var(--sf-text,#fff);font-size:12px;background:var(--sf-bg,#05070a);border:1px solid rgba(59,130,246,.45);border-radius:13px;padding:13px;margin-top:12px}
 .sf-quick-prompts{display:flex;gap:7px;flex-wrap:wrap}
 .sf-quick-prompts button{border:1px solid rgba(59,130,246,.55);color:#fff;background:rgba(47,123,255,.14);border-radius:20px;padding:8px 11px;font-size:10px;cursor:pointer}
 .sf-exercise-copy{min-width:0}.sf-exercise-copy p{font-size:11px;line-height:1.55;color:var(--sf-text-muted,#a8b6cc);margin:7px 0}
 .sf-exercise-video{display:block;width:100%;max-height:320px;margin-top:9px;border-radius:12px;background:#000;border:1px solid rgba(59,130,246,.45)}
 .sf-module-list{margin:0;padding-left:18px;font-size:12px;line-height:1.7;color:var(--sf-text,#fff)}
 /* Diálogo próprio de confirmação (fallback sem window.sfConfirm). */
 .sf-confirm-overlay{position:fixed;inset:0;z-index:9999;display:grid;place-items:center;padding:18px;background:rgba(0,0,0,.72)}
 .sf-confirm-box{width:min(400px,100%);background:#0b1220;color:#fff;border:1px solid rgba(59,130,246,.55);border-radius:16px;padding:20px;box-shadow:0 22px 50px rgba(0,0,0,.7)}
 .sf-confirm-box p{margin:0;font-size:14px;line-height:1.55}
 .sf-confirm-actions{display:flex;justify-content:flex-end;gap:9px;margin-top:18px}
 .sf-confirm-actions button{border:1px solid rgba(59,130,246,.55);background:transparent;color:#fff;border-radius:10px;padding:10px 14px;font-weight:700;font-size:12px;cursor:pointer}
 .sf-confirm-actions .sf-confirm-ok{background:var(--sf-accent,#2f7bff);border-color:var(--sf-accent,#2f7bff)}
 @media(max-width:420px){.sf-module-grid{gap:8px}.sf-module-card{padding:12px 9px;gap:8px;min-height:90px}.sf-module-card strong{font-size:11px}.sf-module-card small{font-size:9px}.sf-module-form-grid{grid-template-columns:1fr}.sf-module-form-grid .wide{grid-column:auto}.sf-module-metric{padding:9px}.sf-module-metric strong{font-size:19px}.sf-gallery-grid{grid-template-columns:repeat(2,minmax(0,1fr))}}
 `;if(!style.isConnected)document.head.append(style);
 const main=document.querySelector('main.main')||document.querySelector('main');if(!main)return;
 const pageShell=(id,title,sub)=>`<section class="page sf-module-page" id="page-${id}"><div class="page-heading"><div><p class="eyebrow">SANTA FORÇA · GESTÃO ESPORTIVA</p><h1>${title}</h1><p class="muted">${sub}</p></div><button class="secondary-btn" type="button" data-sf-page="sports-hub">‹ Áreas</button></div><div id="sf-${id}-content"></div></section>`;
 const pages=[
  ['sports-hub','Central esportiva','Acesse os módulos de desempenho, planejamento, partidas e materiais.'],
  ['performance','Estatísticas individuais','Registre fundamentos por atleta e acompanhe os números por partida.'],
  ['assessments','Avaliações físicas','Registre medidas e testes esportivos de forma periódica.'],
  ['training-plans','Planos de treinamento','Monte rotinas por objetivo, posição e frequência semanal.'],
  ['exercises','Biblioteca de exercícios','Consulte fundamentos e cadastre exercícios próprios.'],
  ['lineup','Escalação digital','Defina cinco titulares e organize os reservas.'],
  ['live-score','Placar ao vivo','Atualize o placar do evento; os pontos chegam em tempo real aos outros aparelhos.'],
  ['competitions','Competições','Cadastre torneios e consulte uma classificação calculada pelo histórico.'],
  ['gallery','Galeria da equipe','Fotos e vídeos dos treinamentos e eventos, na nuvem.'],
  ['documents','Documentos da equipe','Guarde regulamentos, PDFs e materiais de treinamento.'],
  ['assistant','Assistente esportivo','Consulte resumos calculados a partir dos dados da equipe.' ],
  ['reminders','Lembretes','Avisos para a equipe, salvos na nuvem.' ]
 ];
 pages.forEach(([id,title,sub])=>{if(!$('page-'+id))main.insertAdjacentHTML('beforeend',pageShell(id,title,sub))});
 // Hub: mantém a barra inferior principal intacta.
 const dashboard=$('page-dashboard');if(dashboard&&!$('sfModuleHub')){const hub=document.createElement('section');hub.className='sf-module-hub';hub.id='sfModuleHub';hub.innerHTML=`<div class="sf-module-hub-head"><div><span class="eyebrow">FERRAMENTAS ESPORTIVAS</span><h2>Central esportiva</h2></div></div><div class="sf-module-grid">${navItems.map(([id,ico,t,s])=>`<button type="button" class="sf-module-card" data-sf-page="${id}">${icon(ico)}<span><strong>${t}</strong><small>${s}</small></span></button>`).join('')}</div>`;const admin=dashboard.querySelector('.dashboard-admin-links');if(admin)admin.insertAdjacentElement('afterend',hub);else dashboard.append(hub)}
 // Also expose the modules under the settings admin accordion and desktop navigation.
 const settingsStack=document.querySelector('#page-settings .settings-stack');if(settingsStack&&!$('sfModulesSettings')){const panel=document.createElement('details');panel.className='settings-accordion';panel.id='sfModulesSettings';panel.innerHTML=`<summary class="settings-summary">Central esportiva avançada</summary><div class="panel"><p class="eyebrow">MÓDULOS ADICIONAIS</p><div class="sf-module-grid">${navItems.map(([id,ico,t,s])=>`<button type="button" class="sf-module-card" data-sf-page="${id}">${icon(ico)}<span><strong>${t}</strong><small>${s}</small></span></button>`).join('')}</div></div>`;settingsStack.append(panel)}
 const side=$('sideNav');if(side&&!side.querySelector('[data-sf-page="sports-hub"]')){const b=document.createElement('button');b.className='nav-item';b.dataset.sfPage='sports-hub';b.innerHTML='<span>✦</span> Central esportiva';side.append(b)}
 function go(id){document.querySelectorAll('.page').forEach(p=>p.classList.toggle('active',p.id==='page-'+id));document.querySelectorAll('[data-page]').forEach(b=>b.classList.remove('active'));document.querySelectorAll('[data-sf-page]').forEach(b=>b.classList.toggle('active',b.dataset.sfPage===id));window.scrollTo({top:0,behavior:'smooth'});render(id)}
 document.addEventListener('click',e=>{const b=e.target.closest('[data-sf-page]');if(b){e.preventDefault();go(b.dataset.sfPage)}});
 document.addEventListener('click',e=>{const b=e.target.closest('[data-sf-action]');if(b)actions(b.dataset.sfAction,b)});
 document.addEventListener('submit',e=>{const f=e.target.closest('[data-sf-form]');if(f){e.preventDefault();forms(f.dataset.sfForm,f)}});
 function page(id,html){const box=$('sf-'+id+'-content');if(box){box.innerHTML=(PAGE_MODULE[id]||id==='live-score'?moduleStatusNote(id):'')+html;enhanceControls(box)}}
 function optionsAthletes(selected=''){const list=athletes();return '<option value="">Selecione um atleta</option>'+list.map(a=>`<option value="${esc(a.id)}" ${a.id===selected?'selected':''}>${esc(a.name)}</option>`).join('')}
 function noAthletes(){return athletes().length?'':`<div class="sf-module-note">${isCloudUser()?'Nenhum atleta carregado da nuvem ainda. Aguarde a sincronização ou cadastre os atletas na área Atletas.':'Cadastre os atletas na área Atletas antes de usar este módulo (demonstração local).'}</div>`}
 const field=(label,id,type='text',value='',attrs='')=>`<label>${label}<input ${id?`id="${esc(id)}"`:''} type="${type}" value="${esc(value)}" ${attrs}></label>`;
 const panel=(title,body)=>`<section class="sf-module-panel"><h3>${title}</h3>${body}</section>`;
  function renderHub(){
  const student=window.SF_AUTH_USER?.role==='student';
  const items=student?navItems.filter(([id])=>['performance','assessments','training-plans','exercises','lineup','live-score','competitions','gallery','documents','assistant','reminders'].includes(id)):navItems;
  const intro=student?'Veja suas estatísticas e avaliações, os planos, o placar ao vivo, a galeria, os documentos e os lembretes da equipe. A edição é exclusiva do administrador.':'Centralize o cadastro e acompanhamento dos atletas. Use a biblioteca de vídeos para orientar os treinos, vincule escalações e placar aos eventos do calendário e mantenha a frequência na área principal.';
  const shortcuts=student?'':`<section class="sf-module-panel"><h3>Áreas principais</h3><div class="sf-module-tools"><button class="secondary-btn" data-go="trainings" type="button">Treinamentos</button><button class="secondary-btn" data-go="attendance" type="button">Frequência</button><button class="secondary-btn" data-go="games" type="button">Calendário e jogos</button><button class="secondary-btn" data-go="reports" type="button">Relatórios</button></div></section>`;
  page('sports-hub',`${hubSyncNote()}<div class="sf-module-note">${esc(intro)}</div><div class="sf-module-grid">${items.map(([id,ico,t,s])=>`<button type="button" class="sf-module-card" data-sf-page="${id}">${icon(ico)}<span><strong>${t}</strong><small>${s}</small></span></button>`).join('')}</div>${shortcuts}`);
}
 function renderPerformance(){const all=moduleData('stats');const sums=new Map();all.forEach(x=>{const p=sums.get(x.athleteId)||{pts:0,ast:0,reb:0,stl:0,blk:0,fgm:0,fga:0,tpm:0,tpa:0,games:0};['pts','ast','reb','stl','blk'].forEach(k=>p[k]+=Number(x[k])||0);p.games++;p.fgm=(p.fgm||0)+(Number(x.fgm)||0);p.fga=(p.fga||0)+(Number(x.fga)||0);p.tpm=(p.tpm||0)+(Number(x.tpm)||0);p.tpa=(p.tpa||0)+(Number(x.tpa)||0);sums.set(x.athleteId,p)});const rows=athletes().map(a=>({a,s:sums.get(a.id)||{pts:0,ast:0,reb:0,stl:0,blk:0,fgm:0,fga:0,tpm:0,tpa:0,games:0}}));const leaders=rows.slice().filter(x=>x.s.games>0).sort((x,y)=>y.s.pts-x.s.pts||y.s.ast-x.s.ast||y.s.reb-x.s.reb);page('performance',`${noAthletes()}${canWrite()?panel('Registrar desempenho por partida',`<form data-sf-form="stats" class="sf-module-form-grid"><label>Atleta<select name="athleteId" required>${optionsAthletes()}</select></label>${field('Data da partida','', 'date',dateNow(),'name="date" required')}${field('Pontos','', 'number','0','name="pts" min="0" max="200" required')}${field('Assistências','', 'number','0','name="ast" min="0" max="100"')}${field('Rebotes','', 'number','0','name="reb" min="0" max="100"')}${field('Roubos de bola','', 'number','0','name="stl" min="0" max="50"')}${field('Bloqueios','', 'number','0','name="blk" min="0" max="50"')}${field('Faltas','', 'number','0','name="fouls" min="0" max="10"')}${field('Arremessos convertidos','', 'number','0','name="fgm" min="0" max="100"')}${field('Arremessos tentados','', 'number','0','name="fga" min="0" max="150"')}${field('Cestas de 3 convertidas','', 'number','0','name="tpm" min="0" max="50"')}${field('Cestas de 3 tentadas','', 'number','0','name="tpa" min="0" max="80"')}<label class="wide">Partida (opcional)<select name="gameId"><option value="">Sem partida vinculada</option>${games().map(g=>`<option value="${esc(g.id)}">${esc(g.opponent)} · ${esc(g.date)}</option>`).join('')}</select></label><div class="wide"><button class="sf-module-action" type="submit">Salvar estatísticas</button></div></form>`):''}${panel('Pontos por atleta',leaders.length?`<div class="sf-performance-bars">${leaders.slice(0,8).map(({a,s})=>`<div class="sf-performance-bar-row"><span>${esc(a.name)}</span><div><i style="width:${Math.max(3,Math.round(s.pts/Math.max(1,leaders[0].s.pts)*100))}%"></i></div><b>${s.pts}</b></div>`).join('')}</div>`:'<div class="sf-module-empty">Registre resultados individuais para formar o gráfico.</div>')}${panel('Liderança estatística · pontos',leaders.length?`<div class="sf-module-table-wrap"><table class="sf-module-table"><thead><tr><th>POSIÇÃO</th><th>ATLETA</th><th>PTS</th><th>AST</th><th>REB</th><th>JOGOS</th></tr></thead><tbody>${leaders.map(({a,s},i)=>`<tr><td>${i+1}º</td><td>${esc(a.name)}</td><td>${s.pts}</td><td>${s.ast}</td><td>${s.reb}</td><td>${s.games}</td></tr>`).join('')}</tbody></table></div>`:'<div class="sf-module-empty">O ranking será calculado após os primeiros lançamentos de estatísticas.</div>')}${panel('Resumo por atleta',rows.length?`<div class="sf-module-table-wrap"><table class="sf-module-table"><thead><tr><th>ATLETA</th><th>JOGOS</th><th>PTS</th><th>AST</th><th>REB</th><th>ROUBOS</th><th>TOCOS</th><th>FG%</th><th>3P%</th></tr></thead><tbody>${rows.map(({a,s})=>`<tr><td>${esc(a.name)}</td><td>${s.games}</td><td>${s.pts}</td><td>${s.ast}</td><td>${s.reb}</td><td>${s.stl}</td><td>${s.blk}</td><td>${s.fga?Math.round(s.fgm/s.fga*100)+'%':'—'}</td><td>${s.tpa?Math.round(s.tpm/s.tpa*100)+'%':'—'}</td></tr>`).join('')}</tbody></table></div>`:'<div class="sf-module-empty">Cadastre atletas para visualizar as estatísticas.</div>')}${panel('Lançamentos recentes',all.length?all.slice(-8).reverse().map(x=>`<div class="sf-module-row"><div><strong>${esc(athletes().find(a=>a.id===x.athleteId)?.name||'Atleta removido')}</strong><small>${esc(x.date)} · ${esc(x.pts)} pontos · ${esc(x.ast)} assistências · ${esc(x.reb)} rebotes</small></div>${canWrite()?`<button data-sf-action="delete-stat" data-id="${esc(x.id)}" class="sf-module-danger">Excluir</button>`:''}</div>`).join(''):'<div class="sf-module-empty">Nenhum desempenho lançado.</div>')}`)}
 function renderAssessments(){const all=moduleData('assessments');page('assessments',`${noAthletes()}${canWrite()?panel('Nova avaliação',`<form data-sf-form="assessment" class="sf-module-form-grid"><label>Atleta<select name="athleteId" required>${optionsAthletes()}</select></label>${field('Data','', 'date',dateNow(),'name="date" required')}${field('Altura (cm)','', 'number','','name="height" min="80" max="240" step="0.1"')}${field('Peso (kg)','', 'number','','name="weight" min="20" max="250" step="0.1"')}${field('Envergadura (cm)','', 'number','','name="wingspan" min="80" max="260" step="0.1"')}${field('Impulsão vertical (cm)','', 'number','','name="vertical" min="0" max="120" step="0.1"')}${field('Corrida 20 m (segundos)','', 'number','','name="sprint" min="1" max="30" step="0.01"')}${field('Agilidade (segundos)','', 'number','','name="agility" min="1" max="60" step="0.01"')}<label class="wide">Observações<textarea name="notes" maxlength="400" placeholder="Observações técnicas, sem diagnóstico médico."></textarea></label><div class="wide"><button class="sf-module-action">Salvar avaliação</button></div></form>`):''}${panel('Histórico de avaliações',all.length?all.slice().reverse().map(x=>`<div class="sf-module-row"><div><strong>${esc(athletes().find(a=>a.id===x.athleteId)?.name||'Atleta')} · ${esc(x.date)}</strong><small>${x.height?`Altura ${x.height} cm · `:''}${x.weight?`Peso ${x.weight} kg · `:''}${x.wingspan?`Envergadura ${x.wingspan} cm · `:''}${x.vertical?`Impulsão ${x.vertical} cm · `:''}${x.sprint?`20 m ${x.sprint}s`:''}</small></div>${canWrite()?`<button data-sf-action="delete-assessment" data-id="${esc(x.id)}" class="sf-module-danger">Excluir</button>`:''}</div>`).join(''):'<div class="sf-module-empty">Nenhuma avaliação cadastrada.</div>')}<div class="sf-module-note">Registros para acompanhamento esportivo, não diagnóstico clínico. Para atletas menores de idade, obtenha autorização dos responsáveis e limite o acesso aos dados.</div>`)}
 function renderPlans(){const all=moduleData('plans');page('training-plans',`${canWrite()?panel('Criar plano de treinamento',`<form data-sf-form="plan" class="sf-module-form-grid">${field('Nome do plano','', 'text','','name="title" required placeholder="Ex.: Fundamentos de base"')}<label>Posição / grupo<select name="position"><option>Todas as posições</option><option>Armador</option><option>Ala-armador</option><option>Ala</option><option>Ala-pivô</option><option>Pivô</option></select></label><label>Objetivo<select name="goal"><option>Fundamentos</option><option>Arremesso</option><option>Drible e passe</option><option>Defesa</option><option>Preparação física</option><option>Tática coletiva</option></select></label>${field('Sessões por semana','', 'number','3','name="frequency" min="1" max="7" required')}<label class="wide">Exercícios da biblioteca<select name="drills" multiple size="5" data-sf-keep-native="1" data-no-custom-select>${[...exerciseSeed,...read('sf-exercises-custom',[]),...Object.entries(cloudState.exerciseNames).map(([id,name])=>({id,name}))].map(x=>`<option value="${esc(x.id)}">${esc(x.name)}</option>`).join('')}</select></label><label class="wide">Rotina / sessões<textarea name="sessions" required maxlength="1400" placeholder="Descreva aquecimento, exercícios, séries e recuperação."></textarea></label><div class="wide"><button class="sf-module-action">Salvar plano</button></div></form>`):''}${panel('Planos cadastrados',all.length?all.slice().reverse().map(p=>`<article class="sf-plan-session"><div class="sf-module-row"><div><strong>${esc(p.title)}</strong><small>${esc(p.position)} · ${esc(p.goal)} · ${p.frequency} sessões/semana</small><small>Exercícios: ${(p.drills||[]).map(id=>[...exerciseSeed,...read('sf-exercises-custom',[]),...Object.entries(cloudState.exerciseNames).map(([id,name])=>({id,name}))].find(x=>x.id===id)?.name||'').filter(Boolean).map(esc).join(', ')||'Não vinculados'}</small></div>${canWrite()?`<button class="sf-module-danger" data-sf-action="delete-plan" data-id="${esc(p.id)}">Excluir</button>`:''}</div><p>${esc(p.sessions)}</p></article>`).join(''):'<div class="sf-module-empty">Nenhum plano criado. Cadastre rotinas específicas por posição e objetivo.</div>')}`)}
 function renderExercises(){
  const isAdmin=window.SF_AUTH_USER?.role==="admin";
  const isOnline=!!window.SF_CLOUD_READY&&!!window.SF_DATA;
  const demoMode=!window.SF_AUTH_USER||window.SF_AUTH_USER.demo;
  const categories=["Fundamentos","Drible","Passe","Finalização","Arremesso","Defesa","Preparação física","Tática"];
  page('exercises',`${panel('Biblioteca de exercícios',`<div class="sf-module-tools"><input id="sfExerciseSearch" type="search" placeholder="Buscar por nome, categoria ou instrução"><select id="sfExerciseCategory"><option value="">Todas as categorias</option>${categories.map(x=>`<option>${esc(x)}</option>`).join('')}</select></div><div id="sfExerciseList"><div class="sf-module-empty">Carregando biblioteca…</div></div>`)}${isAdmin?panel('Publicar material do Santa Força',`<form data-sf-form="exercise" class="sf-module-form-grid">${field('Nome do exercício','', 'text','','name="name" required maxlength="100"')}<label>Modalidade<select name="modality"><option>Basquete</option><option>Futsal</option><option>Vôlei</option><option>Preparação física</option><option>Multiesportivo</option></select></label><label>Categoria<select name="category">${categories.map(x=>`<option>${esc(x)}</option>`).join('')}</select></label>${field('Duração estimada','', 'text','10 min','name="duration" maxlength="40"')}<label>Posições ou grupos indicados<select name="positions"><option>Todas</option><option>Armador</option><option>Ala-armador</option><option>Ala</option><option>Ala-pivô</option><option>Pivô</option></select></label><label class="wide">Descrição e orientação<textarea name="description" required maxlength="1200" placeholder="Explique a organização e os pontos de atenção."></textarea></label><label class="wide">Vídeo demonstrativo (MP4, WEBM ou MOV · até 50 MB)<input type="file" name="videoFile" accept="video/mp4,video/webm,video/quicktime" capture="environment"></label><label class="wide">Ou link externo de vídeo (opcional)<input name="videoUrl" type="url" placeholder="https://..."></label><div class="wide"><button class="sf-module-action" type="submit">Publicar na biblioteca</button></div></form>`):''}<div class="sf-module-note">${isOnline?'Os atletas autenticados podem consultar os exercícios publicados. O envio e a edição são exclusivos do administrador.':'A biblioteca compartilhada aparece após conectar e sincronizar com o Supabase. Os exemplos locais abaixo são apenas demonstrativos.'}</div>`);
  const search=$('sfExerciseSearch'),cat=$('sfExerciseCategory'),box=$('sfExerciseList');
  let items=[];
  const draw=()=>{
    if(!box||!box.isConnected)return;
    const term=(search?.value||'').toLowerCase(),category=cat?.value||'';
    const filtered=items.filter(x=>(!category||x.category===category)&&[x.name,x.modality,x.category,x.description,x.positions].join(' ').toLowerCase().includes(term));
    box.innerHTML=filtered.length?filtered.map(x=>`<article class="sf-module-row"><div class="sf-exercise-copy"><strong>${esc(x.name)}</strong><small>${esc(x.modality||'Modalidade não informada')} · ${esc(x.category)} · ${esc(x.duration||'Duração não informada')} · ${esc(x.positions||'Todas')}</small><p>${esc(x.description||'')}</p>${x.videoUrl?`<video controls playsinline preload="metadata" class="sf-exercise-video" src="${esc(x.videoUrl)}"></video>`:''}${x.externalUrl?`<a class="sf-doc-link" href="${esc(x.externalUrl)}" target="_blank" rel="noopener">Abrir vídeo externo ↗</a>`:''}${x.demo?'<small>Exemplo demonstrativo — não é orientação oficial cadastrada pela equipe.</small>':''}</div>${isAdmin&&!x.demo?`<button class="sf-module-danger" data-sf-action="delete-exercise" data-id="${esc(x.id)}" data-cloud="${x.cloud?'true':'false'}" data-video-path="${esc(x.videoPath||'')}">Excluir</button>`:''}</article>`).join(''):'<div class="sf-module-empty">Nenhum exercício publicado corresponde à busca.</div>';
  };
  search?.addEventListener('input',draw);cat?.addEventListener('change',draw);
  if(isOnline){
    window.SF_DATA.list('exercise_library',{order:{column:'created_at',ascending:false}}).then(async rows=>{
      items=await Promise.all((rows||[]).filter(x=>x.is_published||isAdmin).map(async x=>({id:x.id,name:x.name,modality:x.modality||'',category:x.category,duration:x.duration,positions:x.positions,description:x.description,externalUrl:x.video_url||'',videoPath:x.video_path||'',videoUrl:x.video_path?await window.SF_DATA.createSignedUrl(x.video_path,3600).catch(()=>null):'',cloud:true})));
      draw();
    }).catch(err=>{if(box&&box.isConnected)box.innerHTML=`<div class="sf-module-empty">Não foi possível carregar a biblioteca compartilhada: ${esc(err.message||err)}</div>`});
  }else if(demoMode){
    items=[...exerciseSeed.map(x=>({...x,demo:true})),...read('sf-exercises-custom',[]).map(x=>({...x,demo:true}))];
    draw();
  }else if(box){
    box.innerHTML='<div class="sf-module-empty">Aguardando a conexão segura com o Supabase. Reabra esta área depois da sincronização.</div>';
  }
}
 function renderLineup(){
  const list=athletes(),allGames=games(),isAdmin=window.SF_AUTH_USER?.role==='admin',isOnline=!!window.SF_CLOUD_READY&&!!window.SF_DATA;
  const eventOptions=allGames.map(g=>`<option value="${esc(g.id)}">${esc(g.date||'Data não informada')} · ${esc(g.opponent||'Partida')}</option>`).join('');
  const formMarkup=isAdmin?panel('Montar escalação para um evento',`<form data-sf-form="lineup" class="sf-module-form-grid"><label class="wide">Evento do calendário<select name="gameId" required><option value="">Selecione a partida ou competição</option>${eventOptions}</select></label>${field('Nome da escalação','', 'text','','name="title" required maxlength="100" placeholder="Ex.: Equipe titular"')}<div class="sf-module-form-grid wide"><label>Armador<select name="p1" required>${optionsAthletes()}</select></label><label>Ala-armador<select name="p2" required>${optionsAthletes()}</select></label><label>Ala<select name="p3" required>${optionsAthletes()}</select></label><label>Ala-pivô<select name="p4" required>${optionsAthletes()}</select></label><label>Pivô<select name="p5" required>${optionsAthletes()}</select></label></div><label class="wide">Reservas<select name="bench" multiple size="4" data-sf-keep-native="1" data-no-custom-select>${list.map(a=>`<option value="${esc(a.id)}">${esc(a.name)}</option>`).join('')}</select></label><p class="sf-module-instructions">Escolha primeiro o evento. Os cinco titulares devem ser atletas diferentes. Para selecionar várias reservas, toque em cada nome.</p><div class="wide"><button class="sf-module-action" ${!list.length||!allGames.length||(!isOnline&&window.SF_AUTH_USER&&!window.SF_AUTH_USER.demo)?'disabled':''}>Salvar escalação vinculada</button></div></form>`):'';
  page('lineup',`${!allGames.length?'<div class="sf-module-note">Cadastre primeiro um amistoso ou competição no calendário para liberar a escalação vinculada.</div>':''}${formMarkup}${panel('Escalações por evento',`<div id="sfLineupList" class="sf-module-list"><div class="sf-module-empty">Carregando escalações…</div></div>`)}<div class="sf-module-note">Cada escalação fica associada ao evento selecionado. A área não cria uma partida separada.</div>`);
  const target=$('sfLineupList');
  const renderList=rows=>{
    if(!target)return;
    target.innerHTML=rows.length?rows.slice().reverse().map(x=>{
      const starters=x.starters||x.players||[],bench=x.bench||[],g=allGames.find(y=>y.id===(x.game_id||x.gameId));
      const starterNames=starters.map(id=>esc(list.find(a=>a.id===id)?.name||'Atleta')).join(' · ');
      const benchNames=bench.map(id=>esc(list.find(a=>a.id===id)?.name||'Atleta')).join(' · ');
      return `<article class="sf-module-row"><div><strong>${esc(x.title)}</strong><small>Evento: ${esc(g?.opponent||'Evento do calendário')} · ${esc(g?.date||'')}</small><small>Titulares: ${starterNames||`${starters.length} atletas`}</small><small>Reservas: ${benchNames||`${bench.length} atletas`}</small></div>${isAdmin&&x.cloud?`<button class="sf-module-danger" data-sf-action="delete-lineup" data-id="${esc(x.id)}" data-cloud="true">Excluir</button>`:''}</article>`;
    }).join(''):'<div class="sf-module-empty">Nenhuma escalação vinculada a evento.</div>';
  };
  if(isOnline){
    window.SF_DATA.list('team_lineups',{order:{column:'created_at',ascending:false}}).then(rows=>renderList((rows||[]).map(x=>({...x,cloud:true})))).catch(err=>{if(target)target.innerHTML=`<div class="sf-module-empty">Não foi possível carregar as escalações: ${esc(err.message||err)}</div>`});
  }else if(!window.SF_AUTH_USER||window.SF_AUTH_USER.demo){
    renderList(read('sf-lineups',[]));
  }else if(target)target.innerHTML='<div class="sf-module-empty">Aguardando conexão segura com o Supabase.</div>';
}
 
function renderCompetitions(){const all=moduleData('competitions'),allGames=games();page('competitions',`${canWrite()?panel('Cadastrar competição',`<form data-sf-form="competition" class="sf-module-form-grid">${field('Nome do campeonato','', 'text','','name="title" required placeholder="Ex.: Copa Santa Força"')}${field('Temporada','', 'text',String(new Date().getFullYear()),'name="season"')}<label>Formato<select name="format"><option>Fase de grupos</option><option>Pontos corridos</option><option>Mata-mata</option><option>Amistosos</option></select></label><label>Estado<select name="status"><option>Em andamento</option><option>Programada</option><option>Encerrada</option></select></label><label class="wide">Equipes participantes<textarea name="teams" placeholder="Separe os nomes por vírgula"></textarea></label><div class="wide"><button class="sf-module-action">Salvar competição</button></div></form>`):''}${canWrite()?competitionLinkPanel(all,allGames):''}${panel('Competições e classificação',all.length?all.slice().reverse().map(c=>{const matches=allGames.filter(g=>g.competitionId===c.id&&g.us!==null&&g.them!==null),stats={gp:0,w:0,d:0,l:0,pf:0,pa:0};matches.forEach(g=>{stats.gp++;stats.pf+=Number(g.us)||0;stats.pa+=Number(g.them)||0;const us=Number(g.us)||0,them=Number(g.them)||0;if(us>them)stats.w++;else if(us===them)stats.d++;else stats.l++});const opponents=[...new Set(matches.map(g=>g.opponent))];return `<article class="sf-module-panel"><div class="sf-module-row"><div><strong>${esc(c.title)} · ${esc(c.season||'')}</strong><small>${esc(c.format)} · ${esc(c.status)} · ${matches.length} partidas registradas</small></div>${canWrite()?`<button class="sf-module-danger" data-sf-action="delete-competition" data-id="${esc(c.id)}">Excluir</button>`:''}</div><div class="sf-module-table-wrap"><table class="sf-module-table"><thead><tr><th>EQUIPE</th><th>J</th><th>V</th><th>E</th><th>D</th><th>PP</th><th>PC</th></tr></thead><tbody><tr><td>Santa Força</td><td>${stats.gp}</td><td>${stats.w}</td><td>${stats.d}</td><td>${stats.l}</td><td>${stats.pf}</td><td>${stats.pa}</td></tr>${opponents.map(name=>`<tr><td>${esc(name)}</td><td>${matches.filter(g=>g.opponent===name).length}</td><td>—</td><td>—</td><td>—</td><td>—</td><td>—</td></tr>`).join('')}</tbody></table></div><small class="muted">A classificação completa de adversários exige registrar os resultados de cada jogo do campeonato.</small></article>`}).join(''):'<div class="sf-module-empty">Nenhuma competição cadastrada. Cadastre uma para associar partidas ao histórico.</div>')}`)}
 function renderLiveScore(){
  const m=currentLiveMatch(),gs=games(),write=canWrite();
  const options=gs.map(g=>`<option value="${esc(g.id)}">${esc(g.date||'Data não informada')} · ${esc(g.opponent||'Partida')}${g.status==='Ao vivo'?' · AO VIVO':''}</option>`).join('');
  const startPanel=panel('Iniciar placar de um evento',`<form data-sf-form="live-start" class="sf-module-form-grid"><label class="wide">Evento do calendário<select name="gameId" required><option value="">Selecione um amistoso ou competição</option>${options}</select></label><label class="wide">Período<select name="period"><option>1º quarto</option><option>2º quarto</option><option>3º quarto</option><option>4º quarto</option><option>Prorrogação</option></select></label><div class="wide"><button class="sf-module-action" ${gs.length?'':'disabled'}>Iniciar placar</button></div></form>${isCloudUser()?'<div class="sf-module-note">Cada ponto é gravado na nuvem (game_score_events) e chega em tempo real aos outros aparelhos.</div>':''}`);
  const scoreButtons=side=>write?`<div class="sf-score-actions"><button data-sf-action="score-${side}" data-points="1">+1</button><button data-sf-action="score-${side}" data-points="2">+2</button><button data-sf-action="score-${side}" data-points="3">+3</button><button data-sf-action="score-${side}" data-points="-1">−1</button></div>`:'';
  const periodControl=write&&isCloudUser()?`<label>Período atual<select id="sfLivePeriod">${['1º quarto','2º quarto','3º quarto','4º quarto','Prorrogação'].map(p=>`<option ${p===(m.period||'1º quarto')?'selected':''}>${p}</option>`).join('')}</select></label>`:'';
  const livePanel=m?panel('Partida em andamento',`<div class="sf-module-note">Evento vinculado: <strong>${esc(m.opponent)}</strong> · ${esc(m.date||'')}${m.pending?' · há ponto(s) aguardando sincronização (sem internet)':''}</div><div class="sf-scoreboard"><div class="sf-score-side"><small>SANTA FORÇA</small><strong id="sfHomeScore">${m.home}</strong>${scoreButtons('home')}</div><div class="sf-score-side"><small>${esc((m.opponent||'ADVERSÁRIO').toUpperCase())}</small><strong id="sfAwayScore">${m.away}</strong>${scoreButtons('away')}</div></div><p class="muted">${esc(m.period||'1º quarto')} · ${isCloudUser()?'Placar compartilhado em tempo real; ao finalizar, o resultado fica gravado no evento do calendário.':'Demonstração local: o resultado será salvo no evento ao finalizar.'}</p>${periodControl}${write?`<div class="sf-module-tools"><button class="sf-module-action" data-sf-action="finish-live">Finalizar e atualizar calendário</button><button class="sf-module-danger" data-sf-action="cancel-live">Cancelar placar</button></div>`:'<div class="sf-module-note">Você acompanha o placar em tempo real; quem atualiza os pontos é o administrador.</div>'}`):'';
  const compName=id=>moduleData('competitions').find(c=>c.id===id)?.title||'';
  page('live-score',`${m?livePanel:(write?startPanel:panel('Placar ao vivo','<div class="sf-module-empty">Nenhuma partida ao vivo no momento. Quando o administrador iniciar o placar, ele aparece aqui em tempo real.</div>'))}${panel('Histórico de partidas',gs.length?gs.slice().sort((a,b)=>(b.date||'').localeCompare(a.date||'')).map(g=>`<div class="sf-module-row"><div><strong>${esc(g.opponent||'Partida')}</strong><small>${esc(g.date||'')} · ${esc(g.place||'Local não informado')}${g.competitionId&&compName(g.competitionId)?` · ${esc(compName(g.competitionId))}`:''}${g.status==='Ao vivo'?' · AO VIVO':''}</small><small>Placar: ${g.us==null||g.them==null?'A definir':`${g.us} × ${g.them}`}</small></div></div>`).join(''):'<div class="sf-module-empty">Nenhum evento cadastrado no calendário.</div>')}`);
  $('sfLivePeriod')?.addEventListener('change',async e=>{
   const match=currentLiveMatch();if(!match)return;
   const period=e.target.value;
   try{
    requireCloudAdmin('alterar o período');
    await window.SF_DATA.update('games',match.gameId,{current_period:period});
    setLiveMatch({...match,period});notify(`Período atualizado: ${period}.`);renderLiveScore();
   }catch(err){notify(err.message||'Não foi possível atualizar o período.');renderLiveScore()}
  });
 }
 function compressImage(file){return new Promise((resolve,reject)=>{const r=new FileReader();r.onerror=reject;r.onload=()=>{const im=new Image();im.onerror=reject;im.onload=()=>{const scale=Math.min(1,1000/Math.max(im.width,im.height));const c=document.createElement('canvas');c.width=Math.round(im.width*scale);c.height=Math.round(im.height*scale);c.getContext('2d').drawImage(im,0,0,c.width,c.height);resolve(c.toDataURL('image/jpeg',.72))};im.src=r.result};r.readAsDataURL(file)})}
 function compressImageBlob(file){return new Promise((resolve,reject)=>{const r=new FileReader();r.onerror=reject;r.onload=()=>{const im=new Image();im.onerror=reject;im.onload=()=>{const scale=Math.min(1,1600/Math.max(im.width,im.height));const c=document.createElement('canvas');c.width=Math.round(im.width*scale);c.height=Math.round(im.height*scale);c.getContext('2d').drawImage(im,0,0,c.width,c.height);c.toBlob(b=>b?resolve(b):reject(new Error('Não foi possível comprimir a imagem.')),'image/jpeg',.8)};im.src=r.result};r.readAsDataURL(file)})}
 function renderGallery(){const all=moduleData('gallery');page('gallery',`${canWrite()?panel('Adicionar foto',`<label>Selecionar imagem<input id="sfGalleryFile" type="file" accept="image/*"></label><div class="sf-module-note">Foto comprimida e enviada ao armazenamento privado da nuvem, visível só para a equipe autenticada.</div>`):''}${canWrite()?panel('Adicionar vídeo',`<form data-sf-form="gallery-video" class="sf-module-form-grid">${field('Título do vídeo','', 'text','','name="title" required maxlength="70" placeholder="Ex.: Melhores momentos do jogo"')}<label class="wide">Link público do vídeo<input name="url" type="url" placeholder="https://youtu.be/..." required></label><div class="wide"><button class="sf-module-action">Adicionar vídeo</button></div></form><div class="sf-module-note">Use um link HTTPS de YouTube, Vimeo ou arquivo MP4 hospedado. O vídeo permanece no serviço de origem; o link fica salvo na nuvem.</div>`):''}${panel('Galeria da equipe',all.length?`<div class="sf-gallery-grid">${all.slice().reverse().map(x=>x.kind==='video'?`<div class="sf-gallery-item sf-gallery-video"><a href="${esc(x.url)}" target="_blank" rel="noopener noreferrer"><span>▶</span><small>${esc(x.name)}</small></a>${canWrite()?`<button type="button" title="Excluir vídeo" data-sf-action="delete-gallery" data-id="${esc(x.id)}">×</button>`:''}</div>`:`<div class="sf-gallery-item">${x.signedUrl||x.data?`<img src="${esc(x.signedUrl||x.data)}" alt="${esc(x.name)}" loading="lazy">`:`<div class="sf-gallery-video" style="height:100%"><a><small>${esc(x.name)}<br>Sem conexão para abrir a foto da nuvem.</small></a></div>`}${canWrite()?`<button type="button" title="Excluir foto" data-sf-action="delete-gallery" data-id="${esc(x.id)}">×</button>`:''}</div>`).join('')}</div>`:'<div class="sf-module-empty">Nenhuma foto ou vídeo adicionado.</div>')}`);$('sfGalleryFile')?.addEventListener('change',async e=>{const f=e.target.files?.[0];e.target.value='';if(!f)return;if(!f.type.startsWith('image/')){notify('Selecione uma imagem.');return}if(f.size>10*1024*1024){notify('A imagem original deve ter até 10 MB.');return}try{
   if(isCloudUser()){
    requireCloudAdmin('enviar fotos');
    if(!navigator.onLine)throw new Error('Sem internet: a foto NÃO foi enviada. Tente de novo com conexão.');
    notify('Enviando foto para a nuvem…');
    const blob=await compressImageBlob(f);
    const file=new File([blob],f.name.replace(/\.[^.]+$/,'')+'.jpg',{type:'image/jpeg'});
    const up=await window.SF_DATA.uploadPrivate(file,'gallery');
    try{
     const row={id:newUuid(),kind:'image',storage_path:up.path,external_url:null,file_name:up.fileName,mime_type:up.mimeType,file_size:up.fileSize,caption:f.name,uploaded_by:window.SF_AUTH_USER.id};
     await window.SF_DATA.upsert('team_media',row,'id');
     const item={...MAP_FROM_CLOUD.gallery(row),signedUrl:await window.SF_DATA.createSignedUrl(up.path,3600).catch(()=>''),cloud:true};
     if(item.signedUrl)cloudState.signed[item.id]=item.signedUrl;
     setModuleData('gallery',[...moduleData('gallery'),item]);
     notify('Foto enviada para a galeria da nuvem.');renderGallery();
    }catch(err){await window.SF_DATA.removePrivate(up.path).catch(()=>{});throw err}
   }else{
    const data=await compressImage(f),next=read('sf-gallery',[]);next.push({id:uid(),name:f.name,data,kind:'image',createdAt:new Date().toISOString()});if(next.length>40)next.shift();if(write('sf-gallery',next)){notify('Foto adicionada à galeria (demonstração local).');renderGallery()}
   }
  }catch(err){notify(err.message||'Não foi possível enviar a imagem. Nada foi dado como salvo.')}})}
 function renderDocuments(){const all=moduleData('documents');page('documents',`${canWrite()?panel('Adicionar documento',`<label>Selecionar arquivo<input id="sfDocumentFile" type="file" accept=".pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.txt,.csv"></label><div class="sf-module-note">Limite por arquivo: 10 MB. Documento enviado ao armazenamento privado da nuvem, visível só para a equipe autenticada.</div>`):''}${panel('Arquivos salvos',all.length?all.slice().reverse().map(x=>`<div class="sf-module-row"><div><strong>${esc(x.name)}</strong><small>${((x.size||0)/1024).toFixed(1)} KB · ${esc(x.date)}${x.description?' · '+esc(x.description):''}</small>${x.signedUrl||x.data?`<a class="sf-doc-link" href="${esc(x.signedUrl||x.data)}" download="${esc(x.name)}" target="_blank" rel="noopener">Baixar documento ↗</a>`:'<small>Sem conexão para baixar o documento da nuvem.</small>'}</div>${canWrite()?`<button class="sf-module-danger" data-sf-action="delete-document" data-id="${esc(x.id)}">Excluir</button>`:''}</div>`).join(''):'<div class="sf-module-empty">Nenhum documento salvo.</div>')}`);$('sfDocumentFile')?.addEventListener('change',async e=>{const f=e.target.files?.[0];e.target.value='';if(!f)return;if(f.size>10*1024*1024){notify('Arquivo acima do limite de 10 MB.');return}try{
   if(isCloudUser()){
    requireCloudAdmin('enviar documentos');
    if(!navigator.onLine)throw new Error('Sem internet: o documento NÃO foi enviado. Tente de novo com conexão.');
    notify('Enviando documento para a nuvem…');
    const mimeByExt={pdf:'application/pdf',doc:'application/msword',docx:'application/vnd.openxmlformats-officedocument.wordprocessingml.document',xls:'application/vnd.ms-excel',xlsx:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',ppt:'application/vnd.ms-powerpoint',pptx:'application/vnd.openxmlformats-officedocument.presentationml.presentation',txt:'text/plain',csv:'text/csv'};
    const ext=(f.name.split('.').pop()||'').toLowerCase();
    const file=f.type?f:new File([f],f.name,{type:mimeByExt[ext]||'application/octet-stream'});
    const up=await window.SF_DATA.uploadPrivate(file,'documents');
    try{
     const row={id:newUuid(),storage_path:up.path,file_name:up.fileName,mime_type:up.mimeType,file_size:up.fileSize,description:'',uploaded_by:window.SF_AUTH_USER.id};
     await window.SF_DATA.upsert('team_documents',row,'id');
     const item={...MAP_FROM_CLOUD.documents({...row,created_at:new Date().toISOString()}),signedUrl:await window.SF_DATA.createSignedUrl(up.path,3600).catch(()=>''),cloud:true};
     if(item.signedUrl)cloudState.signed[item.id]=item.signedUrl;
     setModuleData('documents',[...moduleData('documents'),item]);
     notify('Documento enviado para a nuvem.');renderDocuments();
    }catch(err){await window.SF_DATA.removePrivate(up.path).catch(()=>{});throw err}
   }else{
    if(f.size>450*1024){notify('Na demonstração local o limite é 450 KB. Entre com a conta da equipe para enviar até 10 MB para a nuvem.');return}
    const data=await new Promise((resolve,reject)=>{const r=new FileReader();r.onload=()=>resolve(r.result);r.onerror=reject;r.readAsDataURL(f)});
    const next=read('sf-documents',[]);next.push({id:uid(),name:f.name,type:f.type||'application/octet-stream',size:f.size,date:dateNow(),data});
    if(write('sf-documents',next)){notify('Documento salvo nesta demonstração local.');renderDocuments()}
   }
  }catch(err){notify(err.message||'Não foi possível enviar o documento. Nada foi dado como salvo.')}})}
 function renderAssistant(){
  page('assistant',`${panel('Assistente esportivo Santa Força',`<p class="sf-module-note">Este assistente consulta apenas materiais e informações cadastrados oficialmente no aplicativo. Não substitui o treinador e não inventa instruções ou regras ausentes da biblioteca.</p><form data-sf-form="assistant" class="sf-module-form-grid"><label class="wide">Sua dúvida<input name="question" type="text" maxlength="500" required placeholder="Ex.: Como executar o passe em movimento?"></label><div class="wide"><button class="sf-module-action">Consultar conteúdo do projeto</button></div></form><div id="sfAssistantAnswer" class="sf-module-answer" aria-live="polite">Faça uma pergunta sobre exercícios, treinamentos ou próximos eventos.</div>`)}${panel('O que posso consultar',`<ul class="sf-module-list"><li>Exercícios e demonstrações publicados pela equipe.</li><li>Treinamentos cadastrados na agenda.</li><li>Amistosos, competições e eventos do calendário.</li><li>Regulamentos e orientações quando estiverem publicados no conteúdo oficial.</li></ul>`)}`);
}
async function answerAssistant(question){
  const box=$('sfAssistantAnswer');if(!box)return;
  const q=String(question||'').trim().toLowerCase();
  if(!q){box.textContent='Digite uma pergunta para consultar o conteúdo do projeto.';return}
  box.textContent='Consultando os conteúdos oficiais…';
  const online=!!window.SF_CLOUD_READY&&!!window.SF_DATA;
  const trainings=(getCore().trainings||[]).filter(x=>x.date&&x.date>=dateNow()).sort((a,b)=>a.date.localeCompare(b.date));
  const events=games().filter(x=>x.date&&x.date>=dateNow()).sort((a,b)=>a.date.localeCompare(b.date));
  let exercises=[];
  if(online){
    try{exercises=await window.SF_DATA.list('exercise_library',{order:{column:'created_at',ascending:false}})}catch(e){box.textContent='Não foi possível consultar a biblioteca compartilhada. Verifique a conexão com o Supabase.';return}
  }
  if(/regra|regulamento|pontua|falta|tempo de jogo|arbitrag/.test(q)){
    box.textContent='Não encontrei um regulamento ou orientação oficial de regras publicado na base compartilhada do Santa Força. Para evitar uma regra incorreta, confirme com o treinador e publique o regulamento oficial para consulta no aplicativo.';
    return;
  }
  if(/trein|agenda|hor[aá]rio|pr[oó]xim|atividade|evento|amistoso|compet/.test(q)){
    const lines=[...trainings.slice(0,5).map(t=>`Treinamento: ${t.name} — ${t.date}${t.time?' às '+t.time:''}${t.place?' · '+t.place:''}`),...events.slice(0,5).map(g=>`Evento: ${g.opponent} — ${g.date}${g.time?' às '+g.time:''}${g.place?' · '+g.place:''}`)];
    box.textContent=lines.length?`Próximas atividades cadastradas:\n${lines.join('\n')}`:'Não há treinamentos ou eventos futuros cadastrados no calendário.';
    return;
  }
  const terms=q.split(/[^a-z0-9áéíóúãõç]+/).filter(x=>x.length>2);
  const matches=exercises.filter(x=>[x.name,x.category,x.modality,x.positions,x.description].join(' ').toLowerCase().includes(q)||terms.some(t=>[x.name,x.category,x.modality,x.positions,x.description].join(' ').toLowerCase().includes(t))).slice(0,3);
  if(matches.length){
    const parts=[];
    for(const x of matches){
      let media='';
      if(x.video_path){try{media=await window.SF_DATA.createSignedUrl(x.video_path,3600)}catch{}}
      parts.push(`${x.name} (${x.modality||'Modalidade não informada'} · ${x.category})\n${x.description||'Sem descrição cadastrada.'}\nDuração: ${x.duration||'não informada'} · Indicação: ${x.positions||'Todas'}${media?'\nVídeo demonstrativo disponível na biblioteca.':''}${x.video_url?'\nLink externo cadastrado.':''}`);
    }
    box.textContent=parts.join('\n\n')+'\n\nAs informações acima vêm dos registros publicados pelo Santa Força. Siga as orientações publicadas e as orientações presenciais da equipe.';
    return;
  }
  if(/atleta|jogador|perfil|posi[cç][aã]o/.test(q)){
    box.textContent=`O cadastro principal reúne ${athletes().length} atleta(s) disponíveis nesta sessão. Para ver os dados individuais, acesse Atletas e abra o perfil correspondente.`;
    return;
  }
  box.textContent=online?'Não encontrei conteúdo oficial correspondente à pergunta. Consulte a biblioteca de exercícios ou peça à equipe que publique a orientação para que o assistente passe a reconhecê-la.':'A consulta de conteúdos oficiais depende da conexão com o Supabase. Entre na sua conta e tente novamente.';
}
 function renderReminders(){const all=moduleData('reminders'),trainingOptions=(getCore().trainings||[]).map(t=>`<option>${esc(t.name)}</option>`).join('');page('reminders',`${canWrite()?panel('Criar lembrete',`<form data-sf-form="reminder" class="sf-module-form-grid">${field('Título do aviso','', 'text','','name="title" required placeholder="Ex.: Treino amanhã"')}<label>Tipo<select name="kind"><option>Treinamento</option><option>Partida</option><option>Convocação</option><option>Comunicado</option><option>Outro</option></select></label>${field('Data','', 'date',dateNow(),'name="date" required')}${field('Horário','', 'time','','name="time"')}<label>Atividade relacionada<select name="related"><option value="">Nenhuma</option>${trainingOptions}</select></label><label>Destino<select name="athleteId"><option value="">Toda a equipe</option>${athletes().map(a=>`<option value="${esc(a.id)}">Só ${esc(a.name)}</option>`).join('')}</select></label><label class="wide">Mensagem<textarea name="body" maxlength="300" placeholder="Informação que deve aparecer no lembrete"></textarea></label><div class="wide"><button class="sf-module-action">Salvar lembrete</button></div></form>`):''}${panel('Lembretes cadastrados',all.length?all.slice().sort((a,b)=>(a.date||'').localeCompare(b.date||'')).map(x=>`<div class="sf-module-row"><div><strong>${esc(x.title)}</strong><small>${esc(x.kind)} · ${esc(x.date)} ${esc(x.time||'')} · ${esc(x.body||x.related||'')}</small><small>${x.athleteId?'Para: '+esc(athletes().find(a=>a.id===x.athleteId)?.name||'atleta'):'Para toda a equipe'}${x.pending?' · aguardando sincronização':''}</small><small>${x.date<dateNow()?'Data passada':x.date===dateNow()?'Agendado para hoje':'Agendado'}</small></div>${canWrite()?`<button class="sf-module-danger" data-sf-action="delete-reminder" data-id="${esc(x.id)}">Excluir</button>`:''}</div>`).join(''):'<div class="sf-module-empty">Nenhum lembrete cadastrado.</div>')}<div class="sf-module-note">Lembretes salvos na nuvem: aparecem para a equipe (ou só para o atleta escolhido) e somem sozinhos 24 horas depois que o ADM manda. Notificação push em segundo plano ainda não existe — o aviso aparece dentro do app.</div>`)}
 function render(id){switch(id){case'sports-hub':renderHub();break;case'performance':renderPerformance();break;case'assessments':renderAssessments();break;case'training-plans':renderPlans();break;case'exercises':renderExercises();break;case'lineup':renderLineup();break;case'live-score':renderLiveScore();break;case'competitions':renderCompetitions();break;case'gallery':renderGallery();break;case'documents':renderDocuments();break;case'assistant':renderAssistant();break;case'reminders':renderReminders();break}}
 // ---- Gravações dos módulos -----------------------------------------
 async function addModuleRecord(name,row,label,renderFn){
  const where=await cloudUpsert(name,row,label);
  const item={...MAP_FROM_CLOUD[name](row),pending:where==='queued'};
  setModuleData(name,[...moduleData(name).filter(x=>x.id!==item.id),item]);
  notify(savedMessage(where,label));renderFn();
  return where;
 }
 async function deleteModuleRecord(name,id,label,renderFn){
  const item=moduleData(name).find(x=>x.id===id);
  if(isCloudUser()){
   requireCloudAdmin(`excluir ${label}`);
   if((name==='gallery'||name==='documents')&&item?.storagePath){
    if(!navigator.onLine)throw new Error('Sem internet: o arquivo da nuvem não foi excluído. Tente de novo com conexão.');
    await window.SF_DATA.removePrivate(item.storagePath);
   }
   const where=await cloudRemove(name,id,label);
   setModuleData(name,moduleData(name).filter(x=>x.id!==id));
   notify(where==='queued'?`${label} será excluído da nuvem quando a conexão voltar (pendente).`:`${label} excluído da nuvem.`);
  }else{
   write(MODULES[name].key,read(MODULES[name].key,[]).filter(x=>x.id!==id));
   notify(`${label} excluído desta demonstração local.`);
  }
  renderFn();
 }
 async function startLive(v){
  const game=games().find(g=>g.id===v.gameId);
  if(!game){notify('Selecione um evento cadastrado no calendário.');return}
  if(!isCloudUser()){
   if(liveMatchLocal()){notify('Já existe uma partida em andamento.');return}
   setLiveMatch({gameId:game.id,opponent:game.opponent,place:game.place||'',date:game.date,period:v.period,competitionId:game.competitionId||'',home:Number(game.us)||0,away:Number(game.them)||0,startedAt:new Date().toISOString()});
   notify('Placar iniciado nesta demonstração local.');renderLiveScore();return;
  }
  requireCloudAdmin('iniciar o placar');
  await mergeGamesExtra();
  const extra=cloudState.gameExtra[game.id]||{};
  if(extra.status==='Ao vivo'){
   const score=await fetchLiveScore(game.id);
   setLiveMatch({gameId:game.id,opponent:game.opponent,place:game.place||'',date:game.date,period:extra.current_period||v.period,competitionId:extra.competition_id||'',home:score.home,away:score.away,baseHome:score.baseHome,baseAway:score.baseAway,pending:score.pending>0});
   notify('Placar ao vivo retomado da nuvem.');renderLiveScore();return;
  }
  const baseHome=game.us==null?null:Number(game.us),baseAway=game.them==null?null:Number(game.them);
  const changes={status:'Ao vivo',current_period:v.period,live_base_home:baseHome,live_base_away:baseAway,home_score:baseHome||0,away_score:baseAway||0};
  let queued=false;
  try{await window.SF_DATA.update('games',game.id,changes)}
  catch(e){
   if(!isNetworkError(e))throw e;
   queuePending({op:'update',table:'games',id:game.id,changes,label:'início do placar ao vivo'});queued=true;
  }
  cloudState.gameExtra[game.id]={...extra,...changes,competition_id:extra.competition_id||null};
  setLiveMatch({gameId:game.id,opponent:game.opponent,place:game.place||'',date:game.date,period:v.period,competitionId:extra.competition_id||game.competitionId||'',home:baseHome||0,away:baseAway||0,baseHome,baseAway,pending:queued,startedAt:new Date().toISOString()});
  notify(queued?'Placar iniciado SEM internet: pendente de sincronização.':'Placar ao vivo iniciado na nuvem — os pontos chegam em tempo real à equipe.');
  renderLiveScore();
 }
 async function scoreLive(side,points){
  const m=currentLiveMatch();if(!m)return;
  const next=Math.max(0,Math.min(300,(Number(m[side])||0)+points));
  if(next===(Number(m[side])||0)){notify('Placar já está no limite para essa correção.');return}
  if(!isCloudUser()){
   setLiveMatch({...m,[side]:next});renderLiveScore();return;
  }
  requireCloudAdmin('atualizar o placar');
  const row={id:newUuid(),game_id:m.gameId,side,points,period:m.period||'',recorded_by:window.SF_AUTH_USER.id};
  let queued=false;
  try{await window.SF_DATA.upsert('game_score_events',row,'id')}
  catch(e){
   if(!isNetworkError(e))throw e;
   queuePending({op:'upsert',table:'game_score_events',row,label:'ponto do placar ao vivo'});queued=true;
  }
  const updated={...m,[side]:next,pending:queued||m.pending};
  setLiveMatch(updated);
  // Espelha o placar atual no evento (best effort; a soma dos eventos
  // continua sendo a fonte oficial ao reabrir/recarregar).
  const mirror={home_score:updated.home,away_score:updated.away,current_period:updated.period||'',status:'Ao vivo'};
  if(queued)queuePending({op:'update',table:'games',id:m.gameId,changes:mirror,label:'placar no evento'});
  else window.SF_DATA.update('games',m.gameId,mirror).catch(e=>console.warn('Santa Força: espelho do placar',e));
  if(queued)notify('Ponto guardado neste aparelho SEM internet — pendente de sincronização.');
  renderLiveScore();
 }
 async function finishLive(){
  const m=currentLiveMatch();if(!m)return;
  if(!isCloudUser()){
   if(!games().some(g=>g.id===m.gameId)){notify('O evento vinculado não está mais no calendário; placar mantido.');return}
   const next=games().map(g=>g.id===m.gameId?{...g,us:Number(m.home)||0,them:Number(m.away)||0}:g);
   if(write('sf-games',next)){if(window.SF_APP_DATA?.games)window.SF_APP_DATA.games=next;setLiveMatch(null);notify('Resultado atualizado no evento (demonstração local).');renderLiveScore();window.sfEnhancements?.renderGames?.()}
   return;
  }
  requireCloudAdmin('finalizar o placar');
  if(!navigator.onLine)throw new Error('Sem internet: o placar foi mantido e nada foi finalizado na nuvem. Finalize quando a conexão voltar.');
  await flushPending();
  if(pendingQueue().some(op=>op.table==='game_score_events'&&op.row?.game_id===m.gameId))
   throw new Error('Ainda há pontos pendentes de sincronização; o placar foi mantido. Tente finalizar de novo em instantes.');
  await mergeGamesExtra();
  const score=await fetchLiveScore(m.gameId);
  await window.SF_DATA.update('games',m.gameId,{home_score:score.home,away_score:score.away,status:'Encerrada',current_period:m.period||''});
  const g=(window.SF_APP_DATA?.games||[]).find(x=>x.id===m.gameId);
  if(g){g.us=score.home;g.them=score.away;g.status='Encerrada'}
  setLiveMatch(null);
  notify(`Partida finalizada na nuvem: Santa Força ${score.home} × ${score.away} ${m.opponent}.`);
  renderLiveScore();window.sfEnhancements?.renderGames?.();
  window.SF_CLOUD_APP?.reload?.();
 }
 async function cancelLive(){
  const m=currentLiveMatch();if(!m)return;
  if(!(await askConfirm('Cancelar e descartar o placar atual? Os pontos ao vivo serão apagados e o evento volta ao placar anterior.')))return;
  if(!isCloudUser()){setLiveMatch(null);renderLiveScore();return}
  requireCloudAdmin('cancelar o placar');
  if(!navigator.onLine)throw new Error('Sem internet: o placar ao vivo foi mantido na nuvem. Cancele com conexão.');
  await window.SF_DATA.removeWhere('game_score_events',{game_id:m.gameId});
  await window.SF_DATA.update('games',m.gameId,{status:'Agendada',current_period:'',home_score:m.baseHome??null,away_score:m.baseAway??null,live_base_home:null,live_base_away:null});
  const g=(window.SF_APP_DATA?.games||[]).find(x=>x.id===m.gameId);
  if(g){g.us=m.baseHome??null;g.them=m.baseAway??null;g.status='Agendada'}
  setLiveMatch(null);notify('Placar ao vivo cancelado na nuvem; evento restaurado.');renderLiveScore();
  window.SF_CLOUD_APP?.reload?.();
 }
 async function actions(action,b){
  const id=b.dataset.id;
  try{
   switch(action){
    case'sync-pending':{const r=await flushPending();await loadModulesCloud();if(!r.done&&r.left)notify('Ainda há gravações pendentes; confira a conexão e tente de novo.');renderHub();break}
    case'migrate-legacy':await migrateLegacy();renderHub();break;
    case'delete-stat':if(await askConfirm('Excluir este lançamento estatístico?'))await deleteModuleRecord('stats',id,'Lançamento estatístico',renderPerformance);break;
    case'delete-assessment':if(await askConfirm('Excluir esta avaliação?'))await deleteModuleRecord('assessments',id,'Avaliação',renderAssessments);break;
    case'delete-plan':if(await askConfirm('Excluir este plano?'))await deleteModuleRecord('plans',id,'Plano',renderPlans);break;
    case'delete-exercise':if(await askConfirm('Excluir este exercício?')){if(b.dataset.cloud==='true'&&window.SF_CLOUD_READY&&window.SF_DATA){if(b.dataset.videoPath)await window.SF_DATA.removePrivate(b.dataset.videoPath);await window.SF_DATA.remove('exercise_library',id);notify('Exercício removido da biblioteca compartilhada.');renderExercises()}else{write('sf-exercises-custom',read('sf-exercises-custom',[]).filter(x=>x.id!==id));renderExercises()}}break;
    case'delete-lineup':if(await askConfirm('Excluir esta escalação?')){if(b.dataset.cloud==='true'&&window.SF_CLOUD_READY&&window.SF_DATA){await window.SF_DATA.remove('team_lineups',id);notify('Escalação removida.');renderLineup()}else{write('sf-lineups',read('sf-lineups',[]).filter(x=>x.id!==id));renderLineup()}}break;
    case'delete-gallery':if(await askConfirm('Excluir este item da galeria?'))await deleteModuleRecord('gallery',id,'Item da galeria',renderGallery);break;
    case'delete-document':if(await askConfirm('Excluir este documento?'))await deleteModuleRecord('documents',id,'Documento',renderDocuments);break;
    case'delete-competition':if(await askConfirm('Excluir esta competição? As partidas já salvas permanecem no histórico (só perdem o vínculo).'))await deleteModuleRecord('competitions',id,'Competição',renderCompetitions);break;
    case'delete-reminder':if(await askConfirm('Excluir este lembrete?'))await deleteModuleRecord('reminders',id,'Lembrete',renderReminders);break;
    case'score-home':await scoreLive('home',Number(b.dataset.points));break;
    case'score-away':await scoreLive('away',Number(b.dataset.points));break;
    case'finish-live':await finishLive();break;
    case'cancel-live':await cancelLive();break;
    case'ask-assistant':{const kind=b.dataset.query,box=$('sfAssistantAnswer');if(!box)return;const a=athletes(),tr=getCore().trainings||[],st=moduleData('stats'),ass=moduleData('assessments'),g=games(),att=getCore().attendance||{};let p=0,f=0;Object.values(att).forEach(r=>Object.values(r||{}).forEach(v=>{if(v==='presente')p++;if(v==='ausente')f++}));const rate=p+f?Math.round(p/(p+f)*100)+'%':'sem dados';const data={overview:`Resumo do Santa Força\nAtletas: ${a.length}\nTreinamentos: ${tr.length}\nPartidas: ${g.length}\nRegistros estatísticos: ${st.length}\nAvaliações: ${ass.length}.`,attendance:`Presenças: ${p}\nAusências: ${f}\nFrequência calculada: ${rate}.`,training:`Treinamentos cadastrados: ${tr.length}\nPlanos personalizados: ${moduleData('plans').length}.\nPlaneje fundamentos, aplicação coletiva e recuperação na semana.`,players:`Atletas ativos: ${a.length}\nAtletas com estatísticas registradas: ${new Set(st.map(x=>x.athleteId)).size}\nAvaliações registradas: ${ass.length}.`};box.textContent=data[kind]||data.overview;break}
   }
  }catch(e){notify(e.message||'Não foi possível concluir a ação. Nada foi dado como salvo.')}
 }
 async function forms(kind,form){
  const fd=new FormData(form),v=Object.fromEntries(fd.entries());
  try{
   switch(kind){
    case'stats':{
     if(!v.athleteId){notify('Selecione um atleta.');return}
     if(!v.date){notify('Informe a data da partida.');return}
     const nums=['pts','ast','reb','stl','blk','fouls','fgm','fga','tpm','tpa'];nums.forEach(k=>v[k]=Number(v[k]||0));
     if(v.fgm>v.fga||v.tpm>v.tpa||v.tpm>v.fgm||v.tpa>v.fga){notify('Confira os arremessos: convertidos não superam tentativas, e cestas de 3 fazem parte do total.');return}
     if(isCloudUser()){
      requireCloudAdmin('lançar estatísticas');
      if(!isUuid(v.athleteId))throw new Error('Este atleta ainda não tem ficha na nuvem; aguarde a sincronização. Nada foi salvo.');
      await addModuleRecord('stats',{id:newUuid(),athlete_id:v.athleteId,game_id:isUuid(v.gameId)?v.gameId:null,game_date:v.date,points:v.pts,assists:v.ast,rebounds:v.reb,steals:v.stl,blocks:v.blk,fouls:v.fouls,field_goals_made:v.fgm,field_goals_attempted:v.fga,threes_made:v.tpm,threes_attempted:v.tpa},'Estatísticas',renderPerformance);
     }else{
      const all=moduleData('stats');all.push({...v,id:uid(),createdAt:new Date().toISOString()});
      if(write('sf-player-stats',all)){notify('Estatísticas salvas nesta demonstração local.');renderPerformance()}
     }
     break}
    case'assessment':{
     if(!v.athleteId){notify('Selecione um atleta.');return}
     if(!v.date){notify('Informe a data da avaliação.');return}
     ['height','weight','wingspan','vertical','sprint','agility'].forEach(k=>v[k]=v[k]?Number(v[k]):null);
     if(isCloudUser()){
      requireCloudAdmin('lançar avaliações');
      if(!isUuid(v.athleteId))throw new Error('Este atleta ainda não tem ficha na nuvem; aguarde a sincronização. Nada foi salvo.');
      await addModuleRecord('assessments',{id:newUuid(),athlete_id:v.athleteId,measured_on:v.date,height_cm:v.height,weight_kg:v.weight,wingspan_cm:v.wingspan,vertical_jump_cm:v.vertical,sprint_20m_seconds:v.sprint,agility_seconds:v.agility,notes:(v.notes||'').slice(0,400),recorded_by:window.SF_AUTH_USER.id},'Avaliação',renderAssessments);
     }else{
      const all=moduleData('assessments');all.push({...v,id:uid(),createdAt:new Date().toISOString()});
      if(write('sf-assessments',all)){notify('Avaliação salva nesta demonstração local.');renderAssessments()}
     }
     break}
    case'plan':{
     v.drills=fd.getAll('drills');
     if(isCloudUser()){
      requireCloudAdmin('criar planos');
      await addModuleRecord('plans',{id:newUuid(),title:String(v.title||'').trim(),position:v.position||'Todas as posições',goal:v.goal||'Fundamentos',sessions_per_week:Math.min(7,Math.max(1,Number(v.frequency)||3)),session_notes:v.sessions||'',exercise_ids:v.drills,created_by:window.SF_AUTH_USER.id},'Plano',renderPlans);
     }else{
      const all=moduleData('plans');all.push({...v,id:uid(),createdAt:new Date().toISOString()});
      if(write('sf-training-plans',all)){notify('Plano salvo nesta demonstração local.');renderPlans()}
     }
     break}
    case'exercise':{
     if(window.SF_CLOUD_READY&&window.SF_AUTH_USER?.role==='admin'&&window.SF_DATA){let uploaded=null;const file=fd.get('videoFile');if(file&&file.size){uploaded=await window.SF_DATA.uploadPrivate(file,'exercise-videos')}if(v.videoUrl){let url;try{url=new URL(v.videoUrl)}catch{throw new Error('Informe um link externo válido.')}if(!['https:','http:'].includes(url.protocol))throw new Error('O link externo deve usar HTTPS ou HTTP.')}await window.SF_DATA.insert('exercise_library',{name:v.name.trim(),modality:v.modality||'Basquete',category:v.category,duration:v.duration||'',positions:v.positions||'Todas',description:v.description.trim(),video_path:uploaded?.path||null,video_url:v.videoUrl||null,is_published:true});notify('Exercício publicado na biblioteca compartilhada.');renderExercises();form.reset();return}
     if(window.SF_AUTH_USER&&!window.SF_AUTH_USER.demo)throw new Error('Aguarde a conexão com o Supabase para publicar.');
     if(fd.get('videoFile')?.size)throw new Error('O envio compartilhado de vídeos exige conexão com o Supabase.');
     if(v.videoUrl&&!/^https?:\/\//i.test(v.videoUrl))throw new Error('O link do vídeo deve começar com https:// ou http://.');
     const all=read('sf-exercises-custom',[]);all.push({id:uid(),name:v.name,modality:v.modality||'Basquete',category:v.category,duration:v.duration,positions:v.positions,description:v.description,externalUrl:v.videoUrl||'',seed:false});
     if(write('sf-exercises-custom',all)){notify('Exercício salvo apenas nesta demonstração local.');renderExercises()}
     break}
    case'lineup':{
     const starters=['p1','p2','p3','p4','p5'].map(k=>v[k]),game=games().find(g=>g.id===v.gameId);
     if(!game){notify('Selecione um evento válido do calendário.');return}
     if(new Set(starters).size!==5||starters.some(x=>!x)){notify('Escolha cinco atletas diferentes para a equipe titular.');return}
     const bench=fd.getAll('bench');
     if(starters.some(x=>bench.includes(x))){notify('Um atleta não pode ser titular e reserva ao mesmo tempo.');return}
     if(window.SF_CLOUD_READY&&window.SF_AUTH_USER?.role==='admin'&&window.SF_DATA){await window.SF_DATA.insert('team_lineups',{title:v.title.trim(),starters,bench,game_id:v.gameId});notify('Escalação salva e vinculada ao evento do calendário.');renderLineup()}
     else if(!window.SF_AUTH_USER||window.SF_AUTH_USER.demo){const all=read('sf-lineups',[]);all.push({id:uid(),title:v.title,players:starters,starters,bench,gameId:v.gameId});if(write('sf-lineups',all)){notify('Escalação vinculada ao evento nesta demonstração local.');renderLineup()}}
     else notify('Aguarde a conexão com o Supabase para salvar.');
     break}
    case'live-start':await startLive(v);break;
    case'competition':{
     const teams=(v.teams||'').split(',').map(x=>x.trim()).filter(Boolean);
     if(isCloudUser()){
      requireCloudAdmin('cadastrar competições');
      await addModuleRecord('competitions',{id:newUuid(),title:String(v.title||'').trim(),season:v.season||'',format:v.format||'Fase de grupos',status:v.status||'Programada',teams},'Competição',renderCompetitions);
     }else{
      const all=moduleData('competitions');all.push({...v,teams,id:uid(),createdAt:new Date().toISOString()});
      if(write('sf-competitions',all)){notify('Competição cadastrada nesta demonstração local.');renderCompetitions()}
     }
     break}
    case'competition-link':{
     if(!isCloudUser()){notify('Vínculo com competição exige a conta da equipe (nuvem).');return}
     requireCloudAdmin('vincular partidas');
     if(!isUuid(v.gameId))throw new Error('Selecione uma partida do calendário da nuvem.');
     const competitionId=isUuid(v.competitionId)?v.competitionId:null;
     try{await window.SF_DATA.update('games',v.gameId,{competition_id:competitionId})}
     catch(e){
      if(!isNetworkError(e))throw e;
      queuePending({op:'update',table:'games',id:v.gameId,changes:{competition_id:competitionId},label:'vínculo partida-competição'});
      notify('Vínculo guardado SEM internet — pendente de sincronização.');
     }
     const g=(window.SF_APP_DATA?.games||[]).find(x=>x.id===v.gameId);
     if(g)g.competitionId=competitionId||'';
     if(cloudState.gameExtra[v.gameId])cloudState.gameExtra[v.gameId].competition_id=competitionId;
     if(navigator.onLine)notify(competitionId?'Partida vinculada à competição na nuvem.':'Partida desvinculada da competição na nuvem.');
     renderCompetitions();
     break}
    case'gallery-video':{
     let u;try{u=new URL(v.url)}catch{notify('Informe um link válido.');return}
     if(u.protocol!=='https:'){notify('O link do vídeo precisa usar HTTPS.');return}
     if(!/(youtube\.com|youtu\.be|vimeo\.com)/i.test(u.hostname)&&!(/\.mp4($|\?)/i.test(u.pathname+u.search))){notify('Use YouTube, Vimeo ou um link direto de MP4.');return}
     if(isCloudUser()){
      requireCloudAdmin('adicionar vídeos à galeria');
      await addModuleRecord('gallery',{id:newUuid(),kind:'video',storage_path:null,external_url:u.href,file_name:v.title,mime_type:'',file_size:0,caption:v.title,uploaded_by:window.SF_AUTH_USER.id},'Vídeo',renderGallery);
     }else{
      const all=moduleData('gallery');all.push({id:uid(),kind:'video',name:v.title,url:u.href,createdAt:new Date().toISOString()});
      if(write('sf-gallery',all)){notify('Vídeo adicionado à galeria (demonstração local).');renderGallery()}
     }
     break}
    case'reminder':{
     if(!String(v.title||'').trim()){notify('Informe o título do lembrete.');return}
     if(!v.date){notify('Informe a data do lembrete.');return}
     if(isCloudUser()){
      requireCloudAdmin('criar lembretes');
      const when=new Date(`${v.date}T${v.time||'09:00'}:00`);
      if(isNaN(when))throw new Error('Data/horário do lembrete inválidos.');
      await addModuleRecord('reminders',{id:newUuid(),title:String(v.title).trim(),kind:v.kind||'Outro',remind_at:when.toISOString(),body:(v.body||'').slice(0,300),related:v.related||'',athlete_id:isUuid(v.athleteId)?v.athleteId:null,created_by:window.SF_AUTH_USER.id},'Lembrete',renderReminders);
     }else{
      const all=moduleData('reminders');all.push({...v,id:uid(),createdAt:new Date().toISOString()});
      if(write('sf-reminders',all)){notify('Lembrete salvo nesta demonstração local.');renderReminders()}
     }
     break}
    case'assistant':{
     try{await answerAssistant(v.question)}catch(e){const box=$('sfAssistantAnswer');if(box)box.textContent='Falha na consulta ao conteúdo oficial.';notify(e.message||'Falha na consulta.')}
     break}
   }
  }catch(e){notify(e.message||'Não foi possível salvar. Nada foi dado como salvo.')}
 }
 // Lembretes de hoje: aviso ao abrir (nuvem/cache/demonstração).
 checkDueReminders();
 // A cada minuto: lembrete que completou 24h some da tela aberta e o
 // aviso dos lembretes de hoje dispara na hora marcada.
 setInterval(()=>{
  checkDueReminders();
  window.SF_REMINDERS=moduleData('reminders');
  window.dispatchEvent(new CustomEvent('sf:reminders-updated',{detail:{count:window.SF_REMINDERS.length}}));
  const active=document.getElementById('page-reminders')?.classList.contains('active');
  const typing=active&&document.activeElement&&['INPUT','TEXTAREA','SELECT'].includes(document.activeElement.tagName);
  if(active&&!typing)renderReminders();
 },60000)?.unref?.();
 // Build page data when a module card is opened.
 window.sfModulesV21={go,render,version:'2.3.0-nuvem'};
 window.SF_MODULES_CLOUD={reload:loadModulesCloud,pending:()=>pendingQueue().length,competitions:()=>moduleData('competitions'),reminders:()=>moduleData('reminders'),status:()=>cloudState.status};
 window.addEventListener('sf:cloud-loaded',()=>{loadModulesCloud()});
 window.addEventListener('sf:app-auth-ready',()=>{setTimeout(()=>loadModulesCloud(),300)});
 window.addEventListener('sf:signed-out',()=>{stopModulesRealtime()});
 window.addEventListener('online',()=>{notify('Conexão de volta: sincronizando módulos…');loadModulesCloud()});
 window.addEventListener('offline',()=>{notify('Você ficou offline. Leituras pelo cache; gravações entram na fila pendente.')});
 // Finalizar placar: captura na janela (antes do interceptador do
 // núcleo em sf-cloud-app.js, que só gravava o placar e não o
 // estado 'Encerrada'/soma dos eventos). Demo também passa aqui.
 window.addEventListener('click',e=>{const b=e.target.closest?.('[data-sf-action="finish-live"]');if(!b)return;e.preventDefault();e.stopPropagation();finishLive().catch(err=>notify(err.message||'Não foi possível finalizar o placar.'))},true);
 if(isCloudUser())setTimeout(()=>loadModulesCloud(),500);
 // Re-render existing dashboard metrics after local modules change games or player data.
 window.addEventListener('sf:data-restored',()=>{if(document.getElementById('page-sports-hub')?.classList.contains('active'))renderHub()});window.addEventListener('sf:cloud-loaded',()=>{const active=document.querySelector('.sf-module-page.active');if(active?.id==='page-exercises')renderExercises();if(active?.id==='page-lineup')renderLineup();if(active&&PAGE_MODULE[active.id.replace('page-','')])render(active.id.replace('page-',''));if(active?.id==='page-live-score')refreshLiveFromCloud().catch(()=>{})});
 // Make existing dashboard admin links visually consistent with module cards.
 if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',()=>renderHub(),{once:true});
})();
