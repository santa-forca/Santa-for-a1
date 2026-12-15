/* Santa Força 2.0 — perfil e experiência local */
(()=>{
 const $=id=>document.getElementById(id), esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 const read=(k,d)=>{try{return JSON.parse(localStorage.getItem(k))??d}catch{return d}}, write=(k,v)=>{try{localStorage.setItem(k,JSON.stringify(v));return true}catch(err){console.error("Local storage failure",err);toast("Armazenamento cheio ou indisponível. Exporte um backup e libere espaço.");return false}};
 // Treinos, jogos, comunicados do ADM e notificações são dados compartilhados:
 // chegam exclusivamente da nuvem via setCloudData (ou SF_CLOUD_NOTICES já
 // carregado). Nunca são lidos/gravados no localStorage deste aparelho, senão
 // um aviso publicado pelo ADM não apareceria nos outros aparelhos.
 const cloudSeed=Array.isArray(window.SF_CLOUD_NOTICES)?window.SF_CLOUD_NOTICES:[];
 const state={trainings:[],games:[],notices:cloudSeed.slice(),profile:{nickname:'Atleta',number:'',position:'',bio:'',photo:''},notifications:cloudSeed.map(n=>({id:n.id,title:n.title,body:n.body,date:n.date,publishedAt:n.publishedAt})),membership:{group:true,direct:true}};
 let cloudDataReady=cloudSeed.length>0;
 // ---- Central de avisos: lidos, baseline do 1º login e edições --------
 // O sininho recebe TUDO (comunicados, lembretes, treinos e jogos) e o
 // badge conta só NÃO lidos. Comunicado lido grava em notice_reads (conta);
 // lembrete/treino/jogo lido fica neste aparelho (não há tabela p/ eles).
 // 1º login (conta sem nenhum notice_reads): comunicado antigo entra como
 // lido (baseline), senão o sininho nasce cheio de aviso antigo. Lembrete
 // ainda válido (<24h) e treino/jogo de hoje/futuro NÃO entram no baseline:
 // são aviso vigente e contam no sininho até a pessoa abrir. Trocar de
 // aparelho não ressuscita: notice_reads semeia o "visto" local via evento
 // sf:notice-reads-loaded (sf-avisos-ui.js escuta) e SF_NOTICE_READ_IDS.
 // Item editado/remarcado muda a impressão (título+corpo+data): volta a
 // não lido, sai dos ocultados e a linha em notice_reads é apagada.
 const dismissedNotifications=new Set(); // avisos ocultados ("Limpar avisos")
 const readNoticeIds=new Set();
 let noticeReadsLoaded=false,noticeReadsFailed=false,accountNoticeReadCount=null;
 let notifUserKey='',notifPrints={},notifBaseline={notices:false,events:false,reminders:false};
 let noticesAuthoritative=false,eventsAuthoritative=false,remindersAuthoritative=false;
 let noticeReadsWriteChain=Promise.resolve(),loadNoticeReadsPromise=null,loadNoticeReadsFor='';
 window.SF_NOTICE_READS_READY=false;
 const isUuidValue=v=>/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(v||''));
 const isRealUser=()=>!!(window.SF_AUTH_USER&&!window.SF_AUTH_USER.demo);
 const notifStorageKey=prefix=>window.SF_AUTH_USER?.id?prefix+window.SF_AUTH_USER.id:null;
 const reminderReadKey=()=>notifStorageKey('sf-reminders-read:');
 const loadReminderReads=()=>{const k=reminderReadKey();if(k)read(k,[]).forEach(id=>readNoticeIds.add(String(id)))};
  const saveReminderReads=()=>{const k=reminderReadKey();if(k&&isRealUser())write(k,[...readNoticeIds].filter(id=>/^(reminder|training|game):/.test(id)).slice(-2000))};
  const saveDismissed=()=>{const k=notifStorageKey('sf-notif-dismissed:');if(k&&isRealUser())write(k,[...dismissedNotifications].slice(-2000))};
 const savePrints=()=>{const k=notifStorageKey('sf-notif-prints:');if(k&&isRealUser())write(k,notifPrints)};
 const saveBaseline=()=>{const k=notifStorageKey('sf-notif-baseline:');if(k&&isRealUser())write(k,notifBaseline)};
 const withTimeout=(promise,ms=20000)=>Promise.race([Promise.resolve(promise),new Promise((_,rej)=>setTimeout(()=>{const e=new Error('tempo esgotado aguardando o servidor');e.code='SF_TIMEOUT';rej(e)},ms))]);
 const noticeDeleteQueueKey=uid=>'sf-notice-read-deletes:'+uid;
 const readNoticeDeleteQueue=uid=>{const v=read(noticeDeleteQueueKey(uid),[]);return Array.isArray(v)?v.filter(isUuidValue):[]};
 const writeNoticeDeleteQueue=(uid,ids)=>write(noticeDeleteQueueKey(uid),[...new Set(ids)].slice(-500));
 function loadLocalNotifState(){
  const u=window.SF_AUTH_USER;const key=u?.id?String(u.id):'';
  if(key===notifUserKey)return;
  notifUserKey=key;readNoticeIds.clear();dismissedNotifications.clear();notifPrints={};
  noticeReadsLoaded=false;noticeReadsFailed=false;accountNoticeReadCount=null;
  noticesAuthoritative=false;eventsAuthoritative=false;remindersAuthoritative=false;
  window.SF_NOTICE_READS_READY=false;
  if(!key){notifBaseline={notices:false,events:false,reminders:false};return}
  if(u.demo){notifBaseline={notices:true,events:true,reminders:true};window.SF_NOTICE_READS_READY=true;return} // demo: leituras só em memória, sem ler/gravar local // demonstração: exemplos contam como novos
  const saved=read(notifStorageKey('sf-notif-baseline:'),{});
  notifBaseline={notices:!!saved.notices,events:!!saved.events,reminders:!!saved.reminders};
  const prints=read(notifStorageKey('sf-notif-prints:'),{});
  notifPrints=prints&&typeof prints==='object'&&!Array.isArray(prints)?prints:{};
  read(notifStorageKey('sf-notif-dismissed:'),[]).forEach(id=>dismissedNotifications.add(String(id)));
  loadReminderReads();
 }
 const dispatchReadSeed=()=>window.dispatchEvent(new CustomEvent('sf:notice-reads-loaded',{detail:{ids:[...readNoticeIds]}}));
 window.SF_NOTICE_READ_IDS=()=>[...readNoticeIds];
 const noticeKey=n=>String(n?.id||[n?.title,n?.body,n?.publishedAt||n?.date].join('|'));
 const noticeTime=n=>{const v=Date.parse(n?.publishedAt||'');return Number.isFinite(v)?v:0};
 const sortedNotices=list=>(Array.isArray(list)?list:[]).filter(n=>n&&typeof n==='object').slice().sort((a,b)=>noticeTime(b)-noticeTime(a));
 const serverNowMs=()=>{try{return window.SF_SERVER_NOW_MS?window.SF_SERVER_NOW_MS():Date.now()}catch{return Date.now()}};
 // Lembrete vencido (24h do envio, pelo relógio do servidor quando há
 // referência) não fica no sininho; sem createdAt, usa data/hora marcada.
 const reminderStillAlive=r=>{const now=serverNowMs(),sent=Date.parse(r?.createdAt||'');if(Number.isFinite(sent))return now-sent<24*60*60*1000;const when=Date.parse(`${r?.date||''}T${r?.time||'09:00'}:00`);return Number.isFinite(when)?(when-now<=24*60*60*1000&&now-when<24*60*60*1000):true};
 const reminderNotifications=()=>(Array.isArray(window.SF_REMINDERS)?window.SF_REMINDERS:[]).filter(reminderStillAlive).map(r=>({id:'reminder:'+r.id,title:r.title,body:r.body||[r.kind,r.date?r.date.split('-').reverse().join('/'):'' ,r.time].filter(Boolean).join(' · '),date:r.date?r.date.split('-').reverse().join('/'):'',publishedAt:r.createdAt||'',kindLabel:'Lembrete do ADM · some em 24h'}));
 const eventNotifications=()=>{const today=new Date(serverNowMs());const key=[today.getFullYear(),String(today.getMonth()+1).padStart(2,'0'),String(today.getDate()).padStart(2,'0')].join('-');
  const fmt=d=>d?d.split('-').reverse().join('/') : '';
  const trainings=(state.trainings||[]).filter(t=>t.date&&t.date>=key&&!t.archivedAt).map(t=>({id:'training:'+t.id,title:t.name||'Treinamento',body:[fmt(t.date),t.time,t.place].filter(Boolean).join(' · '),date:fmt(t.date),publishedAt:t.createdAt||'',kindLabel:'Calendário · Treino'}));
  const games=(state.games||[]).filter(g=>g.date&&g.date>=key).map(g=>({id:'game:'+g.id,title:'Jogo: Santa Força × '+(g.opponent||'Adversário'),body:[fmt(g.date),g.time,g.place].filter(Boolean).join(' · '),date:fmt(g.date),publishedAt:g.createdAt||'',kindLabel:'Calendário · Jogo'}));
  return [...trainings,...games]};
 const noticeNotifications=()=>(state.notifications.length?state.notifications:state.notices);
 const allNotifications=()=>{const seen=new Set();return sortedNotices([...noticeNotifications(),...reminderNotifications(),...eventNotifications()]).filter(n=>{const k=noticeKey(n);if(seen.has(k))return false;seen.add(k);return true})};
 const visibleNotifications=()=>allNotifications().filter(n=>!dismissedNotifications.has(noticeKey(n)));
 const printOf=n=>[n?.title||'',n?.body||'',n?.date||'',n?.kindLabel||''].join('|');
 const categoryOf=id=>/^(training|game):/.test(String(id))?'events':/^reminder:/.test(String(id))?'reminders':'notices';
 // Enquanto o baseline de uma categoria não foi decidido (1ª carga), ela
 // não conta no badge: nada de sininho cheio antes de saber o que é novo.
 const categoryPending=cat=>isRealUser()&&!notifBaseline[cat];
 // Sem conta (atrás da tela de login) o sininho é ZERO, aconteça o que
 // acontecer com listas antigas em memória: aviso de conta anterior
 // nunca conta para quem ainda não entrou. Demonstração conta normal.
 const unreadCount=()=>!window.SF_AUTH_USER?0:visibleNotifications().filter(n=>!readNoticeIds.has(String(n.id))&&!categoryPending(categoryOf(n.id))).length;
 window.SF_EVENTS_UNREAD=()=>!window.SF_AUTH_USER||categoryPending('events')?0:eventNotifications().filter(n=>!readNoticeIds.has(String(n.id))&&!dismissedNotifications.has(noticeKey(n))).length;
 window.SF_REMINDERS_UNREAD=()=>!window.SF_AUTH_USER||categoryPending('reminders')?0:reminderNotifications().filter(n=>!readNoticeIds.has(String(n.id))&&!dismissedNotifications.has(noticeKey(n))).length;
 window.SF_NOTICES_UNREAD=()=>!window.SF_AUTH_USER||categoryPending('notices')?0:noticeNotifications().filter(n=>!readNoticeIds.has(String(n.id))&&!dismissedNotifications.has(noticeKey(n))).length;
 window.SF_NOTIF_UNREAD=unreadCount;
 function enqueueNoticeReadsWrite(job){noticeReadsWriteChain=noticeReadsWriteChain.then(job,job);return noticeReadsWriteChain}
 function deleteNoticeReads(ids){
  const u=window.SF_AUTH_USER;const noticeIds=(ids||[]).filter(isUuidValue);
  if(!u||u.demo||!noticeIds.length)return Promise.resolve(false);
  const uid=String(u.id);
  writeNoticeDeleteQueue(uid,[...readNoticeDeleteQueue(uid),...noticeIds]);
  return flushNoticeDeleteQueue(uid);
 }
 function flushNoticeDeleteQueue(uid){
  if(!uid||!window.SF_AUTH?.getClient)return Promise.resolve(false);
  return enqueueNoticeReadsWrite(async()=>{
   const queued=readNoticeDeleteQueue(uid);
   if(!queued.length)return true;
   try{
    const client=await withTimeout(window.SF_AUTH.getClient(),10000);
    for(let i=0;i<queued.length;i+=200){
     const{error}=await withTimeout(client.from('notice_reads').delete().eq('user_id',uid).in('notice_id',queued.slice(i,i+200)));
     if(error)throw error;
    }
    writeNoticeDeleteQueue(uid,readNoticeDeleteQueue(uid).filter(id=>!queued.includes(id)));
    return true;
   }catch(e){console.warn('Exclusão de lida de comunicado editado pendente; será tentada de novo',e?.message||e);return false}
  });
 }
 // Detecta edição/remarcação comparando a impressão guardada neste aparelho.
 function reconcileNotifications(){
  loadLocalNotifState();
  const changed=[];let dirty=false;
  for(const n of allNotifications()){
   const id=String(n.id||noticeKey(n)),print=printOf(n);
   if(notifPrints[id]&&notifPrints[id]!==print){
    changed.push(n);readNoticeIds.delete(id);dismissedNotifications.delete(noticeKey(n));
   }
   if(notifPrints[id]!==print){notifPrints[id]=print;dirty=true}
  }
  const keys=Object.keys(notifPrints);
  if(keys.length>400){keys.slice(400).forEach(k=>delete notifPrints[k]);dirty=true}
  if(dirty)savePrints();
  if(readNoticeIds.size>5000){const keep=[...readNoticeIds].slice(-5000);readNoticeIds.clear();keep.forEach(id=>readNoticeIds.add(id))}
  if(dismissedNotifications.size>2000){const keep=[...dismissedNotifications].slice(-2000);dismissedNotifications.clear();keep.forEach(id=>dismissedNotifications.add(id));saveDismissed()}
  if(changed.length){
   saveReminderReads();saveDismissed();
   deleteNoticeReads(changed.filter(n=>categoryOf(n.id)==='notices').map(n=>n.id));
   window.dispatchEvent(new CustomEvent('sf:notifications-changed',{detail:{changed:changed.map(n=>String(n.id))}}));
  }
  return changed;
 }
 function maybeBaselineAll(){
  if(!isRealUser())return;
  loadLocalNotifState();let seeded=false;
  if(!notifBaseline.notices&&noticesAuthoritative&&(noticeReadsLoaded||noticeReadsFailed)){
   notifBaseline.notices=true;saveBaseline();
   // Conta que já leu algo na vida não é 1º login: não lidos de verdade ficam.
   if(!(noticeReadsLoaded&&accountNoticeReadCount>0)){markNoticesRead(noticeNotifications(),{quiet:true});seeded=true}
  }
  // Treino/jogo de hoje ou futuro e lembrete ainda válido são aviso
  // vigente: o baseline só libera a contagem, NÃO marca como lido.
  // (Antes marcava tudo e o 1º login escondia justamente o que importa.)
  if(!notifBaseline.events&&eventsAuthoritative){
   notifBaseline.events=true;saveBaseline();seeded=true;
  }
  if(!notifBaseline.reminders&&remindersAuthoritative){
   notifBaseline.reminders=true;saveBaseline();seeded=true;
  }
  if(seeded)dispatchReadSeed();
 }
 async function loadNoticeReads(){
  loadLocalNotifState();
  const u=window.SF_AUTH_USER;
  if(!u||u.demo||!window.SF_AUTH?.getClient){window.SF_NOTICE_READS_READY=true;return}
  if(loadNoticeReadsPromise&&loadNoticeReadsFor===String(u.id))return loadNoticeReadsPromise;
  loadNoticeReadsFor=String(u.id);
  loadNoticeReadsPromise=(async()=>{
   try{
    // getClient() é assíncrono: chamar .from() direto nele quebrava a leitura.
    const client=await Promise.race([window.SF_AUTH.getClient(),new Promise((_,rej)=>setTimeout(()=>rej(new Error('tempo esgotado ao conectar')),10000))]);
    // Paginação real: sem range o PostgREST cortava em ~1000 lidas e o
    // resto voltava como não lido em silêncio.
    const data=[];const PAGE=500;
    for(let page=0;;page++){
     const{data:batch,error}=await client.from('notice_reads').select('notice_id').eq('user_id',u.id).order('notice_id',{ascending:true}).range(page*PAGE,page*PAGE+PAGE-1);
     if(error)throw error;
     data.push(...(batch||[]));
     if(!batch||batch.length<PAGE)break;
    }
    if(String(window.SF_AUTH_USER?.id||'')!==String(u.id))return; // trocou de conta no caminho
    const pendingDeletes=new Set(readNoticeDeleteQueue(String(u.id)));
    data.forEach(r=>{if(!pendingDeletes.has(String(r.notice_id)))readNoticeIds.add(String(r.notice_id))});
    if(pendingDeletes.size)flushNoticeDeleteQueue(String(u.id));
    accountNoticeReadCount=data.length;noticeReadsLoaded=true;noticeReadsFailed=false;
   }catch(e){noticeReadsFailed=true;console.warn('notice_reads indisponível (migração pendente?)',e?.message||e)}
   // Saiu/trocou de conta durante a leitura: o resultado é da conta
   // anterior e não pode religar baseline/contador atrás do login.
   if(String(window.SF_AUTH_USER?.id||'')!==String(u.id))return;
   window.SF_NOTICE_READS_READY=true;
   reconcileNotifications();maybeBaselineAll();dispatchReadSeed();updateBadges();
   if(document.getElementById('page-notifications')?.classList.contains('active'))renderNotifications();
  })().finally(()=>{if(loadNoticeReadsFor===String(u.id)){loadNoticeReadsPromise=null;loadNoticeReadsFor=''}});
  return loadNoticeReadsPromise;
 }
 // Retorna o que foi CONFIRMADO: {cloudNeeded,cloudConfirmed,failed}.
 // Quem promete "gravado na conta" tem que olhar cloudConfirmed.
 async function markNoticesRead(list,opts={}){
  loadLocalNotifState();
  const u=window.SF_AUTH_USER;
  const ids=(list||[]).map(n=>n?.id).filter(id=>id&&!readNoticeIds.has(String(id)));
  ids.forEach(id=>readNoticeIds.add(String(id)));
  if(ids.length){saveReminderReads();updateBadges()}
  const noticeIds=ids.filter(id=>categoryOf(id)==='notices'&&isUuidValue(id));
  const result={cloudNeeded:noticeIds.length>0,cloudConfirmed:false,failed:false};
  if(!result.cloudNeeded)return result;
  if(!u||u.demo||!window.SF_AUTH?.getClient){result.failed=true;return result}
  await enqueueNoticeReadsWrite(async()=>{
   try{
    const client=await withTimeout(window.SF_AUTH.getClient(),10000);
    const rows=noticeIds.map(id=>({user_id:u.id,notice_id:id}));
    for(let i=0;i<rows.length;i+=500){const{error}=await withTimeout(client.from('notice_reads').upsert(rows.slice(i,i+500),{onConflict:'user_id,notice_id'}));if(error)throw error}
    result.cloudConfirmed=true;
    if(accountNoticeReadCount!=null)accountNoticeReadCount+=noticeIds.length;
   }catch(e){
    result.failed=true;console.warn('Não foi possível gravar lidas na conta',e?.message||e);
    if(!opts.quiet&&typeof toast==='function')toast('Não consegui gravar os avisos como lidos na sua conta. Neste aparelho eles estão lidos; em outro, podem voltar como não lidos.');
   }
  });
  return result;
 }
 let noticeReadsStop=null,noticeReadsTimer=null;
 async function subscribeNoticeReads(){
  const u=window.SF_AUTH_USER;if(!u||u.demo||!window.SF_DATA?.subscribe)return;
  if(noticeReadsStop){try{noticeReadsStop()}catch(e){}noticeReadsStop=null}
  try{const stop=await window.SF_DATA.subscribe('notice_reads',()=>{clearTimeout(noticeReadsTimer);noticeReadsTimer=setTimeout(()=>{if(window.SF_AUTH_USER?.id===u.id)loadNoticeReads()},400);noticeReadsTimer?.unref?.()});
   if(window.SF_AUTH_USER?.id===u.id)noticeReadsStop=stop;else if(typeof stop==='function')stop();
  }catch(e){console.warn('Realtime de lidas indisponível',e?.message||e)}
 }
 window.addEventListener('sf:app-auth-ready',()=>{loadLocalNotifState();loadNoticeReads();subscribeNoticeReads()});
 window.addEventListener('sf:authenticated',()=>{loadLocalNotifState();loadNoticeReads();subscribeNoticeReads()});
 window.addEventListener('sf:signed-out',()=>{
  if(noticeReadsStop){try{noticeReadsStop()}catch(e){}noticeReadsStop=null}clearTimeout(noticeReadsTimer);
  notifUserKey='';readNoticeIds.clear();dismissedNotifications.clear();notifPrints={};
  noticeReadsLoaded=false;noticeReadsFailed=false;accountNoticeReadCount=null;
  notifBaseline={notices:false,events:false,reminders:false};
  noticesAuthoritative=eventsAuthoritative=remindersAuthoritative=false;
  window.SF_NOTICE_READS_READY=false;
  // Estado do sininho da conta anterior morre no logout: comunicados,
  // treinos, jogos e lembretes em memória são apagados e o contador
  // zera atrás da tela de login (não só as marcas de lido).
  state.trainings=[];state.games=[];state.notices=[];state.notifications=[];
  state.profile={nickname:'Atleta',number:'',position:'',bio:'',photo:''};
  deferredCloudProfile=null;deferredCloudProfileFor='';cloudProfileSyncFor='';
  pendingPhoto='';
  ['gameForm','noticeForm'].forEach(id=>{const f=$(id);if(f){f.reset();delete f.dataset.editId}});
  ['gameDialog','noticeDialog'].forEach(id=>{const d=$(id);if(d?.open)d.close()});
  if($('profileEditor'))$('profileEditor').hidden=true;
  cloudDataReady=false;
  window.SF_REMINDERS=[];
  renderCalendar();renderGames();renderNotices();renderNotifications();updateBadges();
 });
 // sf-avisos-ui.js marcou visto (abriu sininho/mural/calendário): grava aqui.
 window.addEventListener('sf:avisos-read',e=>{const ids=e?.detail?.ids||[];if(ids.length)markNoticesRead(ids.map(id=>({id})))});
 window.addEventListener('sf:reminders-updated',()=>{
  // Republicação deslogado (timer dos módulos relendo cache local,
  // restauração de snapshot da demonstração etc.) não ressuscita
  // lembrete de conta anterior atrás do login.
  if(!window.SF_AUTH_USER){window.SF_REMINDERS=[];remindersAuthoritative=false;updateBadges();return}
  remindersAuthoritative=true;reconcileNotifications();maybeBaselineAll();dispatchReadSeed();if(document.getElementById('page-notifications')?.classList.contains('active'))renderNotifications();else updateBadges()
 });
 const isAdmin=()=>window.SF_AUTH_USER?.role==='admin';
 function updateBadges(){if(window.sfAvisosUI){window.sfAvisosUI.updateBadges();return}const count=unreadCount();document.querySelectorAll('[data-page="notifications"],[data-page="notices"]').forEach(b=>{if(!b.querySelector('.sf-nav-badge')){const badge=document.createElement('i');badge.className='sf-nav-badge';badge.dataset.badgeFor=b.dataset.page;badge.hidden=true;b.append(badge)}});document.querySelectorAll('#topNotificationCount,#dashboardNotificationCount,[data-badge-for]').forEach(badge=>{badge.textContent=count>99?'99+':String(count);badge.hidden=count===0})}
 // Confirmação sem confirm/alert/prompt nativos: usa o sfConfirm global quando
 // ele existir; sem ele, cai num <dialog> próprio (preto/vermelho/branco).
 const askConfirm=async message=>{if(typeof window.sfConfirm==='function'){try{return !!(await window.sfConfirm(message))}catch{return false}}return sfDialog(message,false)};
 const askText=async message=>{if(typeof window.sfPrompt==='function'){try{const v=await window.sfPrompt(message);return v==null?null:String(v)}catch{return null}}return sfDialog(message,true)};
 function sfDialog(message,withInput){return new Promise(resolve=>{let dlg=$('sfConfirmDialog');if(!dlg){dlg=document.createElement('dialog');dlg.id='sfConfirmDialog';dlg.className='sf-confirm-dialog';dlg.innerHTML='<form method="dialog"><p id="sfConfirmMessage"></p><textarea id="sfConfirmInput" rows="3" hidden aria-label="Resposta"></textarea><div class="dialog-actions"><button type="button" class="secondary-btn" data-sf-cancel>Cancelar</button><button type="button" class="primary-btn" data-sf-ok>Confirmar</button></div></form>';document.body.append(dlg)}const input=dlg.querySelector('#sfConfirmInput');dlg.querySelector('#sfConfirmMessage').textContent=message;input.hidden=!withInput;input.value='';let done=false;const finish=v=>{if(done)return;done=true;if(dlg.open)dlg.close();resolve(v)};dlg.querySelector('[data-sf-ok]').onclick=()=>finish(withInput?input.value:true);dlg.querySelector('[data-sf-cancel]').onclick=()=>finish(withInput?null:false);dlg.oncancel=()=>finish(withInput?null:false);dlg.onclick=e=>{if(e.target===dlg)finish(withInput?null:false)};if(typeof dlg.showModal==='function'&&!dlg.open)dlg.showModal();else if(!dlg.open)dlg.setAttribute('open','');(withInput?input:dlg.querySelector('[data-sf-ok]')).focus()})}
 const pages=[['profile','♙','Meu perfil'],['calendar','▦','Calendário'],['games','★','Jogos'],['notices','▤','Comunicados'],['notifications','♧','Notificações']];
 const nav=$('sideNav'), bottom=$('bottomNav');
 pages.forEach(([id,ico,label])=>{const b=document.createElement('button');b.className='nav-item';b.dataset.page=id;b.innerHTML=`<span aria-hidden="true">${ico}</span>${label}`+(id==='notices'||id==='notifications'?'<i class="sf-nav-badge" data-badge-for="'+id+'" hidden>0</i>':'');nav.append(b)});
 const addPage=(id,html)=>{const existing=$('page-'+id);if(existing)return existing;const s=document.createElement('section');s.className='page';s.id='page-'+id;s.innerHTML=html;document.querySelector('main').append(s);return s};
 addPage('profile',`<div class="profile-page-heading"><div><p class="eyebrow">SUA CONTA SANTA FORÇA</p><h1>Meu perfil</h1><p class="muted">Foto, apelido e dados salvos na sua conta.</p></div><span class="profile-role-pill" id="profileRoleTag">CONTA AUTENTICADA</span></div>
 <section class="profile-showcase-card">
   <div class="profile-avatar-wrap" id="profileAvatar"><img id="profilePhotoPreview" alt="Foto do perfil"><span id="profileInitial">G</span><button type="button" id="profilePhotoTrigger" class="profile-avatar-edit" aria-label="Alterar foto">✎</button></div>
   <h2 id="profileDisplayName">Santa Força</h2><p class="profile-nickname-caption" id="profileNicknameCaption">@santaforca</p>
   <p class="profile-role-description" id="profileRoleDescription">Conta autenticada · dados na nuvem</p>
   <div class="profile-player-facts"><div><small>Camisa</small><strong id="profileJersey">—</strong></div><div><small>Posição</small><strong id="profilePositionSummary">Não informada</strong></div></div>
   <div class="profile-stat-grid"><div><small>Vitórias do time</small><strong id="profileWins">0</strong></div><div><small>Pontos do time</small><strong id="profilePoints">0</strong></div><div><small>Partidas</small><strong id="profileMatches">0</strong></div></div>
   <button type="button" id="editProfileButton" class="primary-btn profile-edit-main">Editar Perfil</button>
 </section>
 <section class="panel profile-editor-card" id="profileEditor" hidden><div class="section-title-row"><div><span class="eyebrow">PERSONALIZAÇÃO</span><h2>Editar perfil</h2></div><span class="profile-role-pill">Administrador</span></div>
 <input id="profilePhoto" type="file" accept="image/png,image/jpeg,image/webp" hidden>
 <div class="profile-form-grid"><label>Apelido<input id="profileNickname" maxlength="30" placeholder="Como deseja ser chamado?" autocomplete="nickname"></label><label>Nome completo<input id="profileFullName" maxlength="70" placeholder="Nome completo" autocomplete="name"></label><label>Número da camisa<input id="profileNumber" inputmode="numeric" maxlength="3" placeholder="Ex.: 10"></label><label>Posição em quadra<select id="profilePosition"><option value="">Não informado</option><option>Armador</option><option>Ala-armador</option><option>Ala</option><option>Ala-pivô</option><option>Pivô</option><option>Comissão técnica</option></select></label><label class="profile-bio-field">Biografia<textarea id="profileBio" rows="3" maxlength="240" placeholder="Conte um pouco sobre você."></textarea><small class="form-hint"><span id="profileBioCount">0</span>/240 caracteres</small></label></div>
 <div class="profile-actions"><button class="secondary-btn" type="button" id="removeProfilePhoto">Remover foto</button><button class="secondary-btn" type="button" id="profileCancel">Descartar alterações</button><button class="primary-btn" type="button" id="saveProfile">Salvar perfil</button></div>
 <p class="form-hint" id="profileStorageNote">Ao salvar, o perfil fica gravado na sua conta e volta ao entrar em qualquer aparelho.</p>
 </section>
 <section class="profile-permission-note"><span>♛</span><div><b>Conta administrativa protegida</b><p>O perfil permite editar informações pessoais, mas não altera o papel, as permissões ou o nível de acesso da conta.</p></div></section>`);
 addPage('calendar',`<div class="page-heading calendar-page-heading"><div><p class="eyebrow">AGENDA DO SANTA FORÇA</p><h1>Calendário</h1><p class="muted">Treinamentos, jogos e atividades do projeto.</p></div><button type="button" class="secondary-btn" data-go="trainings">＋ Treino</button></div>
 <section class="calendar-panel"><div class="calendar-month-toolbar"><button type="button" id="calendarPrev" aria-label="Mês anterior">‹</button><h2 id="calendarMonthLabel">Mês de 2026</h2><button type="button" id="calendarNext" aria-label="Próximo mês">›</button></div><div class="calendar-weekdays"><span>Dom</span><span>Seg</span><span>Ter</span><span>Qua</span><span>Qui</span><span>Sex</span><span>Sáb</span></div><div id="calendarGrid" class="calendar-grid"></div><div class="calendar-legend"><span></span> Dia com atividade</div></section>
 <section class="calendar-events-panel"><div class="section-title-row"><div><span class="eyebrow">PROGRAMAÇÃO</span><h2 id="calendarSelectedLabel">Atividades</h2></div></div><div id="calendarList" class="cards-list"></div></section>`);
 addPage('games',`<div class="page-heading"><div><p class="eyebrow">QUADRA E COMPETIÇÕES</p><h1>Jogos e competições</h1><p class="muted">Organize partidas, resultados e convocações.</p></div><button class="primary-btn" id="addGame">＋ Novo jogo</button></div><div id="gameList" class="cards-list"></div><dialog id="gameDialog"><form id="gameForm"><div class="dialog-head"><h2>Novo jogo</h2><button type="button" class="close-btn" data-game-close aria-label="Fechar">×</button></div><label>Adversário / competição<input id="gameOpponent" required maxlength="80"></label><div class="form-row"><label>Data<input id="gameDate" type="date" required></label><label>Horário<input id="gameTime" type="time"></label></div><label>Local<input id="gamePlace" maxlength="100"></label><div class="form-row"><label>Pontos Santa Força<input id="gameUs" type="number" min="0" max="300"></label><label>Pontos adversário<input id="gameThem" type="number" min="0" max="300"></label></div><label>Convocados<input id="gameRoster" placeholder="Nomes separados por vírgula"></label><div class="dialog-actions"><button type="button" class="secondary-btn" data-game-close>Cancelar</button><button class="primary-btn">Salvar jogo</button></div></form></dialog>`);
 addPage('notices',`<div class="page-heading"><div><p class="eyebrow">MURAL DO PROJETO</p><h1>Comunicados</h1><p class="muted">Avisos e informações importantes.</p></div><button class="primary-btn" id="addNotice">＋ Publicar aviso</button></div><div id="noticeList" class="cards-list"></div><dialog id="noticeDialog"><form id="noticeForm"><div class="dialog-head"><h2>Novo comunicado</h2><button type="button" class="close-btn" data-notice-close aria-label="Fechar">×</button></div><label>Título<input id="noticeTitle" required maxlength="90"></label><label>Mensagem<textarea id="noticeBody" rows="4" required maxlength="800"></textarea></label><div class="dialog-actions"><button type="button" class="secondary-btn" data-notice-close>Cancelar</button><button class="primary-btn">Publicar</button></div></form></dialog>`);

 addPage('notifications',`<div class="page-heading"><div><p class="eyebrow">CENTRAL DE AVISOS</p><h1>Notificações</h1><p class="muted">Novidades, lembretes e comunicados.</p></div><button class="secondary-btn" id="clearNotifications">Limpar avisos</button></div><div id="notificationList" class="cards-list"></div>`);
 addPage('chat',`<div class="page-heading chat-page-heading"><div><p class="eyebrow">COMUNICAÇÃO DO TIME</p><h1>Chat</h1><p class="muted">Grupo geral e conversa individual com a administração.</p></div></div><div class="chat-page-host" id="chatPageHost"></div>`);
 const style=document.createElement('style');style.textContent=`.pill-tag{font-size:calc(12.5px * var(--user-font-scale,1));color:#ff6b6b;border:1px solid #da030a;border-radius:30px;padding:6px 10px}.profile-panel{max-width:650px}.profile-avatar-wrap{width:112px;height:112px;border-radius:50%;border:2px solid #da030a;background:#111111;display:grid;place-items:center;margin:0 auto 20px;overflow:visible;color:#ff6b6b;font:600 42px Oswald;position:relative}.profile-avatar-wrap img{width:100%;height:100%;object-fit:cover;display:none}.profile-avatar-wrap img.visible{display:block}.profile-avatar-wrap img.visible+#profileInitial{display:none}.notice-card{background:var(--surface);border:1px solid var(--line);border-left:3px solid #da030a;border-radius:13px;padding:16px}.notice-card h3{margin:0 0 7px;font:600 19px Oswald}.notice-card p{color:#c9c9c9;line-height:1.55;margin:0}.notice-card small{display:block;color:var(--muted);margin-top:10px}.chat-leave{display:flex;justify-content:space-between;gap:8px;padding:8px 12px;border-top:1px solid #3d3d3d}.chat-unread-action{background:#111111;border:1px solid #3d3d3d;color:#ffffff;border-radius:9px;padding:7px 9px;font-size:calc(12.5px * var(--user-font-scale,1));white-space:nowrap}.chat-seen{display:block;color:#ff6b6b;font-size:11px;text-align:right;margin-top:5px}.chat-leave button{background:transparent;border:1px solid #3d3d3d;border-radius:9px;color:#ffffff;padding:7px 9px;font-size:calc(12.5px * var(--user-font-scale,1))}.chat-attachment{display:block;max-width:210px;max-height:170px;border-radius:10px;margin-top:7px}.chat-file-link{display:inline-block;margin-top:7px;color:#ff6b6b;font-size:11px}.bottom-nav{overflow-x:auto;justify-content:flex-start;gap:5px}.bottom-nav button{flex:0 0 68px}.bottom-nav button small{white-space:nowrap}.profile-hero{display:flex;align-items:center;gap:22px;padding:8px 0 22px;border-bottom:1px solid var(--line);margin-bottom:22px}.profile-hero-copy h2{font:600 26px Oswald;margin:5px 0}.profile-hero-copy .muted{margin:0 0 12px}.profile-form-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:14px}.profile-bio-field{grid-column:1/-1}.profile-actions{display:flex;justify-content:flex-end;gap:10px;flex-wrap:wrap;margin-top:18px}.profile-access-note{display:flex;align-items:center;gap:14px;margin-top:16px}.profile-access-note p{margin:5px 0 0;font-size:12px;line-height:1.5}.profile-access-note .role-icon{flex:0 0 42px}.profile-panel{max-width:820px}.profile-avatar-wrap{flex:0 0 112px}.profile-avatar-wrap img{display:none}.profile-avatar-wrap img.visible{display:block}.profile-avatar-wrap img.visible+#profileInitial{display:none}.page.active{animation:pageFade .16s ease-out}@keyframes pageFade{from{opacity:.65;transform:translateY(3px)}to{opacity:1;transform:none}}@media(max-width:560px){.profile-hero{align-items:flex-start;gap:14px}.profile-avatar-wrap{width:84px;height:84px;flex-basis:84px;font-size:32px}.profile-form-grid{grid-template-columns:1fr}.profile-bio-field{grid-column:auto}.profile-actions>*{flex:1 1 100%}.profile-access-note{align-items:flex-start}}@media(prefers-reduced-motion:reduce){.page.active{animation:none}}.sf-nav-badge{margin-left:auto;min-width:18px;height:18px;padding:0 5px;border-radius:999px;background:#da030a;color:#fff;font:700 10px/18px 'DM Sans',sans-serif;font-style:normal;text-align:center}.bottom-nav button{position:relative}.bottom-nav .sf-nav-badge{position:absolute;top:4px;right:6px;margin:0}.notice-card{background:#000000;border-color:#3d3d3d;border-left-color:#da030a;color:#ffffff}.pill-tag{background:#111111}.sf-confirm-dialog{background:#000000;color:#ffffff;border:1px solid #da030a;border-radius:16px;padding:20px;max-width:min(92vw,380px)}.sf-confirm-dialog::backdrop{background:rgba(0,0,0,.72)}.sf-confirm-dialog p{margin:0 0 16px;line-height:1.55}.sf-confirm-dialog textarea{width:100%;background:#111111;color:#ffffff;border:1px solid #3d3d3d;border-radius:10px;padding:10px;margin-bottom:14px}`;document.head.append(style);
 const oldShow=window.showPage; // showPage is a global function declaration in the base prototype
 pages.forEach(([id])=>document.querySelectorAll(`[data-page="${id}"]`).forEach(b=>b.addEventListener('click',()=>{showPage(id);if(id==='calendar'){renderCalendar();markNoticesRead(eventNotifications())}if(id==='games')renderGames();if(id==='notices')renderNotices();if(id==='notifications')renderNotifications();if(id==='profile')loadProfile()})));
 const localDateKey=(date=new Date())=>[date.getFullYear(),String(date.getMonth()+1).padStart(2,'0'),String(date.getDate()).padStart(2,'0')].join('-');let calendarCursor=new Date();calendarCursor.setDate(1);let selectedCalendarDate=localDateKey();
 function renderCalendar(){ // renderiza apenas o que setCloudData entregou
   const y=calendarCursor.getFullYear(),m=calendarCursor.getMonth();const label=new Intl.DateTimeFormat('pt-BR',{month:'long',year:'numeric'}).format(calendarCursor);$('calendarMonthLabel').textContent=label.charAt(0).toUpperCase()+label.slice(1);
   const days=['Dom','Seg','Ter','Qua','Qui','Sex','Sáb'];const first=new Date(y,m,1).getDay(),total=new Date(y,m+1,0).getDate();const byDate=new Set([...state.trainings.filter(t=>!t.archivedAt),...state.games].map(t=>t.date).filter(Boolean));let html='';
   for(let i=0;i<first;i++)html+='<span class="calendar-day calendar-day-empty" aria-hidden="true"></span>';
   for(let day=1;day<=total;day++){const key=y+'-'+String(m+1).padStart(2,'0')+'-'+String(day).padStart(2,'0');const classes=['calendar-day'];if(key===selectedCalendarDate)classes.push('selected');if(key===localDateKey())classes.push('today');if(byDate.has(key))classes.push('has-event');html+=`<button type="button" class="${classes.join(' ')}" data-calendar-date="${key}" aria-label="${day} de ${m+1} de ${y}">${day}${byDate.has(key)?'<i></i>':''}</button>`}
   $('calendarGrid').innerHTML=html;$('calendarGrid').querySelectorAll('[data-calendar-date]').forEach(b=>b.addEventListener('click',()=>{selectedCalendarDate=b.dataset.calendarDate;renderCalendar()}));
   const events=[...state.trainings.filter(t=>!t.archivedAt).map(x=>({date:x.date,time:x.time||'',title:x.name||'Treinamento',place:x.place||'',kind:'Treino'})),...state.games.map(g=>({date:g.date,time:g.time||'',title:'Santa Força × '+(g.opponent||'Adversário'),place:g.place||'',kind:'Jogo'}))].filter(e=>e.date);
   const selected=events.filter(e=>e.date===selectedCalendarDate).sort((a,b)=>a.time.localeCompare(b.time));
   const selectedLabel=new Date(selectedCalendarDate+'T12:00:00').toLocaleDateString('pt-BR',{day:'2-digit',month:'long',year:'numeric'});$('calendarSelectedLabel').textContent='Atividades · '+selectedLabel;
   $('calendarList').innerHTML=selected.length?selected.map(e=>`<article class="calendar-event-card"><div class="calendar-event-icon" aria-hidden="true">◉</div><div class="card-main"><strong>${esc(e.title)}</strong><small>${esc(e.time||'Horário a definir')} · ${esc(e.place||'Local a definir')}</small></div><span class="pill-tag">${esc(e.kind)}</span></article>`).join(''):(window.SF_AUTH_USER?.demo?'<div class="empty-state">Nenhuma atividade de exemplo para este dia.</div>':cloudDataReady?'<div class="empty-state">Nenhuma atividade cadastrada para este dia.</div>':'<div class="empty-state">Carregando agenda compartilhada…</div>');
 }
 $('calendarPrev').addEventListener('click',()=>{calendarCursor.setMonth(calendarCursor.getMonth()-1);selectedCalendarDate=localDateKey(calendarCursor);renderCalendar()});$('calendarNext').addEventListener('click',()=>{calendarCursor.setMonth(calendarCursor.getMonth()+1);selectedCalendarDate=localDateKey(calendarCursor);renderCalendar()});
 function renderGames(){const box=$('gameList');if(!box)return;const demoGames=!!window.SF_AUTH_USER?.demo;box.innerHTML=!cloudDataReady&&!state.games.length?'<div class="empty-state">Carregando jogos…</div>':state.games.length?state.games.slice().sort((a,b)=>(a.date||'').localeCompare(b.date||'')).map(g=>`<article class="notice-card"><div class="panel-head"><h3>Santa Força × ${esc(g.opponent)}</h3>${demoGames?'':`<div class="card-actions"><button class="icon-btn" type="button" data-edit-game="${esc(g.id)}" aria-label="Editar jogo">✎</button><button class="icon-btn danger" type="button" data-del-game="${esc(g.id)}" aria-label="Excluir jogo">×</button></div>`}</div><p>${esc(g.date)} ${esc(g.time||'')} · ${esc(g.place||'Local a definir')}</p><p><b>Placar:</b> ${esc(g.us??'—')} × ${esc(g.them??'—')}</p><small>Convocados: ${esc(g.roster||'A definir')}</small></article>`).join(''):(demoGames?'<div class="empty-state">Nenhum jogo de exemplo nesta demonstração.</div>':'<div class="empty-state">Nenhum jogo cadastrado. Adicione uma partida ou competição.</div>');box.querySelectorAll('[data-edit-game]').forEach(b=>b.onclick=()=>openGame(state.games.find(x=>x.id===b.dataset.editGame)));box.querySelectorAll('[data-del-game]').forEach(b=>b.onclick=async()=>{if(await askConfirm('Excluir este jogo?'))toast('A exclusão precisa da conexão com a nuvem e não foi feita neste aparelho.')})}
 function openGame(g){$('gameForm').reset();$('gameForm').dataset.editId=g?.id||'';$('gameDialog').querySelector('h2').textContent=g?'Editar jogo':'Novo jogo';$('gameOpponent').value=g?.opponent||'';$('gameDate').value=g?.date||'';$('gameTime').value=g?.time||'';$('gamePlace').value=g?.place||'';$('gameUs').value=g?.us??'';$('gameThem').value=g?.them??'';$('gameRoster').value=g?.roster||'';$('gameDialog').showModal()}
 $('addGame').onclick=()=>openGame();document.querySelectorAll('[data-game-close]').forEach(b=>b.onclick=()=>$('gameDialog').close());$('gameForm').onsubmit=e=>{e.preventDefault();const item={opponent:$('gameOpponent').value.trim(),date:$('gameDate').value,us:$('gameUs').value===''?null:+$('gameUs').value,them:$('gameThem').value===''?null:+$('gameThem').value};if(!item.opponent||!item.date||[item.us,item.them].some(v=>v!==null&&(!Number.isInteger(v)||v<0||v>300))){toast('Confira adversário, data e placar.');return}toast('Sem conexão com a nuvem: o jogo não foi salvo neste aparelho.');}; // gravação real é interceptada pela camada cloud
 function renderNotices(){const box=$('noticeList');if(!box)return;if(document.getElementById('page-notices')?.classList.contains('active'))markNoticesRead(state.notices);const admin=isAdmin();const add=$('addNotice');if(add)add.hidden=!admin;const list=sortedNotices(state.notices);box.innerHTML=list.length?list.map(n=>`<article class="notice-card"><div class="panel-head"><h3>${esc(n.title)}</h3>${admin?`<div class="card-actions"><button class="icon-btn" type="button" data-edit-notice="${esc(n.id)}" aria-label="Editar comunicado">✎</button><button class="icon-btn danger" type="button" data-del-notice="${esc(n.id)}" aria-label="Excluir comunicado">×</button></div>`:''}</div><p>${esc(n.body)}</p><small>${esc(n.date||'')} · Comunicado do ADM</small></article>`).join(''):(cloudDataReady?'<div class="empty-state">Nenhum comunicado publicado.</div>':'<div class="empty-state">Carregando comunicados…</div>');box.querySelectorAll('[data-edit-notice]').forEach(b=>b.onclick=()=>openNotice(state.notices.find(x=>String(x.id)===b.dataset.editNotice)));box.querySelectorAll('[data-del-notice]').forEach(b=>b.onclick=async()=>{if(await askConfirm('Excluir este comunicado?'))toast('A exclusão precisa da conexão com a nuvem e não foi feita neste aparelho.')});updateBadges()}
 function openNotice(n){$('noticeForm').reset();$('noticeForm').dataset.editId=n?.id||'';$('noticeDialog').querySelector('h2').textContent=n?'Editar comunicado':'Novo comunicado';$('noticeTitle').value=n?.title||'';$('noticeBody').value=n?.body||'';$('noticeDialog').showModal()}
 $('addNotice').onclick=()=>openNotice();
 document.querySelectorAll('[data-notice-close]').forEach(b=>b.onclick=()=>$('noticeDialog').close());$('noticeForm').onsubmit=e=>{e.preventDefault();if(!$('noticeTitle').value.trim()||!$('noticeBody').value.trim()){toast('Preencha título e mensagem.');return}toast('Sem conexão com a nuvem: o comunicado não foi publicado neste aparelho.');}; // publicação real é interceptada pela camada cloud
 function currentAccount(){const auth=window.SF_AUTH_USER||null;return auth?{id:auth.id,role:auth.role,name:auth.displayName||auth.fullName||auth.nickname||'Atleta'}:{id:'',role:'guest',name:''}}
 function profileDefaults(){const a=currentAccount();return {nickname:a.name,fullName:a.name,number:'',position:'',bio:'',photo:'',role:a.role,updatedAt:null}}
 function profileStorageKey(uid){const id=uid||currentAccount().id;return id?'sf-profile:'+id:'sf-profile:guest'}

 // ---- Perfil na conta (Supabase) -------------------------------------
 // O perfil (foto, nickname, nome, número, posição, bio) é gravado em
 // public.profiles, ligado ao user_id. O localStorage vira só cache:
 // desinstalar o app ou trocar de celular não apaga mais o perfil.
 // Estatísticas (vitórias/pontos/partidas) derivam dos jogos, que já
 // vêm da nuvem via setCloudData — nada manual para sincronizar aqui.
 const PROFILE_COLUMNS='nickname,full_name,display_name,jersey_number,position,bio,photo_data,updated_at';
 const PROFILE_COLUMNS_SEM_FOTO='nickname,full_name,display_name,jersey_number,position,bio,updated_at';
 const isMissingColumnError=err=>err?.code==='42703'||err?.code==='PGRST204'||/column .* does not exist|could not find the .* column/i.test(String(err?.message||''));
 async function supabaseClient(){try{return window.SF_AUTH?.getClient?await window.SF_AUTH.getClient():null}catch{return null}}
 function profileToRow(p){const num=String(p.number??'').trim();return{nickname:p.nickname||'',full_name:p.fullName||'',display_name:p.fullName||p.nickname||'',jersey_number:/^\d{1,3}$/.test(num)?Number(num):null,position:p.position||'',bio:String(p.bio||'').slice(0,240),photo_data:p.photo||null,updated_at:p.updatedAt||new Date().toISOString()}}
 function rowToProfile(row){if(!row)return null;return{nickname:row.nickname||'',fullName:row.full_name||row.display_name||'',number:row.jersey_number==null?'':String(row.jersey_number),position:row.position||'',bio:row.bio||'',photo:row.photo_data||'',updatedAt:row.updated_at||null}}
 const profileHasData=p=>!!(p&&(p.photo||p.bio||p.position||p.number||(p.nickname&&p.nickname!=='Atleta')));
 async function fetchCloudProfile(userId){
  const client=await withTimeout(supabaseClient(),10000);if(!client||!userId)return null;
  let {data,error}=await withTimeout(client.from('profiles').select(PROFILE_COLUMNS).eq('user_id',userId).maybeSingle());
  if(error&&isMissingColumnError(error))({data,error}=await withTimeout(client.from('profiles').select(PROFILE_COLUMNS_SEM_FOTO).eq('user_id',userId).maybeSingle()));
  if(error)throw error;
  return rowToProfile(data);
 }
 async function saveCloudProfile(profile,uid){
  const account=currentAccount();
  const ownerId=uid||account.id;
  if(window.SF_AUTH_USER?.demo)throw new Error('demonstração');
  if(!ownerId)throw new Error('sem conta conectada');
  if(String(account.id)!==String(ownerId))throw new Error('a conta mudou durante o salvamento; nada foi gravado na conta nova');
  const client=await withTimeout(supabaseClient(),10000);
  if(!client)throw new Error('Conexão com a conta indisponível');
  if(String(currentAccount().id)!==String(ownerId))throw new Error('a conta mudou durante o salvamento; nada foi gravado na conta nova');
  const row=profileToRow(profile);
  if(row.photo_data&&row.photo_data.length>400000)throw new Error('foto grande demais para salvar na conta');
  let {data,error}=await withTimeout(client.from('profiles').update(row).eq('user_id',ownerId).select('user_id,updated_at'));
  let photoSaved=true;
  if(error&&isMissingColumnError(error)){ // migração da foto ainda não rodada
   const {photo_data,...semFoto}=row;
   ({data,error}=await withTimeout(client.from('profiles').update(semFoto).eq('user_id',ownerId).select('user_id,updated_at')));
   photoSaved=false;
  }
  if(error)throw error;
  if(!data||!data.length)throw new Error('perfil da conta não encontrado no banco');
  return {photoSaved,updatedAt:data[0]?.updated_at||row.updated_at};
 }
 let cloudProfileSyncFor='',cloudProfileSyncPromise=null,cloudProfileLastSyncAt=0;
 let profileSaveInFlight=false,deferredCloudProfile=null,deferredCloudProfileFor='',deferredNotifiedFor='';
 // Atualiza o perfil na sessão (outro aparelho) sem atropelar salvamento
 // local mais novo: salvamento local ainda não confirmado na nuvem fica
 // marcado pendingSync e nunca é sobrescrito pela cópia da nuvem; sem
 // pendência local, a nuvem é a fonte (comparando com a última versão
 // conhecida, cloudUpdatedAt — relógio de outro aparelho não decide).
 function syncProfileFromCloud(force=false){
  const account=currentAccount();
  if(!account.id||window.SF_AUTH_USER?.demo)return Promise.resolve(false);
  if(profileSaveInFlight)return Promise.resolve(false); // salvando agora: não compete
  if(cloudProfileSyncPromise&&cloudProfileSyncFor===account.id)return cloudProfileSyncPromise;
  if(!force&&cloudProfileSyncFor===account.id&&Date.now()-cloudProfileLastSyncAt<10000)return Promise.resolve(false);
  cloudProfileSyncFor=account.id;cloudProfileLastSyncAt=Date.now();
  const baseAtStart=read(profileStorageKey(account.id),null)?.cloudUpdatedAt||null;
  cloudProfileSyncPromise=(async()=>{
   try{
    const cloud=await fetchCloudProfile(account.id);
    if(!cloud)return false;
    if(profileSaveInFlight)return false;
    if(String(currentAccount().id)!==String(account.id))return false; // trocou de conta: descarta
    const local=read(profileStorageKey(account.id),null);
    // Salvamos neste aparelho enquanto a leitura vinha e ela trouxe a
    // versão anterior ao salvamento: leitura velha, ignora.
    if(local?.cloudUpdatedAt&&local.cloudUpdatedAt!==baseAtStart&&cloud.updatedAt===baseAtStart)return false;
    const cloudChanged=!local||!local.cloudUpdatedAt||local.cloudUpdatedAt!==cloud.updatedAt;
    if(local?.pendingSync&&profileHasData(local)){
     if(cloudChanged&&local.cloudUpdatedAt){
      // Mudou nos dois aparelhos: mantém o salvamento local (não
      // sobrescreve nem apaga o do outro aparelho sem o usuário salvar).
      if(deferredNotifiedFor!==cloud.updatedAt){deferredNotifiedFor=cloud.updatedAt;
       toast('Seu perfil foi alterado em outro aparelho, mas há um salvamento deste aparelho ainda não enviado. Ele foi mantido; salve o perfil de novo para enviar esta versão.')}
      return false;
     }
     const result=await saveCloudProfile({...profileDefaults(),...local},account.id).catch(()=>null);
     if(result)write(profileStorageKey(account.id),{...local,pendingSync:!result.photoSaved,photoPending:!result.photoSaved,cloudUpdatedAt:result.updatedAt});
     return false;
    }
    if(profileHasData(local)&&!local.cloudUpdatedAt){
     // Legado (antes das marcas pendingSync/cloudUpdatedAt): se o
     // salvamento deste aparelho é mais novo que a nuvem, ele vence e
     // sobe — nunca é sobrescrito. Depois disso as marcas assumem.
     const localTime=Date.parse(local?.updatedAt||'')||0,cloudTime=Date.parse(cloud.updatedAt||'')||0;
     if(localTime>cloudTime||!profileHasData(cloud)){
      const result=await saveCloudProfile({...profileDefaults(),...local},account.id).catch(()=>null);
      if(result)write(profileStorageKey(account.id),{...local,pendingSync:!result.photoSaved,photoPending:!result.photoSaved,cloudUpdatedAt:result.updatedAt});
      return false;
     }
    }
    if(local&&local.cloudUpdatedAt&&!cloudChanged)return false; // já é a versão atual
    const merged={...profileDefaults(),...cloud,role:account.role,pendingSync:!!local?.photoPending,photoPending:!!local?.photoPending,photo:local?.photoPending&&local.photo?local.photo:cloud.photo,cloudUpdatedAt:cloud.updatedAt};
    if($('profileEditor')&&!$('profileEditor').hidden){
     // Editando agora: não troca os campos debaixo do usuário; aplica
     // ao fechar/descartar a edição (loadProfile).
     deferredCloudProfile=merged;deferredCloudProfileFor=account.id;
     if(deferredNotifiedFor!==cloud.updatedAt){deferredNotifiedFor=cloud.updatedAt;
      toast('Seu perfil foi atualizado em outro aparelho. A nova versão aparece ao fechar a edição sem salvar.')}
     return false;
    }
    deferredCloudProfile=null;
    if(String(currentAccount().id)!==String(account.id))return false;
    write(profileStorageKey(account.id),merged);
    state.profile=merged;
    loadProfile();
    return true;
   }catch(err){console.warn('Perfil da conta indisponível; usando cópia do aparelho.',err);return false}
  })().finally(()=>{cloudProfileSyncPromise=null});
  return cloudProfileSyncPromise;
 }
 window.addEventListener('sf:app-auth-ready',()=>syncProfileFromCloud(true));
 window.addEventListener('sf:authenticated',()=>syncProfileFromCloud(true));
 // Sessão aberta: volta para a aba / foco / a cada minuto confere se o
 // perfil mudou em outro aparelho (sem Realtime de profiles, é polling
 // honesto de 60s só com a aba visível e conta conectada).
 document.addEventListener?.('visibilitychange',()=>{if(!document.hidden)syncProfileFromCloud()});
 window.addEventListener('focus',()=>syncProfileFromCloud());
 window.addEventListener('online',()=>syncProfileFromCloud(true)); // edição offline sobe ao voltar a conexão
 // Perfil x ficha: ADM editou a ficha vinculada -> perfil acompanha
 // (sem atropelar edição local pendente). O caminho inverso (salvar
 // perfil sendo ADM) atualiza a ficha no handler de salvar.
 window.addEventListener('sf:athletes-updated',()=>{
  const auth=window.SF_AUTH_USER;if(!auth||auth.demo||!auth.athleteId)return;
  const ficha=[...(window.SF_APP_DATA?.athletes||[]),...(window.SF_APP_DATA?.archivedAthletes||[])].find(a=>String(a.id)===String(auth.athleteId));
  if(!ficha)return;
  const local=read(profileStorageKey(auth.id),null);
  if(!local||local.pendingSync)return;
  const next={...local,fullName:ficha.name||local.fullName,number:ficha.jerseyNumber==null||ficha.jerseyNumber===''?local.number:String(ficha.jerseyNumber),position:ficha.position||local.position};
  if(next.fullName!==local.fullName||next.number!==local.number||next.position!==local.position){write(profileStorageKey(auth.id),next);state.profile=next;if($('profileEditor')?.hidden)loadProfile()}
 });
 const profilePollTimer=setInterval(()=>{if(!document.hidden)syncProfileFromCloud()},60000);
 profilePollTimer?.unref?.();
 let pendingPhoto=null;
 function loadProfile(){
  const nicknameInput=$('profileNickname');if(!nicknameInput)return;
  if(deferredCloudProfile&&!profileSaveInFlight&&!window.SF_AUTH_USER?.demo){
   if(String(deferredCloudProfileFor)!==String(currentAccount().id)){deferredCloudProfile=null;deferredCloudProfileFor=''}
   else{const localNow=read(profileStorageKey(),null);
   if(!localNow?.pendingSync){write(profileStorageKey(),deferredCloudProfile);deferredCloudProfile=null;deferredCloudProfileFor=''}}}
  const account=currentAccount(),demoProfile=!!window.SF_AUTH_USER?.demo;
  const stored=demoProfile
   ?{nickname:'atleta',fullName:'Atleta (demonstração)',number:'10',position:'Armador',bio:'Perfil de exemplo da demonstração do site. Sem conta e somente leitura: nada é salvo.',photo:''}
   :read(profileStorageKey(),profileDefaults());
  state.profile={...profileDefaults(),...(stored&&typeof stored==='object'?stored:{})};
  const profile=state.profile;pendingPhoto=profile.photo||'';
  nicknameInput.value=profile.nickname||'';$('profileFullName').value=profile.fullName||'';$('profileNumber').value=profile.number||'';$('profilePosition').value=profile.position||'';$('profileBio').value=profile.bio||'';
  const initial=(profile.nickname||profile.fullName||account.name||'G').trim().charAt(0).toUpperCase();
  $('profileInitial').textContent=initial;$('profileDisplayName').textContent=profile.fullName||profile.nickname||account.name||'Administrador';
  $('profileNicknameCaption').textContent=profile.nickname?'“'+profile.nickname+'”':'Nickname não definido';
  $('profileJersey').textContent=profile.number||'—';$('profilePositionSummary').textContent=profile.position||'Não informada';
  const role=demoProfile?'DEMONSTRAÇÃO':account.role==='admin'?('ADMINISTRADOR'):'ATLETA';$('profileRoleTag').textContent=role;
  $('profileRoleDescription').textContent=demoProfile?'Perfil de exemplo · sem conta · somente leitura':account.role==='admin'?('Administrador principal · conta autenticada'):'Atleta do Santa Força · perfil pessoal';
  const profileEyebrow=document.querySelector('.profile-page-heading .eyebrow');
  if(profileEyebrow)profileEyebrow.textContent=demoProfile?'DEMONSTRAÇÃO · PERFIL DE EXEMPLO':'SUA CONTA SANTA FORÇA';
  const profileIntro=document.querySelector('.profile-page-heading .muted');
  if(profileIntro)profileIntro.textContent=demoProfile?'Foto, apelido e dados de exemplo. Na conta real, ficam salvos na sua conta.':'Foto, apelido e dados salvos na sua conta.';
  const storageNote=$('profileStorageNote');
  if(storageNote){const ficha=(!demoProfile&&window.SF_AUTH_USER?.athleteId)?[...(window.SF_APP_DATA?.athletes||[]),...(window.SF_APP_DATA?.archivedAthletes||[])].find(a=>String(a.id)===String(window.SF_AUTH_USER.athleteId)):null;const diverge=ficha&&((ficha.jerseyNumber!=null&&ficha.jerseyNumber!==''&&String(ficha.jerseyNumber)!==String(profile.number||''))||(ficha.position&&ficha.position!==profile.position));storageNote.textContent=demoProfile?'Demonstração somente leitura: este perfil é de exemplo e nada é salvo neste aparelho nem no servidor. Crie sua conta gratuita de atleta para ter um perfil de verdade.':profile.pendingSync?'Há um salvamento deste perfil ainda não confirmado na conta (guardado neste aparelho). Ele sobe sozinho quando a conexão voltar; a nuvem não passa por cima dele.':diverge?`Atenção: número/posição deste perfil diferem da sua ficha esportiva (camisa ${ficha.jerseyNumber??'—'}, ${ficha.position||'posição não informada'}), que é controlada pela administração. Ao salvar sendo administrador, a ficha é atualizada junto.`:'Ao salvar, o perfil fica gravado na sua conta e volta ao entrar em qualquer aparelho.'}
  const editButton=$('editProfileButton');
  if(editButton)editButton.textContent=demoProfile?'Perfil de exemplo (somente leitura)':'Editar Perfil';
  document.querySelectorAll('.profile-stat-grid small').forEach((el,i)=>{
   const labels=['Vitórias do time','Pontos do time','Partidas do time'];
   if(labels[i])el.textContent=labels[i]+(demoProfile?' (exemplo)':'');
  });
  const bio=$('profileBioSummary');if(bio){bio.textContent=profile.bio||'';bio.hidden=!profile.bio}
  const image=$('profilePhotoPreview');if(profile.photo){image.src=profile.photo;image.classList.add('visible')}else{image.removeAttribute('src');image.classList.remove('visible')}
  const dashboardImage=$('dashboardPhoto'),dashboardInitial=$('dashboardInitial');
  if(dashboardImage&&dashboardInitial){if(profile.photo){dashboardImage.src=profile.photo;dashboardImage.hidden=false;dashboardInitial.hidden=true}else{dashboardImage.removeAttribute('src');dashboardImage.hidden=true;dashboardInitial.hidden=false;dashboardInitial.textContent=initial}}
  if($('dashboardGreeting'))$('dashboardGreeting').textContent='Olá, '+((profile.fullName||profile.nickname||account.name||'atleta').trim().split(/\s+/)[0])+'!';
  if($('profileBioCount'))$('profileBioCount').textContent=String(($('profileBio').value||'').length);
  const games=state.games,completed=(Array.isArray(games)?games:[]).filter(game=>game.us!==null&&game.them!==null&&game.us!==''&&game.them!==''&&Number.isFinite(Number(game.us))&&Number.isFinite(Number(game.them)));
  $('profileWins').textContent=completed.filter(game=>Number(game.us)>Number(game.them)).length;
  $('profilePoints').textContent=completed.reduce((sum,game)=>sum+(Number(game.us)||0),0);$('profileMatches').textContent=completed.length;
  if($('profileEditor'))$('profileEditor').hidden=true;
  syncProfileFromCloud();
 }
 $('editProfileButton').addEventListener('click',()=>{if(window.SF_AUTH_USER?.demo){toast('Demonstração somente leitura: este perfil é de exemplo e nada é salvo. Crie sua conta gratuita de atleta para editar seu perfil.');return}$('profileEditor').hidden=false;$('profileEditor').scrollIntoView({behavior:'smooth',block:'start'})});
 // Editor de foto de perfil estilo Instagram: arrastar para escolher a
 // área, zoom com o controle (ou pinça), prévia redonda igual ao perfil.
 function loadProfileImageFile(file){return new Promise((resolve,reject)=>{
  if(!file.type.match(/^image\/(jpeg|png|webp)$/))return reject(new Error('Use uma imagem JPG, PNG ou WebP.'));
  if(file.size>8*1024*1024)return reject(new Error('A imagem original deve ter até 8 MB.'));
  const reader=new FileReader();reader.onerror=()=>reject(new Error('Não foi possível ler a imagem.'));
  reader.onload=()=>{const img=new Image();img.onerror=()=>reject(new Error('Arquivo de imagem inválido.'));img.onload=()=>resolve(img);img.src=reader.result};
  reader.readAsDataURL(file)})}
 function openPhotoCropper(img){return new Promise(resolve=>{
  let overlay=$('sfPhotoCropper');
  if(!overlay){
   const style=document.createElement('style');style.textContent=`
    #sfPhotoCropper{position:fixed;inset:0;z-index:100000;background:rgba(0,0,0,.92);display:grid;place-items:center;padding:18px}
    #sfPhotoCropper[hidden]{display:none!important}
    .sf-crop-card{width:min(94vw,380px);max-height:94dvh;overflow-y:auto;background:#111111;border:1px solid #b8020a;border-radius:20px;padding:20px;color:#ffffff;text-align:center}
    .sf-crop-card h3{margin:0 0 6px;font:600 22px Oswald,sans-serif}
    .sf-crop-card p{margin:0 0 16px;color:#c9c9c9;font-size:13px;line-height:1.5}
    .sf-crop-view{position:relative;width:min(76vw,300px);aspect-ratio:1;margin:0 auto;border-radius:50%;overflow:hidden;border:3px solid #da030a;background:repeating-conic-gradient(#222222 0% 25%,#111111 0% 50%) 0 0/24px 24px;touch-action:none;cursor:grab}
    .sf-crop-view:active{cursor:grabbing}
    .sf-crop-view img{position:absolute;max-width:none;user-select:none;-webkit-user-drag:none;pointer-events:none}
    .sf-crop-zoom{display:flex;align-items:center;gap:12px;margin:18px 4px 4px;color:#c9c9c9;font-size:18px}
    .sf-crop-zoom input{flex:1;accent-color:#da030a}
    .sf-crop-actions{display:flex;gap:10px;margin-top:16px}
    .sf-crop-actions button{flex:1;min-height:50px;border-radius:13px;font-weight:800;font-size:14px;cursor:pointer}
    .sf-crop-cancel{background:transparent;border:1px solid #b8020a;color:#ffffff}
    .sf-crop-ok{background:#a80208;border:1px solid #da030a;color:#fff}`;
   document.head.append(style);
   overlay=document.createElement('div');overlay.id='sfPhotoCropper';overlay.hidden=true;
   overlay.innerHTML=`<div class="sf-crop-card" role="dialog" aria-modal="true" aria-label="Ajustar foto de perfil">
    <h3>Ajustar foto</h3><p>Arraste a foto para escolher a melhor área e use o zoom para aproximar ou afastar.</p>
    <div class="sf-crop-view" id="sfCropView"><img id="sfCropImg" alt=""></div>
    <div class="sf-crop-zoom"><span>−</span><input id="sfCropZoom" type="range" min="1" max="3" step="0.01" value="1" aria-label="Zoom da foto"><span>+</span></div>
    <div class="sf-crop-actions"><button type="button" class="sf-crop-cancel" id="sfCropCancel">Cancelar</button>
    <button type="button" class="sf-crop-ok" id="sfCropOk">Usar esta foto</button></div></div>`;
   document.body.append(overlay);
  }
  const view=$('sfCropView'),image=$('sfCropImg'),zoomInput=$('sfCropZoom');
  image.src=img.src;zoomInput.value='1';overlay.hidden=false;
  // V/base mudam ao girar o aparelho ou redimensionar: recalcula
  // mantendo o ponto central da foto e o zoom (sem salto).
  let V=view.clientWidth||300;
  let base=Math.max(V/img.naturalWidth,V/img.naturalHeight);
  let zoom=1,x=(V-img.naturalWidth*base)/2,y=(V-img.naturalHeight*base)/2;
  const clamp=()=>{const w=img.naturalWidth*base*zoom,h=img.naturalHeight*base*zoom;
   x=Math.min(0,Math.max(V-w,x));y=Math.min(0,Math.max(V-h,y));
   image.style.width=w+'px';image.style.height=h+'px';
   image.style.left=x+'px';image.style.top=y+'px'};
  clamp();
  const onResize=()=>{
   const newV=view.clientWidth||V;if(newV===V)return;
   const cx=(V/2-x)/(base*zoom),cy=(V/2-y)/(base*zoom); // centro em px da foto
   V=newV;base=Math.max(V/img.naturalWidth,V/img.naturalHeight);
   x=V/2-cx*base*zoom;y=V/2-cy*base*zoom;clamp()};
  window.addEventListener('resize',onResize);
  window.addEventListener('orientationchange',onResize);
  const pointers=new Map();let pinch=null; // {dist,midX,midY} em coords da view
  view.onpointerdown=e=>{view.setPointerCapture(e.pointerId);pointers.set(e.pointerId,{x:e.clientX,y:e.clientY});pinch=null};
  view.onpointermove=e=>{
   if(!pointers.has(e.pointerId))return;
   const prev=pointers.get(e.pointerId);
   pointers.set(e.pointerId,{x:e.clientX,y:e.clientY});
   if(pointers.size===1){x+=e.clientX-prev.x;y+=e.clientY-prev.y;clamp();return}
   if(pointers.size!==2)return;
   const pts=[...pointers.values()];
   const dist=Math.hypot(pts[0].x-pts[1].x,pts[0].y-pts[1].y);
   const rect=view.getBoundingClientRect();
   const mid={x:(pts[0].x+pts[1].x)/2-rect.left,y:(pts[0].y+pts[1].y)/2-rect.top};
   if(!pinch||!(pinch.dist>0)){pinch={dist,mid};return} // 1º movimento da pinça só ancora
   // Zoom ancorado no ponto médio dos dedos: o ponto da foto sob os
   // dedos continua sob os dedos (sem salto), e arrastar os dois
   // dedos juntos move a foto junto.
   const imgX=(pinch.mid.x-x)/(base*zoom),imgY=(pinch.mid.y-y)/(base*zoom);
   zoom=Math.min(3,Math.max(1,zoom*dist/pinch.dist));
   zoomInput.value=String(zoom);
   x=mid.x-imgX*base*zoom;y=mid.y-imgY*base*zoom;
   pinch={dist,mid};clamp()};
  const release=e=>{pointers.delete(e.pointerId);pinch=null};
  view.onpointerup=release;view.onpointercancel=release;
  function setZoom(next){
   const clampedZoom=Math.min(3,Math.max(1,next));
   const cx=(V/2-x)/(base*zoom),cy=(V/2-y)/(base*zoom);
   zoom=clampedZoom;zoomInput.value=String(zoom);
   x=V/2-cx*base*zoom;y=V/2-cy*base*zoom;clamp()}
  zoomInput.oninput=()=>setZoom(Number(zoomInput.value));
  const close=value=>{
   window.removeEventListener('resize',onResize);
   window.removeEventListener('orientationchange',onResize);
   overlay.hidden=true;resolve(value)};
  $('sfCropCancel').onclick=()=>close(null);overlay.onkeydown=e=>{if(e.key==='Escape')close(null)};overlay.tabIndex=-1;overlay.focus();
  $('sfCropOk').onclick=()=>{
   const size=V/(base*zoom);
   const render=sizePx=>{
    const canvas=document.createElement('canvas');
    canvas.width=sizePx;canvas.height=sizePx;
    const ctx=canvas.getContext('2d');
    ctx.drawImage(img,-x/(base*zoom),-y/(base*zoom),size,size,0,0,sizePx,sizePx);
    return canvas};
   // PNG/WebP transparente: JPEG achataria a transparência em preto.
   // Detecta alfa e, se houver, entrega PNG (reduzindo se passar do
   // limite da conta); sem alfa, JPEG como antes.
   const canvas=render(640);
   let hasAlpha=false;
   try{
    const data=canvas.getContext('2d').getImageData(0,0,640,640).data;
    for(let i=3;i<data.length;i+=4)if(data[i]<255){hasAlpha=true;break}
   }catch{hasAlpha=/^data:image\/(png|webp)/i.test(img.src)}
   if(hasAlpha){
    const fullPng=canvas.toDataURL('image/png');
    if(fullPng.length<=390000){close(fullPng);return}
    for(const sizePx of[512,384,256]){
     const dataUrl=render(sizePx).toDataURL('image/png');
     if(dataUrl.length<=390000){close(dataUrl);return}
    }
    // PNG grande demais mesmo reduzido: JPEG sobre o fundo do avatar
    // (preto quente do app), nunca preto puro.
    const ctx=canvas.getContext('2d');
    ctx.globalCompositeOperation='destination-over';
    ctx.fillStyle='#111111';ctx.fillRect(0,0,640,640);
    let quality=.82,dataUrl=canvas.toDataURL('image/jpeg',quality);
    while(dataUrl.length>390000&&quality>.35){quality-=.12;dataUrl=canvas.toDataURL('image/jpeg',quality)}
    close(dataUrl);return;
   }
   let quality=.82,dataUrl=canvas.toDataURL('image/jpeg',quality);while(dataUrl.length>390000&&quality>.35){quality-=.12;dataUrl=canvas.toDataURL('image/jpeg',quality)}close(dataUrl)};
 })}
 const photoInput=$('profilePhoto');if(photoInput){$('profilePhotoTrigger').onclick=()=>{if(window.SF_AUTH_USER?.demo){toast('Demonstração somente leitura: a foto de perfil é só na conta real; nada foi salvo.');return}photoInput.click()};photoInput.onchange=async e=>{const file=e.target.files?.[0];if(!file)return;try{const img=await loadProfileImageFile(file);const data=await openPhotoCropper(img);if(!data)return;pendingPhoto=data;$('profilePhotoPreview').src=data;$('profilePhotoPreview').classList.add('visible');$('profileEditor').hidden=false;$('profileEditor').scrollIntoView({behavior:'smooth',block:'start'});toast('Foto ajustada. Salve o perfil para confirmar.')}catch(err){toast(err.message)}finally{e.target.value=''}}}
 $('removeProfilePhoto')?.addEventListener('click',()=>{if(window.SF_AUTH_USER?.demo){toast('Demonstração somente leitura: este perfil é de exemplo e nada é salvo.');return}pendingPhoto='';$('profilePhotoPreview').removeAttribute('src');$('profilePhotoPreview').classList.remove('visible');toast('Foto removida da edição. Salve para confirmar.')});
 $('profileBio')?.addEventListener('input',e=>$('profileBioCount').textContent=String(e.target.value.length));
 $('profileCancel')?.addEventListener('click',loadProfile);
 $('saveProfile')?.addEventListener('click',async()=>{
  if(window.SF_AUTH_USER?.demo){toast('Demonstração somente leitura: o perfil de exemplo não é salvo neste aparelho nem no servidor.');return}
  if(profileSaveInFlight)return;
  const ownerId=currentAccount().id;
  if(!ownerId){toast('Entre com sua conta para salvar o perfil.');return}
  const nickname=$('profileNickname').value.trim(),fullName=$('profileFullName').value.trim(),number=$('profileNumber').value.trim();
  if(!nickname){toast('Informe um nickname.');$('profileNickname').focus();return}
  if(number&&!/^\d{1,3}$/.test(number)){toast('O número da camisa deve ter até 3 dígitos.');$('profileNumber').focus();return}
  const previous=read(profileStorageKey(ownerId),null);
  const next={...state.profile,nickname,fullName,number,position:$('profilePosition').value,bio:$('profileBio').value.trim().slice(0,240),photo:pendingPhoto||'',role:currentAccount().role,updatedAt:new Date().toISOString(),pendingSync:true,photoPending:!!previous?.photoPending,cloudUpdatedAt:previous?.cloudUpdatedAt||null};
  // Marca pendente ANTES de enviar: edição offline nunca é
  // sobrescrita pela nuvem e sobe no retry (online/foco/minuto).
  if(!write(profileStorageKey(ownerId),next))return;
  state.profile=next;loadProfile();if(window.renderDashboard)window.renderDashboard();
  const btn=$('saveProfile');if(btn)btn.disabled=true;
  profileSaveInFlight=true;
  try{
   const result=await saveCloudProfile(next,ownerId);
   const confirmed={...next,pendingSync:!result.photoSaved,photoPending:!result.photoSaved,cloudUpdatedAt:result.updatedAt};
   write(profileStorageKey(ownerId),confirmed);
   if(String(currentAccount().id)===String(ownerId)){state.profile=confirmed;cloudProfileSyncFor=ownerId;loadProfile()}
   // ADM salvando o próprio perfil vinculado: ficha acompanha.
   const auth=window.SF_AUTH_USER;
   if(auth?.role==='admin'&&auth.athleteId&&window.SF_DATA&&String(auth.id)===String(ownerId)){
    try{await window.SF_DATA.update('athletes',auth.athleteId,{name:fullName||nickname,jersey_number:number===''?null:Number(number),position:next.position||null});window.SF_CLOUD_APP?.refresh?.athletes?.()}
    catch(e){console.warn('Perfil salvo, ficha não acompanhou',e);toast('Perfil salvo na conta, mas a ficha esportiva não acompanhou: confira a ficha do atleta.')}
   }
   toast(result.photoSaved?'Perfil salvo na sua conta.':'Perfil salvo na sua conta, mas a foto ficou só neste aparelho (pendente).');
  }catch(err){
   console.warn('Falha ao salvar perfil na conta',err);
   toast('Sem confirmação da conta: o perfil ficou guardado neste aparelho como pendente e sobe sozinho quando a conexão voltar.');
  }finally{profileSaveInFlight=false;if(btn)btn.disabled=false}
 });
 let renderingNotifications=false;function renderNotifications(){if(renderingNotifications)return;renderingNotifications=true;try{renderNotificationsInner()}finally{renderingNotifications=false}}function renderNotificationsInner(){const box=$('notificationList');if(!box)return;reconcileNotifications();maybeBaselineAll();const all=visibleNotifications();if(document.getElementById('page-notifications')?.classList.contains('active'))markNoticesRead(all);const truncatedWarn=window.SF_LIST_TRUNCATED&&Object.keys(window.SF_LIST_TRUNCATED).some(k=>window.SF_LIST_TRUNCATED[k])?'<div class="empty-state" role="status">Mostrando os avisos mais recentes; há registros mais antigos na nuvem além do limite de leitura desta tela.</div>':'';const shown=all.slice(0,200);const moreWarn=all.length>shown.length?`<div class="empty-state" role="status">Mostrando os ${shown.length} avisos mais recentes de ${all.length}; o contador do sininho considera todos.</div>`:'';box.innerHTML=truncatedWarn+moreWarn+(all.length?shown.map(n=>`<article class="notice-card"><h3>${esc(n.title)}</h3><p>${esc(n.body)}</p><small>${esc(n.date||'Aviso')} · ${esc(n.kindLabel||'Comunicado do ADM')}</small></article>`).join(''):(cloudDataReady?'<div class="empty-state">Você não tem notificações por enquanto.</div>':'<div class="empty-state">Carregando avisos…</div>'));updateBadges()}
 $('clearNotifications').onclick=async()=>{
 const btn=$('clearNotifications');if(btn.disabled)return;
 const all=visibleNotifications();
 if(!all.length){toast('Não há avisos para limpar.');return}
 btn.disabled=true;
 try{
  all.forEach(n=>dismissedNotifications.add(noticeKey(n)));saveDismissed();
  const result=await markNoticesRead(all,{quiet:true});
  renderNotifications();dispatchReadSeed();
  const hasNotices=all.some(n=>categoryOf(n.id)==='notices');
  if(result.cloudConfirmed)toast('Avisos marcados como lidos na sua conta e ocultados neste aparelho. Os comunicados continuam no mural.');
  else if(hasNotices&&isRealUser())toast('Avisos ocultados neste aparelho, mas a conta NÃO confirmou a leitura: em outro aparelho eles podem voltar como não lidos. Os comunicados continuam no mural.');
  else if(window.SF_AUTH_USER?.demo)toast('Avisos de exemplo ocultados nesta demonstração. Nada foi salvo.');
  else toast('Avisos ocultados neste aparelho. Os comunicados continuam no mural.');
 }finally{btn.disabled=false}
};
 // Chat real (grupo + individual atleta/ADM): sf-chat.js.
 document.querySelectorAll('.brand-mark').forEach(el=>{el.innerHTML='<img src="./santa-forca-simbolo.png" alt="Santa Força" style="width:100%;height:100%;object-fit:contain">'});const loginMark=document.querySelector('.login-emblem');if(loginMark)loginMark.innerHTML='<img src="./santa-forca-simbolo.png" alt="Santa Força" style="width:100%;height:100%;object-fit:contain">';


 // Ajustes 1.5: navegação autenticada, chat restrito à área logada e atalhos mobile.
 const gateStyle=document.createElement('style');gateStyle.textContent=`body:not(.app-authenticated) #chatFab,body:not(.app-authenticated) #chatWindow,body:not(.app-authenticated) #navChat{display:none!important}.bottom-nav button[hidden],#chatFab[hidden],#chatWindow[hidden]{display:none!important}.bottom-nav button[data-page=attendance]{color:#ff6b6b}.attendance-panel .presence-controls button{min-height:34px;padding:7px 11px;font-size:11px}.quick-actions button:focus-visible,.nav-item:focus-visible,.bottom-nav button:focus-visible{outline:2px solid #ff6b6b;outline-offset:2px}`;document.head.append(gateStyle);
 const quick=document.querySelector('.quick-actions');if(quick&&!quick.querySelector('[data-go="attendance"]')){const b=document.createElement('button');b.dataset.go='attendance';b.innerHTML='<b>✓</b><span><strong>Fazer chamada</strong><small>Marcar presentes e ausentes</small></span><i>→</i>';quick.append(b);b.onclick=()=>showPage('attendance')}

 const navChatButton=$('navChat');if(navChatButton){navChatButton.onclick=()=>{showPage('chat');const panel=$('chatWindow');panel.hidden=false;panel.setAttribute('aria-hidden','false');panel.classList.add('open');panel.classList.remove('minimized');};}
 const chatPanel=$('chatWindow'),chatHost=$('chatPageHost');if(chatPanel&&chatHost){chatHost.append(chatPanel);chatPanel.hidden=true;chatPanel.setAttribute('aria-hidden','true');}
 document.querySelectorAll('[data-go=profile]').forEach(b=>b.addEventListener('click',()=>setTimeout(loadProfile,0)));
 document.querySelectorAll('[data-go=chat]').forEach(b=>b.addEventListener('click',()=>{showPage('chat');if(chatPanel){chatPanel.hidden=false;chatPanel.classList.add('open')}}));
function setCloudData(data){if(!data||typeof data!=='object')return;
 // Sem conta, dado nenhum entra na central (ex.: snapshot restaurado
 // ao sair da demonstração): limpa o que houver e mantém o sininho zerado.
 if(!window.SF_AUTH_USER){state.trainings=[];state.games=[];state.notices=[];state.notifications=[];cloudDataReady=false;window.SF_REMINDERS=[];renderCalendar();renderGames();renderNotices();renderNotifications();updateBadges();return}
 cloudDataReady=true;if(Array.isArray(data.trainings))state.trainings=data.trainings.filter(x=>x&&typeof x==='object');if(Array.isArray(data.games))state.games=data.games.filter(x=>x&&typeof x==='object');if(Array.isArray(data.notices)){state.notices=data.notices.filter(x=>x&&typeof x==='object');state.notifications=state.notices.map(n=>({id:n.id,title:n.title,body:n.body,date:n.date,publishedAt:n.publishedAt}))}else if(Array.isArray(data.notifications))state.notifications=data.notifications.filter(x=>x&&typeof x==='object');const demoUser=!!window.SF_AUTH_USER?.demo;
 // Autoritativo é o MÓDULO confirmado, não o núcleo "pronto": carga
 // parcial (notices falhou, resto ok) ou lista vazia de carga em
 // andamento/que falhou não decide o baseline do 1º login — senão a
 // recarga de recuperação nasce com o sininho cheio de aviso antigo.
 if(Array.isArray(data.notices)&&(demoUser||window.SF_MODULE_STATUS?.notices?.status==='ready'))noticesAuthoritative=true;
 if((Array.isArray(data.trainings)||Array.isArray(data.games))&&(demoUser||(window.SF_MODULE_STATUS?.trainings?.status==='ready'&&window.SF_MODULE_STATUS?.games?.status==='ready')))eventsAuthoritative=true;
 reconcileNotifications();maybeBaselineAll();dispatchReadSeed();
 renderCalendar();renderGames();renderNotices();renderNotifications();updateBadges();if($('page-profile')?.classList.contains('active')&&$('profileEditor')?.hidden)loadProfile()}
window.sfEnhancements={renderCalendar,renderGames,renderNotices,renderNotifications,loadProfile,setCloudData,updateBadges,syncProfileFromCloud,saveCloudProfile,markNoticesRead,unreadCount};window.addEventListener("sf:data-restored",()=>{loadLocalNotifState();state.profile=read(profileStorageKey(),{nickname:"Atleta",number:"",position:"",bio:"",photo:""});renderCalendar();renderGames();renderNotices();renderNotifications();loadProfile()});
 renderCalendar();renderGames();renderNotices();renderNotifications();loadProfile();
})();
