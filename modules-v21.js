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
   (document.querySelector('dialog[open]')||document.body).append(overlay);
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
  // Relógio de referência do servidor (sf-data-supabase.js sincroniza pelo
  // cabeçalho Date do Supabase e guarda o deslocamento). Lembrete de 24h,
  // "hoje" e horário passado não dependem só do relógio do aparelho.
  const serverNowMs=()=>{try{return window.SF_SERVER_NOW_MS?window.SF_SERVER_NOW_MS():Date.now()}catch{return Date.now()}};
  // Fuso do projeto: "hoje", horário do lembrete e data do documento são
  // sempre America/Fortaleza, mesmo se o aparelho estiver em outro fuso
  // (viagem/fuso errado não muda o dia do treino nem a hora marcada).
  const SF_TZ='America/Fortaleza';
  let sfTzFmt=null;
  const fortalezaParts=ms=>{const d=new Date(ms);try{sfTzFmt=sfTzFmt||new Intl.DateTimeFormat('en-US',{timeZone:SF_TZ,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'});const out={};for(const part of sfTzFmt.formatToParts(d)){if(part.type!=='literal')out[part.type]=Number(part.value)}if([out.year,out.month,out.day].every(Number.isFinite))return out}catch{/* WebView sem o fuso: relógio do aparelho */}return{year:d.getFullYear(),month:d.getMonth()+1,day:d.getDate(),hour:d.getHours(),minute:d.getMinutes(),second:d.getSeconds()}};
  const pad2=n=>String(n).padStart(2,'0');
  const dateKeyOfParts=p=>`${p.year}-${pad2(p.month)}-${pad2(p.day)}`;
  const dateNow=()=>dateKeyOfParts(fortalezaParts(serverNowMs()));
 // Data ISO nunca crua na tela: 2026-12-20 -> 20/12/2026 (timestamp idem,
 // no fuso do projeto). Texto ja legivel passa como esta.
 const fmtDataBR=v=>{const t=String(v??'').trim();const m=/^(\d{4})-(\d{2})-(\d{2})$/.exec(t);if(m)return`${m[3]}/${m[2]}/${m[1]}`;if(/^\d{4}-\d{2}-\d{2}T/.test(t)){const d=new Date(t);if(!Number.isNaN(d.getTime()))return d.toLocaleDateString('pt-BR',{timeZone:SF_TZ})}return t};
  // Data/hora de parede em Fortaleza -> instante (ms). Itera o deslocamento
  // do fuso em vez de fixar UTC-3; data inexistente (30/02) vira NaN.
  const fortalezaWallMs=(date,time)=>{const dm=/^(\d{4})-(\d{2})-(\d{2})$/.exec(String(date||'')),tm=/^(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(String(time||'09:00'));if(!dm||!tm)return NaN;const wall={year:+dm[1],month:+dm[2],day:+dm[3],hour:+tm[1],minute:+tm[2],second:+(tm[3]||0)};if(wall.hour>23||wall.minute>59||wall.second>59)return NaN;const wallUtc=Date.UTC(wall.year,wall.month-1,wall.day,wall.hour,wall.minute,wall.second);let guess=wallUtc;for(let i=0;i<3;i++){const p=fortalezaParts(guess);const seenUtc=Date.UTC(p.year,p.month-1,p.day,p.hour,p.minute,p.second);const next=wallUtc-(seenUtc-guess);if(next===guess)break;guess=next}const p=fortalezaParts(guess);return(p.year===wall.year&&p.month===wall.month&&p.day===wall.day&&p.hour===wall.hour&&p.minute===wall.minute&&p.second===wall.second)?guess:NaN};
 const isDemoUser=()=>!!window.SF_AUTH_USER?.demo;
 const DEMO_READONLY='Demonstração somente leitura: dados de exemplo, nada é cadastrado nem salvo neste aparelho ou no servidor.';
 // Na demonstração o núcleo é SÓ o estado de exemplo que o sf-demo.js
 // colocou em SF_APP_DATA: nunca o localStorage real deste aparelho
 // (atletas, chamada e jogos locais de uma conta anterior não aparecem).
 const getCore=()=>isDemoUser()?(window.SF_APP_DATA||{}):(window.SF_APP_DATA||read('santa-forca-demo-v1',{athletes:[],trainings:[],attendance:{}})||{});
 const athletes=()=>Array.isArray(getCore().athletes)?getCore().athletes:[];
 const games=()=>isDemoUser()?(Array.isArray(window.SF_APP_DATA?.games)?window.SF_APP_DATA.games:[]):isCloudUser()?(Array.isArray(window.SF_APP_DATA?.games)?window.SF_APP_DATA.games:[]):(Array.isArray(getCore().games)&&getCore().games.length?getCore().games:read('sf-games',[]).filter(Boolean));
 // =====================================================================
 // MÓDULOS NA NUVEM (Supabase) — estatísticas, avaliações, planos,
 // competições, lembretes, galeria, documentos e placar ao vivo.
 // Conta real (ADM/atleta): a fonte oficial é o Supabase (SF_DATA/RLS).
 // O localStorage guarda apenas CACHE de leitura (sf-cache-*:<uid>), a
 // fila de gravações feitas sem internet (sf-modules-pending-v1:<uid>) e
 // as gravações recusadas pelo servidor (sf-modules-failed-v1:<uid>),
 // sempre POR CONTA e avisando na tela quando algo está só em cache,
 // pendente ou recusado — nunca
 // fingimos que salvou. Na demonstração do site, os módulos mostram
 // SOMENTE dados de exemplo em memória (demoModuleData), somente
 // leitura: nunca leem nem gravam as chaves locais reais do aparelho.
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
 const cloudState={status:'idle',errors:{},data:{},signed:{},truncated:{},gameExtra:{},exerciseNames:{},live:null,subs:[],userKey:'',loading:null,errorNotified:false};
 const isCloudUser=()=>!!(window.SF_AUTH_USER&&!window.SF_AUTH_USER.demo);
 const isAdminUser=()=>window.SF_AUTH_USER?.role==='admin';
 const canWrite=()=>window.SF_AUTH_USER?.demo?false:(!isCloudUser()||isAdminUser());
 const editBtn=(kind,id)=>`<button type="button" class="sf-module-chip" data-sf-action="edit-${kind}" data-id="${esc(id)}">Editar</button>`;
 // Edição reaproveita o formulário do módulo: preenche os campos e marca
 // editingId; o envio faz upsert no mesmo id (nuvem) ou substitui local.
 function fillEditForm(kind,item){
  const form=document.querySelector(`form[data-sf-form="${kind}"]`);
  if(!form||!item){notify('Não foi possível abrir a edição deste registro.');return}
  form.dataset.editingId=item.id;
  for(const el of form.elements){
   // Arquivo escolhido numa tentativa anterior NÃO pode acompanhar a
   // edição de outro registro (substituiria o vídeo sem o ADM pedir).
   if(el.type==='file'){try{el.value=''}catch{/* alguns navegadores */}continue}
   if(!el.name)continue;
   const val=item[el.name];
   if(el.multiple&&Array.isArray(val)){
    [...el.options].forEach(o=>o.selected=val.map(String).includes(String(o.value)));
    // o.selected não passa pelo setter interceptado: sem sincronizar, o
    // botão do controle customizado mostra "Selecionar" com reservas/
    // exercícios já marcados, e o ADM acha que a edição veio vazia.
    el._sfSync?.();el.dispatchEvent(new Event('change',{bubbles:true}));
   }
   else if(val!=null)el.value=Array.isArray(val)?val.join(', '):val;
  }
  form.scrollIntoView({behavior:'smooth',block:'start'});
  notify('Editando registro existente: ajuste e salve para gravar por cima, sem duplicar.');
 }
 const isUuid=v=>/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(v||''));
 const newUuid=()=>{try{return crypto.randomUUID()}catch{return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g,c=>{const r=Math.random()*16|0;return (c==='x'?r:(r&0x3|0x8)).toString(16)})}};
 // Escopo por conta: cache, fila, falhas, lembretes vistos e placar
 // local levam o uid na chave, para uma conta nunca ler/sincronizar os
 // dados locais de outra no mesmo aparelho. Sem conta real (demo), o
 // escopo é 'demo', separado de qualquer conta.
 const accountScope=()=>{const u=window.SF_AUTH_USER;return u&&!u.demo&&(u.id||u.email)?encodeURIComponent(String(u.id||u.email)):'demo'};
 // Dono capturado na ORIGEM de cada caminho secundário (exclusão, placar,
 // competição, arquivo, cache): se a conta trocar enquanto a rede
 // responde/falha, fila/cache/diário vão para o dono original, nunca
 // para a conta nova que estiver na tela quando o erro voltar.
 const currentOwnerUid=()=>String(window.SF_AUTH_USER?.id||'');
 const scopeForUid=uid=>encodeURIComponent(String(uid||''));
 const isCurrentOwner=uid=>!!uid&&currentOwnerUid()===String(uid);
 const scopedKey=base=>`${base}:${accountScope()}`;
 const cacheKey=name=>scopedKey('sf-cache-'+MODULES[name].key);
 const pendingKey=()=>scopedKey('sf-modules-pending-v1');
 const failedKey=()=>scopedKey('sf-modules-failed-v1');
 const seenKey=()=>scopedKey('sf-reminders-seen');
 const liveKey=()=>scopedKey('sf-live-match');
 const PENDING_LIMIT=200;
 const opIdentity=op=>op?.qid||`${op?.op||''}|${op?.table||''}|${op?.row?.id||op?.id||''}|${op?.queuedAt||''}`;
 // Migração das chaves antigas sem uid (versões anteriores), uma vez por
 // conta nesta sessão, sem duplicar e sem vazar para outra conta:
 // - cache antigo sem dono é DESCARTADO (é só cache; a nuvem recarrega);
 // - fila antiga: operação com dono conhecido (created_by/recorded_by/
 //   uploaded_by/ownerUid) só migra para o próprio dono e fica guardada
 //   até ele entrar; SEM dono conhecido, NÃO é adotada pela conta que
 //   estiver logada (dono original desconhecido nunca vira a conta
 //   nova): fica na chave global, sem sincronizar para ninguém;
 // - dono que já não é ADM (rebaixado): a operação de ADM dele é
 //   descartada na migração, não entra na fila do atleta;
 // - placar antigo só é adotado se o ownerUid gravado for desta conta
 //   ADM; lembretes vistos antigos (sem dono) não são adotados.
 let legacyLocalMigratedFor='';
 function migrateLegacyLocalKeys(){
  if(!isCloudUser())return;
  const scope=accountScope();
  if(legacyLocalMigratedFor===scope)return;
  legacyLocalMigratedFor=scope;
  try{Object.values(MODULES).forEach(m=>localStorage.removeItem('sf-cache-'+m.key))}catch{/* sem storage */}
  const legacyQueue=read('sf-modules-pending-v1',[]);
  if(legacyQueue.length){
   const uid=String(window.SF_AUTH_USER.id||'');
   const mine=[],others=[];
   let droppedDemoted=false;
   legacyQueue.forEach(op=>{
    const owner=String(op?.ownerUid||op?.row?.created_by||op?.row?.recorded_by||op?.row?.uploaded_by||'');
    if(owner&&uid&&owner===uid){
     if(isAdminUser())mine.push(op);else droppedDemoted=true; // rebaixado: fila de ADM morre
    }else others.push(op); // outro dono ou dono desconhecido: não adota
   });
   const writeBackLegacy=()=>{
    try{if(others.length)localStorage.setItem('sf-modules-pending-v1',JSON.stringify(others));else localStorage.removeItem('sf-modules-pending-v1')}catch{/* idem */}
   };
   if(mine.length){
    const current=read(pendingKey(),[]);
    const known=new Set(current.map(opIdentity));
    mine.forEach(op=>{const entry=op.qid?op:{...op,qid:uid(),ownerUid:uid};if(!known.has(opIdentity(entry))){known.add(opIdentity(entry));current.push(entry)}});
    // Sem descartar nada, mesmo se passar de 200: novas gravações ficam
    // bloqueadas até a fila baixar. Se não couber no storage, a fila
    // antiga fica intacta para tentar de novo depois.
    if(write(pendingKey(),current))writeBackLegacy();
   }else if(droppedDemoted)writeBackLegacy();
  }
  try{
   const legacyLive=read('sf-live-match',null);
   if(legacyLive&&legacyLive.ownerUid&&String(legacyLive.ownerUid)===String(window.SF_AUTH_USER.id||'')){
    if(isAdminUser()&&localStorage.getItem(liveKey())==null)write(liveKey(),legacyLive);
    localStorage.removeItem('sf-live-match'); // dono conhecido: adotado ou descartado (rebaixado)
   }
   // Sem ownerUid ou de outro dono: não adota placar de ninguém.
  }catch{/* mantém a chave antiga */}
 }
 // Regra do dono: lembrete dura 24 horas a partir do momento em que o ADM
 // manda (created_at) e depois some sozinho para todo mundo.
 const REMINDER_TTL_MS=24*60*60*1000;
 function reminderAlive(x,now=serverNowMs()){
  const sent=Date.parse(x?.createdAt||'');
  if(!isNaN(sent))return now-sent<REMINDER_TTL_MS;
  const when=fortalezaWallMs(x?.date,x?.time||'09:00');
  return isNaN(when)?false:(when-now<=REMINDER_TTL_MS&&now-when<REMINDER_TTL_MS);
 }
 // Publica p/ central/sininho na hora (criar/excluir não espera 1 min).
 function publishReminders(){
  let list=moduleData('reminders');
  if(isDemoUser()&&Array.isArray(window.SF_REMINDERS)){
   const demo=window.SF_REMINDERS.filter(r=>String(r.id).startsWith('demo-')&&reminderAlive(r)&&!list.some(x=>x.id===r.id));
   list=[...demo,...list.filter(x=>String(x.id).startsWith('demo-'))];
  }
  window.SF_REMINDERS=list;
  window.dispatchEvent(new CustomEvent('sf:reminders-updated',{detail:{count:list.length}}));
 }
 // Regra do dono no formulário: some 24h após o ENVIO; agendar p/ depois
 // disso faria sumir antes da hora marcada. Data passada também não.
 // Data estrita AAAA-MM-DD que existe no calendário (31/02 não vira março).
 function isValidDateStr(v){
  const m=/^(\d{4})-(\d{2})-(\d{2})$/.exec(String(v||''));
  if(!m)return false;
  const d=new Date(+m[1],+m[2]-1,+m[3]);
  return d.getFullYear()===+m[1]&&d.getMonth()===+m[2]-1&&d.getDate()===+m[3];
 }
 function validateReminderWhen(v){
  const whenMs=fortalezaWallMs(v.date,v.time||'09:00');
  if(isNaN(whenMs))return'Informe data e horário válidos do lembrete.';
  const now=serverNowMs();
  if(whenMs<=now)return'Esse horário já passou. Escolha um horário de hoje ainda por vir ou de amanhã (dentro de 24 horas).';
  // Fronteira coerente com a vida do lembrete (some ao completar 24h do
  // envio/edição): marcar para daqui a 24h ou mais faria ele sumir na
  // hora marcada ou antes. Editar renova as 24h (created_at novo), então
  // a mesma janela vale para criar e para editar.
  if(whenMs-now>=REMINDER_TTL_MS)return'Lembrete dura 24 horas a partir do envio e depois some. Agendar para 24 horas ou mais faria ele sumir antes da hora marcada — escolha data/horário dentro das próximas 24 horas ou envie mais perto do dia.';
  return'';
 }
 // Exemplos da demonstração, gerados em memória a cada leitura e
 // rotulados. Os ids demo-atleta-1..6 e demo-jogo-* são o contrato com
 // o sf-demo.js. Nada aqui vem do localStorage nem volta para ele.
 function demoModuleData(name){
  const day=offset=>{const p=fortalezaParts(serverNowMs());const d=new Date(Date.UTC(p.year,p.month-1,p.day+offset));return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth()+1)}-${pad2(d.getUTCDate())}`};
  const now=new Date(serverNowMs()).toISOString();
  const data={
   stats:[
    {id:'demo-stat-1',athleteId:'demo-atleta-1',gameId:'demo-jogo-passado',date:day(-3),pts:18,ast:7,reb:4,stl:2,blk:0,fouls:2,fgm:7,fga:13,tpm:2,tpa:5},
    {id:'demo-stat-2',athleteId:'demo-atleta-3',gameId:'demo-jogo-passado',date:day(-3),pts:14,ast:3,reb:6,stl:1,blk:1,fouls:3,fgm:6,fga:11,tpm:1,tpa:3},
    {id:'demo-stat-3',athleteId:'demo-atleta-5',gameId:'demo-jogo-passado',date:day(-3),pts:10,ast:1,reb:11,stl:0,blk:3,fouls:4,fgm:5,fga:8,tpm:0,tpa:0}
   ],
   assessments:[
    {id:'demo-avaliacao-1',athleteId:'demo-atleta-1',date:day(-7),height:172,weight:64,wingspan:176,vertical:42,sprint:3.9,agility:5.4,notes:'Avaliação de exemplo da demonstração.'}
   ],
   plans:[
    {id:'demo-plano-1',title:'Fundamentos da semana (exemplo)',position:'Todas as posições',goal:'Fundamentos',frequency:3,sessions:'Plano de exemplo: drible, passe em movimento e finalização, com recuperação entre as sessões.',drills:['seed-0','seed-2','seed-3']}
   ],
   competitions:[
    {id:'demo-competicao-1',title:'Copa Santa Força (exemplo)',season:String(fortalezaParts(serverNowMs()).year),format:'Amistosos',status:'Em andamento',teams:['Santa Força','Visitantes (exemplo)']}
   ],
   reminders:[
    {id:'demo-lembrete-1',title:'Lembrete de exemplo: trazer documento',kind:'Outro',date:day(0),time:'19:00',body:'Quem ainda não entregou a cópia do documento, trazer no próximo treino. (Exemplo da demonstração)',related:'',athleteId:'',createdAt:now}
   ],
   gallery:[
    {id:'demo-galeria-1',kind:'image',name:'Foto de exemplo da demonstração',data:'./santa-forca-simbolo.png',createdAt:now}
   ],
   documents:[
    {id:'demo-documento-1',name:'Regulamento (exemplo).pdf',type:'application/pdf',size:0,date:day(0),description:'Documento de exemplo da demonstração, sem arquivo para baixar.'}
   ]
  };
  return (data[name]||[]).map(x=>({...x}));
 }
 function moduleData(name){
  if(isDemoUser())return demoModuleData(name);
  migrateLegacyLocalKeys();
  const rows=!isCloudUser()?read(MODULES[name].key,[])
   :Array.isArray(cloudState.data[name])?cloudState.data[name]
   :read(cacheKey(name),[]);
  return name==='reminders'?(rows||[]).filter(x=>reminderAlive(x)):rows;
 }
 function setModuleData(name,rows,scope){
  const ownerScope=scope||accountScope();
  // Memória da tela é da conta ATUAL: lote da conta anterior (troca no
  // meio da rede) não pinta por cima da conta nova; o cache dele, se
  // gravado, vai só para o escopo do dono capturado na origem.
  if(ownerScope===accountScope())cloudState.data[name]=rows;
  // Cache sem URLs assinadas nem binários: só metadados p/ leitura offline.
  write(`sf-cache-${MODULES[name].key}:${ownerScope}`,rows.map(({signedUrl,data,...rest})=>rest));
  if(isAdminUser()&&ownerScope===accountScope())markAdminRole(currentOwnerUid());
 }
 const pendingQueue=()=>{if(isDemoUser())return[];migrateLegacyLocalKeys();return read(pendingKey(),[])};
 const failedQueue=()=>{if(isDemoUser())return[];migrateLegacyLocalKeys();return read(failedKey(),[])};
 // Leitura da fila do DONO capturado (não da conta que estiver na tela
 // depois de uma troca no meio da rede).
 const pendingQueueFor=uid=>uid?read(`sf-modules-pending-v1:${scopeForUid(uid)}`,[]):pendingQueue();
 const failedQueueFor=uid=>uid?read(`sf-modules-failed-v1:${scopeForUid(uid)}`,[]):failedQueue();
 // NUNCA descartar operação para caber no limite: grava a fila inteira.
 // Escopo explícito = dono original; sem escopo, conta atual.
 const savePending=(q,scope)=>isDemoUser()&&!scope?false:write(scope?`sf-modules-pending-v1:${scope}`:pendingKey(),q);
 const saveFailed=(q,scope)=>isDemoUser()&&!scope?false:write(scope?`sf-modules-failed-v1:${scope}`:failedKey(),q);
 // Diário local (por conta) dos registros que ESTE aparelho já viu a
 // nuvem confirmar. Sem ele, uma criação cuja resposta se perdeu e que
 // depois foi apagada em outro aparelho é indistinguível de uma criação
 // offline que nunca subiu: o flush recriaria o registro apagado. Com o
 // diário, "já esteve na nuvem e sumiu" vira operação obsoleta.
 const appliedKey=()=>scopedKey('sf-modules-applied-v1');
 function rememberApplied(table,id,scope){
  if(!table||!id)return;
  const entry=`${table}:${id}`;
  const key=scope?`sf-modules-applied-v1:${scope}`:appliedKey();
  const list=read(key,[]).filter(x=>x!==entry);
  list.push(entry);
  write(key,list.slice(-500));
 }
 const wasApplied=(table,id,scope)=>!!id&&read(scope?`sf-modules-applied-v1:${scope}`:appliedKey(),[]).includes(`${table}:${id}`);
 // UUID estável por formulário/rascunho (como exercício/escalação já
 // faziam): fica em variável do módulo porque a tela é recriada a cada
 // renderização. Só é limpo quando a nuvem confirma OU a gravação entra
 // na fila offline (aí o próximo envio é um registro novo de verdade).
 // Erro do servidor/resposta perdida mantém o mesmo id: a retentativa
 // faz upsert na mesma linha em vez de duplicar o registro.
 const pendingDraftIds={};
 let editingDraft=null; // {kind,id} quando o formulário está editando registro existente
 function draftStoreKey(){return `sf-draft-ids-v1:${accountScope()}`}
 function draftId(kind){
  if(editingDraft&&editingDraft.kind===kind)return editingDraft.id;
  const key=`${accountScope()}:${kind}`; // rascunho de uma conta não vaza para outra
  if(!isUuid(pendingDraftIds[key])){
   // Sobrevive a fechar o app: relê o id pendente guardado desta conta.
   const stored=read(draftStoreKey(),{});
   pendingDraftIds[key]=isUuid(stored[kind])?stored[kind]:newUuid();
   stored[kind]=pendingDraftIds[key];write(draftStoreKey(),stored);
  }
  return pendingDraftIds[key];
 }
 function clearDraftId(kind,scope){
  const ownerScope=scope||accountScope();
  if(editingDraft&&editingDraft.kind===kind&&ownerScope===accountScope())editingDraft=null;
  delete pendingDraftIds[`${ownerScope}:${kind}`];
  const key=`sf-draft-ids-v1:${ownerScope}`;
  const stored=read(key,{});delete stored[kind];write(key,stored);
 }
 const safeHttpsUrl=u=>{try{const x=new URL(String(u||''));return x.protocol==='https:'?x.href:''}catch{return ''}};
 const customExercisesKey=()=>window.SF_AUTH_USER&&!isDemoUser()?`sf-exercises-custom:${accountScope()}`:'sf-exercises-custom';
 const readCustomExercises=()=>read(customExercisesKey(),[]);
 // Upload de foto/documento já feito aguardando a confirmação do
 // registro: {id,key,path,fileName,mimeType,fileSize}. Retentativa com
 // o MESMO arquivo reaproveita caminho e id (sem subir de novo nem
 // duplicar); escolher outro arquivo limpa o órfão anterior.
 const pendingFileUploads={};
 // Erro com código veio do servidor (RLS/validação/tabela): não é rede.
 const isNetworkError=e=>e?.code==='SF_TIMEOUT'||(!e?.code&&(!navigator.onLine||/failed to fetch|network|load failed|tempo esgotado/i.test(String(e?.message||e||''))));
 const queueFullError=()=>new Error(`Fila offline cheia (${PENDING_LIMIT} gravações pendentes). Nada foi salvo agora: conecte na internet para sincronizar as pendências antes de gravar de novo.`);
 function ensureQueueCapacity(slots=1){if(pendingQueue().length+slots>PENDING_LIMIT)throw queueFullError()}
 function queuePending(op){
  const ownerUid=String(op.ownerUid||op.row?.created_by||op.row?.recorded_by||op.row?.uploaded_by||window.SF_AUTH_USER?.id||'');
  const ownerScope=ownerUid?encodeURIComponent(ownerUid):accountScope();
  const key=`sf-modules-pending-v1:${ownerScope}`;
  const q=read(key,[]);
  if(q.length>=PENDING_LIMIT)throw queueFullError();
  const entry={...op,qid:op.qid||uid(),ownerUid,queuedAt:op.queuedAt||new Date().toISOString()};
  if(!write(key,[...q,entry]))throw new Error('Não foi possível guardar na fila offline (armazenamento local cheio). Nada foi salvo.');
  if(ownerUid)markAdminRole(ownerUid); // fila de ADM: rebaixamento futuro limpa mesmo reabrindo
  return entry;
 }
 // ---- Rebaixamento ADM -> atleta -----------------------------------
 // Marcador persistido do último papel conhecido por UID + marca do
 // auth (sf-role-demoted:<uid>, gravada antes de o cache da conta ser
 // sobrescrito): fechar o app como ADM, ser rebaixado no servidor e
 // reabrir como atleta limpa fila/falhas/cache/placar de ADM ANTES de
 // qualquer flush/carga como atleta. Fila/falhas/placar/rascunhos são
 // só de ADM (atleta nunca cria), então saem sempre que o papel atual
 // não é ADM; o cache de módulos só sai no rebaixamento detectado,
 // para o atleta não perder a leitura offline legítima dele.
 const roleMarkerKey=uid=>`sf-modules-role:${scopeForUid(uid)}`;
 function markAdminRole(uid){
  if(!uid)return;
  if(isCurrentOwner(uid)&&!isAdminUser())return; // atleta não se marca ADM
  try{localStorage.setItem(roleMarkerKey(uid),'admin')}catch{/* sem storage */}
 }
 function purgeAdminLocalData(uid,includeCache){
  if(!uid)return;
  const scope=scopeForUid(uid);
  const keys=[`sf-modules-pending-v1:${scope}`,`sf-modules-failed-v1:${scope}`,
   `sf-live-match:${scope}`,`sf-draft-ids-v1:${scope}`,
   `sf-modules-applied-v1:${scope}`,`sf-core-applied-v1:${scope}`];
  if(includeCache){
   Object.values(MODULES).forEach(m=>keys.push(`sf-cache-${m.key}:${scope}`));
   keys.push(`sf-exercises-custom:${scope}`);
  }
  try{keys.forEach(k=>localStorage.removeItem(k))}catch{/* sem storage */}
  // Fila legada global: operações deste dono saem junto; as de outro
  // dono (ou sem dono) ficam guardadas, sem cair nesta conta.
  try{
   const legacy=read('sf-modules-pending-v1',[]);
   const kept=legacy.filter(op=>String(op?.ownerUid||op?.row?.created_by||op?.row?.recorded_by||op?.row?.uploaded_by||'')!==String(uid));
   if(kept.length!==legacy.length){
    if(kept.length)localStorage.setItem('sf-modules-pending-v1',JSON.stringify(kept));
    else localStorage.removeItem('sf-modules-pending-v1');
   }
   const legacyLive=read('sf-live-match',null);
   if(legacyLive&&String(legacyLive.ownerUid||'')===String(uid))localStorage.removeItem('sf-live-match');
  }catch{/* idem */}
  // Memória: placar/uploads/rascunhos do dono rebaixado morrem junto.
  try{
   if(cloudState.live&&String(cloudState.live.ownerUid||'')===String(uid))cloudState.live=null;
   Object.keys(pendingFileUploads).forEach(kind=>{
    if(String(pendingFileUploads[kind]?.ownerUid||'')===String(uid))delete pendingFileUploads[kind];
   });
   Object.keys(pendingDraftIds).forEach(k=>{if(k.startsWith(scope+':'))delete pendingDraftIds[k]});
   if(typeof pendingFormIds!=='undefined')Object.keys(pendingFormIds).forEach(k=>{if(k.startsWith(scope+':'))delete pendingFormIds[k]});
   if(typeof pendingExerciseUpload!=='undefined'&&pendingExerciseUpload&&String(pendingExerciseUpload.ownerUid||'')===String(uid))pendingExerciseUpload=null;
   if(isCurrentOwner(uid))editingDraft=null;
   if(includeCache&&cloudState.userKey===String(uid)){
    cloudState.data={};cloudState.signed={};cloudState.gameExtra={};cloudState.exerciseNames={};
   }
  }catch{/* memória parcial: storage já limpo acima */}
 }
 let lastRoleByUid={};
 // Confere o papel atual contra o marcador persistido. Retorna true se
 // houve rebaixamento detectado agora (cache de ADM também limpo).
 function noteCurrentRole(){
  const u=window.SF_AUTH_USER;
  if(!u||u.demo||!u.id)return false;
  const uid=String(u.id),role=String(u.role||'');
  const prevMemory=lastRoleByUid[uid];
  lastRoleByUid[uid]=role;
  if(role==='admin'){markAdminRole(uid);return false}
  let marker='',demotedFlag=false;
  try{
   marker=localStorage.getItem(roleMarkerKey(uid))||'';
   demotedFlag=localStorage.getItem(`sf-role-demoted:${scopeForUid(uid)}`)==='1';
  }catch{/* sem storage: vale a memória */}
  const demoted=marker==='admin'||demotedFlag||prevMemory==='admin';
  purgeAdminLocalData(uid,demoted);
  try{
   localStorage.setItem(roleMarkerKey(uid),role||'student');
   localStorage.removeItem(`sf-role-demoted:${scopeForUid(uid)}`);
  }catch{/* idem */}
  return demoted;
 }
 // Gravações recusadas pelo servidor: visíveis e descartáveis na tela
 // (hub e nota de cada módulo), nunca fingidas como salvas/pendentes.
 function failedNoteHtml(){
  const failed=failedQueue();
  if(!failed.length)return'';
  const items=failed.map(op=>`<li style="margin:6px 0">${esc(op.label||op.table||'gravação')} — ${op.errorCode==='SF_OBSOLETE'?'não aplicada (obsoleta)':'recusada pelo servidor'}: ${esc(op.error||'erro desconhecido')} <button type="button" class="sf-module-chip" data-sf-action="retry-failed" data-id="${esc(op.qid||opIdentity(op))}">Tentar de novo</button> <button type="button" class="sf-module-danger" data-sf-action="discard-failed" data-id="${esc(op.qid||opIdentity(op))}">Descartar</button></li>`).join('');
  return`<div class="sf-module-note" role="alert">${failed.length} gravação(ões) não aplicada(s) (recusada(s) pelo servidor ou obsoleta(s)) — NÃO estão na nuvem e não travam as demais pendências:<ul style="margin:6px 0 0;padding-left:18px">${items}</ul></div>`;
 }
 // Gravações pendentes ligadas ao placar de um jogo: ponto (upsert em
 // game_score_events), início (update em games com live_base_*) e espelho
 // (update em games com status/placar/período). Um update em games só de
 // competition_id NÃO é do placar e nunca é descartado aqui. Sem conferir
 // essas ops, finalizar/cancelar gravava o estado final e a fila aplicava
 // depois o espelho antigo com status 'Ao vivo', ressuscitando o jogo.
 const LIVE_GAME_CHANGE_KEYS=['status','home_score','away_score','current_period','live_base_home','live_base_away'];
 function livePendingKind(op,gameId){
  if(op.table==='game_score_events'&&op.row?.game_id===gameId)return'event';
  if(op.table==='games'&&op.op==='update'&&op.id===gameId&&op.changes&&LIVE_GAME_CHANGE_KEYS.some(k=>k in op.changes))
   return('live_base_home' in op.changes||'live_base_away' in op.changes)?'start':'mirror';
  return'';
 }
 const pendingLiveOps=(gameId,ownerUid)=>(ownerUid?pendingQueueFor(ownerUid):pendingQueue()).map(op=>({op,kind:livePendingKind(op,gameId)})).filter(x=>x.kind);
 function discardPendingLiveOps(gameId,kinds,ownerUid){
  // Fila do dono capturado na origem: troca de conta no meio da
  // transição do placar nunca descarta pendência da conta nova.
  const q=ownerUid?pendingQueueFor(ownerUid):pendingQueue();
  const kept=q.filter(op=>{const k=livePendingKind(op,gameId);return!k||(kinds&&!kinds.includes(k))});
  const removed=q.length-kept.length;
  if(removed)savePending(kept,ownerUid?scopeForUid(ownerUid):undefined);
  return removed;
 }
 // Uma transição do placar por vez (iniciar/finalizar/cancelar): ponto
 // tocado durante a transição é recusado com aviso, em vez de gravar
 // depois do encerramento e reabrir o jogo pelo espelho.
 let liveTransition=false;
 let scoreChain=Promise.resolve();
 let moduleFileUploading=false; // foto/documento: um envio por vez
 // Linha da nuvem -> formato que as telas já usam.
 const MAP_FROM_CLOUD={
  stats:r=>({id:r.id,athleteId:r.athlete_id,gameId:r.game_id||'',date:r.game_date,pts:r.points,ast:r.assists,reb:r.rebounds,stl:r.steals,blk:r.blocks,fouls:r.fouls,fgm:r.field_goals_made,fga:r.field_goals_attempted,tpm:r.threes_made,tpa:r.threes_attempted,createdAt:r.created_at,cloud:true}),
  assessments:r=>({id:r.id,athleteId:r.athlete_id,date:r.measured_on,height:r.height_cm,weight:r.weight_kg,wingspan:r.wingspan_cm,vertical:r.vertical_jump_cm,sprint:r.sprint_20m_seconds,agility:r.agility_seconds,notes:r.notes||'',createdAt:r.created_at,cloud:true}),
  plans:r=>({id:r.id,title:r.title,position:r.position,goal:r.goal,frequency:r.sessions_per_week,sessions:r.session_notes,drills:Array.isArray(r.exercise_ids)?r.exercise_ids:[],createdAt:r.created_at,cloud:true}),
  competitions:r=>({id:r.id,title:r.title,season:r.season||'',format:r.format,status:r.status,teams:Array.isArray(r.teams)?r.teams:[],createdAt:r.created_at,cloud:true}),
  reminders:r=>{const ms=Date.parse(r.remind_at);const p=isNaN(ms)?null:fortalezaParts(ms);return{id:r.id,title:r.title,kind:r.kind,date:p?dateKeyOfParts(p):'',time:p?`${pad2(p.hour)}:${pad2(p.minute)}`:'',body:r.body||'',related:r.related||'',athleteId:r.athlete_id||'',createdAt:r.created_at,cloud:true}},
  gallery:r=>({id:r.id,kind:r.kind||'image',name:r.caption||r.file_name||'Foto',url:safeHttpsUrl(r.external_url),storagePath:r.storage_path||'',fileName:r.file_name||'',mimeType:r.mime_type||'',size:r.file_size||0,createdAt:r.created_at,cloud:true}),
  documents:r=>{const ms=Date.parse(r.created_at||'');return{id:r.id,name:r.file_name,type:r.mime_type||'',size:r.file_size||0,date:isNaN(ms)?String(r.created_at||'').slice(0,10):dateKeyOfParts(fortalezaParts(ms)),storagePath:r.storage_path||'',description:r.description||'',createdAt:r.created_at,cloud:true}}
 };
 // Reaplica gravações pendentes (offline) sobre a lista vinda da nuvem,
 // para um registro ainda não sincronizado não sumir da tela.
 function applyPending(name,rows){
  const table=MODULES[name].table;let out=rows.slice();
  pendingQueue().filter(op=>op.table===table).forEach(op=>{
   if(op.op==='upsert'&&op.row&&!out.some(x=>x.id===op.row.id)){const item={...MAP_FROM_CLOUD[name](op.row),pending:true};if(name==='reminders'&&!item.createdAt)item.createdAt=op.queuedAt||new Date().toISOString();out.push(item)}
   if(op.op==='update'&&op.changes){
    // Edição offline pendente continua visível após recarregar (senão a
    // tela voltava aos valores antigos e parecia que a edição sumiu).
    const REV={athlete_id:'athleteId',game_id:'gameId',game_date:'date',points:'pts',assists:'ast',rebounds:'reb',steals:'stl',blocks:'blk',fouls:'fouls',field_goals_made:'fgm',field_goals_attempted:'fga',threes_made:'tpm',threes_attempted:'tpa',measured_on:'date',height_cm:'height',weight_kg:'weight',wingspan_cm:'wingspan',vertical_jump_cm:'vertical',sprint_20m_seconds:'sprint',agility_seconds:'agility',notes:'notes',title:'title',position:'position',goal:'goal',sessions_per_week:'frequency',session_notes:'sessions',exercise_ids:'drills',season:'season',format:'format',status:'status',teams:'teams',kind:'kind',body:'body',related:'related',caption:'name',file_name:'name',external_url:'url'};
    out=out.map(x=>{if(x.id!==op.id)return x;const next={...x,pending:true};
     for(const[k,v]of Object.entries(op.changes)){if(k==='remind_at'){const ms=Date.parse(v);if(!isNaN(ms)){const fp=fortalezaParts(ms);next.date=dateKeyOfParts(fp);next.time=`${pad2(fp.hour)}:${pad2(fp.minute)}`}}else if(k==='created_at'){next.createdAt=v}else if(REV[k])next[REV[k]]=v}
     return next});
   }
   if(op.op==='remove')out=out.filter(x=>x.id!==op.id);
  });
  return out;
 }
 // ---- Conferência pré-flush (anti-ressurreição) ----------------------
 // A fila offline NÃO é aplicada cegamente: antes de cada operação
 // sobre registro existente/placar, o estado atual é conferido no
 // servidor. Jogo finalizado/cancelado em outro aparelho não reabre,
 // registro apagado não é recriado e edição alheia não é sobrescrita:
 // a operação obsoleta sai da fila para a lista de falhas (visível),
 // com o motivo. Só volta a ser aplicada se o usuário, já avisado do
 // motivo, mandar de novo explicitamente (retry com confirmação, que
 // grava force:true na operação). Erro de rede na conferência mantém
 // a fila intacta, igual a erro de rede na gravação.
 const obsoleteError=reason=>{const e=new Error(reason);e.code='SF_OBSOLETE';return e};
 // Cache só dentro de um flush e só para referência/estado (jogo,
 // atleta, competição): fila com muitos pontos não refaz a mesma
 // consulta a cada operação. Existência do próprio registro é sempre
 // conferida fresca; aplicar operação na tabela invalida a entrada.
 let flushCheckCache=null;
 async function fetchServerRow(table,id,cacheable=false){
  if(!isUuid(id))return undefined; // id fora do padrão: o servidor decide na gravação
  const cacheKey=`${table}:${id}`;
  if(cacheable&&flushCheckCache&&flushCheckCache.has(cacheKey))return flushCheckCache.get(cacheKey);
  const rows=await window.SF_DATA.list(table,{filters:{id},limit:1});
  const row=(rows&&rows[0])||null;
  if(cacheable&&flushCheckCache)flushCheckCache.set(cacheKey,row);
  return row;
 }
 function sameFieldValue(a,b){
  if(a===b)return true;
  if(a==null||b==null)return false;
  if(typeof a==='object'||typeof b==='object')return JSON.stringify(a)===JSON.stringify(b);
  if(String(a)===String(b))return true;
  // Timestamp volta do PostgREST em outro formato (+00:00 x Z).
  if(typeof a==='string'&&typeof b==='string'&&a.includes('T')&&b.includes('T')){
   const da=Date.parse(a),db=Date.parse(b);
   if(!isNaN(da)&&!isNaN(db))return da===db;
  }
  return false;
 }
 const rowMatchesQueued=(serverRow,queuedRow)=>Object.entries(queuedRow||{})
  .every(([k,v])=>k==='created_at'||sameFieldValue(serverRow?.[k],v));
 // Referências que precisam continuar existindo para a criação valer.
 const QUEUED_FK_CHECKS={athlete_id:'athletes',game_id:'games'};
 async function checkQueuedReferences(row){
  for(const[field,table]of Object.entries(QUEUED_FK_CHECKS)){
   if(isUuid(row?.[field])&&(await fetchServerRow(table,row[field],true))===null)
    return `o registro vinculado (${field==='athlete_id'?'atleta':'partida'}) foi apagado em outro aparelho`;
  }
  return'';
 }
 async function checkPendingOp(op,scope){
  if(op.force)return{action:'apply'}; // usuário mandou de novo já sabendo do conflito
  if(op.op==='upsert'&&op.table==='game_score_events'){
   const existing=await fetchServerRow('game_score_events',op.row?.id);
   if(existing)return rowMatchesQueued(existing,op.row)?{action:'done'}
    :{action:'obsolete',reason:'já existe um ponto com este identificador, mas com dados diferentes (alterado em outro aparelho); nada foi sobrescrito.'};
   const game=await fetchServerRow('games',op.row?.game_id,true);
   if(game===null)return{action:'obsolete',reason:'a partida deste ponto foi apagada em outro aparelho; o ponto não foi gravado.'};
   if(game&&game.status!=='Ao vivo')
    return{action:'obsolete',reason:`a partida já foi ${game.status==='Encerrada'?'finalizada':'encerrada/cancelada'} em outro aparelho (estado atual: ${game.status||'sem estado'}); o ponto pendente não foi gravado para não reabrir nem alterar o resultado.`};
   return{action:'apply'};
  }
  if(op.op==='upsert'){
   const existing=await fetchServerRow(op.table,op.row?.id);
   if(existing)return rowMatchesQueued(existing,op.row)?{action:'done'}
    :{action:'obsolete',reason:'já existe um registro com este identificador, mas com dados diferentes (alterado em outro aparelho); nada foi sobrescrito.'};
   if(existing===null&&wasApplied(op.table,op.row?.id,scope))
    return{action:'obsolete',reason:'este registro já esteve na nuvem e foi apagado em outro aparelho; ele não foi recriado. Se quiser mesmo recriá-lo, use "Tentar de novo" e confirme.'};
   if(op.table==='sf_reminders'){
    const queuedAt=Date.parse(op.queuedAt||'');
    if(!isNaN(queuedAt)&&serverNowMs()-queuedAt>=REMINDER_TTL_MS)
     return{action:'obsolete',reason:'este lembrete ficou mais de 24 horas na fila offline e venceu; ele não foi enviado agora para não reviver um aviso antigo por mais 24 horas.'};
   }
   const refProblem=await checkQueuedReferences(op.row);
   if(refProblem)return{action:'obsolete',reason:`${refProblem}; a gravação pendente não foi aplicada.`};
   return{action:'apply'};
  }
  if(op.op==='remove'){
   const existing=await fetchServerRow(op.table,op.id);
   if(existing===null)return{action:'done'}; // já apagado: objetivo cumprido
   if(existing&&op.expectCreatedAt&&existing.created_at&&!sameFieldValue(existing.created_at,op.expectCreatedAt))
    return{action:'obsolete',reason:'o registro foi apagado e recriado em outro aparelho depois que esta exclusão entrou na fila; a versão atual não foi apagada.'};
   return{action:'apply'};
  }
  if(op.op==='update'&&op.table==='games'){
   const game=await fetchServerRow('games',op.id);
   if(game===null)return{action:'obsolete',reason:'a partida foi apagada em outro aparelho; a alteração pendente não foi aplicada.'};
   if(!game)return{action:'apply'};
   const kind=livePendingKind(op,op.id);
   if(kind==='mirror'){
    if(game.status!=='Ao vivo')
     return{action:'obsolete',reason:`a partida já foi ${game.status==='Encerrada'?'finalizada':'encerrada/cancelada'} em outro aparelho (estado atual: ${game.status||'sem estado'}); o espelho pendente do placar não foi aplicado para não reabrir o jogo.`};
    // Espelho recalculado da fonte oficial (base + eventos já na
    // nuvem), nunca o total velho da fila por cima de pontos que
    // outro aparelho gravou enquanto este estava offline.
    const events=(await listAll('game_score_events',{filters:{game_id:op.id}})).rows;
    let home=Number(game.live_base_home)||0,away=Number(game.live_base_away)||0;
    (events||[]).forEach(e=>{if(e.side==='home')home+=Number(e.points)||0;else away+=Number(e.points)||0});
    return{action:'apply',changes:{...op.changes,status:'Ao vivo',home_score:Math.max(0,Math.min(300,home)),away_score:Math.max(0,Math.min(300,away)),current_period:game.current_period||op.changes.current_period||''}};
   }
   if(kind==='start'){
    if(game.status==='Encerrada')
     return{action:'obsolete',reason:'a partida já foi finalizada em outro aparelho; o início de placar pendente não foi aplicado para não reabrir o jogo. Para reiniciar, inicie o placar de novo na tela, com conexão.'};
    if(game.status==='Ao vivo'){
     const sameBase=sameFieldValue(game.live_base_home??null,op.changes.live_base_home??null)
      &&sameFieldValue(game.live_base_away??null,op.changes.live_base_away??null);
     return sameBase?{action:'done'}
      :{action:'obsolete',reason:'outro aparelho já iniciou o placar desta partida a partir de outra base; o início pendente não foi aplicado para não zerar nem duplicar pontos.'};
    }
    const scoreChanged=(game.home_score!=null&&op.changes.live_base_home!=null&&Number(game.home_score)!==Number(op.changes.live_base_home))
     ||(game.away_score!=null&&op.changes.live_base_away!=null&&Number(game.away_score)!==Number(op.changes.live_base_away));
    if(scoreChanged)
     return{action:'obsolete',reason:'o resultado desta partida mudou em outro aparelho depois que o início do placar entrou na fila; nada foi aplicado. Confira o jogo e inicie o placar de novo na tela.'};
    const events=await window.SF_DATA.list('game_score_events',{filters:{game_id:op.id},limit:1});
    if(events&&events.length)
     return{action:'obsolete',reason:'já existem pontos registrados para esta partida na nuvem; o início pendente não foi aplicado para não somar os pontos antigos por cima da nova base. Inicie o placar de novo na tela, com conexão.'};
    return{action:'apply'};
   }
   if(op.changes&&'competition_id'in op.changes){
    const target=op.changes.competition_id;
    if(isUuid(target)&&(await fetchServerRow('competitions',target,true))===null)
     return{action:'obsolete',reason:'a competição escolhida foi apagada em outro aparelho; o vínculo pendente não foi aplicado.'};
    if('baseCompetitionId'in op){
     const current=game.competition_id||null,base=op.baseCompetitionId||null;
     if(!sameFieldValue(current,base)&&!sameFieldValue(current,target))
      return{action:'obsolete',reason:'o vínculo desta partida com competição foi alterado em outro aparelho depois que esta gravação entrou na fila; nada foi sobrescrito.'};
    }
   }
   return{action:'apply'};
  }
  if(op.op==='update'){
   const existing=await fetchServerRow(op.table,op.id);
   if(existing===null)return{action:'obsolete',reason:'o registro foi apagado em outro aparelho; a alteração pendente não foi aplicada nem recriou o registro.'};
   if(op.table==='sf_reminders'){
    // Edição renova as 24h a partir do momento em que foi feita
    // (changes.created_at); se ela ficou 24h na fila, venceu: aplicar
    // agora só sobrescreveria a versão atual com um aviso já vencido.
    const editedAt=Date.parse(op.changes?.created_at||op.queuedAt||'');
    if(!isNaN(editedAt)&&serverNowMs()-editedAt>=REMINDER_TTL_MS)
     return{action:'obsolete',reason:'esta edição de lembrete ficou mais de 24 horas na fila offline e venceu; ela não foi aplicada agora para não reviver um aviso antigo. Edite o lembrete de novo se ainda for necessário.'};
   }
   return{action:'apply'};
  }
  if(op.op==='removeFile'){
   // Arquivo que voltou a ser referenciado por um registro existente
   // não é órfão: apagar quebraria foto/documento/vídeo atual.
   for(const[table,column]of[['team_media','storage_path'],['team_documents','storage_path'],['exercise_library','video_path']]){
    const rows=await window.SF_DATA.list(table,{filters:{[column]:op.path},limit:1});
    if(rows&&rows.length)return{action:'obsolete',reason:'este arquivo voltou a estar vinculado a um registro existente na nuvem; ele não foi apagado.'};
   }
   return{action:'apply'};
  }
  return{action:'apply'}; // tipo desconhecido: o flush trata e avisa
 }
 let flushPromise=null,flushScope='';
 async function flushPending(){
  // Rebaixado (inclusive reabriu o app já como atleta): fila/falhas de
  // ADM são limpas aqui, antes de qualquer tentativa de sincronizar.
  if(isCloudUser()&&!isAdminUser()){noteCurrentRole();return{done:0,left:0,failed:0}}
  const scopeAtCall=accountScope();
  if(flushPromise&&flushScope===scopeAtCall)return flushPromise;
  if(flushPromise){try{await flushPromise}catch{/* flush anterior encerrou */}return flushPending()}
  flushScope=scopeAtCall;
  flushPromise=(async()=>{
  // UID/chaves capturados no início: se a conta trocar no meio, este
  // flush aborta sem tocar nas filas da conta nova (nem gravar falha
  // da conta anterior na lista dela). A operação em voo fica na fila
  // ORIGINAL; na próxima sincronização dela, a conferência decide.
  const scope=scopeAtCall;
  const ownerUidAtFlush=currentOwnerUid();
  // Mesma conta rebaixada no meio do flush: para e limpa como atleta.
  const stillAdminOwner=()=>accountScope()===scope&&isAdminUser()&&isCurrentOwner(ownerUidAtFlush);
  const pendingK=`sf-modules-pending-v1:${scope}`;
  const failedK=`sf-modules-failed-v1:${scope}`;
  const readPending=()=>read(pendingK,[]);
  const readFailed=()=>read(failedK,[]);
  if(!isCloudUser()||!window.SF_DATA||!navigator.onLine)return{done:0,left:readPending().length,failed:readFailed().length};
  let done=0,failedNow=0;
  flushCheckCache=new Map();
  while(readPending().length){
   if(!stillAdminOwner())break;
   const op=readPending()[0];
   if(op.ownerUid&&String(op.ownerUid)!==String(window.SF_AUTH_USER?.id||''))break;
   try{
    const verdict=await checkPendingOp(op,scope);
    if(!stillAdminOwner())break;
    if(verdict.action==='obsolete')throw obsoleteError(verdict.reason);
    if(verdict.action!=='done'){
     if(op.op==='upsert')await window.SF_DATA.upsert(op.table,op.row,'id');
     else if(op.op==='remove'){try{await window.SF_DATA.remove(op.table,op.id)}catch(e){if(e?.code!=='SF_NO_ROWS')throw e}}
     else if(op.op==='update')await window.SF_DATA.update(op.table,op.id,verdict.changes||op.changes);
     else if(op.op==='removeFile')await window.SF_DATA.removePrivate(op.path);
     else{const e=new Error(`operação pendente desconhecida (${op.op||'sem tipo'})`);e.code='SF_UNKNOWN_OP';throw e}
    }
    if(!stillAdminOwner())break; // aplicada ou não, quem decide é o próximo flush da dona
    if(op.op==='upsert')rememberApplied(op.table,op.row?.id,scope);
    flushCheckCache?.delete(`${op.table}:${op.row?.id||op.id||''}`);
    write(pendingK,readPending().filter(x=>opIdentity(x)!==opIdentity(op)));done++;
   }catch(e){
    if(!stillAdminOwner()||e?.code==='SF_STALE_SESSION')break;
    if(isNetworkError(e))break;
    const{force:_force,...opWithoutForce}=op;
    const entry={...opWithoutForce,qid:op.qid||uid(),failedAt:new Date().toISOString(),error:String(e.message||e),errorCode:e.code||''};
    const failed=[...readFailed().filter(x=>opIdentity(x)!==opIdentity(entry)),entry];
    if(!write(failedK,failed)){
     notify(`Uma gravação pendente (${op.label||op.table}) foi recusada pelo servidor (${e.message||e}) e não coube na lista de falhas (armazenamento cheio); ela continua na fila. Libere espaço e sincronize de novo.`);
     break;
    }
    write(pendingK,readPending().filter(x=>opIdentity(x)!==opIdentity(op)));
    failedNow++;
    notify(e.code==='SF_OBSOLETE'
     ?`Uma gravação pendente (${op.label||op.table}) NÃO foi aplicada porque ficou obsoleta e saiu da fila para a lista de falhas, onde pode ser descartada ou reenviada com confirmação: ${e.message||e} As demais pendências seguem sincronizando.`
     :`Uma gravação pendente (${op.label||op.table}) foi recusada pelo servidor e saiu da fila para a lista de falhas, onde pode ser reenviada ou descartada: ${e.message||e}. As demais pendências seguem sincronizando.`);
   }
  }
  if(done&&stillAdminOwner())notify(`${done} gravação(ões) pendente(s) sincronizada(s) com a nuvem.`);
  return{done,left:readPending().length,failed:readFailed().length,failedNow};
  })().finally(()=>{flushPromise=null;flushScope='';flushCheckCache=null});
  return flushPromise;
 }
 // Grava na nuvem; sem internet, entra na fila pendente (avisado).
 // Erro do servidor (RLS, tabela ausente, validação) NÃO vira fila:
 // é lançado para a tela mostrar e nada é dado como salvo.
 const deletedEditError=label=>{const e=new Error(`Este ${label} foi apagado em outro aparelho enquanto você editava, então a edição NÃO foi aplicada nem recriou o registro. Confira a lista; se quiser cadastrar de novo, salve outra vez como registro novo.`);e.code='SF_NO_ROWS';return e};
 async function cloudUpsert(name,row,label,editing=false){
  const ownerUid=String(window.SF_AUTH_USER?.id||'');
  const table=MODULES[name].table;
  if(editing){
   // Edição é UPDATE, nunca upsert: se outro ADM apagou o registro,
   // update não afeta linha nenhuma (SF_NO_ROWS) em vez de ressuscitar.
   // Autoria original (created_by/recorded_by/uploaded_by) não muda.
   const{id:_id,created_by:_cb,recorded_by:_rb,uploaded_by:_ub,...changes}=row;
   try{await window.SF_DATA.update(table,row.id,changes);rememberApplied(table,row.id,scopeForUid(ownerUid));return'cloud'}
   catch(e){
    if(e?.code==='SF_NO_ROWS')throw deletedEditError(label.toLowerCase());
    if(isNetworkError(e)){queuePending({op:'update',table,id:row.id,changes,label,ownerUid});return'queued'}
    throw e;
   }
  }
  try{await window.SF_DATA.upsert(table,row,'id');rememberApplied(table,row?.id,scopeForUid(ownerUid));return'cloud'}
  catch(e){if(isNetworkError(e)){queuePending({op:'upsert',intent:'create',table,row,label,ownerUid});return'queued'}throw e}
 }
 async function cloudRemove(name,id,label,expectCreatedAt){
  const ownerUid=String(window.SF_AUTH_USER?.id||'');
  try{await window.SF_DATA.remove(MODULES[name].table,id);return'cloud'}
  catch(e){if(isNetworkError(e)){queuePending({op:'remove',table:MODULES[name].table,id,label,ownerUid,...(expectCreatedAt?{expectCreatedAt}:{})});return'queued'}throw e}
 }
 function requireCloudAdmin(action){
  if(!isAdminUser())throw new Error(`Somente o administrador pode ${action}. Nada foi salvo.`);
  if(!window.SF_DATA)throw new Error('A conexão com a conta não carregou. Reabra o aplicativo; nada foi salvo.');
  if(cloudState.status!=='ready'||Object.keys(cloudState.errors||{}).length||Object.values(cloudState.truncated||{}).some(Boolean))throw new Error('Os dados da nuvem ainda não carregaram por completo. Aguarde a sincronização e tente de novo; nada foi salvo sobre lista parcial.');
 }
 const savedMessage=(where,label)=>where==='queued'
  ?`${label} guardado neste aparelho SEM internet — pendente de sincronização. Ele sobe para a nuvem quando a conexão voltar.`
  :`${label} salvo na nuvem.`;
 // Paginação real: SF_DATA.list limita cada página a 500; buscamos as
 // páginas seguintes (offset) até acabar. Teto de segurança de 20 páginas
 // (SF_DATA: 20.000 registros): se bater, truncated=true e a tela avisa — nunca
 // fingimos que a lista está completa.
 const PAGE_SIZE=500,MAX_PAGES=20;
 async function listAll(table,opts={}){
  // Caminho oficial: paginação genérica do SF_DATA (teto maior + desempate).
  if(typeof window.SF_DATA.listAll==='function')return window.SF_DATA.listAll(table,opts);
  const rows=[],seen=new Set();let truncated=false;
  for(let pageIndex=0;pageIndex<MAX_PAGES;pageIndex++){
   const batch=await window.SF_DATA.list(table,{...opts,limit:PAGE_SIZE,offset:pageIndex*PAGE_SIZE});
   let added=0;
   (batch||[]).forEach(r=>{const k=r&&r.id!=null?String(r.id):null;if(k&&seen.has(k))return;if(k)seen.add(k);rows.push(r);added++});
   if(!batch||batch.length<PAGE_SIZE)break;
   if(!added)break; // fonte ignorou offset: não entra em loop
   if(pageIndex===MAX_PAGES-1)truncated=true;
  }
  return{rows,truncated};
 }
 // URLs assinadas valem 1h: guardamos a expiração e renovamos antes de
 // vencer (timer + volta para a aba), para foto/documento não quebrarem
 // com o app aberto. cloudState.signed[id]={url,path,expiresAt}.
 const SIGNED_TTL_SECONDS=3600;
 let signedRenewTimer=null,signedRefreshing=null;
 const signedEntryFresh=(entry,marginMs=120000)=>!!(entry&&entry.url&&entry.expiresAt>Date.now()+marginMs);
 function rememberSigned(id,path,url){
  if(!id||!url)return;
  cloudState.signed[id]={url,path:path||'',expiresAt:Date.now()+SIGNED_TTL_SECONDS*1000};
  scheduleSignedRenewal();
 }
 function scheduleSignedRenewal(){
  clearTimeout(signedRenewTimer);
  const entries=Object.values(cloudState.signed);
  if(!entries.length)return;
  const earliest=Math.min(...entries.map(e=>e.expiresAt));
  const wait=Math.max(1000,earliest-Date.now()-60000); // renova 1 min antes
  signedRenewTimer=setTimeout(()=>{refreshSignedUrls().catch(()=>{})},wait);
  signedRenewTimer?.unref?.();
 }
 async function refreshSignedUrls(force=false){
  if(signedRefreshing)return signedRefreshing;
  if(!isCloudUser()||!window.SF_DATA)return false;
  const scopeAtStart=accountScope();
  signedRefreshing=(async()=>{
   const jobs=[];
   ['gallery','documents'].forEach(name=>{
    (cloudState.data[name]||[]).forEach(item=>{
     if(item.storagePath&&(force||!signedEntryFresh(cloudState.signed[item.id])))
      jobs.push(window.SF_DATA.createSignedUrl(item.storagePath,SIGNED_TTL_SECONDS)
       .then(url=>{if(url&&accountScope()===scopeAtStart)rememberSigned(item.id,item.storagePath,url)}).catch(()=>{}));
    });
   });
   await Promise.all(jobs);
   if(accountScope()!==scopeAtStart)return true; // trocou de conta: nao pinta a nova
   ['gallery','documents'].forEach(name=>{
    if(Array.isArray(cloudState.data[name]))
     cloudState.data[name]=cloudState.data[name].map(x=>({...x,signedUrl:cloudState.signed[x.id]?.url||x.signedUrl||''}));
   });
   scheduleSignedRenewal();
   if(!jobs.length)return true; // nada venceu: não re-renderiza à toa
   const active=document.querySelector('.sf-module-page.active');
   if(active&&(active.id==='page-gallery'||active.id==='page-documents'))render(active.id.replace('page-',''));
   return true;
  })().finally(()=>{signedRefreshing=null});
  return signedRefreshing;
 }
 if(typeof document!=='undefined'&&document.addEventListener)
  document.addEventListener('visibilitychange',()=>{if(!document.hidden)refreshSignedUrls().catch(()=>{})});
 // Jogos: competição/estado ao vivo vêm de colunas que o núcleo ainda
 // não mapeia; buscamos e mesclamos nos objetos já carregados.
 async function mergeGamesExtra(scope){
  if(!isCloudUser()||!window.SF_DATA)return;
  scope=scope||accountScope(); // dono capturado mesmo sem escopo explícito
  if(accountScope()!==scope)return;
  let rows;
  try{
   const paged=await listAll('games',{select:'id,competition_id,status,current_period,home_score,away_score,live_base_home,live_base_away'});rows=paged.rows;
   if(accountScope()!==scope)return; // trocou no meio: lote da anterior descarta
   cloudState.truncated.games=paged.truncated;
  }catch(e){if(accountScope()===scope)cloudState.errors.games=e.message||String(e);return}
  if(accountScope()!==scope)return;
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
 async function signModuleFiles(scope){
  scope=scope||accountScope();
  if(accountScope()!==scope)return;
  const jobs=[];
  ['gallery','documents'].forEach(name=>{
   (cloudState.data[name]||[]).forEach(item=>{
    if(item.storagePath&&!signedEntryFresh(cloudState.signed[item.id]))jobs.push(
     window.SF_DATA.createSignedUrl(item.storagePath,SIGNED_TTL_SECONDS)
      .then(url=>{if(url&&accountScope()===scope)rememberSigned(item.id,item.storagePath,url)}).catch(()=>{}));
   });
  });
  await Promise.all(jobs);
  if(accountScope()!==scope)return;
  ['gallery','documents'].forEach(name=>{
   if(Array.isArray(cloudState.data[name]))cloudState.data[name]=cloudState.data[name].map(x=>({...x,signedUrl:cloudState.signed[x.id]?.url||''}));
  });
  scheduleSignedRenewal();
 }
 let dueReminderTimer=null;
 function checkDueReminders(){
  if(isDemoUser())return; // exemplo já aparece no sininho; nada a marcar local
  if(document.hidden)return; // não marca visto sem mostrar; tenta de novo visível
  if(window.SF_NOTIFY_PREF&&!window.SF_NOTIFY_PREF('notifyReminders'))return;
  const nowParts=fortalezaParts(serverNowMs());const nowTime=`${pad2(nowParts.hour)}:${pad2(nowParts.minute)}`;
  migrateLegacyLocalKeys();const seenK=seenKey();const ownerUid=currentOwnerUid();
  const seen=read(seenK,[]);
  const alive=moduleData('reminders');
  const due=alive.filter(x=>x.date===dateNow()&&(!x.time||x.time<=nowTime)&&!seen.includes(x.id));
  if(!due.length||dueReminderTimer)return;
  dueReminderTimer=setTimeout(()=>{dueReminderTimer=null;if(document.hidden||!isCurrentOwner(ownerUid))return;notify(`${due.length} lembrete(s) para hoje: ${due.map(x=>x.title).slice(0,2).join(', ')}`);write(seenK,[...read(seenK,[]).filter(id=>alive.some(x=>x.id===id)),...due.map(x=>x.id)])},600);
 }
 let cloudLoadGen=0,cloudLoadScope='';
 async function loadModulesCloud(options={}){
  const silentRefresh=!!options.silent;
  if(!isCloudUser()||!window.SF_DATA)return;
  noteCurrentRole(); // rebaixamento limpa fila/falhas/cache de ADM antes da carga
  const scopeAtStart=accountScope();
  const roleAtStart=String(window.SF_AUTH_USER?.role||'');
  if(cloudState.loading&&cloudLoadScope===scopeAtStart+'|'+roleAtStart)return cloudState.loading;
  // Conta trocou com carga em voo: a geração nova invalida a anterior
  // (lote dela é descartado inteiro, sem pintar nem gravar cache na
  // conta nova) e a carga da conta nova começa já, sem esperar a velha.
  const gen=++cloudLoadGen;
  cloudLoadScope=scopeAtStart+'|'+roleAtStart;
  const current=()=>gen===cloudLoadGen&&accountScope()===scopeAtStart&&isCloudUser()&&String(window.SF_AUTH_USER?.role||'')===roleAtStart; // rebaixamento no meio descarta o lote
  migrateLegacyLocalKeys();
  const userKey=String(window.SF_AUTH_USER.id||window.SF_AUTH_USER.email||'');
  if(cloudState.userKey!==userKey){cloudState.data={};cloudState.signed={};cloudState.truncated={};cloudState.gameExtra={};cloudState.exerciseNames={};cloudState.live=null;cloudState.userKey=userKey;cloudState.errorNotified=false;cloudState.errors={}}
  cloudState.status='loading';
  const prevReminderIds=Array.isArray(cloudState.data.reminders)
   ?new Set(cloudState.data.reminders.map(x=>x.id)):null;
  const promise=(async()=>{
   await flushPending();
   if(!current())return;
   const names=Object.keys(MODULES);
   const results=await Promise.allSettled(names.map(name=>
    listAll(MODULES[name].table,{order:{column:MODULES[name].order,ascending:false}})));
   if(!current())return; // lote da conta anterior: descarta tudo
   const failed=[];
   results.forEach((res,i)=>{
    const name=names[i];
    if(res.status==='fulfilled'){delete cloudState.errors[name];cloudState.truncated[name]=!!res.value.truncated;setModuleData(name,applyPending(name,(res.value.rows||[]).slice().reverse().map(MAP_FROM_CLOUD[name])),scopeAtStart)}
    else{cloudState.errors[name]=res.reason?.message||String(res.reason);failed.push(MODULES[name].label);
     if(!Array.isArray(cloudState.data[name]))cloudState.data[name]=applyPending(name,read(`sf-cache-${MODULES[name].key}:${scopeAtStart}`,[]));}
   });
   try{const ex=await listAll('exercise_library',{select:'id,name'});
    if(!current())return;
    cloudState.exerciseNames={};(ex.rows||[]).forEach(x=>{cloudState.exerciseNames[x.id]=x.name});cloudState.truncated.exercises=ex.truncated;}catch{if(!current())return}
   await mergeGamesExtra(scopeAtStart);
   if(!current())return;
   await signModuleFiles(scopeAtStart);
   if(!current())return;
   cloudState.status=failed.length?'error':'ready';
   if(failed.length&&!cloudState.errorNotified){
    cloudState.errorNotified=true;
    notify(`Não foi possível carregar da nuvem: ${failed.join(', ')}. A tela mostra o que estava guardado neste aparelho (pode estar desatualizado). Confira a conexão e tente de novo.`);
   }
   startModulesRealtime();
   if(!window.SF_AUTH_USER?.demo)publishReminders();
   if(!silentRefresh&&prevReminderIds&&window.SF_AUTH_USER?.role==='student'){
    const fresh=moduleData('reminders').filter(x=>!prevReminderIds.has(x.id));
    if(fresh.length&&(!window.SF_NOTIFY_PREF||window.SF_NOTIFY_PREF('notifyReminders')))notify(`Novo lembrete: ${fresh.map(x=>x.title).slice(0,2).join(', ')}`);
   }
   checkDueReminders();
   const active=document.querySelector('.sf-module-page.active');
   if(active)render(active.id.replace('page-',''));
  })().catch(e=>{if(current()){cloudState.status='error';console.error('Santa Força: módulos da nuvem',e)}})
    .finally(()=>{if(gen===cloudLoadGen){cloudState.loading=null;cloudLoadScope=''}});
  cloudState.loading=promise;
  return promise;
 }
 // Realtime dos módulos (placar é o crítico; os demais só recarregam a
 // lista afetada). Uma assinatura por tabela e por sessão.
 // Assinatura inicial que falha é repetida com espera crescente
 // (5s, 10s, 20s... até 60s) enquanto for a MESMA conta. Logout/stop
 // (stopModulesRealtime) cancela timers e invalida a geração, então
 // nenhuma tentativa da conta anterior vaza para a próxima sessão.
 let modulesRealtimeGen=0,modulesRealtimeScope='';
 const modulesRetryTimers=new Map(),modulesRetryDelays=new Map();
 function stopModuleSubscriptions(){
  modulesRealtimeGen++;
  modulesRetryTimers.forEach(timer=>clearTimeout(timer));
  modulesRetryTimers.clear();modulesRetryDelays.clear();
  cloudState.subs.forEach(u=>{try{u()}catch{/* já encerrada */}});
  cloudState.subs=[];cloudState.subbed=new Set();modulesRealtimeScope='';
 }
 function subscribeModuleTable(table,gen,scope){
  if(gen!==modulesRealtimeGen||scope!==accountScope()||!isCloudUser()||!window.SF_DATA?.subscribe)return;
  cloudState.subbed=cloudState.subbed||new Set();
  if(cloudState.subbed.has(table)||modulesRetryTimers.has(table))return;
  cloudState.subbed.add(table);
  window.SF_DATA.subscribe(table,payload=>{
   if(gen===modulesRealtimeGen&&scope===accountScope())onModuleRealtime(table,payload);
  }).then(unsub=>{
   if(gen!==modulesRealtimeGen||scope!==accountScope()||!isCloudUser()){
    cloudState.subbed.delete(table);try{unsub()}catch{/* já encerrada */}return;
   }
   cloudState.subs.push(unsub);modulesRetryDelays.delete(table);
   // SUBSCRIBED: refresh silencioso (fecha a janela carga->assinatura
   // e a do retry), sem toast de novidade.
   onModuleRealtime(table,{eventType:'SUBSCRIBED',table});
  }).catch(e=>{
   cloudState.subbed.delete(table);
   if(gen!==modulesRealtimeGen||scope!==accountScope()||!isCloudUser())return; // logout/troca de conta cancela o retry
   console.warn(`Santa Força: Realtime de ${table} indisponível; nova tentativa agendada`,e);
   if(table==='game_score_events'&&!modulesRetryDelays.has(table))notify('Placar ao vivo sem atualização automática neste aparelho por enquanto: tentando reconectar sozinho.');
   const delay=modulesRetryDelays.get(table)||5000;
   modulesRetryDelays.set(table,Math.min(delay*2,60000));
   const timer=setTimeout(()=>{
    modulesRetryTimers.delete(table);
    subscribeModuleTable(table,gen,scope);
   },delay);
   timer?.unref?.();
   modulesRetryTimers.set(table,timer);
  });
 }
 function startModulesRealtime(){
  if(!isCloudUser()||!window.SF_DATA?.subscribe)return;cloudState.subbed=cloudState.subbed||new Set();
  const scope=accountScope();
  // Conta trocou sem passar pelo logout: derruba assinaturas/retries
  // da conta anterior antes de assinar para a nova.
  if(modulesRealtimeScope&&modulesRealtimeScope!==scope)stopModuleSubscriptions();
  modulesRealtimeScope=scope;
  const gen=modulesRealtimeGen;
  // Só assina tabela que carregou (sem a migração aplicada, assinar
  // tudo geraria erro em cascata); a próxima carga tenta de novo.
  const tables=[...Object.entries(MODULES).filter(([name])=>!cloudState.errors[name]).map(([,m])=>m.table),
   ...(cloudState.errors.games?[]:['game_score_events','games'])];
  tables.forEach(table=>subscribeModuleTable(table,gen,scope));
 }
 let realtimeReloadTimer=null;
 function onModuleRealtime(table,payload){
  const silent=payload?.eventType==='SUBSCRIBED'||payload?.eventType==='RECONNECTED';
  if(table==='game_score_events'||table==='games'){
   refreshLiveFromCloud(silent).catch(()=>{});
   if(table==='games')mergeGamesExtra().then(()=>{
    const active=document.querySelector('.sf-module-page.active');
    if(active&&(active.id==='page-live-score'||active.id==='page-competitions'))render(active.id.replace('page-',''));
   }).catch(()=>{});
   return;
  }
  clearTimeout(realtimeReloadTimer);
  realtimeReloadTimer=setTimeout(()=>loadModulesCloud({silent}),600);
  realtimeReloadTimer?.unref?.();
 }
 function stopModulesRealtime(){
  stopModuleSubscriptions();
  cloudLoadGen++;cloudLoadScope='';cloudState.loading=null;
  clearTimeout(realtimeReloadTimer);realtimeReloadTimer=null;
  cloudState.data={};cloudState.signed={};cloudState.truncated={};cloudState.gameExtra={};cloudState.exerciseNames={};cloudState.errorNotified=false;clearTimeout(signedRenewTimer);cloudState.live=null;
  cloudState.status='idle';cloudState.userKey='';cloudState.errors={};window.SF_REMINDERS=[];
 }
 // Nota de estado no topo de cada módulo (cache/pendente/erro honesto).
 function moduleStatusNote(pageId){
  const name=PAGE_MODULE[pageId];
  if(isDemoUser())return`<div class="sf-module-note">${DEMO_READONLY} Para usar de verdade, saia da demonstração e crie sua conta gratuita de atleta.</div>`;
  if(!isCloudUser())return'<div class="sf-module-note">Sem conta conectada: estes registros ficam só neste aparelho. Entre com a conta da equipe para usar a nuvem.</div>';
  const parts=[];
  if(cloudState.status==='loading')parts.push('Carregando da nuvem…');
  if(name&&cloudState.errors[name])parts.push(`Sem confirmação da nuvem para ${MODULES[name].label}: mostrando o que estava guardado neste aparelho, que pode estar desatualizado.`);
  else if(pageId==='live-score'&&cloudState.errors.games)parts.push('Estado ao vivo sem confirmação da nuvem. Confira a conexão e tente de novo.');
  if(name&&cloudState.truncated[name])parts.push(`Mostrando os ${moduleData(name).length} registros mais recentes de ${MODULES[name].label}; há registros mais antigos na nuvem além do limite de leitura desta tela.`);
 const pending=pendingQueue().length;
  if(pending)parts.push(`${pending} gravação(ões) feita(s) sem internet aguardando sincronização — ainda NÃO estão na nuvem.`);
  if(pending>=PENDING_LIMIT)parts.push(`Fila offline cheia (${PENDING_LIMIT}): novas gravações offline estão bloqueadas até sincronizar.`);
  if(!navigator.onLine)parts.push('Você está sem internet: leitura pelo que está guardado neste aparelho; gravações novas entram na fila pendente.');
  const note=parts.length?`<div class="sf-module-note" role="status">${parts.map(esc).join(' ')}</div>`:'';
  return note+failedNoteHtml();
 }
 // ---- Placar ao vivo na nuvem ---------------------------------------
 // Placar atual = base (games.live_base_*) + soma de game_score_events.
 function liveMatchLocal(){
  if(isDemoUser())return null;
  migrateLegacyLocalKeys();
  const m=read(liveKey(),null);
  if(!m||!m.gameId)return null;
  const uid=String(window.SF_AUTH_USER?.id||'');
  if(m.ownerUid&&uid&&m.ownerUid!==uid)return null; // placar de outra conta
  return m;
 }
 function currentLiveMatch(){
  if(isDemoUser()){const liveGame=games().find(g=>g.status==='Ao vivo');return liveGame?{gameId:liveGame.id,opponent:liveGame.opponent,place:liveGame.place||'',date:liveGame.date,period:liveGame.period||'1º quarto',competitionId:liveGame.competitionId||'',home:Number(liveGame.us)||0,away:Number(liveGame.them)||0}:null}
  if(cloudState.live&&(!cloudState.live.ownerUid||cloudState.live.ownerUid===currentOwnerUid()))return cloudState.live; // placar em memoria de outra conta nao aparece
  const liveGame=games().find(g=>g.status==='Ao vivo');
  if(liveGame)return{gameId:liveGame.id,opponent:liveGame.opponent,place:liveGame.place||'',date:liveGame.date,period:liveGame.period||'1º quarto',competitionId:liveGame.competitionId||'',home:Number(liveGame.us)||0,away:Number(liveGame.them)||0,baseHome:liveGame.liveBaseHome??null,baseAway:liveGame.liveBaseAway??null};
  return liveMatchLocal();
 }
 function setLiveMatch(m,ownerUid){
  if(isDemoUser()){cloudState.live=null;return} // demo: placar de exemplo não grava local
  // Dono capturado na origem: cache do placar vai para a chave dele,
  // mesmo se a conta trocou enquanto a rede respondia; memória/tela
  // só mudam se ele ainda for a conta atual.
  const owner=String(ownerUid||m?.ownerUid||currentOwnerUid()||'');
  const key=owner?`sf-live-match:${scopeForUid(owner)}`:liveKey();
  const entry=m?{...m,ownerUid:owner}:null;
  if(m)write(key,entry);else{try{localStorage.removeItem(key)}catch{/* sem storage */}}
  if(!owner||isCurrentOwner(owner))cloudState.live=entry;
  else if(cloudState.live&&String(cloudState.live.ownerUid||'')===owner)cloudState.live=null;
  if(m&&(!owner||isCurrentOwner(owner))){
   const g=(window.SF_APP_DATA?.games||[]).find(x=>x.id===m.gameId);
   if(g){g.us=m.home;g.them=m.away;g.status='Ao vivo';g.period=m.period;g.competitionId=m.competitionId||g.competitionId||'';if(m.baseHome!==undefined)g.liveBaseHome=m.baseHome;if(m.baseAway!==undefined)g.liveBaseAway=m.baseAway}
  }
 }
 async function fetchLiveScore(gameId,ownerUid){
  const extra=cloudState.gameExtra[gameId]||{};
  const pagedEvents=await listAll('game_score_events',{filters:{game_id:gameId},order:{column:'created_at',ascending:true}});const events=pagedEvents.rows;if(pagedEvents.truncated)notify('Placar com eventos demais para somar nesta tela (limite de leitura); confira o resultado antes de finalizar.');
  const baseHome=extra.live_base_home??null,baseAway=extra.live_base_away??null;
  let home=baseHome||0,away=baseAway||0;
  (events||[]).forEach(e=>{if(e.side==='home')home+=Number(e.points)||0;else away+=Number(e.points)||0});
  // Pontos ainda na fila offline entram na conta exibida (marcados) —
  // exceto o ponto cuja resposta se perdeu (timeout) e que JÁ está na
  // nuvem com o mesmo UUID: ele já entrou na soma dos eventos acima e
  // contar a cópia da fila dobraria o placar na tela.
  const serverEventIds=new Set((events||[]).map(e=>String(e.id)));
  let pending=0;
  (ownerUid?pendingQueueFor(ownerUid):pendingQueue()).filter(op=>op.table==='game_score_events'&&op.row?.game_id===gameId&&!serverEventIds.has(String(op.row.id)))
   .forEach(op=>{pending++;if(op.row.side==='home')home+=Number(op.row.points)||0;else away+=Number(op.row.points)||0});
  return{home:Math.max(0,Math.min(300,home)),away:Math.max(0,Math.min(300,away)),baseHome,baseAway,pending,events:events||[]};
 }
 async function refreshLiveFromCloud(silent=false){
  if(liveTransition)return; // finalizar/cancelar/iniciar em andamento decide o estado
  if(!isCloudUser()||!window.SF_DATA)return;
  const ownerUid=currentOwnerUid();
  await mergeGamesExtra(scopeForUid(ownerUid));
  if(!isCurrentOwner(ownerUid))return; // trocou de conta: lote anterior descarta
  const m=currentLiveMatch();
  if(m&&isUuid(m.gameId)){
   const extra=cloudState.gameExtra[m.gameId];
   if(extra&&extra.status!=='Ao vivo'&&cloudState.live?.gameId===m.gameId){
    // Outro aparelho finalizou/cancelou: limpa o estado local do dono.
    setLiveMatch(null,ownerUid);if(!silent&&isCurrentOwner(ownerUid))notify('O placar ao vivo foi encerrado em outro aparelho.');
   }else{
    const score=await fetchLiveScore(m.gameId,ownerUid);
    setLiveMatch({...m,home:score.home,away:score.away,baseHome:score.baseHome,baseAway:score.baseAway,period:extra?.current_period||m.period,pending:score.pending>0},ownerUid);
   }
  }
  if(!isCurrentOwner(ownerUid))return;
  const active=document.querySelector('.sf-module-page.active');
  if(active?.id==='page-live-score')renderLiveScore();
 }
 function hubSyncNote(){
  if(isDemoUser())return`<div class="sf-module-note">${DEMO_READONLY} Para usar de verdade, saia da demonstração e crie sua conta gratuita de atleta.</div>`;
  if(!isCloudUser())return'<div class="sf-module-note">Sem conta conectada: estes módulos ficam só neste aparelho. Entre com a conta da equipe para sincronizar com a nuvem.</div>';
  const parts=[];
  if(cloudState.status==='ready')parts.push('Módulos sincronizados com a nuvem.');
  else if(cloudState.status==='loading')parts.push('Sincronizando módulos com a nuvem…');
  else if(cloudState.status==='error')parts.push('Parte dos módulos não confirmou na nuvem; as telas mostram o que estava guardado neste aparelho e avisam onde.');
  const pending=pendingQueue().length;
  if(pending)parts.push(`${pending} gravação(ões) sem internet aguardando sincronização.`);
  const legacy=isAdminUser()?legacyCount():0;
  if(legacy)parts.push(`${legacy} registro(s) antigo(s) só neste aparelho ainda não subiram para a nuvem.`);
  const buttons=[
   pending?'<button type="button" class="sf-module-chip" data-sf-action="sync-pending">Sincronizar pendentes agora</button>':'',
   legacy?'<button type="button" class="sf-module-chip" data-sf-action="migrate-legacy">Enviar registros locais antigos para a nuvem</button>':''
  ].filter(Boolean).join(' ');
  return`<div class="sf-module-note" role="status">${esc(parts.join(' '))}${buttons?`<div style="margin-top:8px;display:flex;gap:7px;flex-wrap:wrap">${buttons}</div>`:''}</div>`+failedNoteHtml();
 }
 function competitionLinkPanel(all,allGames){
  if(!all.length||!allGames.length)return'';
  return panel('Vincular partida a uma competição',`<form data-sf-form="competition-link" class="sf-module-form-grid"><label>Partida do calendário<select name="gameId" required>${allGames.map(g=>`<option value="${esc(g.id)}">${esc(fmtDataBR(g.date)||'Data não informada')} · ${esc(g.opponent||'Partida')}${g.competitionId?' (já vinculada)':''}</option>`).join('')}</select></label><label>Competição<select name="competitionId"><option value="">Sem competição (desvincular)</option>${all.map(c=>`<option value="${esc(c.id)}">${esc(c.title)} · ${esc(c.season||'')}</option>`).join('')}</select></label><div class="wide"><button class="sf-module-action">Salvar vínculo</button></div></form><div class="sf-module-note">O vínculo fica gravado na partida (games.competition_id) e alimenta a classificação acima.</div>`);
 }
 // ---- Registros locais antigos -> nuvem (ação explícita do ADM) -----
 // O marcador de já migrados é do APARELHO (não por conta): se um ADM
 // já enviou, outro ADM no mesmo aparelho não envia de novo. Além disso
 // o id na nuvem é determinístico (derivado do id local), então mesmo
 // perdendo o marcador o upsert cai na mesma linha — sem duplicar.
 const legacyMigrated=()=>read('sf-modules-legacy-migrated',[]);
 function legacyUuid(name,id){
  const text=`sf-legacy:${name}:${id}`;
  let h1=0xdeadbeef,h2=0x41c6ce57,h3=0x9e3779b9,h4=0x85ebca6b;
  for(let i=0;i<text.length;i++){
   const c=text.charCodeAt(i);
   h1=Math.imul(h1^c,2654435761);h2=Math.imul(h2^c,1597334677);
   h3=Math.imul(h3^c,2246822519);h4=Math.imul(h4^c,3266489917);
  }
  const hex=[h1,h2,h3,h4].map(h=>(h>>>0).toString(16).padStart(8,'0')).join('');
  return `${hex.slice(0,8)}-${hex.slice(8,12)}-5${hex.slice(13,16)}-${(8+(parseInt(hex[16],16)&3)).toString(16)}${hex.slice(17,20)}-${hex.slice(20,32)}`;
 }
 function legacyRecords(){
  if(isDemoUser())return{};
  const done=new Set(legacyMigrated());const out={};
  Object.entries(MODULES).forEach(([name,mod])=>{
   const seenIds=new Set();
   out[name]=read(mod.key,[]).filter(x=>{
    if(!x||x.cloud||done.has(`${name}:${x.id}`)||(isUuid(x.id)&&!x.data))return false;
    if(seenIds.has(String(x.id)))return false; // duplicado no próprio aparelho
    seenIds.add(String(x.id));
    // Lembrete vencido (>24h) não é migrado: subir agora reviveria o
    // aviso por mais 24h. Ele fica só no histórico local, sem contar.
    if(name==='reminders'&&!reminderAlive(x))return false;
    return true;
   });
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
  const ownerUid=currentOwnerUid(); // autoria/diário sempre do ADM que começou
  const legacy=legacyRecords();const total=Object.values(legacy).reduce((n,l)=>n+l.length,0);
  if(!total){notify('Não há registros locais antigos pendentes neste aparelho.');return}
  if(!(await askConfirm(`Enviar ${total} registro(s) que estão só neste aparelho para a nuvem? Eles passam a valer para toda a equipe. Registros sem atleta da nuvem vinculado serão pulados e avisados.`)))return;
  const done=new Set(legacyMigrated());let sent=0,already=0;const skipped=[],errors=[];
  // Marca e GRAVA na hora, registro a registro: se algo falhar no meio,
  // o que já subiu não sobe de novo na próxima tentativa.
  const mark=(name,x)=>{done.add(`${name}:${x.id}`);write('sf-modules-legacy-migrated',[...done])};
  const attempt=async(name,x,label,fn)=>{
   if(!isCurrentOwner(ownerUid)){errors.push(`${label}: a conta mudou durante a migração`);return}
   if(moduleData(name).some(row=>row.id===legacyUuid(name,x.id))){mark(name,x);already++;return}
   try{await fn(legacyUuid(name,x.id));mark(name,x);sent++}
   catch(e){errors.push(`${label}: ${e.message||e}`)}
  };
  for(const x of legacy.stats){
   if(!isUuid(x.athleteId)){skipped.push('estatística sem atleta da nuvem');continue}
   await attempt('stats',x,'estatística',id=>window.SF_DATA.upsert('player_game_stats',{id,athlete_id:x.athleteId,game_id:isUuid(x.gameId)?x.gameId:null,game_date:x.date||dateNow(),points:+x.pts||0,assists:+x.ast||0,rebounds:+x.reb||0,steals:+x.stl||0,blocks:+x.blk||0,fouls:+x.fouls||0,field_goals_made:+x.fgm||0,field_goals_attempted:+x.fga||0,threes_made:+x.tpm||0,threes_attempted:+x.tpa||0},'id'));
  }
  for(const x of legacy.assessments){
   if(!isUuid(x.athleteId)){skipped.push('avaliação sem atleta da nuvem');continue}
   await attempt('assessments',x,'avaliação',id=>window.SF_DATA.upsert('physical_assessments',{id,athlete_id:x.athleteId,measured_on:x.date||dateNow(),height_cm:x.height??null,weight_kg:x.weight??null,wingspan_cm:x.wingspan??null,vertical_jump_cm:x.vertical??null,sprint_20m_seconds:x.sprint??null,agility_seconds:x.agility??null,notes:x.notes||'',recorded_by:ownerUid},'id'));
  }
  for(const x of legacy.plans){
   await attempt('plans',x,'plano',id=>window.SF_DATA.upsert('training_plans',{id,title:x.title||'Plano',position:x.position||'Todas as posições',goal:x.goal||'Fundamentos',sessions_per_week:Math.min(7,Math.max(1,+x.frequency||3)),session_notes:x.sessions||'',exercise_ids:x.drills||[],created_by:ownerUid},'id'));
  }
  for(const x of legacy.competitions){
   await attempt('competitions',x,'competição',id=>window.SF_DATA.upsert('competitions',{id,title:x.title||'Competição',season:x.season||'',format:x.format||'Fase de grupos',status:['Programada','Em andamento','Encerrada'].includes(x.status)?x.status:'Programada',teams:Array.isArray(x.teams)?x.teams:[]},'id'));
  }
  for(const x of legacy.reminders){
   if(!reminderAlive(x)){skipped.push('lembrete vencido não foi revivido');mark('reminders',x);continue}
   const whenMs=fortalezaWallMs(x.date||dateNow(),x.time||'09:00');
   if(isNaN(whenMs)){skipped.push('lembrete com data inválida');mark('reminders',x);continue}
   const when=new Date(whenMs);
   // created_at original preservado: o prazo de 24h continua contando
   // de quando o ADM mandou, não da migração.
   const sentAt=Date.parse(x.createdAt||'');
   await attempt('reminders',x,'lembrete',id=>window.SF_DATA.upsert('sf_reminders',{id,title:x.title||'Lembrete',kind:x.kind||'Outro',remind_at:when.toISOString(),body:x.body||'',related:x.related||'',athlete_id:x.athleteId?x.athleteId:null,created_by:ownerUid,...(isNaN(sentAt)?{}:{created_at:new Date(sentAt).toISOString()})},'id'));
  }
  for(const x of legacy.gallery){
   if(x.kind==='video'&&safeHttpsUrl(x.url)){
    await attempt('gallery',x,'vídeo da galeria',id=>window.SF_DATA.upsert('team_media',{id,kind:'video',storage_path:null,external_url:safeHttpsUrl(x.url),file_name:x.name||'Vídeo',mime_type:'',file_size:0,caption:x.name||'Vídeo',uploaded_by:ownerUid},'id'));
   }else if(x.data){
    // Upload reaproveitado entre tentativas da migração (id do
    // registro já é determinístico): falha do registro NÃO apaga o
    // arquivo, senão resposta perdida quebraria a foto já gravada.
    const uploadKind=`legacy-gallery:${x.id}`;
    const existingGallery=moduleData('gallery').find(r=>r.id===legacyUuid('gallery',x.id));
    if(existingGallery&&pendingFileUploads[uploadKind]){
     if(existingGallery.storagePath===pendingFileUploads[uploadKind].path)delete pendingFileUploads[uploadKind];
     else await discardPendingFileUpload(uploadKind); // órfão de tentativa anterior
    }
    await attempt('gallery',x,'foto da galeria',async id=>{
     const blob=dataUrlToBlob(x.data);const file=new File([blob],(x.name||'foto').replace(/\.[^.]+$/,'')+'.jpg',{type:blob.type||'image/jpeg'});
     const up=await obtainFileUpload(uploadKind,file,async()=>file,'gallery',`${uploadKind}:${file.size}`);
     await window.SF_DATA.upsert('team_media',{id,kind:'image',storage_path:up.path,external_url:null,file_name:up.fileName,mime_type:up.mimeType,file_size:up.fileSize,caption:x.name||up.fileName,uploaded_by:ownerUid},'id');
     delete pendingFileUploads[uploadKind];rememberApplied('team_media',id,scopeForUid(ownerUid));
    });
   }else skipped.push('item de galeria sem arquivo/link');
  }
  for(const x of legacy.documents){
   if(!x.data){skipped.push('documento sem arquivo local');continue}
   let blob;
   try{blob=dataUrlToBlob(x.data)}catch{skipped.push('documento local ilegível');continue}
   if(blob.size>10*1024*1024){skipped.push(`documento "${x.name}" acima de 10 MB`);continue}
   const uploadKind=`legacy-documents:${x.id}`;
   const existingDocument=moduleData('documents').find(r=>r.id===legacyUuid('documents',x.id));
   if(existingDocument&&pendingFileUploads[uploadKind]){
    if(existingDocument.storagePath===pendingFileUploads[uploadKind].path)delete pendingFileUploads[uploadKind];
    else await discardPendingFileUpload(uploadKind);
   }
   await attempt('documents',x,'documento',async id=>{
    const file=new File([blob],x.name||'documento',{type:x.type||blob.type});
    const up=await obtainFileUpload(uploadKind,file,async()=>file,'documents',`${uploadKind}:${file.size}`);
    await window.SF_DATA.upsert('team_documents',{id,storage_path:up.path,file_name:up.fileName,mime_type:up.mimeType,file_size:up.fileSize,description:'',uploaded_by:ownerUid},'id');
    delete pendingFileUploads[uploadKind];rememberApplied('team_documents',id,scopeForUid(ownerUid));
   });
  }
  if(!isCurrentOwner(ownerUid))return; // conta nova não recebe carga/aviso da migração anterior
  await loadModulesCloud();
  const parts=[`${sent} registro(s) local(is) enviado(s) para a nuvem.`];
  if(already)parts.push(`${already} já estava(m) na nuvem e não foi(ram) duplicado(s).`);
  if(skipped.length)parts.push(`Pulados: ${[...new Set(skipped)].join('; ')}.`);
  if(errors.length)parts.push(`Falharam e continuam só neste aparelho (tente de novo): ${errors.slice(0,3).join('; ')}${errors.length>3?` e mais ${errors.length-3}`:''}.`);
  notify(parts.join(' '));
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
  ['training-plans','clipboard-list','Planos de treino','Rotinas por objetivo e posição'],
  ['exercises','dumbbell','Biblioteca de exercícios','Vídeos e instruções de exercícios'],
  ['lineup','users','Escalação por evento','Titulares e reservas vinculados a uma partida do calendário'],
  ['live-score','timer','Placar ao vivo','Placar da partida em andamento'],
  ['competitions','trophy','Competições','Campeonatos e classificações'],
  ['gallery','images','Galeria da equipe','Fotos e registros dos eventos'],
  ['documents','folder-open','Documentos','Arquivos e materiais da equipe'],
  ['assistant','brain-circuit','Assistente esportivo','Consulte exercícios, treinamentos e eventos'],
  ['reminders','bell-ring','Lembretes','Avisos da equipe que somem em 24h']
 ];
 const svgIcons={
  'user-round':'<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
  'trophy':'<path d="M8 4h8v4a4 4 0 0 1-8 0zM8 6H4v2a4 4 0 0 0 4 4M16 6h4v2a4 4 0 0 1-4 4M12 12v5M8 21h8M9 17h6v4H9z"/>',
  'chart-no-axes-combined':'<path d="M3 3v18h18"/><path d="m7 14 4-4 4 3 6-7"/>',activity:'<path d="M22 12h-4l-3 8L9 4l-3 8H2"/>','clipboard-list':'<rect x="5" y="4" width="14" height="17" rx="2"/><path d="M9 4.5h6M9 10h6M9 14h6M9 18h3"/>',dumbbell:'<path d="M6 6v12M3 8v8M18 6v12M21 8v8M6 12h12"/>',users:'<path d="M16 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="10" cy="7" r="4"/><path d="M20 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75"/>',workflow:'<rect x="3" y="3" width="6" height="6" rx="1"/><rect x="15" y="15" width="6" height="6" rx="1"/><path d="M6 9v3a3 3 0 0 0 3 3h6M18 15v-3a3 3 0 0 0-3-3H9"/>',timer:'<circle cx="12" cy="13" r="8"/><path d="M12 9v4l3 2M9 2h6M12 2v3"/>',images:'<rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="m21 15-5-5L5 21"/>','folder-open':'<path d="M3 6a2 2 0 0 1 2-2h5l2 2h7a2 2 0 0 1 2 2v2H3z"/><path d="m3 10 2 9h14l2-9z"/>','brain-circuit':'<path d="M12 18V5M8 8a3 3 0 1 1 0-6 3 3 0 0 1 3 3v13a3 3 0 1 1-3-3M16 8a3 3 0 1 0 0-6 3 3 0 0 0-3 3v13a3 3 0 1 0 3-3"/><path d="M8 8h3M13 8h3M8 15h3M13 15h3"/>', 'bell-ring':'<path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9M10 21h4"/><path d="M2 8a10 10 0 0 1 2-5M22 8a10 10 0 0 0-2-5"/>'
 };
 const icon=(name)=>`<svg class="sf-module-icon" viewBox="0 0 24 24" aria-hidden="true">${svgIcons[name]||'<circle cx="12" cy="12" r="8"/>'}</svg>`;
 const style=document.getElementById('sf-modules-v21-style')||document.createElement('style');style.id='sf-modules-v21-style';style.textContent=`
 /* Tema preto/vermelho/branco via variáveis do app (--sf-*), com fallback. */
 .sf-module-hub{margin:22px 0 26px}.sf-module-hub-head{display:flex;align-items:end;justify-content:space-between;gap:12px;margin-bottom:13px}.sf-module-hub h2{font-size:22px;margin:4px 0;color:var(--sf-text,#ffffff)}
 .sf-module-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:11px}
 .sf-module-card{display:flex;align-items:flex-start;gap:12px;text-align:left;padding:14px 12px;min-height:92px;border:1px solid var(--sf-border,rgba(218,3,10,.28));border-radius:17px;background:linear-gradient(145deg,var(--sf-surface,#111111),var(--sf-bg,#000000));color:var(--sf-text,#ffffff);cursor:pointer}
 .sf-module-card:active{transform:scale(.985)}
 .sf-module-card .sf-module-icon{width:24px;height:24px;stroke:var(--sf-accent,#da030a);fill:none;stroke-width:1.7;stroke-linecap:round;stroke-linejoin:round;flex:0 0 24px}
 .sf-module-card strong{display:block;font-size:12px;line-height:1.3}
 .sf-module-card small{display:block;color:var(--sf-text-muted,#c9c9c9);font-size:calc(12.5px * var(--user-font-scale,1));line-height:1.4;margin-top:5px}
 .sf-module-page{padding-bottom:28px}.sf-module-page .page-heading{align-items:flex-start}.sf-module-page .page-heading h1{margin:3px 0 5px}
 .sf-module-tools{display:flex;flex-wrap:wrap;gap:9px;margin:12px 0 16px}.sf-module-tools>*{flex:1 1 145px;min-width:0}
 .sf-module-panel{background:linear-gradient(145deg,var(--sf-surface,#111111),var(--sf-bg,#000000));border:1px solid var(--sf-border,rgba(218,3,10,.28));border-radius:18px;padding:16px;margin:12px 0;color:var(--sf-text,#ffffff)}
 .sf-module-panel h3{font-size:16px;margin:2px 0 12px}
 .sf-module-panel label{display:block;font-size:calc(12.5px * var(--user-font-scale,1));color:var(--sf-text,#ffffff);margin:10px 0}
 /* Inputs originais sempre presentes e utilizáveis (o controle customizado
    apenas os envolve/oculta visualmente); fundo escuro mantém o ícone
    nativo de data/hora visível. */
 .sf-module-panel input,.sf-module-panel select,.sf-module-panel textarea,.sf-module-tools input,.sf-module-tools select{display:block;width:100%;margin-top:6px;background:#000000;border:1px solid rgba(218,3,10,.45);border-radius:10px;color:#ffffff;padding:11px;font:inherit;font-size:13px;min-width:0;color-scheme:dark}
 .sf-module-tools input,.sf-module-tools select{margin-top:0}
 .sf-module-panel input:focus,.sf-module-panel select:focus,.sf-module-panel textarea:focus{outline:2px solid var(--sf-accent,#da030a);outline-offset:1px;border-color:var(--sf-accent,#da030a)}
 .sf-module-panel input[type="date"]::-webkit-calendar-picker-indicator,.sf-module-panel input[type="time"]::-webkit-calendar-picker-indicator{opacity:.9;cursor:pointer}
 .sf-module-panel select[multiple]{min-height:104px;padding:6px}
 .sf-module-panel select[multiple] option{padding:7px 8px;border-radius:6px}
 .sf-module-panel select[multiple] option:checked{background:var(--sf-accent,#da030a);color:#fff}
 .sf-module-panel textarea{min-height:82px;resize:vertical}
 /* Select customizado do app dentro dos módulos: mesmo tema, sem dourado. */
 .sf-module-panel .custom-select,.sf-module-tools .custom-select{margin:6px 0 0;width:100%}
 .sf-module-tools .custom-select{margin-top:0}
 .sf-module-page .custom-select-trigger,.sf-module-hub .custom-select-trigger{background:#000000;border:1px solid rgba(218,3,10,.45);color:#ffffff}
 .sf-module-page .custom-select.open .custom-select-trigger{border-color:var(--sf-accent,#da030a);box-shadow:0 0 0 3px rgba(218,3,10,.22)}
 .sf-module-page .custom-select-trigger:after{color:#ff6b6b}
 .sf-module-page .custom-select-menu{background:#111111;border:1px solid rgba(218,3,10,.45);box-shadow:0 16px 38px rgba(0,0,0,.7)}
 .sf-module-page .custom-option{color:#ffffff}
 .sf-module-page .custom-option:hover,.sf-module-page .custom-option.selected{background:rgba(218,3,10,.22);color:#ffffff}
 .sf-module-page .custom-option.selected:after{color:#ff6b6b}
 .sf-module-form-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}.sf-module-form-grid .wide{grid-column:1/-1}
 .sf-module-row{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:12px 0;border-bottom:1px solid var(--sf-border,rgba(218,3,10,.28))}
 .sf-module-row:last-child{border-bottom:0}.sf-module-row strong{display:block;font-size:12px}
 .sf-module-row small{display:block;color:var(--sf-text-muted,#c9c9c9);font-size:calc(12.5px * var(--user-font-scale,1));margin-top:3px}
 .sf-module-row-actions{display:flex;gap:6px;flex-wrap:wrap}
 .sf-module-row button,.sf-module-chip{border:1px solid rgba(218,3,10,.55);background:rgba(218,3,10,.14);color:#ffffff;border-radius:9px;padding:8px 10px;font-size:calc(12.5px * var(--user-font-scale,1));cursor:pointer}
 .sf-module-metrics{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px}
 .sf-module-metric{background:var(--sf-bg,#000000);border:1px solid var(--sf-border,rgba(218,3,10,.28));border-radius:14px;padding:12px}
 .sf-module-metric small{display:block;color:var(--sf-text-muted,#c9c9c9);font-size:calc(12.5px * var(--user-font-scale,1));letter-spacing:.8px}
 .sf-module-metric strong{display:block;color:var(--sf-accent,#da030a);font-size:22px;margin-top:5px}
 .sf-module-empty{padding:18px;border:1px dashed rgba(218,3,10,.5);border-radius:14px;text-align:center;color:var(--sf-text-muted,#c9c9c9);font-size:12px;line-height:1.5}
 .sf-module-note{font-size:calc(12.5px * var(--user-font-scale,1));line-height:1.5;color:var(--sf-text,#ffffff);background:rgba(218,3,10,.12);border:1px solid rgba(218,3,10,.45);border-radius:11px;padding:10px;margin:12px 0}
 .sf-module-action{background:linear-gradient(135deg,var(--sf-accent,#da030a),#8f0207);border:0;border-radius:11px;color:#fff;padding:11px 14px;font-weight:800;font-size:12px;cursor:pointer}
 .sf-module-action:disabled,.sf-module-row button:disabled{opacity:.45;cursor:not-allowed}
 .sf-module-danger{border-color:rgba(255,255,255,.55)!important;color:#ffffff!important;background:rgba(255,255,255,.06)!important}
 .sf-module-table-wrap{overflow-x:visible}.sf-module-table{width:100%;border-collapse:collapse;font-size:calc(12.5px * var(--user-font-scale,1));min-width:0}
 .sf-module-table th,.sf-module-table td{padding:10px 8px;border-bottom:1px solid var(--sf-border,rgba(218,3,10,.28));text-align:left}
 .sf-module-table th{color:#ff6b6b;font-size:calc(12.5px * var(--user-font-scale,1));letter-spacing:.7px}
 .sf-court-wrap{background:var(--sf-bg,#000000);border:1px solid rgba(218,3,10,.5);border-radius:16px;padding:9px;touch-action:pan-x pan-y}
 .sf-court{display:block;width:100%;height:auto;max-height:520px}.sf-court-player{cursor:pointer}
 .sf-gallery-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px}
 .sf-gallery-item{position:relative;aspect-ratio:1;border-radius:12px;overflow:hidden;background:#111111;border:1px solid rgba(218,3,10,.4)}
 .sf-gallery-item img{width:100%;height:100%;object-fit:cover}
 .sf-gallery-video{display:grid;place-items:center;background:radial-gradient(circle at 50% 35%,rgba(218,3,10,.45),#000000 65%)}
 .sf-gallery-video>a{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:8px;width:100%;height:100%;padding:8px;text-decoration:none;color:#ffffff;text-align:center}
 .sf-gallery-video>a span{display:grid;place-items:center;width:42px;height:42px;border:1px solid var(--sf-accent,#da030a);border-radius:50%;background:rgba(218,3,10,.2);font-size:20px}
 .sf-gallery-video>a small{font-size:calc(12.5px * var(--user-font-scale,1));overflow-wrap:anywhere}
 .sf-performance-bars{display:grid;gap:11px}
 .sf-performance-bar-row{display:grid;grid-template-columns:minmax(72px,110px) 1fr 32px;align-items:center;gap:9px;font-size:calc(12.5px * var(--user-font-scale,1))}
 .sf-performance-bar-row span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--sf-text,#ffffff)}
 .sf-performance-bar-row>div{height:9px;border-radius:10px;background:rgba(255,255,255,.16);overflow:hidden}
 .sf-performance-bar-row i{display:block;height:100%;border-radius:10px;background:linear-gradient(90deg,#8f0207,var(--sf-accent,#da030a))}
 .sf-performance-bar-row b{color:#ff6b6b;text-align:right}
 .sf-gallery-item button{position:absolute;top:4px;right:4px;z-index:2;background:rgba(0,0,0,.85);color:#ffffff;border:1px solid var(--sf-accent,#da030a);border-radius:50%;width:32px;height:32px;cursor:pointer}
 .sf-gallery-item .sf-module-chip{right:42px;width:auto;height:32px;border-radius:999px;padding:0 10px;font-size:calc(12px * var(--user-font-scale,1))}
 .sf-doc-link{color:#ff6b6b;text-decoration:none;font-size:12px;overflow-wrap:anywhere}
 .sf-scoreboard{display:grid;grid-template-columns:1fr 1fr;gap:10px}
 .sf-score-side{text-align:center;padding:18px 10px;background:var(--sf-bg,#000000);border:1px solid rgba(218,3,10,.5);border-radius:17px}
 .sf-score-side strong{font-size:48px;color:#ffffff;display:block}
 .sf-score-side small{color:var(--sf-text-muted,#c9c9c9);letter-spacing:1px}
 .sf-score-actions{display:flex;justify-content:center;gap:7px;flex-wrap:wrap;margin-top:10px}
 .sf-score-actions button{border:1px solid rgba(218,3,10,.55);border-radius:10px;background:rgba(218,3,10,.14);color:#ffffff;padding:8px 11px;cursor:pointer}
 .sf-plan-session{padding:10px;border-left:3px solid var(--sf-accent,#da030a);background:rgba(218,3,10,.08);border-radius:0 10px 10px 0;margin:8px 0;font-size:calc(12.5px * var(--user-font-scale,1))}
 .sf-court-instructions,.sf-module-instructions{font-size:calc(12.5px * var(--user-font-scale,1));color:var(--sf-text-muted,#c9c9c9);margin:10px 2px;line-height:1.5}
 .sf-assistant-answer,.sf-module-answer{white-space:pre-wrap;line-height:1.6;color:var(--sf-text,#ffffff);font-size:12px;background:var(--sf-bg,#000000);border:1px solid rgba(218,3,10,.45);border-radius:13px;padding:13px;margin-top:12px}
 .sf-quick-prompts{display:flex;gap:7px;flex-wrap:wrap}
 .sf-quick-prompts button{border:1px solid rgba(218,3,10,.55);color:#ffffff;background:rgba(218,3,10,.14);border-radius:20px;padding:8px 11px;font-size:calc(12.5px * var(--user-font-scale,1));cursor:pointer}
 .sf-exercise-copy{min-width:0}.sf-exercise-copy p{font-size:calc(12.5px * var(--user-font-scale,1));line-height:1.55;color:var(--sf-text-muted,#c9c9c9);margin:7px 0}
 .sf-exercise-video{display:block;width:100%;max-height:320px;margin-top:9px;border-radius:12px;background:#000000;border:1px solid rgba(218,3,10,.45)}
 .sf-module-list{margin:0;padding-left:18px;font-size:12px;line-height:1.7;color:var(--sf-text,#ffffff)}
 /* Diálogo próprio de confirmação (fallback sem window.sfConfirm). */
 .sf-confirm-overlay{position:fixed;inset:0;z-index:9999;display:grid;place-items:center;padding:18px;background:rgba(0,0,0,.72)}
 .sf-confirm-box{width:min(400px,100%);background:#111111;color:#ffffff;border:1px solid rgba(218,3,10,.55);border-radius:16px;padding:20px;box-shadow:0 22px 50px rgba(0,0,0,.7)}
 .sf-confirm-box p{margin:0;font-size:14px;line-height:1.55}
 .sf-confirm-actions{display:flex;justify-content:flex-end;gap:9px;margin-top:18px}
 .sf-confirm-actions button{border:1px solid rgba(218,3,10,.55);background:transparent;color:#ffffff;border-radius:10px;padding:10px 14px;font-weight:700;font-size:12px;cursor:pointer}
 .sf-confirm-actions .sf-confirm-ok{background:var(--sf-accent,#da030a);border-color:var(--sf-accent,#da030a);color:#ffffff}
 @media(max-width:420px){.sf-module-grid{gap:8px}.sf-module-card{padding:12px 9px;gap:8px;min-height:90px}.sf-module-card strong{font-size:calc(12.5px * var(--user-font-scale,1))}.sf-module-card small{font-size:calc(12.5px * var(--user-font-scale,1))}.sf-module-form-grid{grid-template-columns:1fr}.sf-module-form-grid .wide{grid-column:auto}.sf-module-metric{padding:9px}.sf-module-metric strong{font-size:19px}.sf-gallery-grid{grid-template-columns:repeat(2,minmax(0,1fr))}}
 `;if(!style.isConnected)document.head.append(style);
 const main=document.querySelector('main.main')||document.querySelector('main');if(!main)return;
 const pageShell=(id,title,sub)=>`<section class="page sf-module-page" id="page-${id}"><div class="page-heading"><div><p class="eyebrow">SANTA FORÇA · GESTÃO ESPORTIVA</p><h1>${title}</h1><p class="muted">${sub}</p></div><button class="secondary-btn" type="button" data-sf-page="sports-hub">‹ Áreas</button></div><div id="sf-${id}-content"></div></section>`;
 const pages=[
  ['sports-hub','Central esportiva','Acesse os módulos de desempenho, planejamento, partidas e materiais.'],
  ['performance','Estatísticas individuais','Fundamentos por atleta e números por partida.'],
  ['assessments','Avaliações físicas','Medidas e testes esportivos ao longo do tempo.'],
  ['training-plans','Planos de treinamento','Monte rotinas por objetivo, posição e frequência semanal.'],
  ['exercises','Biblioteca de exercícios','Consulte fundamentos e demonstrações de exercícios.'],
  ['lineup','Escalação digital','Cinco titulares e reservas por evento.'],
  ['live-score','Placar ao vivo','Placar do evento em andamento, em tempo real para a equipe.'],
  ['competitions','Competições','Torneios e classificação calculada pelo histórico de partidas.'],
  ['gallery','Galeria da equipe','Fotos e vídeos dos treinamentos e eventos.'],
  ['documents','Documentos da equipe','Regulamentos, PDFs e materiais de treinamento.'],
  ['assistant','Assistente esportivo','Resumos calculados a partir dos dados exibidos nesta sessão.' ],
  ['reminders','Lembretes','Avisos para a equipe, que somem 24h depois do envio.' ]
 ];
 pages.forEach(([id,title,sub])=>{if(!$('page-'+id))main.insertAdjacentHTML('beforeend',pageShell(id,title,sub))});
 // Hub: mantém a barra inferior principal intacta.
 const dashboard=$('page-dashboard');if(dashboard&&!$('sfModuleHub')){const hub=document.createElement('section');hub.className='sf-module-hub';hub.id='sfModuleHub';hub.innerHTML=`<div class="sf-module-hub-head"><div><span class="eyebrow">FERRAMENTAS ESPORTIVAS</span><h2>Central esportiva</h2></div></div><div class="sf-module-grid">${navItems.map(([id,ico,t,s])=>`<button type="button" class="sf-module-card" data-sf-page="${id}">${icon(ico)}<span><strong>${t}</strong><small>${s}</small></span></button>`).join('')}</div>`;const admin=dashboard.querySelector('.dashboard-admin-links');if(admin)admin.insertAdjacentElement('afterend',hub);else dashboard.append(hub)}
 // Módulos ficam na Central esportiva (dashboard/nav), não duplicados em Configurações.
 const side=$('sideNav');if(side&&!side.querySelector('[data-sf-page="sports-hub"]')){const b=document.createElement('button');b.className='nav-item';b.dataset.sfPage='sports-hub';b.innerHTML='<span>✦</span> Central esportiva';side.append(b)}
 function go(id){document.querySelectorAll('.page').forEach(p=>p.classList.toggle('active',p.id==='page-'+id));document.querySelectorAll('#bottomNav [data-page],#sideNav [data-page],#bottomNav [data-sf-page],#sideNav [data-sf-page]').forEach(b=>{const t=b.dataset.page||b.dataset.sfPage;const on=t===id||t==='sports-hub';b.classList.toggle('active',on);if(on)b.setAttribute('aria-current','page');else b.removeAttribute('aria-current')});const restoreY=window.__sfNavRestoreY;window.__sfNavRestoreY=null;window.scrollTo({top:typeof restoreY==='number'?restoreY:0,behavior:typeof restoreY==='number'?'auto':'smooth'});render(id)}
 document.addEventListener('click',e=>{const b=e.target.closest('[data-sf-page]');if(b){e.preventDefault();go(b.dataset.sfPage)}});
 document.addEventListener('click',e=>{const b=e.target.closest('[data-sf-action]');if(b)actions(b.dataset.sfAction,b)});
 document.addEventListener('submit',e=>{const f=e.target.closest('[data-sf-form]');if(f){e.preventDefault();forms(f.dataset.sfForm,f)}});
 function page(id,html){const box=$('sf-'+id+'-content');if(box){box.innerHTML=(PAGE_MODULE[id]||id==='live-score'?moduleStatusNote(id):'')+html;enhanceControls(box)}}
 function optionsAthletes(selected=''){const list=athletes();return '<option value="">Selecione um atleta</option>'+list.map(a=>`<option value="${esc(a.id)}" ${a.id===selected?'selected':''}>${esc(a.name)}</option>`).join('')}
 function noAthletes(){return athletes().length?'':`<div class="sf-module-note">${isDemoUser()?'Nenhum atleta de exemplo nesta demonstração.':isCloudUser()?'Nenhum atleta carregado da nuvem ainda. Aguarde a sincronização ou cadastre os atletas na área Atletas.':'Cadastre os atletas na área Atletas antes de usar este módulo.'}</div>`}
 const field=(label,id,type='text',value='',attrs='')=>`<label>${label}<input ${id?`id="${esc(id)}"`:''} type="${type}" value="${esc(value)}" ${attrs}></label>`;
 const panel=(title,body)=>`<section class="sf-module-panel"><h3>${title}</h3>${body}</section>`;
  function renderHub(){
  const student=window.SF_AUTH_USER?.role==='student';
  const items=student?navItems.filter(([id])=>['performance','assessments','training-plans','exercises','lineup','live-score','competitions','gallery','documents','assistant','reminders'].includes(id)):navItems;
  const intro=isDemoUser()?'Demonstração somente leitura, com dados de exemplo: veja estatísticas e avaliações, planos, placar, galeria, documentos e lembretes como atleta. Nada é cadastrado nem salvo.':student?'Veja suas estatísticas e avaliações, os planos, o placar ao vivo, a galeria, os documentos e os lembretes da equipe. A edição é exclusiva do administrador.':'Centralize o cadastro e acompanhamento dos atletas. Use a biblioteca de vídeos para orientar os treinos, vincule escalações e placar aos eventos do calendário e mantenha a frequência na área principal.';
  const shortcuts=student?'':`<section class="sf-module-panel"><h3>Áreas principais</h3><div class="sf-module-tools"><button class="secondary-btn" data-go="trainings" type="button">Treinamentos</button><button class="secondary-btn" data-go="attendance" type="button">Frequência</button><button class="secondary-btn" data-go="games" type="button">Calendário e jogos</button><button class="secondary-btn" data-go="reports" type="button">Relatórios</button></div></section>`;
  page('sports-hub',`${hubSyncNote()}<div class="sf-module-note">${esc(intro)}</div><div class="sf-module-grid">${items.map(([id,ico,t,s])=>`<button type="button" class="sf-module-card" data-sf-page="${id}">${icon(ico)}<span><strong>${t}</strong><small>${s}</small></span></button>`).join('')}</div>${shortcuts}`);
}
 function renderPerformance(){const all=moduleData('stats');const sums=new Map();all.forEach(x=>{const p=sums.get(x.athleteId)||{pts:0,ast:0,reb:0,stl:0,blk:0,fouls:0,fgm:0,fga:0,tpm:0,tpa:0,games:0};['pts','ast','reb','stl','blk','fouls'].forEach(k=>p[k]+=Number(x[k])||0);p.games++;p.fgm=(p.fgm||0)+(Number(x.fgm)||0);p.fga=(p.fga||0)+(Number(x.fga)||0);p.tpm=(p.tpm||0)+(Number(x.tpm)||0);p.tpa=(p.tpa||0)+(Number(x.tpa)||0);sums.set(x.athleteId,p)});const rows=[...athletes(),...(getCore().archivedAthletes||[]).filter(a=>sums.has(a.id)).map(a=>({...a,name:(a.name||'Atleta')+' (arquivado)'}))].map(a=>({a,s:sums.get(a.id)||{pts:0,ast:0,reb:0,stl:0,blk:0,fouls:0,fgm:0,fga:0,tpm:0,tpa:0,games:0}}));const leaders=rows.slice().filter(x=>x.s.games>0).sort((x,y)=>y.s.pts-x.s.pts||y.s.ast-x.s.ast||y.s.reb-x.s.reb);page('performance',`${noAthletes()}${canWrite()?panel('Registrar desempenho por partida',`<form data-sf-form="stats" class="sf-module-form-grid"><label>Atleta<select name="athleteId" required>${optionsAthletes()}</select></label>${field('Data da partida','', 'date',dateNow(),'name="date" required')}${field('Pontos','', 'number','0','name="pts" min="0" max="200" required')}${field('Assistências','', 'number','0','name="ast" min="0" max="100"')}${field('Rebotes','', 'number','0','name="reb" min="0" max="100"')}${field('Roubos de bola','', 'number','0','name="stl" min="0" max="50"')}${field('Bloqueios','', 'number','0','name="blk" min="0" max="50"')}${field('Faltas','', 'number','0','name="fouls" min="0" max="10"')}${field('Arremessos convertidos','', 'number','0','name="fgm" min="0" max="100"')}${field('Arremessos tentados','', 'number','0','name="fga" min="0" max="150"')}${field('Cestas de 3 convertidas','', 'number','0','name="tpm" min="0" max="50"')}${field('Cestas de 3 tentadas','', 'number','0','name="tpa" min="0" max="80"')}<label class="wide">Partida (opcional)<select name="gameId"><option value="">Sem partida vinculada</option>${games().map(g=>`<option value="${esc(g.id)}">${esc(g.opponent)} · ${esc(fmtDataBR(g.date))}</option>`).join('')}</select></label><div class="wide"><button class="sf-module-action" type="submit">Salvar estatísticas</button></div></form>`):''}${panel('Pontos por atleta',leaders.length?`<div class="sf-performance-bars">${leaders.slice(0,8).map(({a,s})=>`<div class="sf-performance-bar-row"><span>${esc(a.name)}</span><div><i style="width:${Math.max(3,Math.round(s.pts/Math.max(1,leaders[0].s.pts)*100))}%"></i></div><b>${s.pts}</b></div>`).join('')}</div>`:'<div class="sf-module-empty">Ainda não há resultados individuais para formar o gráfico.</div>')}${panel('Liderança estatística · pontos',leaders.length?`<div class="sf-module-table-wrap"><table class="sf-module-table"><thead><tr><th>POSIÇÃO</th><th>ATLETA</th><th>PTS</th><th>AST</th><th>REB</th><th>JOGOS</th></tr></thead><tbody>${leaders.map(({a,s},i)=>`<tr><td data-label="POSIÇÃO">${i+1}º</td><td data-label="ATLETA">${esc(a.name)}</td><td data-label="PTS">${s.pts}</td><td data-label="AST">${s.ast}</td><td data-label="REB">${s.reb}</td><td data-label="JOGOS">${s.games}</td></tr>`).join('')}</tbody></table></div>`:'<div class="sf-module-empty">O ranking aparece após os primeiros lançamentos de estatísticas.</div>')}${panel('Resumo por atleta',rows.length?`<div class="sf-module-table-wrap"><table class="sf-module-table"><thead><tr><th>ATLETA</th><th>JOGOS</th><th>PTS</th><th>AST</th><th>REB</th><th>ROUBOS</th><th>TOCOS</th><th>FALTAS</th><th>FG%</th><th>3P%</th></tr></thead><tbody>${rows.map(({a,s})=>`<tr><td data-label="ATLETA">${esc(a.name)}</td><td data-label="JOGOS">${s.games}</td><td data-label="PTS">${s.pts}</td><td data-label="AST">${s.ast}</td><td data-label="REB">${s.reb}</td><td data-label="ROUBOS">${s.stl}</td><td data-label="TOCOS">${s.blk}</td><td data-label="FALTAS">${s.fouls||0}</td><td data-label="FG%">${s.fga?Math.round(s.fgm/s.fga*100)+'%':'—'}</td><td data-label="3P%">${s.tpa?Math.round(s.tpm/s.tpa*100)+'%':'—'}</td></tr>`).join('')}</tbody></table></div>`:'<div class="sf-module-empty">Ainda não há atletas para visualizar as estatísticas.</div>')}${panel('Lançamentos recentes',all.length?all.slice(-8).reverse().map(x=>`<div class="sf-module-row"><div><strong>${esc(athletes().find(a=>a.id===x.athleteId)?.name||'Atleta removido')}</strong><small>${esc(fmtDataBR(x.date))} · ${esc(x.pts)} pontos · ${esc(x.ast)} assistências · ${esc(x.reb)} rebotes · ${esc(x.stl??0)} roubos · ${esc(x.blk??0)} tocos · ${esc(x.fouls??0)} faltas · arremessos ${esc(x.fgm??0)}/${esc(x.fga??0)} · 3 pts ${esc(x.tpm??0)}/${esc(x.tpa??0)}</small></div>${canWrite()?`${editBtn('stat',x.id)}<button data-sf-action="delete-stat" data-id="${esc(x.id)}" class="sf-module-danger">Excluir</button>`:''}</div>`).join(''):'<div class="sf-module-empty">Nenhum desempenho lançado.</div>')}`)}
 function renderAssessments(){const all=moduleData('assessments');page('assessments',`${noAthletes()}${canWrite()?panel('Nova avaliação',`<form data-sf-form="assessment" class="sf-module-form-grid"><label>Atleta<select name="athleteId" required>${optionsAthletes()}</select></label>${field('Data','', 'date',dateNow(),'name="date" required')}${field('Altura (cm)','', 'number','','name="height" min="80" max="240" step="0.1"')}${field('Peso (kg)','', 'number','','name="weight" min="20" max="250" step="0.1"')}${field('Envergadura (cm)','', 'number','','name="wingspan" min="80" max="260" step="0.1"')}${field('Impulsão vertical (cm)','', 'number','','name="vertical" min="0" max="120" step="0.1"')}${field('Corrida 20 m (segundos)','', 'number','','name="sprint" min="1" max="30" step="0.01"')}${field('Agilidade (segundos)','', 'number','','name="agility" min="1" max="60" step="0.01"')}<label class="wide">Observações<textarea name="notes" maxlength="400" placeholder="Observações técnicas, sem diagnóstico médico."></textarea></label><div class="wide"><button class="sf-module-action">Salvar avaliação</button></div></form>`):''}${panel('Histórico de avaliações',all.length?all.slice().reverse().map(x=>{const parts=[];const add=(label,val,unit)=>{if(val!=null&&val!==''&&Number.isFinite(Number(val)))parts.push(`${label} ${esc(val)} ${unit}`)};add('Altura',x.height,'cm');add('Peso',x.weight,'kg');add('Envergadura',x.wingspan,'cm');add('Impulsão',x.vertical,'cm');add('20 m',x.sprint,'s');add('Agilidade',x.agility,'s');return `<div class="sf-module-row"><div><strong>${esc(athletes().find(a=>a.id===x.athleteId)?.name||'Atleta')} · ${esc(fmtDataBR(x.date))}</strong><small>${parts.join(' · ')||'Sem medidas registradas'}</small>${x.notes?`<small>Observações: ${esc(x.notes)}</small>`:''}</div>${canWrite()?`${editBtn('assessment',x.id)}<button data-sf-action="delete-assessment" data-id="${esc(x.id)}" class="sf-module-danger">Excluir</button>`:''}</div>`}).join(''):'<div class="sf-module-empty">Nenhuma avaliação cadastrada.</div>')}<div class="sf-module-note">Registros para acompanhamento esportivo, não diagnóstico clínico. Para atletas menores de idade, obtenha autorização dos responsáveis e limite o acesso aos dados.</div>`)}
 function renderPlans(){const all=moduleData('plans');page('training-plans',`${canWrite()?panel('Criar plano de treinamento',`<form data-sf-form="plan" class="sf-module-form-grid">${field('Nome do plano','', 'text','','name="title" required maxlength="120" placeholder="Ex.: Fundamentos de base"')}<label>Posição / grupo<select name="position"><option>Todas as posições</option><option>Armador</option><option>Ala-armador</option><option>Ala</option><option>Ala-pivô</option><option>Pivô</option></select></label><label>Objetivo<select name="goal"><option>Fundamentos</option><option>Arremesso</option><option>Drible e passe</option><option>Defesa</option><option>Preparação física</option><option>Tática coletiva</option></select></label>${field('Sessões por semana','', 'number','3','name="frequency" min="1" max="7" required')}<label class="wide">Exercícios da biblioteca<select name="drills" multiple size="5" data-sf-keep-native="1" data-no-custom-select>${[...exerciseSeed,...(isDemoUser()?[]:readCustomExercises()),...Object.entries(isDemoUser()?{}:cloudState.exerciseNames).map(([id,name])=>({id,name}))].map(x=>`<option value="${esc(x.id)}">${esc(x.name)}</option>`).join('')}</select></label><label class="wide">Rotina / sessões<textarea name="sessions" required maxlength="1400" placeholder="Descreva aquecimento, exercícios, séries e recuperação."></textarea></label><div class="wide"><button class="sf-module-action">Salvar plano</button></div></form>`):''}${panel(isDemoUser()?'Planos de exemplo':'Planos cadastrados',all.length?all.slice().reverse().map(p=>`<article class="sf-plan-session"><div class="sf-module-row"><div><strong>${esc(p.title)}</strong><small>${esc(p.position)} · ${esc(p.goal)} · ${p.frequency} sessões/semana</small><small>Exercícios: ${(p.drills||[]).map(id=>[...exerciseSeed,...(isDemoUser()?[]:readCustomExercises()),...Object.entries(isDemoUser()?{}:cloudState.exerciseNames).map(([id,name])=>({id,name}))].find(x=>x.id===id)?.name||'').filter(Boolean).map(esc).join(', ')||'Não vinculados'}</small></div>${canWrite()?`${editBtn('plan',p.id)}<button class="sf-module-danger" data-sf-action="delete-plan" data-id="${esc(p.id)}">Excluir</button>`:''}</div><p>${esc(p.sessions)}</p></article>`).join(''):'<div class="sf-module-empty">Nenhum plano criado ainda.</div>')}`)}
 function renderExercises(){
  const ownerUid=currentOwnerUid();
  const isAdmin=window.SF_AUTH_USER?.role==="admin";
  const demoMode=!window.SF_AUTH_USER||window.SF_AUTH_USER.demo;
  const isOnline=!demoMode&&!!window.SF_CLOUD_READY&&!!window.SF_DATA;
  const categories=["Fundamentos","Drible","Passe","Finalização","Arremesso","Defesa","Preparação física","Tática"];
  page('exercises',`${panel('Biblioteca de exercícios',`<div class="sf-module-tools"><input id="sfExerciseSearch" type="search" placeholder="Buscar por nome, categoria ou instrução"><select id="sfExerciseCategory"><option value="">Todas as categorias</option>${categories.map(x=>`<option>${esc(x)}</option>`).join('')}</select></div><div id="sfExerciseList"><div class="sf-module-empty">Carregando biblioteca…</div></div>`)}${isAdmin?panel('Publicar material do Santa Força',`<form data-sf-form="exercise" class="sf-module-form-grid">${field('Nome do exercício','', 'text','','name="name" required maxlength="100"')}<label>Modalidade<select name="modality"><option>Basquete</option><option>Futsal</option><option>Vôlei</option><option>Preparação física</option><option>Multiesportivo</option></select></label><label>Categoria<select name="category">${categories.map(x=>`<option>${esc(x)}</option>`).join('')}</select></label>${field('Duração estimada','', 'text','10 min','name="duration" maxlength="40"')}<label>Posições ou grupos indicados<select name="positions"><option>Todas</option><option>Armador</option><option>Ala-armador</option><option>Ala</option><option>Ala-pivô</option><option>Pivô</option></select></label><label class="wide">Descrição e orientação<textarea name="description" required maxlength="1200" placeholder="Explique a organização e os pontos de atenção."></textarea></label><label class="wide">Vídeo demonstrativo (MP4, WEBM ou MOV · até 50 MB)<input type="file" name="videoFile" accept="video/mp4,video/webm,video/quicktime" capture="environment"></label><label class="wide">Ou link externo de vídeo (opcional)<input name="videoUrl" type="url" maxlength="500" placeholder="https://..."></label><div class="wide"><button class="sf-module-action" type="submit">Publicar na biblioteca</button></div></form>`):''}<div class="sf-module-note">${isDemoUser()?'Exercícios de exemplo da demonstração, somente leitura: não são orientação oficial cadastrada pela equipe.':isOnline?'Os atletas autenticados podem consultar os exercícios publicados. O envio e a edição são exclusivos do administrador.':'A biblioteca compartilhada aparece após conectar e sincronizar com o Supabase. Os exemplos abaixo são apenas demonstrativos.'}</div>`);
  const search=$('sfExerciseSearch'),cat=$('sfExerciseCategory'),box=$('sfExerciseList');
  let items=[],exercisesTruncated=false;
  const draw=()=>{
    if(!box||!box.isConnected)return;
    const term=(search?.value||'').toLowerCase(),category=cat?.value||'';
    const filtered=items.filter(x=>(!category||x.category===category)&&[x.name,x.modality,x.category,x.description,x.positions].join(' ').toLowerCase().includes(term));
    box.innerHTML=(exercisesTruncated?'<div class="sf-module-note">Mostrando os exercícios mais recentes; há registros mais antigos na nuvem além do limite de leitura desta tela.</div>':'')+(filtered.length?filtered.map(x=>`<article class="sf-module-row"><div class="sf-exercise-copy"><strong>${esc(x.name)}</strong><small>${esc(x.modality||'Modalidade não informada')} · ${esc(x.category)} · ${esc(x.duration||'Duração não informada')} · ${esc(x.positions||'Todas')}</small><p>${esc(x.description||'')}</p>${x.videoUrl?`<video controls playsinline preload="metadata" class="sf-exercise-video" src="${esc(x.videoUrl)}"></video>`:''}${safeHttpsUrl(x.externalUrl)?`<a class="sf-doc-link" href="${esc(safeHttpsUrl(x.externalUrl))}" target="_blank" rel="noopener">Abrir vídeo externo ↗</a>`:''}${x.demo?'<small>Exemplo demonstrativo — não é orientação oficial cadastrada pela equipe.</small>':''}</div>${isAdmin&&!x.demo?`${editBtn('exercise',x.id)}<button class="sf-module-danger" data-sf-action="delete-exercise" data-id="${esc(x.id)}" data-cloud="${x.cloud?'true':'false'}" data-video-path="${esc(x.videoPath||'')}">Excluir</button>`:''}</article>`).join(''):'<div class="sf-module-empty">Nenhum exercício publicado corresponde à busca.</div>');
  };
  search?.addEventListener('input',draw);cat?.addEventListener('change',draw);
  if(isOnline){
    listAll('exercise_library',{order:{column:'created_at',ascending:false}}).then(async paged=>{
      if(ownerUid&&!isCurrentOwner(ownerUid))return; // trocou de conta: lote anterior descarta
      exercisesTruncated=paged.truncated;
      items=await Promise.all((paged.rows||[]).filter(x=>x.is_published||isAdmin).map(async x=>({id:x.id,name:x.name,modality:x.modality||'',category:x.category,duration:x.duration,positions:x.positions,description:x.description,externalUrl:/^https:\/\//i.test(x.video_url||'')?x.video_url:'',videoPath:x.video_path||'',videoUrl:x.video_path?await window.SF_DATA.createSignedUrl(x.video_path,SIGNED_TTL_SECONDS).catch(()=>null):'',cloud:true})));
      if(ownerUid&&!isCurrentOwner(ownerUid))return;
      window.__sfExerciseItems=items;draw();
      // Vídeo assinado também vence em 1h: reabre a lista (re-assina)
      // antes disso se a tela continuar aberta.
      clearTimeout(window.__sfExerciseSignedTimer);
      if(items.some(x=>x.videoPath)){window.__sfExerciseSignedTimer=setTimeout(()=>{if(document.getElementById('page-exercises')?.classList.contains('active'))renderExercises()},(SIGNED_TTL_SECONDS-300)*1000);window.__sfExerciseSignedTimer?.unref?.()}
    }).catch(err=>{if(box&&box.isConnected&&(!ownerUid||isCurrentOwner(ownerUid)))box.innerHTML=`<div class="sf-module-empty">Não foi possível carregar a biblioteca compartilhada: ${esc(err.message||err)}</div>`});
  }else if(demoMode){
    items=exerciseSeed.map(x=>({...x,demo:true})); // demo: só exemplos, sem exercício local real do aparelho
    draw();
  }else if(box){
    box.innerHTML='<div class="sf-module-empty">Aguardando a conexão com a sua conta. Reabra esta área depois da sincronização.</div>';
  }
}
 function renderLineup(){
  const ownerUid=currentOwnerUid();
  const list=athletes(),allGames=games(),isAdmin=window.SF_AUTH_USER?.role==='admin'&&!isDemoUser(),isOnline=!isDemoUser()&&!!window.SF_CLOUD_READY&&!!window.SF_DATA;
  const eventOptions=allGames.map(g=>`<option value="${esc(g.id)}">${esc(fmtDataBR(g.date)||'Data não informada')} · ${esc(g.opponent||'Partida')}</option>`).join('');
  const formMarkup=isAdmin?panel('Montar escalação para um evento',`<form data-sf-form="lineup" class="sf-module-form-grid"><label class="wide">Evento do calendário<select name="gameId" required><option value="">Selecione a partida ou competição</option>${eventOptions}</select></label>${field('Nome da escalação','', 'text','','name="title" required maxlength="100" placeholder="Ex.: Equipe titular"')}<div class="sf-module-form-grid wide"><label>Armador<select name="p1" required>${optionsAthletes()}</select></label><label>Ala-armador<select name="p2" required>${optionsAthletes()}</select></label><label>Ala<select name="p3" required>${optionsAthletes()}</select></label><label>Ala-pivô<select name="p4" required>${optionsAthletes()}</select></label><label>Pivô<select name="p5" required>${optionsAthletes()}</select></label></div><label class="wide">Reservas<select name="bench" multiple size="4" data-sf-keep-native="1" data-no-custom-select>${list.map(a=>`<option value="${esc(a.id)}">${esc(a.name)}</option>`).join('')}</select></label><p class="sf-module-instructions">Escolha primeiro o evento. Os cinco titulares devem ser atletas diferentes. Para selecionar várias reservas, toque em cada nome.</p><div class="wide"><button class="sf-module-action" ${!list.length||!allGames.length||(!isOnline&&window.SF_AUTH_USER&&!window.SF_AUTH_USER.demo)?'disabled':''}>Salvar escalação vinculada</button></div></form>`):'';
  page('lineup',`${!allGames.length?'<div class="sf-module-note">Ainda não há amistoso ou competição no calendário para vincular a escalação.</div>':''}${formMarkup}${panel('Escalações por evento',`<div id="sfLineupList" class="sf-module-list"><div class="sf-module-empty">Carregando escalações…</div></div>`)}<div class="sf-module-note">Cada escalação fica associada ao evento selecionado. A área não cria uma partida separada.</div>`);
  const target=$('sfLineupList');
  const renderList=(rows,truncated=false)=>{window.__sfLineupRows=rows;
    if(!target)return;
    target.innerHTML=(truncated?'<div class="sf-module-note" role="status">Mostrando as escalações mais recentes; há registros mais antigos na nuvem além do limite de leitura desta tela.</div>':'')+(rows.length?rows.slice().reverse().map(x=>{
      const starters=x.starters||x.players||[],bench=x.bench||[],g=allGames.find(y=>y.id===(x.game_id||x.gameId));
      const archivedList=getCore().archivedAthletes||[];
      const nameOf=id=>{const a=list.find(y=>y.id===id);if(a)return a.name;const ar=archivedList.find(y=>y.id===id);return ar?`${ar.name||'Atleta'} (arquivado)`:'Atleta não encontrado'};
      const starterNames=starters.map(id=>esc(nameOf(id))).join(' · ');
      const benchNames=bench.map(id=>esc(nameOf(id))).join(' · ');
      const foraDoElenco=[...starters,...bench].filter(id=>!list.some(a=>a.id===id));
      const avisoFora=foraDoElenco.length?`<small role="status">Atenção: ${foraDoElenco.length} atleta(s) desta escalação está(ão) arquivado(s) ou fora do elenco atual. Edite a escalação e troque por atletas ativos antes do evento.</small>`:'';
      return `<article class="sf-module-row"><div><strong>${esc(x.title)}</strong><small>Evento: ${esc(g?.opponent||'Evento do calendário')} · ${esc(fmtDataBR(g?.date))}</small><small>Titulares: ${starterNames||`${starters.length} atletas`}</small><small>Reservas: ${benchNames||`${bench.length} atletas`}</small>${avisoFora}</div>${isAdmin&&x.cloud?`${editBtn('lineup',x.id)}<button class="sf-module-danger" data-sf-action="delete-lineup" data-id="${esc(x.id)}" data-cloud="true">Excluir</button>`:''}</article>`;
    }).join(''):'<div class="sf-module-empty">Nenhuma escalação vinculada a evento.</div>');
  };
  if(isDemoUser()){
    renderList([{id:'demo-escalacao-1',title:'Escalação de exemplo',starters:['demo-atleta-1','demo-atleta-2','demo-atleta-3','demo-atleta-4','demo-atleta-5'],bench:['demo-atleta-6'],gameId:'demo-jogo-1'}]);
  }else if(isOnline){
    listAll('team_lineups',{order:{column:'created_at',ascending:false}}).then(paged=>{if(ownerUid&&!isCurrentOwner(ownerUid))return;renderList((paged.rows||[]).map(x=>({...x,cloud:true})),paged.truncated)}).catch(err=>{if(target&&(!ownerUid||isCurrentOwner(ownerUid)))target.innerHTML=`<div class="sf-module-empty">Não foi possível carregar as escalações: ${esc(err.message||err)}</div>`});
  }else if(!window.SF_AUTH_USER){
    renderList(read('sf-lineups',[]));
  }else if(target)target.innerHTML='<div class="sf-module-empty">Aguardando a conexão com a sua conta.</div>';
}
 
function renderCompetitions(){const all=moduleData('competitions'),allGames=games();page('competitions',`${canWrite()?panel('Cadastrar competição',`<form data-sf-form="competition" class="sf-module-form-grid">${field('Nome do campeonato','', 'text','','name="title" required maxlength="120" placeholder="Ex.: Copa Santa Força"')}${field('Temporada','', 'text',String(new Date().getFullYear()),'name="season" maxlength="4" inputmode="numeric"')}<label>Formato<select name="format"><option>Fase de grupos</option><option>Pontos corridos</option><option>Mata-mata</option><option>Amistosos</option></select></label><label>Estado<select name="status"><option>Em andamento</option><option>Programada</option><option>Encerrada</option></select></label><label class="wide">Equipes participantes<textarea name="teams" maxlength="2000" placeholder="Separe os nomes por vírgula"></textarea></label><div class="wide"><button class="sf-module-action">Salvar competição</button></div></form>`):''}${canWrite()?competitionLinkPanel(all,allGames):''}${panel('Competições e classificação',all.length?all.slice().reverse().map(c=>{const matches=allGames.filter(g=>g.competitionId===c.id&&g.status!=='Ao vivo'&&g.us!==null&&g.them!==null),stats={gp:0,w:0,d:0,l:0,pf:0,pa:0};matches.forEach(g=>{stats.gp++;stats.pf+=Number(g.us)||0;stats.pa+=Number(g.them)||0;const us=Number(g.us)||0,them=Number(g.them)||0;if(us>them)stats.w++;else if(us===them)stats.d++;else stats.l++});const opponents=[...new Set(matches.map(g=>g.opponent))];return `<article class="sf-module-panel"><div class="sf-module-row"><div><strong>${esc(c.title)} · ${esc(c.season||'')}</strong><small>${esc(c.format)} · ${esc(c.status)} · ${matches.length} partidas registradas</small>${(c.teams||[]).length?`<small>Equipes participantes: ${(c.teams||[]).map(esc).join(' · ')}</small>`:''}</div>${canWrite()?`${editBtn('competition',c.id)}<button class="sf-module-danger" data-sf-action="delete-competition" data-id="${esc(c.id)}">Excluir</button>`:''}</div><div class="sf-module-table-wrap"><table class="sf-module-table"><thead><tr><th>EQUIPE</th><th>J</th><th>V</th><th>E</th><th>D</th><th>PP</th><th>PC</th></tr></thead><tbody><tr><td data-label="EQUIPE">Santa Força</td><td data-label="J">${stats.gp}</td><td data-label="V">${stats.w}</td><td data-label="E">${stats.d}</td><td data-label="D">${stats.l}</td><td data-label="PP">${stats.pf}</td><td data-label="PC">${stats.pa}</td></tr>${opponents.map(name=>`<tr><td data-label="EQUIPE">${esc(name)}</td><td data-label="J">${matches.filter(g=>g.opponent===name).length}</td><td data-label="V">—</td><td data-label="E">—</td><td data-label="D">—</td><td data-label="PP">—</td><td data-label="PC">—</td></tr>`).join('')}</tbody></table></div><small class="muted">A classificação completa de adversários depende dos resultados de cada jogo do campeonato.</small></article>`}).join(''):'<div class="sf-module-empty">Nenhuma competição cadastrada ainda.</div>')}`)}
 function renderLiveScore(){
  const m=currentLiveMatch(),gs=games(),write=canWrite();
  const options=gs.map(g=>`<option value="${esc(g.id)}">${esc(fmtDataBR(g.date)||'Data não informada')} · ${esc(g.opponent||'Partida')}${g.status==='Ao vivo'?' · AO VIVO':''}</option>`).join('');
  const startPanel=panel('Iniciar placar de um evento',`<form data-sf-form="live-start" class="sf-module-form-grid"><label class="wide">Evento do calendário<select name="gameId" required><option value="">Selecione um amistoso ou competição</option>${options}</select></label><label class="wide">Período<select name="period"><option>1º quarto</option><option>2º quarto</option><option>3º quarto</option><option>4º quarto</option><option>Prorrogação</option></select></label><div class="wide"><button class="sf-module-action" ${gs.length?'':'disabled'}>Iniciar placar</button></div></form>${isCloudUser()?'<div class="sf-module-note">Cada ponto é gravado na nuvem (game_score_events) e chega em tempo real aos outros aparelhos.</div>':''}`);
  const scoreButtons=side=>write?`<div class="sf-score-actions"><button data-sf-action="score-${side}" data-points="1">+1</button><button data-sf-action="score-${side}" data-points="2">+2</button><button data-sf-action="score-${side}" data-points="3">+3</button><button data-sf-action="score-${side}" data-points="-1">−1</button></div>`:'';
  const periodControl=write&&isCloudUser()?`<label>Período atual<select id="sfLivePeriod">${['1º quarto','2º quarto','3º quarto','4º quarto','Prorrogação'].map(p=>`<option ${p===(m.period||'1º quarto')?'selected':''}>${p}</option>`).join('')}</select></label>`:'';
  const livePanel=m?panel('Partida em andamento',`<div class="sf-module-note">Evento vinculado: <strong>${esc(m.opponent)}</strong> · ${esc(fmtDataBR(m.date))}${m.pending?' · há ponto(s) aguardando sincronização (sem internet)':''}</div><div class="sf-scoreboard"><div class="sf-score-side"><small>SANTA FORÇA</small><strong id="sfHomeScore">${m.home}</strong>${scoreButtons('home')}</div><div class="sf-score-side"><small>${esc((m.opponent||'ADVERSÁRIO').toUpperCase())}</small><strong id="sfAwayScore">${m.away}</strong>${scoreButtons('away')}</div></div><p class="muted">${esc(m.period||'1º quarto')} · ${isCloudUser()?'Placar compartilhado em tempo real; ao finalizar, o resultado fica gravado no evento do calendário.':isDemoUser()?'Placar de exemplo da demonstração: nada é salvo.':'Sem conta conectada: o resultado fica só neste aparelho ao finalizar.'}</p>${periodControl}${write?`<div class="sf-module-tools"><button class="sf-module-action" data-sf-action="finish-live">Finalizar e atualizar calendário</button><button class="sf-module-danger" data-sf-action="cancel-live">Cancelar placar</button></div>`:'<div class="sf-module-note">Você acompanha o placar em tempo real; quem atualiza os pontos é o administrador.</div>'}`):'';
  const compName=id=>moduleData('competitions').find(c=>c.id===id)?.title||'';
  page('live-score',`${(()=>{const others=gs.filter(g=>g.status==='Ao vivo'&&(!m||g.id!==m.gameId));return others.length?`<div class="sf-module-note" role="status">Também ao vivo: ${others.map(g=>esc(g.opponent||'Partida')).join(' · ')} — finalize ou cancele o placar atual para acompanhar o outro nesta tela; o resultado dele continua no histórico abaixo.</div>`:''})()}${m?livePanel:(write?startPanel:panel('Placar ao vivo','<div class="sf-module-empty">Nenhuma partida ao vivo no momento. Quando o administrador iniciar o placar, ele aparece aqui em tempo real.</div>'))}${panel('Histórico de partidas',gs.length?gs.slice().sort((a,b)=>(b.date||'').localeCompare(a.date||'')).map(g=>`<div class="sf-module-row"><div><strong>${esc(g.opponent||'Partida')}</strong><small>${esc(fmtDataBR(g.date))} · ${esc(g.place||'Local não informado')}${g.competitionId&&compName(g.competitionId)?` · ${esc(compName(g.competitionId))}`:''}${g.status==='Ao vivo'?' · AO VIVO':''}</small><small>Placar: ${g.us==null||g.them==null?'A definir':`${g.us} × ${g.them}`}</small></div></div>`).join(''):'<div class="sf-module-empty">Nenhum evento no calendário.</div>')}`);
  $('sfLivePeriod')?.addEventListener('change',async e=>{
   const match=currentLiveMatch();if(!match)return;
   const ownerUid=String(match.ownerUid||currentOwnerUid());
   const period=e.target.value;
   try{
    requireCloudAdmin('alterar o período');
    await window.SF_DATA.update('games',match.gameId,{current_period:period});
    setLiveMatch({...match,period},ownerUid);
    if(isCurrentOwner(ownerUid)){notify(`Período atualizado: ${period}.`);renderLiveScore()}
   }catch(err){if(isCurrentOwner(ownerUid)){notify(err.message||'Não foi possível atualizar o período.');renderLiveScore()}}
  });
 }
 function compressImage(file){return new Promise((resolve,reject)=>{const r=new FileReader();r.onerror=reject;r.onload=()=>{const im=new Image();im.onerror=reject;im.onload=()=>{const scale=Math.min(1,1000/Math.max(im.width,im.height));const c=document.createElement('canvas');c.width=Math.round(im.width*scale);c.height=Math.round(im.height*scale);c.getContext('2d').drawImage(im,0,0,c.width,c.height);resolve(c.toDataURL('image/jpeg',.72))};im.src=r.result};r.readAsDataURL(file)})}
 function compressImageBlob(file){return new Promise((resolve,reject)=>{const r=new FileReader();r.onerror=reject;r.onload=()=>{const im=new Image();im.onerror=reject;im.onload=()=>{const scale=Math.min(1,1600/Math.max(im.width,im.height));const c=document.createElement('canvas');c.width=Math.round(im.width*scale);c.height=Math.round(im.height*scale);c.getContext('2d').drawImage(im,0,0,c.width,c.height);c.toBlob(b=>b?resolve(b):reject(new Error('Não foi possível comprimir a imagem.')),'image/jpeg',.8)};im.src=r.result};r.readAsDataURL(file)})}
 // Foto/documento: upload e id estáveis por arquivo aguardando o
 // registro confirmar (mesmo padrão do vídeo de exercício). Antes,
 // cada retentativa subia o arquivo de novo com UUID novo (duplicava)
 // e a falha do registro apagava o arquivo — inclusive quando o
 // registro tinha gravado e só a resposta se perdeu, quebrando a foto.
 const pendingUploadKey=f=>`${f.name}|${f.size}|${f.lastModified||''}|${f.type}`;
 async function discardPendingFileUpload(kind){
  const prev=pendingFileUploads[kind];if(!prev)return;
  delete pendingFileUploads[kind];
  const ownerUid=String(prev.ownerUid||'');
  // Conta trocou: NÃO apaga sob a sessão nova; a limpeza entra na fila
  // do dono original e só roda quando ele voltar.
  if(ownerUid&&!isCurrentOwner(ownerUid)){
   try{queuePending({op:'removeFile',path:prev.path,label:'arquivo de envio não confirmado',ownerUid})}catch{/* fila cheia: órfão avisado no fluxo principal */}
   return;
  }
  try{await window.SF_DATA.removePrivate(prev.path)}
  catch{queuePending({op:'removeFile',path:prev.path,label:'arquivo de envio não confirmado',ownerUid:ownerUid||currentOwnerUid()})}
 }
 async function obtainFileUpload(kind,f,makeFile,folder,stableKey){
  const key=stableKey||pendingUploadKey(f);
  let prev=pendingFileUploads[kind];
  const ownerUid=String(window.SF_AUTH_USER?.id||'');
  if(prev&&prev.ownerUid!==ownerUid){delete pendingFileUploads[kind];prev=null} // envio de outra conta não é reaproveitado nem apagado aqui
  if(prev&&prev.key===key)return prev; // retentativa: mesmo arquivo, sem subir de novo
  if(prev)await discardPendingFileUpload(kind); // outro arquivo: limpa o órfão anterior
  const up=await window.SF_DATA.uploadPrivate(await makeFile(),folder);
  const entry={id:newUuid(),key,ownerUid,path:up.path,fileName:up.fileName,mimeType:up.mimeType,fileSize:up.fileSize};
  // Troca de conta durante o upload: não sobrescreve o envio pendente
  // da conta nova no mesmo slot; o entry volta só para quem chamou.
  const slot=pendingFileUploads[kind];
  if(isCurrentOwner(ownerUid)||!slot||String(slot.ownerUid||'')===ownerUid)pendingFileUploads[kind]=entry;
  return entry;
 }
 function renderGallery(){const all=moduleData('gallery');page('gallery',`${canWrite()?panel('Adicionar foto',`<label>Selecionar imagem<input id="sfGalleryFile" type="file" accept="image/*"></label><div class="sf-module-note">Foto comprimida e enviada ao armazenamento privado da nuvem, visível só para a equipe autenticada.</div>`):''}${canWrite()?panel('Adicionar vídeo',`<form data-sf-form="gallery-video" class="sf-module-form-grid">${field('Título do vídeo','', 'text','','name="title" required maxlength="70" placeholder="Ex.: Melhores momentos do jogo"')}<label class="wide">Link público do vídeo<input name="url" type="url" maxlength="500" placeholder="https://youtu.be/..." required></label><div class="wide"><button class="sf-module-action">Adicionar vídeo</button></div></form><div class="sf-module-note">Use um link HTTPS de YouTube, Vimeo ou arquivo MP4 hospedado. O vídeo permanece no serviço de origem; o link fica salvo na nuvem.</div>`):''}${panel('Galeria da equipe',all.length?`<div class="sf-gallery-grid">${all.slice().reverse().map(x=>x.kind==='video'?`<div class="sf-gallery-item sf-gallery-video"><a href="${esc(x.url)}" target="_blank" rel="noopener noreferrer"><span>▶</span><small>${esc(x.name)}</small></a>${canWrite()?`<button type="button" title="Excluir vídeo" aria-label="Excluir vídeo" data-sf-action="delete-gallery" data-id="${esc(x.id)}">×</button>${canWrite()?editBtn('gallery',x.id):''}`:''}</div>`:`<div class="sf-gallery-item">${x.signedUrl||x.data?`<img src="${esc(x.signedUrl||x.data)}" alt="${esc(x.name)}" loading="lazy">`:`<div class="sf-gallery-video" style="height:100%"><a><small>${esc(x.name)}<br>Sem conexão para abrir a foto da nuvem.</small></a></div>`}${canWrite()?`<button type="button" title="Excluir foto" aria-label="Excluir foto" data-sf-action="delete-gallery" data-id="${esc(x.id)}">×</button>${canWrite()?editBtn('gallery',x.id):''}`:''}</div>`).join('')}</div>`:'<div class="sf-module-empty">Nenhuma foto ou vídeo adicionado.</div>')}`);$('sfGalleryFile')?.addEventListener('change',async e=>{const f=e.target.files?.[0];e.target.value='';if(!f)return;if(!f.type.startsWith('image/')){notify('Selecione uma imagem.');return}if(f.size>10*1024*1024){notify('A imagem original deve ter até 10 MB.');return}if(moduleFileUploading){notify('Aguarde o envio anterior terminar; esta foto não foi enviada.');return}moduleFileUploading=true;e.target.disabled=true;try{
   if(isCloudUser()){
    requireCloudAdmin('enviar fotos');
    const ownerUid=currentOwnerUid();
    if(!navigator.onLine)throw new Error('Sem internet: a foto NÃO foi enviada. Tente de novo com conexão.');
    notify('Enviando foto para a nuvem…');
    const up=await obtainFileUpload('gallery',f,async()=>{
     const blob=await compressImageBlob(f);
     return new File([blob],f.name.replace(/\.[^.]+$/,'')+'.jpg',{type:'image/jpeg'});
    },'gallery');
    try{
     const row={id:up.id,kind:'image',storage_path:up.path,external_url:null,file_name:up.fileName,mime_type:up.mimeType,file_size:up.fileSize,caption:f.name,uploaded_by:ownerUid};
     await window.SF_DATA.upsert('team_media',row,'id');
     if(String(pendingFileUploads.gallery?.ownerUid||'')===ownerUid)delete pendingFileUploads.gallery;
     rememberApplied('team_media',row.id,scopeForUid(ownerUid));
     if(!isCurrentOwner(ownerUid))return; // trocou no meio: cache/tela da conta nova intactos
     const item={...MAP_FROM_CLOUD.gallery(row),signedUrl:await window.SF_DATA.createSignedUrl(up.path,SIGNED_TTL_SECONDS).catch(()=>''),cloud:true};
     if(item.signedUrl)rememberSigned(item.id,up.path,item.signedUrl);
     setModuleData('gallery',[...moduleData('gallery').filter(x=>x.id!==item.id),item],scopeForUid(ownerUid));
     notify('Foto enviada para a galeria da nuvem.');renderGallery();
    }catch(err){throw new Error(`A foto já subiu para a nuvem, mas o registro não foi confirmado (${err.message||err}). Selecione a MESMA foto de novo para concluir sem duplicar o envio; selecionar outra foto apaga este envio não confirmado.`)}
   }else{
    const data=await compressImage(f),next=read('sf-gallery',[]);next.push({id:uid(),name:f.name,data,kind:'image',createdAt:new Date().toISOString()});if(next.length>40)next.shift();if(write('sf-gallery',next)){notify('Foto adicionada à galeria neste aparelho (sem conta).');renderGallery()}
   }
  }catch(err){notify(err.message||'Não foi possível enviar a imagem. Nada foi dado como salvo.')}finally{moduleFileUploading=false;e.target.disabled=false}})}
 function renderDocuments(){const all=moduleData('documents');page('documents',`${canWrite()?panel('Adicionar documento',`<label>Selecionar arquivo<input id="sfDocumentFile" type="file" accept=".pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.txt,.csv"></label><div class="sf-module-note">Limite por arquivo: 10 MB. Documento enviado ao armazenamento privado da nuvem, visível só para a equipe autenticada.</div>`):''}${panel(isDemoUser()?'Arquivos de exemplo':'Arquivos salvos',all.length?all.slice().reverse().map(x=>`<div class="sf-module-row"><div><strong>${esc(x.name)}</strong><small>${((x.size||0)/1024).toFixed(1)} KB · ${esc(fmtDataBR(x.date))}${x.description?' · '+esc(x.description):''}</small>${x.signedUrl||x.data?`<a class="sf-doc-link" href="${esc(x.signedUrl||x.data)}" download="${esc(x.name)}" target="_blank" rel="noopener">Baixar documento ↗</a>`:isDemoUser()?'<small>Documento de exemplo: sem arquivo para baixar na demonstração.</small>':'<small>Sem conexão para baixar o documento da nuvem.</small>'}</div>${canWrite()?`${editBtn('document',x.id)}<button class="sf-module-danger" data-sf-action="delete-document" data-id="${esc(x.id)}">Excluir</button>`:''}</div>`).join(''):isDemoUser()?'<div class="sf-module-empty">Nenhum documento de exemplo nesta demonstração.</div>':'<div class="sf-module-empty">Nenhum documento salvo.</div>')}`);$('sfDocumentFile')?.addEventListener('change',async e=>{const f=e.target.files?.[0];e.target.value='';if(!f)return;if(f.size>10*1024*1024){notify('Arquivo acima do limite de 10 MB.');return}if(moduleFileUploading){notify('Aguarde o envio anterior terminar; este documento não foi enviado.');return}if(isDemoUser()){notify(DEMO_READONLY);return}moduleFileUploading=true;e.target.disabled=true;try{
   if(isCloudUser()){
    requireCloudAdmin('enviar documentos');
    const ownerUid=currentOwnerUid();
    if(!navigator.onLine)throw new Error('Sem internet: o documento NÃO foi enviado. Tente de novo com conexão.');
    notify('Enviando documento para a nuvem…');
    const mimeByExt={pdf:'application/pdf',doc:'application/msword',docx:'application/vnd.openxmlformats-officedocument.wordprocessingml.document',xls:'application/vnd.ms-excel',xlsx:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',ppt:'application/vnd.ms-powerpoint',pptx:'application/vnd.openxmlformats-officedocument.presentationml.presentation',txt:'text/plain',csv:'text/csv'};
    const ext=(f.name.split('.').pop()||'').toLowerCase();
    const up=await obtainFileUpload('documents',f,async()=>f.type?f:new File([f],f.name,{type:mimeByExt[ext]||'application/octet-stream'}),'documents');
    try{
     const row={id:up.id,storage_path:up.path,file_name:up.fileName,mime_type:up.mimeType,file_size:up.fileSize,description:'',uploaded_by:ownerUid};
     await window.SF_DATA.upsert('team_documents',row,'id');
     if(String(pendingFileUploads.documents?.ownerUid||'')===ownerUid)delete pendingFileUploads.documents;
     rememberApplied('team_documents',row.id,scopeForUid(ownerUid));
     if(!isCurrentOwner(ownerUid))return;
     const item={...MAP_FROM_CLOUD.documents({...row,created_at:new Date().toISOString()}),signedUrl:await window.SF_DATA.createSignedUrl(up.path,SIGNED_TTL_SECONDS).catch(()=>''),cloud:true};
     if(item.signedUrl)rememberSigned(item.id,up.path,item.signedUrl);
     setModuleData('documents',[...moduleData('documents').filter(x=>x.id!==item.id),item],scopeForUid(ownerUid));
     notify('Documento enviado para a nuvem.');renderDocuments();
    }catch(err){throw new Error(`O documento já subiu para a nuvem, mas o registro não foi confirmado (${err.message||err}). Selecione o MESMO documento de novo para concluir sem duplicar o envio; selecionar outro documento apaga este envio não confirmado.`)}
   }else{
    if(f.size>450*1024){notify('Sem conta, neste aparelho o limite é 450 KB. Entre com a conta da equipe para enviar até 10 MB para a nuvem.');return}
    const data=await new Promise((resolve,reject)=>{const r=new FileReader();r.onload=()=>resolve(r.result);r.onerror=reject;r.readAsDataURL(f)});
    const next=read('sf-documents',[]);next.push({id:uid(),name:f.name,type:f.type||'application/octet-stream',size:f.size,date:dateNow(),data});
    if(write('sf-documents',next)){notify('Documento salvo neste aparelho (sem conta).');renderDocuments()}
   }
  }catch(err){notify(err.message||'Não foi possível enviar o documento. Nada foi dado como salvo.')}finally{moduleFileUploading=false;e.target.disabled=false}})}
 function renderAssistant(){
  page('assistant',`${panel('Assistente esportivo Santa Força',`<p class="sf-module-note">${isDemoUser()?'Na demonstração, o assistente consulta apenas os dados de exemplo exibidos nesta sessão, somente leitura. Não substitui o treinador.':'Este assistente consulta apenas materiais e informações cadastrados oficialmente no aplicativo. Não substitui o treinador e não inventa instruções ou regras ausentes da biblioteca.'}</p><form data-sf-form="assistant" class="sf-module-form-grid"><label class="wide">Sua dúvida<input name="question" type="text" maxlength="500" required placeholder="Ex.: Como executar o passe em movimento?"></label><div class="wide"><button class="sf-module-action">Consultar conteúdo do projeto</button></div></form><div id="sfAssistantAnswer" class="sf-module-answer" aria-live="polite">Faça uma pergunta sobre exercícios, treinamentos ou próximos eventos.</div>`)}${panel('O que posso consultar',`<ul class="sf-module-list">${isDemoUser()?'<li>Exercícios de exemplo da biblioteca.</li><li>Treinamentos de exemplo da agenda.</li><li>Jogos e competições de exemplo do calendário.</li>':'<li>Exercícios e demonstrações publicados pela equipe.</li><li>Treinamentos cadastrados na agenda.</li><li>Amistosos, competições e eventos do calendário.</li><li>Regulamentos e orientações quando estiverem publicados no conteúdo oficial.</li>'}</ul>`)}`);
}
async function answerAssistant(question){
  const box=$('sfAssistantAnswer');if(!box)return;
  const q=String(question||'').trim().toLowerCase();
  if(!q){box.textContent='Digite uma pergunta para consultar o conteúdo do projeto.';return}
  const demoAssistant=isDemoUser();
  box.textContent=demoAssistant?'Consultando os dados de exemplo da demonstração…':'Consultando os conteúdos oficiais…';
  const online=!demoAssistant&&!!window.SF_CLOUD_READY&&!!window.SF_DATA;
  const trainings=(getCore().trainings||[]).filter(x=>x.date&&x.date>=dateNow()).sort((a,b)=>a.date.localeCompare(b.date));
  const events=games().filter(x=>x.date&&x.date>=dateNow()).sort((a,b)=>a.date.localeCompare(b.date));
  let exercises=demoAssistant?exerciseSeed.map(x=>({...x,modality:'Basquete'})):[];
  if(online){
    try{exercises=(await listAll('exercise_library',{order:{column:'created_at',ascending:false}})).rows}catch(e){box.textContent='Não foi possível consultar a biblioteca compartilhada. Verifique a conexão e tente de novo.';return}
  }
  if(/regra|regulamento|pontua|falta|tempo de jogo|arbitrag/.test(q)){
    box.textContent=demoAssistant?'Na demonstração não há regulamento de exemplo para consultar. Na conta real, o assistente só responde com o conteúdo oficial publicado pela equipe.':'Não encontrei um regulamento ou orientação oficial de regras publicado na base compartilhada do Santa Força. Para evitar uma regra incorreta, confirme com o treinador e publique o regulamento oficial para consulta no aplicativo.';
    return;
  }
  if(/trein|agenda|hor[aá]rio|pr[oó]xim|atividade|evento|amistoso|compet/.test(q)){
    const lines=[...trainings.slice(0,5).map(t=>`Treinamento: ${t.name} — ${fmtDataBR(t.date)}${t.time?' às '+t.time:''}${t.place?' · '+t.place:''}`),...events.slice(0,5).map(g=>`Evento: ${g.opponent} — ${fmtDataBR(g.date)}${g.time?' às '+g.time:''}${g.place?' · '+g.place:''}`)];
    box.textContent=lines.length?`${demoAssistant?'Próximas atividades de exemplo da demonstração':'Próximas atividades cadastradas'}:\n${lines.join('\n')}`:(demoAssistant?'Não há treinamentos ou eventos de exemplo futuros nesta demonstração.':'Não há treinamentos ou eventos futuros cadastrados no calendário.');
    return;
  }
  const terms=q.split(/[^a-z0-9áéíóúãõç]+/).filter(x=>x.length>2);
  const matches=exercises.filter(x=>[x.name,x.category,x.modality,x.positions,x.description].join(' ').toLowerCase().includes(q)||terms.some(t=>[x.name,x.category,x.modality,x.positions,x.description].join(' ').toLowerCase().includes(t))).slice(0,3);
  if(matches.length){
    const parts=[];
    for(const x of matches){
      let media='';
      if(x.video_path){try{media=await window.SF_DATA.createSignedUrl(x.video_path,SIGNED_TTL_SECONDS)}catch{}}
      parts.push(`${x.name} (${x.modality||'Modalidade não informada'} · ${x.category})\n${x.description||'Sem descrição cadastrada.'}\nDuração: ${x.duration||'não informada'} · Indicação: ${x.positions||'Todas'}${media?'\nVídeo demonstrativo disponível na biblioteca.':''}${x.video_url?'\nLink externo cadastrado.':''}`);
    }
    box.textContent=parts.join('\n\n')+(demoAssistant?'\n\nExercício de exemplo da demonstração, somente leitura: não é orientação oficial cadastrada pela equipe.':'\n\nAs informações acima vêm dos registros publicados pelo Santa Força. Siga as orientações publicadas e as orientações presenciais da equipe.');
    return;
  }
  if(/atleta|jogador|perfil|posi[cç][aã]o/.test(q)){
    box.textContent=demoAssistant?`A demonstração mostra ${athletes().length} atleta(s) de exemplo, somente leitura. Nenhum dado real de atleta aparece aqui.`:`O cadastro principal reúne ${athletes().length} atleta(s) disponíveis nesta sessão. Para ver os dados individuais, acesse Atletas e abra o perfil correspondente.`;
    return;
  }
  box.textContent=demoAssistant?'Não encontrei exemplo correspondente à pergunta nesta demonstração. Pergunte sobre exercícios, treinamentos ou próximos eventos de exemplo.':online?'Não encontrei conteúdo oficial correspondente à pergunta. Consulte a biblioteca de exercícios ou peça à equipe que publique a orientação para que o assistente passe a reconhecê-la.':'A consulta de conteúdos oficiais depende da conexão com a sua conta. Entre na sua conta e tente novamente.';
}
 function renderReminders(){const all=moduleData('reminders').filter(x=>!x.createdAt||Date.parse(x.createdAt)+REMINDER_TTL_MS>serverNowMs()),trainingOptions=(getCore().trainings||[]).map(t=>`<option>${esc(t.name)}</option>`).join('');page('reminders',`${canWrite()?panel('Criar lembrete',`<form data-sf-form="reminder" class="sf-module-form-grid">${field('Título do aviso','', 'text','','name="title" required maxlength="90" placeholder="Ex.: Treino amanhã"')}<label>Tipo<select name="kind"><option>Treinamento</option><option>Partida</option><option>Convocação</option><option>Comunicado</option><option>Outro</option></select></label>${field('Data','', 'date',dateNow(),'name="date" required')}${field('Horário','', 'time','','name="time"')}<label>Atividade relacionada<select name="related"><option value="">Nenhuma</option>${trainingOptions}</select></label><label>Destino<select name="athleteId"><option value="">Toda a equipe</option>${athletes().map(a=>`<option value="${esc(a.id)}">Só ${esc(a.name)}</option>`).join('')}</select></label><label class="wide">Mensagem<textarea name="body" maxlength="300" placeholder="Informação que deve aparecer no lembrete"></textarea></label><div class="wide"><small>Lembrete dura 24 horas a partir do envio e depois some sozinho: agende para dentro das próximas 24 horas.</small></div><div class="wide"><button class="sf-module-action">Salvar lembrete</button></div></form>`):''}${panel(isDemoUser()?'Lembretes de exemplo':'Lembretes cadastrados',all.length?all.slice().sort((a,b)=>(a.date||'').localeCompare(b.date||'')).map(x=>`<div class="sf-module-row"><div><strong>${esc(x.title)}</strong><small>${esc(x.kind)} · ${esc(fmtDataBR(x.date))} ${esc(x.time||'')} · ${esc(x.body||x.related||'')}</small><small>${x.athleteId?'Para: '+esc(athletes().find(a=>a.id===x.athleteId)?.name||'atleta'):'Para toda a equipe'}${x.pending?' · aguardando sincronização':''}</small><small>${x.date<dateNow()?'Data passada':x.date===dateNow()?'Agendado para hoje':'Agendado'}${x.createdAt?` · some em ${new Date(Date.parse(x.createdAt)+REMINDER_TTL_MS).toLocaleString('pt-BR',{day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit',timeZone:SF_TZ})}`:''}</small></div>${canWrite()?`${editBtn('reminder',x.id)}<button class="sf-module-danger" data-sf-action="delete-reminder" data-id="${esc(x.id)}">Excluir</button>`:''}</div>`).join(''):isDemoUser()?'<div class="sf-module-empty">Nenhum lembrete de exemplo nesta demonstração.</div>':'<div class="sf-module-empty">Nenhum lembrete cadastrado.</div>')}<div class="sf-module-note">${isDemoUser()?'Lembrete de exemplo da demonstração: nada foi enviado nem salvo. Na conta real, o lembrete some sozinho 24 horas depois que o ADM manda.':'Lembretes salvos na nuvem: aparecem para a equipe (ou só para o atleta escolhido) e somem sozinhos 24 horas depois que o ADM manda. Notificação push em segundo plano ainda não existe — o aviso aparece dentro do app.'}</div>`)}
 function render(id){switch(id){case'sports-hub':renderHub();break;case'performance':renderPerformance();break;case'assessments':renderAssessments();break;case'training-plans':renderPlans();break;case'exercises':renderExercises();break;case'lineup':renderLineup();break;case'live-score':renderLiveScore();break;case'competitions':renderCompetitions();break;case'gallery':renderGallery();break;case'documents':renderDocuments();break;case'assistant':renderAssistant();break;case'reminders':renderReminders();break}}
 // ---- Gravações dos módulos -----------------------------------------
 async function addModuleRecord(name,row,label,renderFn){
  if(isDemoUser()){notify(DEMO_READONLY);return}
  const ownerUid=currentOwnerUid(); // fila/cache sempre deste dono
  const editingRecord=!!(editingDraft&&editingDraft.id===row.id);
  const where=await cloudUpsert(name,row,label,editingRecord);
  if(ownerUid&&!isCurrentOwner(ownerUid))return where; // trocou: nao pinta/cacheia na conta nova
  const item={...MAP_FROM_CLOUD[name](row),pending:where==='queued'};
  if(name==='reminders'&&!item.createdAt)item.createdAt=new Date(serverNowMs()).toISOString(); // sem isso sumia na hora
  setModuleData(name,[...moduleData(name).filter(x=>x.id!==item.id),item],ownerUid?scopeForUid(ownerUid):undefined);
  if(name==='reminders')publishReminders();
  notify(editingRecord?(where==='queued'?`${label} editado guardado neste aparelho SEM internet — pendente de sincronização. A edição sobe para a nuvem quando a conexão voltar.`:`${label} atualizado na nuvem.`):savedMessage(where,label));renderFn();
  return where;
 }
 async function deleteModuleRecord(name,id,label,renderFn,expectedOwnerUid){
  if(isDemoUser()){notify(DEMO_READONLY);return}
  const ownerUid=String(expectedOwnerUid||currentOwnerUid()); // exclusao/limpeza sempre deste dono
  if(expectedOwnerUid&&!isCurrentOwner(ownerUid)){notify('A conta mudou durante a confirmação. Nada foi excluído.');return}
  const item=moduleData(name).find(x=>x.id===id);
  if(isCloudUser()){
   requireCloudAdmin(`excluir ${label}`);
   const storagePath=(name==='gallery'||name==='documents')?item?.storagePath:'';
   // Registro PRIMEIRO, arquivo depois: apagar o arquivo antes deixava o
   // registro apontando para um arquivo inexistente se a exclusão do
   // registro falhasse ou ficasse pendente. Se o registro só entrar na
   // fila (sem internet), a limpeza do arquivo entra na fila DEPOIS dele
   // (removeFile), na mesma ordem; arquivo órfão é o pior caso, nunca
   // registro quebrado. A limpeza carrega ownerUid da origem: falha de
   // rede após troca de conta cai na fila do dono, nunca na conta nova.
   const where=await cloudRemove(name,id,label,item?.createdAt);
   let fileNote='';
   if(storagePath&&where==='queued'){
    queuePending({op:'removeFile',path:storagePath,label:`arquivo de ${label}`,ownerUid});
    fileNote='; o arquivo só é apagado depois do registro.';
   }else if(storagePath){
    if(isCurrentOwner(ownerUid)){
     try{await window.SF_DATA.removePrivate(storagePath)}
     catch(e){
      queuePending({op:'removeFile',path:storagePath,label:`arquivo de ${label}`,ownerUid});
      fileNote=`; o arquivo ainda não pôde ser removido e a limpeza ficou pendente de sincronização. (${e.message||e})`;
     }
    }else{
     // Trocou de conta: nao apaga arquivo sob a sessao nova.
     queuePending({op:'removeFile',path:storagePath,label:`arquivo de ${label}`,ownerUid});
     fileNote='; a limpeza do arquivo ficou pendente para a conta que excluiu.';
    }
   }
   if(!isCurrentOwner(ownerUid))return; // tela/cache da conta nova intactos
   delete cloudState.signed[id];
   setModuleData(name,moduleData(name).filter(x=>x.id!==id),scopeForUid(ownerUid));
   notify((where==='queued'?`${label} será excluído da nuvem quando a conexão voltar (pendente)`:`${label} excluído da nuvem`)+fileNote);
  }else{
   write(MODULES[name].key,read(MODULES[name].key,[]).filter(x=>x.id!==id));
   notify(`${label} excluído deste aparelho (sem conta).`);
  }
  if(name==='reminders')publishReminders();
  renderFn();
 }
 /* Placar transacional: RPCs sf_score_start/point/finish/cancel de
  * MIGRACAO-CHECKUP-COMPLETO.sql (transação + lock, só ADM, ponto
  * recusado fora de "Ao vivo", retry do ponto idempotente). Se a
  * função ainda não existir no banco, devolve null e o cliente faz as
  * etapas antigas avisando; erro de validação/papel NÃO cai p/ etapas. */
 let liveRpcMissing=false;
 async function tryLiveRpc(action,params){
  if(liveRpcMissing||!navigator.onLine||typeof window.SF_DATA?.rpc!=='function')return null;
  const fn={start:'sf_score_start',point:'sf_score_point',finish:'sf_score_finish',cancel:'sf_score_cancel'}[action];
  const args={p_game_id:params.p_game_id};
  if(action!=='cancel')args.p_period=params.p_period||'';
  if(action==='point'){args.p_event_id=params.p_event_id;args.p_side=params.p_side;args.p_points=params.p_points;args.p_athlete_id=null}
  try{const r=await window.SF_DATA.rpc(fn,args);return Array.isArray(r)?(r[0]||{}):r}
  catch(e){if(e?.code==='SF_RPC_MISSING'){liveRpcMissing=true;return null}throw e}
 }
 const liveRpcNote=()=>liveRpcMissing?' (sem a função transacional no banco: gravado em etapas separadas)':'';
 async function startLive(v){
  if(liveTransition){notify('Aguarde a operação do placar em andamento terminar.');return}
  liveTransition=true;
  try{await scoreChain.catch(()=>{});await startLiveInner(v)}finally{liveTransition=false}
 }
 async function startLiveInner(v){
  if(isDemoUser()){notify(DEMO_READONLY);return}
  const game=games().find(g=>g.id===v.gameId);
  if(!game){notify('Selecione um evento do calendário.');return}
  if(!isCloudUser()){
   if(liveMatchLocal()){notify('Já existe uma partida em andamento.');return}
   setLiveMatch({gameId:game.id,opponent:game.opponent,place:game.place||'',date:game.date,period:v.period,competitionId:game.competitionId||'',home:Number(game.us)||0,away:Number(game.them)||0,startedAt:new Date().toISOString()});
   notify('Placar iniciado neste aparelho (sem conta).');renderLiveScore();return;
  }
  requireCloudAdmin('iniciar o placar');
  const ownerUid=currentOwnerUid(); // fila/cache do placar sempre deste dono
  // Sincroniza o que der antes de decidir: ponto/espelho pendente deste
  // jogo precisa entrar na conta (ou ser descartado abaixo), nunca
  // somar depois por cima da nova base.
  await flushPending();
  if(!isCurrentOwner(ownerUid))return; // trocou: nao inicia sob a conta nova
  await mergeGamesExtra(scopeForUid(ownerUid));
  if(!isCurrentOwner(ownerUid))return;
  const extra=cloudState.gameExtra[game.id]||{};
  if(extra.status==='Ao vivo'){
   const score=await fetchLiveScore(game.id,ownerUid);
   setLiveMatch({gameId:game.id,opponent:game.opponent,place:game.place||'',date:game.date,period:extra.current_period||v.period,competitionId:extra.competition_id||'',home:score.home,away:score.away,baseHome:score.baseHome,baseAway:score.baseAway,pending:score.pending>0},ownerUid);
   if(isCurrentOwner(ownerUid)){notify('Placar ao vivo retomado da nuvem.');renderLiveScore()}return;
  }
  const wasFinished=extra.status==='Encerrada'||game.status==='Encerrada';
  const hadLiveBase=extra.live_base_home!=null||extra.live_base_away!=null||game.liveBaseHome!=null||game.liveBaseAway!=null;
  const pending=pendingLiveOps(game.id,ownerUid);
  if(pending.length&&!navigator.onLine)
   throw new Error('Há gravações pendentes deste jogo neste aparelho. Conecte na internet para conferir antes de iniciar o placar; nada foi alterado.');
  if(!navigator.onLine&&(wasFinished||hadLiveBase))
   throw new Error('Sem internet: reiniciar o placar de um jogo encerrado exige limpar antes os pontos antigos na nuvem, para não duplicar. Conecte e tente de novo; nada foi alterado.');
  // Pendente que não sincronizou (ex.: travado atrás de uma gravação
  // recusada) é de uma sessão anterior já encerrada/cancelada: descarta
  // para não somar por cima da nova base nem ressuscitar o jogo depois.
  const discarded=pending.length?discardPendingLiveOps(game.id,null,ownerUid):0;
  const baseHome=extra.home_score!=null?Number(extra.home_score):(game.us==null?null:Number(game.us));
  const baseAway=extra.away_score!=null?Number(extra.away_score):(game.them==null?null:Number(game.them));
  const changes={status:'Ao vivo',current_period:v.period,live_base_home:baseHome,live_base_away:baseAway,home_score:baseHome||0,away_score:baseAway||0};
  let queued=false;
  const rpcStart=await tryLiveRpc('start',{p_game_id:game.id,p_period:v.period,p_base_home:baseHome,p_base_away:baseAway});
  if(!rpcStart){
   if(navigator.onLine){
    // Sem RPC: limpa os pontos da sessão anterior ANTES da base
    // (base + eventos antigos dobrava os pontos ao reiniciar).
    await window.SF_DATA.removeWhere('game_score_events',{game_id:game.id});
   }
   try{await window.SF_DATA.update('games',game.id,changes)}
   catch(e){
    if(!isNetworkError(e))throw e;
    queuePending({op:'update',table:'games',id:game.id,changes,label:'início do placar ao vivo',ownerUid});queued=true;
   }
  }
  // Com RPC, vale o estado que o servidor devolveu (base/total/período
  // podem diferir do que esta tela tinha se outro aparelho mexeu).
  const rpcHome=rpcStart?.home_score==null?NaN:Number(rpcStart.home_score),rpcAway=rpcStart?.away_score==null?NaN:Number(rpcStart.away_score);
  const startHome=rpcStart&&Number.isFinite(rpcHome)?rpcHome:(baseHome||0);
  const startAway=rpcStart&&Number.isFinite(rpcAway)?rpcAway:(baseAway||0);
  const startBaseHome=rpcStart&&rpcStart.live_base_home!==undefined?rpcStart.live_base_home:baseHome;
  const startBaseAway=rpcStart&&rpcStart.live_base_away!==undefined?rpcStart.live_base_away:baseAway;
  const startPeriod=rpcStart?.current_period||v.period;
  if(isCurrentOwner(ownerUid))cloudState.gameExtra[game.id]={...extra,...changes,home_score:startHome,away_score:startAway,live_base_home:startBaseHome,live_base_away:startBaseAway,current_period:startPeriod,competition_id:extra.competition_id||null};
  setLiveMatch({gameId:game.id,opponent:game.opponent,place:game.place||'',date:game.date,period:startPeriod,competitionId:extra.competition_id||game.competitionId||'',home:startHome,away:startAway,baseHome:startBaseHome,baseAway:startBaseAway,pending:queued,startedAt:new Date().toISOString()},ownerUid);
  if(!isCurrentOwner(ownerUid))return;
  const discardedNote=discarded?` ${discarded} gravação(ões) pendente(s) da sessão anterior foi(ram) descartada(s) para não duplicar pontos.`:'';
  notify((queued?'Placar iniciado SEM internet: pendente de sincronização.'
   :wasFinished?`Placar reiniciado a partir do resultado anterior (${baseHome||0} × ${baseAway||0}), sem duplicar os pontos já registrados.`
   :'Placar ao vivo iniciado na nuvem — os pontos chegam em tempo real à equipe.')+discardedNote+(queued?'':liveRpcNote()));
  renderLiveScore();
 }
 function scoreLive(side,points){
  if(liveTransition){notify('Placar em transição (iniciando, finalizando ou cancelando): ponto NÃO registrado. Aguarde e toque de novo.');return Promise.resolve()}
  // UUID nasce no TOQUE (uma intenção = um identificador): se a
  // resposta se perder (timeout/rede), a retentativa/fila reusa este
  // mesmo id e o servidor reconhece o ponto já gravado em vez de
  // somar de novo. Toques em sequência são pontos legítimos: cada um
  // tem seu UUID e espera o anterior gravar (scoreChain), para o
  // segundo não ler o placar velho e sobrescrever o primeiro.
  const eventId=newUuid();
  const run=()=>scoreLiveInner(side,points,eventId);
  scoreChain=scoreChain.then(run,run);
  return scoreChain;
 }
 async function scoreLiveInner(side,points,eventId){
  if(isDemoUser()){notify(DEMO_READONLY);return}
  const m=currentLiveMatch();if(!m)return;
  const next=Math.max(0,Math.min(300,(Number(m[side])||0)+points));
  if(next===(Number(m[side])||0)){notify('Placar já está no limite para essa correção.');return}
  if(!isCloudUser()){
   setLiveMatch({...m,[side]:next});renderLiveScore();return;
  }
  requireCloudAdmin('atualizar o placar');
  const ownerUid=String(m.ownerUid||currentOwnerUid()); // ponto/espelho sempre deste dono
  // Reserva lugar na fila ANTES de enviar: se a resposta se perder,
  // o ponto precisa caber na fila com o mesmo UUID; sem lugar, ele
  // nem é enviado (nada fica ambíguo sem registro local).
  ensureQueueCapacity(2); // ponto + espelho do placar
  const row={id:eventId||newUuid(),game_id:m.gameId,side,points,period:m.period||'',recorded_by:ownerUid};
  const updated={...m,[side]:next,pending:true};
  // Ponto guardado na fila (offline ou resposta perdida): entra na
  // tela como pendente e o flush confere o UUID no servidor antes de
  // aplicar — já gravado vira "concluído" sem somar de novo.
  const queuePoint=message=>{
   queuePending({op:'upsert',table:'game_score_events',row,label:'ponto do placar ao vivo',ownerUid});
   try{queuePending({op:'update',table:'games',id:m.gameId,changes:{home_score:updated.home,away_score:updated.away,current_period:updated.period||'',status:'Ao vivo'},label:'placar no evento',ownerUid})}
   catch(e){if(isCurrentOwner(ownerUid))notify(`Ponto guardado na fila, mas o espelho do placar não coube: ${e.message}`)}
   setLiveMatch(updated,ownerUid);
   if(isCurrentOwner(ownerUid)){notify(message);renderLiveScore()}
  };
  // Ponto/início anterior ainda pendente: sincroniza antes de mandar
  // este, para o total da RPC já incluir o anterior. Se não der
  // (sem rede), este ponto entra na fila ATRÁS dele, na ordem dos
  // toques — nunca vai direto ao servidor pulando o pendente, senão
  // o total devolvido ignoraria o ponto da fila e a tela regrediria.
  if(pendingLiveOps(m.gameId,ownerUid).some(x=>x.kind==='event'||x.kind==='start')){
   if(isCurrentOwner(ownerUid))await flushPending(); // flush de outra conta nao serve aqui
   if(pendingLiveOps(m.gameId,ownerUid).some(x=>x.kind==='event'||x.kind==='start')){
    queuePoint('Ponto guardado neste aparelho atrás do ponto pendente anterior — pendente de sincronização, sem dobrar.');
    return;
   }
  }
  // Com RPC: ponto + espelho numa transação, recusado se o jogo não
  // estiver "Ao vivo". Sem RPC: etapas antigas (upsert + espelho).
  let rpcPoint=null;
  try{rpcPoint=await tryLiveRpc('point',{p_game_id:m.gameId,p_period:m.period||'',p_event_id:row.id,p_side:side,p_points:points})}
  catch(e){
   // Timeout/rede: não dá para saber se gravou. NÃO descarta nem
   // pede novo toque (toque novo = UUID novo = ponto dobrado se o
   // primeiro chegou): guarda ESTE ponto, com o mesmo UUID, na fila.
   if(!isNetworkError(e))throw e;
   queuePoint('Ponto sem confirmação do servidor (tempo esgotado ou falha de rede): guardado neste aparelho com o mesmo identificador, pendente de sincronização. Ao sincronizar ele entra uma vez só, sem dobrar — não precisa tocar de novo.');
   return;
  }
  if(rpcPoint){
   // Vale o total que a RPC devolveu (base + eventos no servidor,
   // incluindo ponto de outro aparelho e o retry duplicado), não a
   // soma local desta tela.
   const rpcHome=rpcPoint.home_score==null?NaN:Number(rpcPoint.home_score),rpcAway=rpcPoint.away_score==null?NaN:Number(rpcPoint.away_score);
   const confirmed={...m,
    home:Number.isFinite(rpcHome)?Math.max(0,Math.min(300,rpcHome)):(side==='home'?next:Number(m.home)||0),
    away:Number.isFinite(rpcAway)?Math.max(0,Math.min(300,rpcAway)):(side==='away'?next:Number(m.away)||0),
    period:rpcPoint.current_period||m.period,
    pending:pendingLiveOps(m.gameId,ownerUid).length>0};
   if(isCurrentOwner(ownerUid)&&cloudState.gameExtra[m.gameId])Object.assign(cloudState.gameExtra[m.gameId],{home_score:confirmed.home,away_score:confirmed.away,current_period:confirmed.period||'',status:rpcPoint.status||'Ao vivo'});
   setLiveMatch(confirmed,ownerUid);
   if(isCurrentOwner(ownerUid))renderLiveScore();
   return;
  }
  try{await window.SF_DATA.upsert('game_score_events',row,'id')}
  catch(e){
   if(!isNetworkError(e))throw e;
   queuePoint('Ponto guardado neste aparelho SEM internet — pendente de sincronização.');
   return;
  }
  setLiveMatch({...updated,pending:pendingLiveOps(m.gameId,ownerUid).length>0},ownerUid);
  const mirror={home_score:updated.home,away_score:updated.away,current_period:updated.period||'',status:'Ao vivo'};
  try{await window.SF_DATA.update('games',m.gameId,mirror)}
  catch(e){
   if(isNetworkError(e)){
    try{queuePending({op:'update',table:'games',id:m.gameId,changes:mirror,label:'placar no evento',ownerUid});setLiveMatch({...updated,pending:true},ownerUid)}
    catch(qe){if(isCurrentOwner(ownerUid))notify(`Ponto gravado na nuvem, mas o espelho do placar não coube na fila: ${qe.message}`)}
   }else console.warn('Santa Força: espelho do placar',e);
  }
  if(isCurrentOwner(ownerUid))renderLiveScore();
 }
 async function finishLive(){
  if(liveTransition){notify('Aguarde a operação do placar em andamento terminar.');return}
  liveTransition=true;
  try{await scoreChain.catch(()=>{});await finishLiveInner()}finally{liveTransition=false}
 }
 async function finishLiveInner(){
  if(isDemoUser()){notify(DEMO_READONLY);return}
  const m=currentLiveMatch();if(!m)return;
  if(!isCloudUser()){
   if(!games().some(g=>g.id===m.gameId)){notify('O evento vinculado não está mais no calendário; placar mantido.');return}
   const next=games().map(g=>g.id===m.gameId?{...g,us:Number(m.home)||0,them:Number(m.away)||0}:g);
   if(write('sf-games',next)){if(window.SF_APP_DATA?.games)window.SF_APP_DATA.games=next;setLiveMatch(null);notify('Resultado atualizado no evento neste aparelho (sem conta).');renderLiveScore();window.sfEnhancements?.renderGames?.()}
   return;
  }
  requireCloudAdmin('finalizar o placar');
  const ownerUid=String(m.ownerUid||currentOwnerUid());
  if(!navigator.onLine)throw new Error('Sem internet: o placar foi mantido e nada foi finalizado na nuvem. Finalize quando a conexão voltar.');
  if(isCurrentOwner(ownerUid))await flushPending();
  if(pendingQueueFor(ownerUid).some(op=>op.table==='game_score_events'&&op.row?.game_id===m.gameId))
   throw new Error('Ainda há pontos pendentes de sincronização; o placar foi mantido. Tente finalizar de novo em instantes.');
  if(failedQueueFor(ownerUid).some(op=>op.table==='game_score_events'&&op.row?.game_id===m.gameId))
   throw new Error('Há ponto(s) recusado(s) pelo servidor neste placar; o placar foi mantido. Reenvie ou descarte a falha na área de módulos antes de finalizar.');
  // Ponto ou início ainda pendente: o resultado oficial na nuvem ainda
  // não inclui essa gravação, então não finaliza (placar mantido).
  // Espelho pendente é redundante (status 'Ao vivo' + placar): descarta,
  // senão a fila o aplicaria depois do 'Encerrada' e ressuscitaria o
  // jogo para "Ao vivo".
  const pending=pendingLiveOps(m.gameId,ownerUid);
  if(pending.some(x=>x.kind==='event'||x.kind==='start'))
   throw new Error('Ainda há gravações do placar pendentes de sincronização; o placar foi mantido. Tente finalizar de novo em instantes.');
  const discardedMirror=discardPendingLiveOps(m.gameId,['mirror'],ownerUid);
  const rpcFinish=await tryLiveRpc('finish',{p_game_id:m.gameId,p_period:m.period||''});
  let score;
  if(rpcFinish&&rpcFinish.home_score!=null&&rpcFinish.away_score!=null&&Number.isFinite(Number(rpcFinish.home_score))&&Number.isFinite(Number(rpcFinish.away_score))){
   // Total oficial devolvido pela RPC (não o desta tela).
   score={home:Number(rpcFinish.home_score),away:Number(rpcFinish.away_score)};
  }else{
   await mergeGamesExtra(scopeForUid(ownerUid));
   score=await fetchLiveScore(m.gameId,ownerUid);
   await window.SF_DATA.update('games',m.gameId,{home_score:score.home,away_score:score.away,status:'Encerrada',current_period:m.period||''});
  }
  setLiveMatch(null,ownerUid); // limpa o cache do dono, nao o da conta nova
  if(!isCurrentOwner(ownerUid))return;
  if(cloudState.gameExtra[m.gameId])Object.assign(cloudState.gameExtra[m.gameId],{home_score:score.home,away_score:score.away,status:'Encerrada',current_period:m.period||''});
  const g=(window.SF_APP_DATA?.games||[]).find(x=>x.id===m.gameId);
  if(g){g.us=score.home;g.them=score.away;g.status='Encerrada'}
  notify(`Partida finalizada na nuvem: Santa Força ${score.home} × ${score.away} ${m.opponent}.${discardedMirror?' O espelho pendente do placar foi descartado para não reabrir o jogo.':''}${liveRpcNote()}`);
  renderLiveScore();window.sfEnhancements?.renderGames?.();
  window.SF_CLOUD_APP?.reload?.();
 }
 async function cancelLive(){
  if(liveTransition){notify('Aguarde a operação do placar em andamento terminar.');return}
  liveTransition=true;
  try{await scoreChain.catch(()=>{});await cancelLiveInner()}finally{liveTransition=false}
 }
 async function cancelLiveInner(){
  if(isDemoUser()){notify(DEMO_READONLY);return}
  const m=currentLiveMatch();if(!m)return;
  const ownerUid=String(m.ownerUid||currentOwnerUid());
  if(!(await askConfirm('Cancelar e descartar o placar atual? Os pontos ao vivo serão apagados e o evento volta ao placar anterior.')))return;
  if(!isCloudUser()){setLiveMatch(null,ownerUid);renderLiveScore();return}
  requireCloudAdmin('cancelar o placar');
  if(!isCurrentOwner(ownerUid))throw new Error('A conta mudou durante a confirmação. Nada foi cancelado.');
  if(!navigator.onLine)throw new Error('Sem internet: o placar ao vivo foi mantido na nuvem. Cancele com conexão.');
  // Sincroniza o que der e descarta TODAS as gravações pendentes deste
  // jogo (pontos, início e espelho): sem isso a fila aplicava ponto +
  // espelho 'Ao vivo' depois do cancelamento e ressuscitava o jogo.
  await flushPending();
  const discarded=discardPendingLiveOps(m.gameId,null,ownerUid);
  const rpcCancel=await tryLiveRpc('cancel',{p_game_id:m.gameId});
  if(!rpcCancel){
   await window.SF_DATA.removeWhere('game_score_events',{game_id:m.gameId});
   await window.SF_DATA.update('games',m.gameId,{status:'Agendada',current_period:'',home_score:m.baseHome??null,away_score:m.baseAway??null,live_base_home:null,live_base_away:null});
  }
  // Placar restaurado: o que a RPC devolveu, se ela respondeu.
  const restoredHome=rpcCancel&&'home_score'in rpcCancel?rpcCancel.home_score:(m.baseHome??null);
  const restoredAway=rpcCancel&&'away_score'in rpcCancel?rpcCancel.away_score:(m.baseAway??null);
  setLiveMatch(null,ownerUid);
  if(!isCurrentOwner(ownerUid))return;
  if(cloudState.gameExtra[m.gameId])Object.assign(cloudState.gameExtra[m.gameId],{status:'Agendada',current_period:'',home_score:restoredHome,away_score:restoredAway,live_base_home:null,live_base_away:null});
  const g=(window.SF_APP_DATA?.games||[]).find(x=>x.id===m.gameId);
  if(g){g.us=restoredHome;g.them=restoredAway;g.status='Agendada';g.period='';g.liveBaseHome=null;g.liveBaseAway=null}
  notify(`Placar ao vivo cancelado na nuvem; evento restaurado.${discarded?` ${discarded} gravação(ões) pendente(s) deste jogo foi(ram) descartada(s).`:''}${liveRpcNote()}`);
  renderLiveScore();
  window.SF_CLOUD_APP?.reload?.();
 }
 async function actions(action,b){
  if(isDemoUser()){notify(DEMO_READONLY);return}
  const id=b.dataset.id;
  const ownerUid=currentOwnerUid(); // dono capturado no clique, antes de qualquer await
  // Duplo toque não repete a ação (excluir/finalizar/cancelar/migrar).
  // Botões de ponto ficam de fora: toques em sequência são pontos
  // legítimos e já são serializados pela fila do placar.
  const guardButton=!action.startsWith('score-');
  if(guardButton){if(b.disabled)return;b.disabled=true}
  try{
   switch(action){
    case'sync-pending':{const r=await flushPending();await loadModulesCloud();if(!r.done&&r.left)notify('Ainda há gravações pendentes; confira a conexão e tente de novo.');renderHub();break}
    case'migrate-legacy':await migrateLegacy();renderHub();break;
    case'discard-failed':{const failed=failedQueueFor(ownerUid);const op=failed.find(x=>(x.qid||opIdentity(x))===id);
     if(op&&await askConfirm(`Descartar definitivamente a gravação recusada (${op.label||op.table})? Ela NÃO está na nuvem e não será enviada.`)){
      // Descarta da lista do DONO capturado, mesmo se a conta trocou na confirmação.
      const saved=saveFailed(failedQueueFor(ownerUid).filter(x=>opIdentity(x)!==opIdentity(op)),scopeForUid(ownerUid));
      if(saved&&isCurrentOwner(ownerUid))notify('Gravação recusada descartada.');
      if(isCurrentOwner(ownerUid)){const active=document.querySelector('.sf-module-page.active');
      if(active)render(active.id.replace('page-',''));else renderHub()}
     }break}
    case'retry-failed':{const failed=failedQueueFor(ownerUid);const op=failed.find(x=>(x.qid||opIdentity(x))===id);
     if(op){const{error,errorCode,failedAt,...rest}=op;
      // Obsoleta só reaplica com o usuário mandando de novo JÁ SABENDO
      // do conflito (pode recriar registro apagado ou reabrir jogo
      // finalizado). Recusada comum volta para a fila e passa pela
      // mesma conferência pré-flush: se ficou obsoleta no caminho,
      // vira falha obsoleta em vez de ressuscitar algo.
      if(errorCode==='SF_OBSOLETE'){
       const confirmed=await askConfirm(`Esta gravação (${op.label||op.table}) não foi aplicada porque ficou obsoleta: ${error||'o estado mudou em outro aparelho.'} Tentar de novo mesmo assim pode recriar um registro apagado ou reabrir/alterar um jogo já encerrado. Aplicar mesmo assim?`);
       if(!confirmed){notify('Gravação obsoleta mantida na lista de falhas, sem aplicar.');break}
       rest.force=true;
      }
      // Volta para a fila do dono original da falha (nunca da conta nova).
      queuePending({...rest,ownerUid:String(rest.ownerUid||ownerUid)}); // fila cheia: lança e a falha fica onde está
      saveFailed(failedQueueFor(ownerUid).filter(x=>opIdentity(x)!==opIdentity(op)),scopeForUid(ownerUid));
      if(isCurrentOwner(ownerUid)){await flushPending();await loadModulesCloud();
      const active=document.querySelector('.sf-module-page.active');
      if(active)render(active.id.replace('page-',''));else renderHub()}
     }break}
    case'edit-stat':fillEditForm('stats',moduleData('stats').find(x=>x.id===id));break;
    case'edit-assessment':fillEditForm('assessment',moduleData('assessments').find(x=>x.id===id));break;
    case'edit-plan':fillEditForm('plan',moduleData('plans').find(x=>x.id===id));break;
    case'edit-competition':fillEditForm('competition',moduleData('competitions').find(x=>x.id===id));break;
    case'edit-reminder':fillEditForm('reminder',moduleData('reminders').find(x=>x.id===id));break;
    case'edit-gallery':{const item=moduleData('gallery').find(x=>x.id===id);
     if(item?.kind==='video')fillEditForm('gallery-video',{id:item.id,title:item.name,url:item.url});
     else if(item){const caption=await window.sfPrompt?.('Legenda da foto',{value:item.name||''});if(caption==null)break;
      const cleanCaption=String(caption).trim().slice(0,120);
      if(!cleanCaption){notify('A legenda não pode ficar vazia. Nada foi alterado.');break}
      if(ownerUid&&!isCurrentOwner(ownerUid)){notify('A conta mudou. Nada foi alterado.');break}
      if(isCloudUser()){requireCloudAdmin('editar a legenda');try{await window.SF_DATA.update('team_media',id,{caption:cleanCaption,file_name:cleanCaption})}catch(e){if(e?.code==='SF_NO_ROWS')throw deletedEditError('item da galeria');throw e}await loadModulesCloud()}
      else{const all=moduleData('gallery').map(x=>x.id===id?{...x,name:cleanCaption}:x);write('sf-gallery',all)}
      notify('Legenda atualizada.');renderGallery()}
     break}
    case'edit-document':{const item=moduleData('documents').find(x=>x.id===id);if(!item)break;
     const name=await window.sfPrompt?.('Nome do documento',{value:item.name||''});if(name==null)break;
     const cleanName=String(name).trim().slice(0,160);
     if(!cleanName){notify('O nome do documento não pode ficar vazio. Nada foi alterado.');break}
     if(ownerUid&&!isCurrentOwner(ownerUid)){notify('A conta mudou. Nada foi alterado.');break}
     if(isCloudUser()){requireCloudAdmin('editar o documento');try{await window.SF_DATA.update('team_documents',id,{file_name:cleanName})}catch(e){if(e?.code==='SF_NO_ROWS')throw deletedEditError('documento');throw e}await loadModulesCloud()}
     else{write('sf-documents',moduleData('documents').map(x=>x.id===id?{...x,name:cleanName}:x))}
     notify('Documento atualizado.');renderDocuments();break}
    case'edit-exercise':{const form=document.querySelector('form[data-sf-form="exercise"]');
     if(!form){notify('Abra a biblioteca de exercícios para editar.');break}
     pendingFormIds[`${accountScope()}:exercise`]={id,attempted:false};
     const ex=(window.__sfExerciseItems||[]).find(x=>x.id===id);
     if(ex)fillEditForm('exercise',{id,name:ex.name,modality:ex.modality,category:ex.category,duration:ex.duration,positions:ex.positions,description:ex.description,videoUrl:ex.externalUrl||''});
     else{form.dataset.editingId=id;form.scrollIntoView({behavior:'smooth',block:'start'})}
     notify('Editando exercício existente: confira os campos, ajuste e salve para gravar por cima.');break}
    case'edit-lineup':{const form=document.querySelector('form[data-sf-form="lineup"]');
     if(!form){notify('Abra a escalação para editar.');break}
     pendingFormIds[`${accountScope()}:lineup`]={id,attempted:false};
     const lu=(window.__sfLineupRows||[]).find(x=>x.id===id);
     if(lu){const st=lu.starters||lu.players||[];
      fillEditForm('lineup',{id,title:lu.title,gameId:lu.game_id||lu.gameId,p1:st[0]||'',p2:st[1]||'',p3:st[2]||'',p4:st[3]||'',p5:st[4]||'',bench:Array.isArray(lu.bench)?lu.bench:[]})}
     else{form.dataset.editingId=id;form.scrollIntoView({behavior:'smooth',block:'start'})}
     const luIds=lu?[...(lu.starters||lu.players||[]),...(Array.isArray(lu.bench)?lu.bench:[])]:[];
     const luFora=luIds.filter(x=>!athletes().some(a=>a.id===x));
     notify(luFora.length?`Editando escalação existente: ${luFora.length} atleta(s) está(ão) arquivado(s) ou fora do elenco e não aparece(m) nas opções — escolha atletas ativos no lugar antes de salvar.`:'Editando escalação existente: confira evento e atletas, ajuste e salve para gravar por cima.');break}
    case'delete-stat':if(await askConfirm('Excluir este lançamento estatístico?'))await deleteModuleRecord('stats',id,'Lançamento estatístico',renderPerformance,ownerUid);break;
    case'delete-assessment':if(await askConfirm('Excluir esta avaliação?'))await deleteModuleRecord('assessments',id,'Avaliação',renderAssessments,ownerUid);break;
    case'delete-plan':if(await askConfirm('Excluir este plano?'))await deleteModuleRecord('plans',id,'Plano',renderPlans,ownerUid);break;
    case'delete-exercise':if(await askConfirm('Excluir este exercício?')){if(ownerUid&&!isCurrentOwner(ownerUid)){notify('A conta mudou durante a confirmação. Nada foi excluído.');break}if(b.dataset.cloud==='true'&&isCloudUser()&&!window.SF_CLOUD_READY){queuePending({op:'remove',table:'exercise_library',id,label:'Exercício',ownerUid});notify('Sem conexão confirmada: exclusão do exercício guardada na fila e será aplicada ao sincronizar.')}else if(b.dataset.cloud==='true'&&window.SF_CLOUD_READY&&window.SF_DATA){
     // Registro PRIMEIRO, vídeo depois: se a exclusão do registro
     // falhar, o exercício continua apontando para um vídeo existente.
     await window.SF_DATA.remove('exercise_library',id);
     if(b.dataset.videoPath){
      if(isCurrentOwner(ownerUid)){
       try{await window.SF_DATA.removePrivate(b.dataset.videoPath);notify('Exercício removido da biblioteca compartilhada.')}
       catch(e){queuePending({op:'removeFile',path:b.dataset.videoPath,label:'vídeo do exercício',ownerUid});if(isCurrentOwner(ownerUid))notify(`Exercício excluído da biblioteca; o vídeo ainda não pôde ser removido e a limpeza ficou pendente de sincronização. (${e.message||e})`)}
      }else queuePending({op:'removeFile',path:b.dataset.videoPath,label:'vídeo do exercício',ownerUid}); // nao apaga sob sessao nova
     }else if(isCurrentOwner(ownerUid))notify('Exercício removido da biblioteca compartilhada.');
     if(isCurrentOwner(ownerUid))renderExercises();
    }else{const key=ownerUid?`sf-exercises-custom:${scopeForUid(ownerUid)}`:customExercisesKey();write(key,read(key,[]).filter(x=>x.id!==id));if(isCurrentOwner(ownerUid)||!ownerUid)renderExercises()}}break;
    case'delete-lineup':if(await askConfirm('Excluir esta escalação?')){if(ownerUid&&!isCurrentOwner(ownerUid)){notify('A conta mudou durante a confirmação. Nada foi excluído.');break}if(b.dataset.cloud==='true'&&isCloudUser()&&!window.SF_CLOUD_READY){queuePending({op:'remove',table:'team_lineups',id,label:'Escalação',ownerUid});notify('Sem conexão confirmada: exclusão da escalação guardada na fila e será aplicada ao sincronizar.')}else if(b.dataset.cloud==='true'&&window.SF_CLOUD_READY&&window.SF_DATA){await window.SF_DATA.remove('team_lineups',id);if(isCurrentOwner(ownerUid)){notify('Escalação removida.');renderLineup()}}else{write('sf-lineups',read('sf-lineups',[]).filter(x=>x.id!==id));renderLineup()}}break;
    case'delete-gallery':if(await askConfirm('Excluir este item da galeria?'))await deleteModuleRecord('gallery',id,'Item da galeria',renderGallery,ownerUid);break;
    case'delete-document':if(await askConfirm('Excluir este documento?'))await deleteModuleRecord('documents',id,'Documento',renderDocuments,ownerUid);break;
    case'delete-competition':if(await askConfirm('Excluir esta competição? As partidas já salvas permanecem no histórico (só perdem o vínculo).'))await deleteModuleRecord('competitions',id,'Competição',renderCompetitions,ownerUid);break;
    case'delete-reminder':if(await askConfirm('Excluir este lembrete?'))await deleteModuleRecord('reminders',id,'Lembrete',renderReminders,ownerUid);break;
    case'score-home':await scoreLive('home',Number(b.dataset.points));break;
    case'score-away':await scoreLive('away',Number(b.dataset.points));break;
    case'finish-live':await finishLive();break;
    case'cancel-live':await cancelLive();break;
   }
  }catch(e){notify(e.message||'Não foi possível concluir a ação. Nada foi dado como salvo.')}
  finally{if(guardButton)b.disabled=false}
 }
 // Idempotência de exercício/escalação novos: UUID do cliente em
 // variável do módulo (o formulário é recriado a cada renderização da
 // tela, então dataset se perderia). Fica até o Supabase confirmar;
 // retry após resposta perdida faz upsert pelo mesmo id, sem duplicar.
 // pendingExerciseUpload guarda o caminho do vídeo já enviado para
 // este exercício/arquivo: SF_DATA.uploadPrivate não aceita caminho
 // determinístico, então reaproveitar evita subir o vídeo de novo.
 const pendingFormIds={}; // por conta: pendência de uma não vaza para outra
 function pendingFormId(kind,scope){
  const key=`${scope||accountScope()}:${kind}`;
  if(!pendingFormIds[key])pendingFormIds[key]={id:newUuid(),attempted:false};
  return pendingFormIds[key];
 }
 function clearPendingFormId(kind,scope){delete pendingFormIds[`${scope||accountScope()}:${kind}`]}
 async function guardModuleCreateRetry(table,kind,label,ownerUid){
  const scope=ownerUid?scopeForUid(ownerUid):accountScope();
  const pending=pendingFormId(kind,scope);
  if(pending.attempted||wasApplied(table,pending.id,scope)){
   const rows=await window.SF_DATA.list(table,{filters:{id:pending.id},limit:1});
   if(!rows||!rows.length){
    clearPendingFormId(kind,scope);
    throw new Error(`Este ${label} não está mais na nuvem: pode ter sido apagado por outro administrador depois da tentativa anterior, então não foi recriado automaticamente. Salve de novo se quiser cadastrar outra vez.`);
   }
  }
  pending.attempted=true;
  return pending.id;
 }
 let pendingExerciseUpload=null;
 async function forms(kind,form){
  if(isDemoUser()&&kind!=='assistant'){notify(DEMO_READONLY);return}
  const formOwnerUid=currentOwnerUid(); // dono capturado no envio do formulario
  // Duplo toque no enviar não duplica o registro: o formulário fica
  // travado (botões desabilitados) até a gravação terminar, com erro
  // ou sucesso. A trava é por formulário, então outro módulo continua
  // utilizável, e é liberada no finally para corrigir e reenviar.
  if(form.dataset?.sfSubmitting==='1')return;
  if(form.dataset)form.dataset.sfSubmitting='1';
  const submitButtons=form.querySelectorAll?[...form.querySelectorAll('button')].filter(btn=>!btn.disabled):[];
  submitButtons.forEach(btn=>{btn.disabled=true});
  editingDraft=form.dataset?.editingId?{kind,id:form.dataset.editingId}:null;
  // Sem conta (local): editar registro que já não existe neste aparelho
  // (apagado em outra aba) não pode recriá-lo silenciosamente.
  if(editingDraft&&!isCloudUser()){
   const LOCAL_LISTS={stats:()=>moduleData('stats'),assessment:()=>moduleData('assessments'),plan:()=>moduleData('plans'),competition:()=>moduleData('competitions'),'gallery-video':()=>moduleData('gallery'),reminder:()=>moduleData('reminders'),exercise:()=>readCustomExercises(),lineup:()=>read('sf-lineups',[])};
   const listFn=LOCAL_LISTS[kind];
   if(listFn&&!listFn().some(x=>x.id===editingDraft.id)){
    delete form.dataset.editingId;editingDraft=null;
    notify('Este registro não existe mais neste aparelho, então a edição NÃO o recriou. Salve de novo se quiser cadastrar um registro novo.');
    if(form.dataset)form.dataset.sfSubmitting='';
    submitButtons.forEach(btn=>{btn.disabled=false});
    return;
   }
  }
  const fd=new FormData(form),v=Object.fromEntries(fd.entries());
  try{
   switch(kind){
    case'stats':{
     if(!v.athleteId){notify('Selecione um atleta.');return}
     if(!isValidDateStr(v.date)){notify('Informe uma data válida da partida.');return}
     if(v.date>dateNow()){notify('A data da partida não pode ser futura para lançar estatísticas. Nada foi salvo.');return}
     const caps={pts:200,ast:100,reb:100,stl:50,blk:50,fouls:10,fgm:100,fga:150,tpm:50,tpa:80};
     const nums=Object.keys(caps);
     for(const k of nums){const raw=String(v[k]??'').trim();v[k]=raw===''?0:Number(raw);
      if(!Number.isFinite(v[k])||v[k]<0||v[k]>caps[k]||!Number.isInteger(v[k])){notify(`Confira o campo ${k}: use um número inteiro entre 0 e ${caps[k]}. Nada foi salvo.`);return}}
     if(v.fgm>v.fga||v.tpm>v.tpa||v.tpm>v.fgm||v.tpa>v.fga){notify('Confira os arremessos: convertidos não superam tentativas, e cestas de 3 fazem parte do total.');return}
     if(isCloudUser()){
      requireCloudAdmin('lançar estatísticas');
      if(!isUuid(v.athleteId))throw new Error('Este atleta ainda não tem ficha na nuvem; aguarde a sincronização. Nada foi salvo.');
      await addModuleRecord('stats',{id:draftId('stats'),athlete_id:v.athleteId,game_id:isUuid(v.gameId)?v.gameId:null,game_date:v.date,points:v.pts,assists:v.ast,rebounds:v.reb,steals:v.stl,blocks:v.blk,fouls:v.fouls,field_goals_made:v.fgm,field_goals_attempted:v.fga,threes_made:v.tpm,threes_attempted:v.tpa},'Estatísticas',renderPerformance);clearDraftId('stats',scopeForUid(formOwnerUid));
     }else{
      const all=moduleData('stats').filter(x=>x.id!==editingDraft?.id);all.push({...v,id:editingDraft?.id||uid(),createdAt:new Date().toISOString()});
      if(write('sf-player-stats',all)){notify('Estatísticas salvas neste aparelho (sem conta).');renderPerformance()}
     }
     break}
    case'assessment':{
     if(!v.athleteId){notify('Selecione um atleta.');return}
     if(!isValidDateStr(v.date)){notify('Informe uma data válida da avaliação.');return}
     if(v.date>dateNow()){notify('A data da avaliação não pode ser futura. Nada foi salvo.');return}
     const ranges={height:[80,240,'altura (cm)'],weight:[20,250,'peso (kg)'],wingspan:[80,260,'envergadura (cm)'],vertical:[0,120,'impulsão vertical (cm)'],sprint:[1,30,'corrida de 20 m (s)'],agility:[1,60,'agilidade (s)']};
     for(const k of Object.keys(ranges)){const raw=String(v[k]??'').trim();v[k]=raw===''?null:Number(raw);
      const[min,max,label]=ranges[k];
      if(v[k]!=null&&(!Number.isFinite(v[k])||v[k]<min||v[k]>max)){notify(`Confira ${label}: valor entre ${min} e ${max}. Nada foi salvo.`);return}}
     if(Object.keys(ranges).every(k=>v[k]==null)&&!String(v.notes||'').trim()){notify('Avaliação vazia: informe ao menos uma medida ou uma observação. Nada foi salvo.');return}
     if(isCloudUser()){
      requireCloudAdmin('lançar avaliações');
      if(!isUuid(v.athleteId))throw new Error('Este atleta ainda não tem ficha na nuvem; aguarde a sincronização. Nada foi salvo.');
      await addModuleRecord('assessments',{id:draftId('assessment'),athlete_id:v.athleteId,measured_on:v.date,height_cm:v.height,weight_kg:v.weight,wingspan_cm:v.wingspan,vertical_jump_cm:v.vertical,sprint_20m_seconds:v.sprint,agility_seconds:v.agility,notes:(v.notes||'').slice(0,400),recorded_by:formOwnerUid},'Avaliação',renderAssessments);clearDraftId('assessment',scopeForUid(formOwnerUid));
     }else{
      const all=moduleData('assessments').filter(x=>x.id!==editingDraft?.id);all.push({...v,id:editingDraft?.id||uid(),createdAt:new Date().toISOString()});
      if(write('sf-assessments',all)){notify('Avaliação salva neste aparelho (sem conta).');renderAssessments()}
     }
     break}
    case'plan':{
     v.drills=[...new Set(fd.getAll('drills').filter(Boolean))];
     if(!String(v.title||'').trim()){notify('Informe o nome do plano. Nada foi salvo.');return}
     if(String(v.title).trim().length>120){notify('O nome do plano deve ter até 120 caracteres. Nada foi salvo.');return}
     if(!String(v.sessions||'').trim()){notify('Descreva a rotina / sessões do plano. Nada foi salvo.');return}
     const freqRaw=String(v.frequency??'').trim(),freq=Number(freqRaw);
     if(freqRaw===''||!Number.isInteger(freq)||freq<1||freq>7){notify('Sessões por semana: use um número inteiro entre 1 e 7. Nada foi salvo.');return}
     v.title=String(v.title).trim();v.sessions=String(v.sessions).trim().slice(0,1400);v.frequency=freq;
     if(isCloudUser()){
      requireCloudAdmin('criar planos');
      await addModuleRecord('plans',{id:draftId('plan'),title:String(v.title||'').trim(),position:v.position||'Todas as posições',goal:v.goal||'Fundamentos',sessions_per_week:v.frequency,session_notes:v.sessions||'',exercise_ids:v.drills,created_by:formOwnerUid},'Plano',renderPlans);clearDraftId('plan',scopeForUid(formOwnerUid));
     }else{
      const all=moduleData('plans').filter(x=>x.id!==editingDraft?.id);all.push({...v,id:editingDraft?.id||uid(),createdAt:new Date().toISOString()});
      if(write('sf-training-plans',all)){notify('Plano salvo neste aparelho (sem conta).');renderPlans()}
     }
     break}
    case'exercise':{
     // Valida TUDO antes de subir arquivo: link inválido/tamanho/tipo
     // não podem deixar arquivo órfão no bucket.
     const exName=String(v.name||'').trim(),exDesc=String(v.description||'').trim();
     if(!exName){notify('Informe o nome do exercício. Nada foi salvo.');return}
     if(exName.length>100){notify('O nome do exercício deve ter até 100 caracteres. Nada foi salvo.');return}
     if(!exDesc){notify('Informe a descrição do exercício. Nada foi salvo.');return}
     if(exDesc.length>1200){notify('A descrição do exercício deve ter até 1200 caracteres. Nada foi salvo.');return}
     if(String(v.duration||'').trim().length>40){notify('A duração estimada deve ter até 40 caracteres. Nada foi salvo.');return}
     let exUrl='';
     if(String(v.videoUrl||'').trim().length>500)throw new Error('O link externo é longo demais (máximo 500 caracteres). Nada foi salvo.');
     if(String(v.videoUrl||'').trim()){let url;try{url=new URL(String(v.videoUrl).trim())}catch{throw new Error('Informe um link externo válido. Nada foi salvo.')}
      if(url.protocol!=='https:')throw new Error('O link externo deve usar HTTPS. Nada foi salvo.');
      exUrl=url.href}
     const exFile=fd.get('videoFile');
     if(exFile&&exFile.size){
      if(exFile.size>50*1024*1024)throw new Error('O vídeo deve ter até 50 MB. Nada foi enviado.');
      const okType=['video/mp4','video/webm','video/quicktime'].includes(exFile.type)||/\.(mp4|webm|mov)$/i.test(exFile.name||'');
      if(!okType)throw new Error('Use vídeo MP4, WEBM ou MOV. Nada foi enviado.');
     }
     if(window.SF_CLOUD_READY&&window.SF_AUTH_USER?.role==='admin'&&window.SF_DATA){
      const editingExercise=editingDraft?.kind==='exercise'?editingDraft.id:null;
      const exerciseId=editingExercise||await guardModuleCreateRetry('exercise_library','exercise','exercício',formOwnerUid);
      // Vínculo atual do vídeo: editar sem escolher arquivo novo MANTÉM
      // o vídeo já publicado (antes o upsert gravava video_path:null).
      let existingVideoPath='';
      if(editingExercise){
       // Confere no servidor (a lista da tela pode estar velha): se foi
       // apagado, nem sobe arquivo novo; se existe, o vídeo atual é o
       // vínculo a preservar quando nenhum arquivo novo é escolhido.
       const rows=await window.SF_DATA.list('exercise_library',{filters:{id:exerciseId},limit:1});
       if(!rows||!rows.length)throw deletedEditError('exercício');
       existingVideoPath=rows[0].video_path||'';
      }
      let uploaded=null;
      if(exFile&&exFile.size){
       const fileKey=`${exFile.name}|${exFile.size}|${exFile.lastModified||''}|${exFile.type}`;
       if(pendingExerciseUpload?.forId===exerciseId&&pendingExerciseUpload.key===fileKey&&String(pendingExerciseUpload.ownerUid||'')===formOwnerUid){
        uploaded={path:pendingExerciseUpload.path}; // retry: mesmo vídeo, sem subir de novo
       }else{
        uploaded=await window.SF_DATA.uploadPrivate(exFile,'exercise-videos');
        if(isCurrentOwner(formOwnerUid))pendingExerciseUpload={path:uploaded.path,key:fileKey,forId:exerciseId,ownerUid:formOwnerUid};
       }
      }
      // Upsert pelo id do cliente. Se falhar (inclusive resposta
      // perdida depois de gravar), pendingExerciseId e o vídeo enviado
      // ficam guardados: a nova tentativa cai na mesma linha e no
      // mesmo arquivo, em vez de duplicar exercício/vídeo. O vídeo NÃO
      // é removido na falha justamente para o retry reaproveitá-lo.
      const exerciseRow={name:exName,modality:v.modality||'Basquete',category:v.category,duration:String(v.duration||'').trim(),positions:v.positions||'Todas',description:exDesc,video_path:uploaded?.path||existingVideoPath||null,video_url:exUrl||null,is_published:true};
      let savedExercise;
      try{
       // Edição via UPDATE: exercício apagado por outro ADM não é
       // recriado (SF_NO_ROWS). Criação segue upsert idempotente.
       savedExercise=editingExercise
        ?await window.SF_DATA.update('exercise_library',exerciseId,exerciseRow)
        :await window.SF_DATA.upsert('exercise_library',{id:exerciseId,...exerciseRow},'id');
      }catch(e){
       if(e?.code==='SF_NO_ROWS')throw deletedEditError('exercício');
       if(!editingExercise&&e?.code&&e.code!=='SF_TIMEOUT')pendingFormId('exercise',scopeForUid(formOwnerUid)).attempted=false; // recusa do servidor: não gravou, retry livre
       throw e;
      }
      if(!savedExercise||(Array.isArray(savedExercise)&&!savedExercise.length))throw new Error('A nuvem não confirmou a publicação do exercício. Nada foi dado como salvo; tente de novo.');
      rememberApplied('exercise_library',exerciseId,scopeForUid(formOwnerUid));clearPendingFormId('exercise',scopeForUid(formOwnerUid));if(String(pendingExerciseUpload?.ownerUid||'')===formOwnerUid)pendingExerciseUpload=null;
      // Vídeo substituído: o arquivo antigo sai depois do registro
      // apontar para o novo (órfão nunca vira vínculo quebrado).
      if(editingExercise&&uploaded?.path&&existingVideoPath&&existingVideoPath!==uploaded.path){
       if(isCurrentOwner(formOwnerUid)){
        try{await window.SF_DATA.removePrivate(existingVideoPath)}
        catch{queuePending({op:'removeFile',path:existingVideoPath,label:'vídeo antigo do exercício',ownerUid:formOwnerUid})}
       }else queuePending({op:'removeFile',path:existingVideoPath,label:'vídeo antigo do exercício',ownerUid:formOwnerUid});
      }
      if(isCurrentOwner(formOwnerUid)){notify(editingExercise?'Exercício atualizado na biblioteca compartilhada.':'Exercício publicado na biblioteca compartilhada.');renderExercises();form.reset()}return}
     if(window.SF_AUTH_USER&&!window.SF_AUTH_USER.demo)throw new Error('Aguarde a conexão com a sua conta para publicar.');
     if(exFile?.size)throw new Error('O envio compartilhado de vídeos exige conexão com a sua conta.');
     v.videoUrl=exUrl;
     const all=readCustomExercises().filter(x=>x.id!==editingDraft?.id);all.push({id:editingDraft?.id||uid(),name:v.name,modality:v.modality||'Basquete',category:v.category,duration:v.duration,positions:v.positions,description:v.description,externalUrl:v.videoUrl||'',seed:false});
     if(write(customExercisesKey(),all)){notify('Exercício salvo apenas neste aparelho (sem conta).');renderExercises()}
     break}
    case'lineup':{
     const starters=['p1','p2','p3','p4','p5'].map(k=>v[k]),game=games().find(g=>g.id===v.gameId);
     const lineupTitle=String(v.title||'').trim();
     if(!lineupTitle){notify('Informe o nome da escalação. Nada foi salvo.');return}
     if(lineupTitle.length>100){notify('O nome da escalação deve ter até 100 caracteres. Nada foi salvo.');return}
     if(!game){notify('Selecione um evento válido do calendário.');return}
     if(new Set(starters).size!==5||starters.some(x=>!x)){notify('Escolha cinco atletas diferentes para a equipe titular.');return}
     const bench=[...new Set(fd.getAll('bench').filter(Boolean))];
     if(starters.some(x=>bench.includes(x))){notify('Um atleta não pode ser titular e reserva ao mesmo tempo.');return}
     const knownAthletes=new Set(athletes().map(a=>String(a.id)));
     const archivedIds=new Set((getCore().archivedAthletes||[]).map(a=>String(a.id)));
     if([...starters,...bench].some(x=>archivedIds.has(String(x)))){notify('Um dos atletas escolhidos está arquivado e não pode entrar na escalação. Troque por um atleta ativo; nada foi salvo.');return}
     if(knownAthletes.size&&[...starters,...bench].some(x=>!knownAthletes.has(String(x)))){notify('Um dos atletas escolhidos não está mais na lista da equipe. Confira titulares e reservas; nada foi salvo.');return}
     if(window.SF_CLOUD_READY&&window.SF_AUTH_USER?.role==='admin'&&window.SF_DATA){
      // Carga parcial do nucleo nao libera escalacao sobre elenco/agenda
      // incompletos (SF_CLOUD_READY sozinho nao basta).
      const corePending=['athletes','games'].filter(n=>window.SF_MODULE_STATUS?.[n]?.status!=='ready'||window.SF_LIST_TRUNCATED?.[n]);
      if(corePending.length)throw new Error('A carga de atletas/jogos ainda não foi confirmada por completo na nuvem (carga parcial). Aguarde a sincronização completa e tente de novo; nada foi salvo sobre lista incompleta.');
      if(!isUuid(v.gameId)||[...starters,...bench].some(x=>!isUuid(x)))throw new Error('Evento ou atleta ainda sem ficha na nuvem; aguarde a sincronização. Nada foi salvo.');
      const editingLineup=editingDraft?.kind==='lineup'?editingDraft.id:null;
      const lineupId=editingLineup||await guardModuleCreateRetry('team_lineups','lineup','escalação',formOwnerUid);
      let savedLineup;
      try{
       savedLineup=editingLineup
        ?await window.SF_DATA.update('team_lineups',lineupId,{title:lineupTitle,starters,bench,game_id:v.gameId})
        :await window.SF_DATA.upsert('team_lineups',{id:lineupId,title:lineupTitle,starters,bench,game_id:v.gameId},'id');
      }catch(e){
       if(e?.code==='SF_NO_ROWS')throw deletedEditError('escalação');
       if(!editingLineup&&e?.code&&e.code!=='SF_TIMEOUT')pendingFormId('lineup',scopeForUid(formOwnerUid)).attempted=false;
       throw e;
      }
      if(!savedLineup||(Array.isArray(savedLineup)&&!savedLineup.length))throw new Error('A nuvem não confirmou a gravação da escalação. Nada foi dado como salvo; tente de novo.');
      rememberApplied('team_lineups',lineupId,scopeForUid(formOwnerUid));clearPendingFormId('lineup',scopeForUid(formOwnerUid));
      if(isCurrentOwner(formOwnerUid)){notify(editingLineup?'Escalação atualizada e vinculada ao evento do calendário.':'Escalação salva e vinculada ao evento do calendário.');renderLineup()}}
     else if(!window.SF_AUTH_USER){const all=read('sf-lineups',[]).filter(x=>x.id!==editingDraft?.id);all.push({id:editingDraft?.id||uid(),title:lineupTitle,players:starters,starters,bench,gameId:v.gameId});if(write('sf-lineups',all)){notify('Escalação vinculada ao evento neste aparelho (sem conta).');renderLineup()}}
     else notify('Aguarde a conexão com a sua conta para salvar.');
     break}
    case'live-start':await startLive(v);break;
    case'competition':{
     if(!String(v.title||'').trim()){notify('Informe o nome do campeonato. Nada foi salvo.');return}
     if(String(v.title).trim().length>120){notify('O nome do campeonato deve ter até 120 caracteres. Nada foi salvo.');return}
     if(v.season&&!/^\d{4}$/.test(String(v.season).trim())){notify('Temporada: use o ano com 4 dígitos (ex.: 2026). Nada foi salvo.');return}
     v.title=String(v.title).trim();v.season=String(v.season||'').trim();
     const teams=[...new Set((v.teams||'').split(',').map(x=>x.trim()).filter(Boolean))];
     if(teams.length>32||teams.some(t=>t.length>60)){notify('Equipes participantes: no máximo 32 equipes, com até 60 caracteres por nome. Nada foi salvo.');return}
     if(isCloudUser()){
      requireCloudAdmin('cadastrar competições');
      await addModuleRecord('competitions',{id:draftId('competition'),title:String(v.title||'').trim(),season:v.season||'',format:v.format||'Fase de grupos',status:v.status||'Programada',teams},'Competição',renderCompetitions);clearDraftId('competition',scopeForUid(formOwnerUid));
     }else{
      const all=moduleData('competitions').filter(x=>x.id!==editingDraft?.id);all.push({...v,teams,id:editingDraft?.id||uid(),createdAt:new Date().toISOString()});
      if(write('sf-competitions',all)){notify('Competição cadastrada neste aparelho (sem conta).');renderCompetitions()}
     }
     break}
    case'competition-link':{
     if(!isCloudUser()){notify('Vínculo com competição exige a conta da equipe (nuvem).');return}
     requireCloudAdmin('vincular partidas');
     if(!isUuid(v.gameId))throw new Error('Selecione uma partida do calendário da nuvem.');
     const competitionId=isUuid(v.competitionId)?v.competitionId:null;
     const baseCompetitionId=cloudState.gameExtra[v.gameId]?.competition_id
      ??((window.SF_APP_DATA?.games||[]).find(x=>x.id===v.gameId)?.competitionId||null);
     let linkQueued=false;
     try{await window.SF_DATA.update('games',v.gameId,{competition_id:competitionId})}
     catch(e){
      if(!isNetworkError(e))throw e;
      // Falha de rede apos troca de conta: vinculo cai na fila do dono original.
      queuePending({op:'update',table:'games',id:v.gameId,changes:{competition_id:competitionId},baseCompetitionId:baseCompetitionId||null,label:'vínculo partida-competição',ownerUid:formOwnerUid});
      linkQueued=true;
     }
     if(!isCurrentOwner(formOwnerUid))break; // tela da conta nova intacta
     if(linkQueued)notify('Vínculo guardado SEM internet — pendente de sincronização.');
     const g=(window.SF_APP_DATA?.games||[]).find(x=>x.id===v.gameId);
     if(g)g.competitionId=competitionId||'';
     if(cloudState.gameExtra[v.gameId])cloudState.gameExtra[v.gameId].competition_id=competitionId;
     if(navigator.onLine&&!linkQueued)notify(competitionId?'Partida vinculada à competição na nuvem.':'Partida desvinculada da competição na nuvem.');
     renderCompetitions();
     break}
    case'gallery-video':{
     const videoTitle=String(v.title||'').trim();
     if(!videoTitle){notify('Informe o título do vídeo. Nada foi salvo.');return}
     if(videoTitle.length>70){notify('O título do vídeo deve ter até 70 caracteres. Nada foi salvo.');return}
     v.title=videoTitle;
     if(String(v.url||'').trim().length>500){notify('O link do vídeo é longo demais (máximo 500 caracteres). Nada foi salvo.');return}
     let u;try{u=new URL(String(v.url||'').trim())}catch{notify('Informe um link válido.');return}
     if(u.protocol!=='https:'){notify('O link do vídeo precisa usar HTTPS.');return}
     // Host exato ou subdomínio: "notyoutube.com" não é YouTube.
     if(!/(^|\.)(youtube\.com|youtu\.be|vimeo\.com)$/i.test(u.hostname)&&!(/\.mp4$/i.test(u.pathname))){notify('Use YouTube, Vimeo ou um link direto de MP4.');return}
     if(isCloudUser()){
      requireCloudAdmin('adicionar vídeos à galeria');
      await addModuleRecord('gallery',{id:draftId('gallery-video'),kind:'video',storage_path:null,external_url:u.href,file_name:v.title,mime_type:'',file_size:0,caption:v.title,uploaded_by:formOwnerUid},'Vídeo',renderGallery);clearDraftId('gallery-video',scopeForUid(formOwnerUid));
     }else{
      const all=moduleData('gallery').filter(x=>x.id!==editingDraft?.id);all.push({id:editingDraft?.id||uid(),kind:'video',name:v.title,url:u.href,createdAt:new Date().toISOString()});
      if(write('sf-gallery',all)){notify('Vídeo adicionado à galeria neste aparelho (sem conta).');renderGallery()}
     }
     break}
    case'reminder':{
     if(!String(v.title||'').trim()){notify('Informe o título do lembrete.');return}
     if(String(v.title).trim().length>90){notify('O título do lembrete deve ter até 90 caracteres. Nada foi salvo.');return}
     if(String(v.body||'').length>300){notify('A mensagem do lembrete deve ter até 300 caracteres. Nada foi salvo.');return}
     if(!v.date){notify('Informe a data do lembrete.');return}
     const reminderError=validateReminderWhen(v);if(reminderError){notify(reminderError);return}
     if(v.athleteId&&isCloudUser()&&!isUuid(v.athleteId)){notify('Este atleta ainda não tem ficha na nuvem; o lembrete NÃO foi enviado para a equipe toda. Aguarde a sincronização e tente de novo.');return}
     if(isCloudUser()){
      requireCloudAdmin('criar lembretes');
      const whenMs=fortalezaWallMs(v.date,v.time||'09:00');
      if(isNaN(whenMs))throw new Error('Data/horário do lembrete inválidos.');
      // Editar = reenviar: created_at novo renova as 24h a partir da
      // edição (a validação já permitia agendar até 24h a partir de
      // agora; sem renovar, o lembrete editado sumia no prazo antigo,
      // antes da hora marcada). Criar não manda created_at: vale o
      // now() do servidor. Na fila offline, o created_at da edição vai
      // junto e a conferência pré-flush o reconhece (checkPendingOp).
      const editingReminder=editingDraft?.kind==='reminder';
      await addModuleRecord('reminders',{id:draftId('reminder'),title:String(v.title).trim(),kind:v.kind||'Outro',remind_at:new Date(whenMs).toISOString(),body:(v.body||'').slice(0,300),related:v.related||'',athlete_id:v.athleteId?v.athleteId:null,created_by:formOwnerUid,...(editingReminder?{created_at:new Date(serverNowMs()).toISOString()}:{})},'Lembrete',renderReminders);clearDraftId('reminder',scopeForUid(formOwnerUid));
     }else{
      const all=moduleData('reminders').filter(x=>x.id!==editingDraft?.id);all.push({...v,id:editingDraft?.id||uid(),createdAt:new Date(serverNowMs()).toISOString()});
      if(write('sf-reminders',all)){publishReminders();notify('Lembrete salvo neste aparelho (sem conta).');renderReminders()}
     }
     break}
    case'assistant':{
     if(!String(v.question||'').trim()){notify('Escreva a sua dúvida para consultar.');return}
     try{await answerAssistant(String(v.question).trim().slice(0,500))}catch(e){const box=$('sfAssistantAnswer');if(box)box.textContent='Falha na consulta ao conteúdo oficial.';notify(e.message||'Falha na consulta.')}
     break}
   }
  }catch(e){
    if(e?.code==='SF_NO_ROWS'){
     // Registro apagado por outro ADM: sai do modo edição para o
     // próximo salvamento ser um cadastro novo consciente, nunca uma
     // ressurreição silenciosa com o mesmo id.
     if(form.dataset)delete form.dataset.editingId;
     if(kind==='exercise'||kind==='lineup')clearPendingFormId(kind,scopeForUid(formOwnerUid));
     editingDraft=null;
    }
    if(!formOwnerUid||isCurrentOwner(formOwnerUid))notify(e.message||'Não foi possível salvar. Nada foi dado como salvo.');
   }
  finally{
   if(form.dataset)form.dataset.sfSubmitting='';
   submitButtons.forEach(btn=>{btn.disabled=false});
   // editingId NÃO é apagado aqui: se a validação ou a gravação
    // falhar, corrigir e salvar de novo continua sendo a MESMA edição
   // (antes, a retentativa virava cadastro novo e duplicava). No
   // sucesso a tela é re-renderizada com formulário novo.
  }
 }
 // Lembretes de hoje: aviso ao abrir (nuvem/cache/demonstração).
 checkDueReminders();
 // A cada minuto: lembrete que completou 24h some da tela aberta e o
 // aviso dos lembretes de hoje dispara na hora marcada.
 setInterval(()=>{
  checkDueReminders();
  publishReminders();
  const active=document.getElementById('page-reminders')?.classList.contains('active');
  const typing=active&&document.activeElement&&['INPUT','TEXTAREA','SELECT'].includes(document.activeElement.tagName);
  if(active&&!typing)renderReminders();
 },60000)?.unref?.();
 // Build page data when a module card is opened.
 window.sfModulesV21={go,render,version:'2.3.0-nuvem'};
 window.SF_MODULES_CLOUD={reload:loadModulesCloud,flush:flushPending,refreshSigned:refreshSignedUrls,pending:()=>pendingQueue().length,failed:()=>failedQueue().length,competitions:()=>moduleData('competitions'),reminders:()=>moduleData('reminders'),status:()=>cloudState.status};
 window.addEventListener('sf:cloud-loaded',()=>{window.SF_SYNC_SERVER_CLOCK?.();loadModulesCloud()});
 window.addEventListener('sf:server-clock',()=>{publishReminders();checkDueReminders()});
 window.addEventListener('sf:app-auth-ready',()=>{setTimeout(()=>loadModulesCloud(),300)});
 window.addEventListener('sf:authenticated',e=>{
  const u=e.detail||window.SF_AUTH_USER;if(!u?.id||u.demo)return;
  // SF_AUTH_USER já é a conta nova quando o evento dispara (auth define
  // antes): noteCurrentRole confere marcador persistido/marca do auth.
  if(noteCurrentRole())stopModulesRealtime(); // derruba realtime/carga do papel anterior
 });
 window.addEventListener('sf:signed-out',()=>{stopModulesRealtime()});
 window.addEventListener('online',()=>{if(isDemoUser()||!window.SF_AUTH_USER)return;notify('Conexão de volta: sincronizando módulos…');loadModulesCloud()});
 window.addEventListener('offline',()=>{if(isDemoUser()||!window.SF_AUTH_USER)return;notify('Você ficou offline. Leituras pelo cache; gravações entram na fila pendente.')});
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
