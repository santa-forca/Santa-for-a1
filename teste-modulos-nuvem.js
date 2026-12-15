'use strict';
const fs = require('fs');
const assert = require('assert');
const sleep = ms => new Promise(r => setTimeout(r, ms));

// ---------- DOM/localStorage fakes ----------
class El {
  constructor(tag='div'){this.tagName=tag.toUpperCase();this.children=[];this.dataset={};this.style={};
    this._classes=new Set();this._html='';this.listeners={};this.isConnected=false;
    this.classList={add:(...c)=>c.forEach(x=>this._classes.add(x)),remove:(...c)=>c.forEach(x=>this._classes.delete(x)),
      toggle:(c,f)=>{if(f===undefined)f=!this._classes.has(c);f?this._classes.add(c):this._classes.delete(c);return f},
      contains:c=>this._classes.has(c)};}
  set innerHTML(v){this._html=String(v)} get innerHTML(){return this._html}
  set textContent(v){this._text=String(v)} get textContent(){return this._text||''}
  append(...els){els.forEach(e=>{e.isConnected=true;this.children.push(e)})}
  insertAdjacentHTML(pos,html){this._html+=html;
    for(const m of html.matchAll(/id="([^"]+)"/g)){const el=new El('section');el.id=m[1];registry.set(m[1],el);pages.push(el)}}
  insertAdjacentElement(){}
  querySelector(){return null} querySelectorAll(){return []}
  addEventListener(t,fn){(this.listeners[t]=this.listeners[t]||[]).push(fn)}
  closest(){return null} focus(){} remove(){this.isConnected=false}
}
const registry=new Map(), pages=[];
const main=new El('main');
const docListeners={};
global.document={
  head:new El('head'), body:new El('body'), readyState:'complete',
  getElementById:id=>{if(!registry.has(id)){const el=new El();el.id=id;registry.set(id,el)}return registry.get(id)},
  createElement:t=>new El(t),
  querySelector:sel=>sel==='main.main'||sel==='main'?main:null,
  querySelectorAll:sel=>sel==='.page'?pages:[],
  addEventListener:(t,fn)=>{(docListeners[t]=docListeners[t]||[]).push(fn)},
};
const store=new Map();
global.localStorage={getItem:k=>store.has(k)?store.get(k):null,setItem:(k,v)=>store.set(k,String(v)),removeItem:k=>store.delete(k)};
let online=true;
Object.defineProperty(global,'navigator',{value:{get onLine(){return online}},configurable:true});
global.getComputedStyle=()=>({display:'block',visibility:'visible',opacity:'1'});
global.FormData=class{constructor(form){this.m=form._data}get(k){return this.m.get(k)}getAll(k){return this.m.getAll?this.m.getAll(k):[this.m.get(k)].filter(x=>x!==undefined)}entries(){return this.m.entries()}};
global.FileReader=class{readAsDataURL(f){this.result='data:image/jpeg;base64,AAAA';setTimeout(()=>this.onload&&this.onload(),0)}};
global.Image=class{constructor(){this.width=800;this.height=600}set src(v){setTimeout(()=>this.onload&&this.onload(),0)}};
// canvas via document.createElement('canvas') -> El sem getContext/toBlob: remenda
const origCreate=global.document.createElement;
global.document.createElement=t=>{const el=origCreate(t);if(t==='canvas'){el.getContext=()=>({drawImage(){}});el.toBlob=cb=>cb(new Blob(['x'],{type:'image/jpeg'}));el.toDataURL=()=>'data:image/jpeg;base64,AAAA'}return el};

const winListeners={}; const toasts=[];
global.window=global;
global.addEventListener=(t,fn,cap)=>{(winListeners[t]=winListeners[t]||[]).push({fn,cap:!!cap})};
global.dispatchEvent=()=>true;
global.scrollTo=()=>{};
global.toast=m=>toasts.push(String(m));
global.sfConfirm=async()=>true;

// ---------- Supabase fake (SF_DATA) ----------
const A1='11111111-1111-4111-8111-111111111111', G1='22222222-2222-4222-8222-222222222222',
      C1='33333333-3333-4333-8333-333333333333', U1='44444444-4444-4444-8444-444444444444';
const tables={
  athletes:[{id:A1,name:'Atleta Um'}],
  player_game_stats:[{id:'55555555-5555-4555-8555-555555555555',athlete_id:A1,game_id:G1,game_date:'2026-12-10',points:12,assists:3,rebounds:5,steals:1,blocks:0,fouls:2,field_goals_made:5,field_goals_attempted:9,threes_made:2,threes_attempted:4,created_at:'2026-12-10T20:00:00Z'}],
  physical_assessments:[],training_plans:[],competitions:[{id:C1,title:'Copa Santa Força',season:'2026',format:'Pontos corridos',status:'Em andamento',teams:['Santa Força'],created_at:'2026-12-01T00:00:00Z'}],
  sf_reminders:[{id:'66666666-6666-4666-8666-666666666666',title:'Levar garrafa',kind:'Treinamento',remind_at:new Date().toISOString(),body:'',related:'',athlete_id:null,created_by:U1,created_at:new Date().toISOString()},
    {id:'77777777-7777-4777-8777-777777777777',title:'Lembrete vencido',kind:'Outro',remind_at:new Date().toISOString(),body:'',related:'',athlete_id:null,created_by:U1,created_at:new Date(Date.now()-25*3600*1000).toISOString()}],
  team_media:[],team_documents:[],game_score_events:[],exercise_library:[{id:'77777777-7777-4777-8777-777777777777',name:'Bandeja dos dois lados'}],
  games:[{id:G1,opponent:'Rival FC',game_date:'2026-12-14',game_time:'19:00',place:'Quadra',home_score:null,away_score:null,competition_id:null,status:'Agendada',current_period:'',live_base_home:null,live_base_away:null}],
};
let failPlans=false,failExerciseInsert=false; const failTables=new Set(); const removedFiles=[]; let signedCalls=0,uploadCalls=0;
const upsertAttempts=[]; // {table,id} de cada tentativa (inclusive recusada)
global.SF_DATA={
  _net(){if(!online)throw new Error('TypeError: Failed to fetch')},
  async list(table,opts={}){let rows=(tables[table]||[]).slice();
    for(const[k,v]of Object.entries(opts.filters||{}))rows=rows.filter(r=>r[k]===v);
    if(opts.order){const c=opts.order.column,dir=opts.order.ascending===false?-1:1;
      rows.sort((a,b)=>String(a[c]??'').localeCompare(String(b[c]??''))*dir)}
    const offset=opts.offset||0;
    if(opts.limit!=null)rows=rows.slice(offset,offset+opts.limit);
    else if(offset)rows=rows.slice(offset);
    return rows.map(r=>({...r}))},
  async upsert(table,row){this._net();upsertAttempts.push({table,id:row&&row.id});if(failTables.has(table)){const e=new Error('recusado '+table);e.code='42501';throw e}if(table==='exercise_library'&&failExerciseInsert){const e=new Error('upsert recusado');e.code='42501';throw e}if(table==='training_plans'&&failPlans){const e=new Error('permission denied');e.code='42501';throw e}
    const i=tables[table].findIndex(r=>r.id===row.id);if(i>=0)tables[table][i]={...row};else tables[table].push({...row});return[row]},
  async insert(table,row){this._net();if(table==='exercise_library'&&failExerciseInsert){const e=new Error('insert recusado');e.code='42501';throw e}tables[table].push({...row});return[row]},
  async update(table,id,changes){this._net();const r=tables[table].find(x=>x.id===id);if(!r){const e=new Error('no rows');e.code='SF_NO_ROWS';throw e}Object.assign(r,changes);return{...r}},
  async remove(table,id){this._net();const i=tables[table].findIndex(r=>r.id===id);if(i<0){const e=new Error('no rows');e.code='SF_NO_ROWS';throw e}tables[table].splice(i,1);return true},
  async removeWhere(table,filters){this._net();tables[table]=tables[table].filter(r=>!Object.entries(filters).every(([k,v])=>r[k]===v));return true},
  async subscribe(){return()=>{}},
  async uploadPrivate(file,folder){uploadCalls++;return{path:`${folder}/fake-${file.name}`,fileName:file.name,mimeType:file.type,fileSize:file.size}},
  async createSignedUrl(path){signedCalls++;return'https://signed.example/'+path+'?n='+signedCalls},
  async removePrivate(path){removedFiles.push(path);return true},
};
global.SF_AUTH_USER={id:U1,role:'admin',email:'adm@sf.example'};
global.SF_CLOUD_READY=true;
global.SF_APP_DATA={athletes:[{id:A1,name:'Atleta Um'}],trainings:[{id:'t1',name:'Treino A',date:'2026-12-15'}],attendance:{},
  games:[{id:G1,opponent:'Rival FC',date:'2026-12-14',time:'19:00',place:'Quadra',us:null,them:null,roster:''}]};
// legado local antigo
store.set('sf-competitions',JSON.stringify([{id:'legado1',title:'Copa antiga',season:'2025',format:'Amistosos',status:'Encerrada',teams:[]}]));
store.set('sf-player-stats',JSON.stringify([{id:'legado2',athleteId:A1,date:'2025-01-10',pts:10,ast:1,reb:2,stl:0,blk:0,fouls:0,fgm:4,fga:8,tpm:1,tpa:3}]));

eval(fs.readFileSync(__dirname+'/modules-v21.js','utf8'));

const content=id=>registry.get('sf-'+id+'-content').innerHTML;
async function fireWin(type){for(const l of winListeners[type]||[])await l.fn(new Event(type));await sleep(30)}
async function submit(kind,data){const form={dataset:{sfForm:kind},_data:new Map(Object.entries(data)),reset(){}};
  const ev={target:{closest:sel=>sel==='[data-sf-form]'?form:null},preventDefault(){}};
  for(const fn of docListeners.submit||[])await fn(ev);await sleep(20)}
async function clickAction(action,dataset={}){const b={dataset:{sfAction:action,...dataset}};
  const ev={target:{closest:sel=>sel==='[data-sf-action]'?b:null},preventDefault(){}};
  for(const fn of docListeners.click||[])await fn(ev);await sleep(20)}

(async()=>{
  await fireWin('sf:cloud-loaded'); await sleep(50);
  // 1 leitura da nuvem
  window.sfModulesV21.render('performance');
  assert(content('performance').includes('12'), 'stats da nuvem na tela');
  assert(content('performance').includes('Registrar desempenho'), 'ADM vê formulário');
  window.sfModulesV21.render('reminders');
  assert(content('reminders').includes('Levar garrafa'), 'lembrete da nuvem');
  assert(content('reminders').includes('Para toda a equipe'), 'destino do lembrete');
  assert(!content('reminders').includes('Lembrete vencido'), 'lembrete some após 24h');
  window.sfModulesV21.render('competitions');
  assert(content('competitions').includes('Copa Santa Força'), 'competição da nuvem');
  assert(content('competitions').includes('Vincular partida'), 'painel de vínculo');
  console.log('1 leitura nuvem OK');

  // 2 gravação online
  await submit('stats',{athleteId:A1,date:'2026-12-14',pts:'20',ast:'4',reb:'6',stl:'2',blk:'1',fouls:'1',fgm:'8',fga:'12',tpm:'2',tpa:'5',gameId:G1});
  assert.strictEqual(tables.player_game_stats.length,2,'stat gravada na nuvem');
  assert(toasts.some(t=>t.includes('salvo na nuvem')),'toast honesto nuvem');
  console.log('2 gravação online OK');

  // 3 offline -> fila pendente, depois sincroniza
  online=false;
  await submit('reminder',{title:'Offline teste',kind:'Outro',date:new Date(Date.now()+12*3600*1000).toISOString().slice(0,10),time:'10:00',related:'',athleteId:'',body:''});
  assert.strictEqual(tables.sf_reminders.length,2,'offline NÃO gravou na nuvem');
  assert.strictEqual(window.SF_MODULES_CLOUD.pending(),1,'pendente na fila');
  assert(toasts.some(t=>t.includes('pendente de sincronização')),'toast pendente');
  online=true; await fireWin('online'); await sleep(50);
  assert.strictEqual(tables.sf_reminders.length,3,'pendente sincronizou');
  assert.strictEqual(window.SF_MODULES_CLOUD.pending(),0,'fila vazia');
  console.log('3 offline/pendente OK');

  // 4 erro do servidor não vira fila nem sucesso
  failPlans=true;
  await submit('plan',{title:'Plano X',position:'Ala',goal:'Defesa',frequency:'3',sessions:'rotina',drills:[]});
  assert.strictEqual(tables.training_plans.length,0,'plano recusado não gravou');
  assert.strictEqual(window.SF_MODULES_CLOUD.pending(),0,'erro servidor não enfileira');
  assert(toasts.some(t=>t.includes('permission denied')),'erro visível');
  failPlans=false;
  await submit('plan',{title:'Plano X',position:'Ala',goal:'Defesa',frequency:'3',sessions:'rotina',drills:[]});
  assert.strictEqual(tables.training_plans.length,1,'plano gravou após liberar');
  console.log('4 erro servidor OK');

  // 5 vínculo competição + placar ao vivo + finalizar
  await submit('competition-link',{gameId:G1,competitionId:C1});
  assert.strictEqual(tables.games[0].competition_id,C1,'games.competition_id gravado');
  await submit('live-start',{gameId:G1,period:'1º quarto'});
  assert.strictEqual(tables.games[0].status,'Ao vivo','status ao vivo na nuvem');
  await clickAction('score-home',{points:'2'});
  await clickAction('score-home',{points:'3'});
  await clickAction('score-away',{points:'2'});
  assert.strictEqual(tables.game_score_events.length,3,'eventos de ponto na nuvem');
  window.sfModulesV21.render('live-score');
  assert(content('live-score').includes('<strong id="sfHomeScore">5</strong>'),'placar 5 na tela');
  // finalizar pelo listener de captura na janela
  const b={dataset:{sfAction:'finish-live'}};
  const ev={target:{closest:sel=>b},preventDefault(){},stopPropagation(){this.stopped=true}};
  for(const l of winListeners.click||[])if(l.cap)await l.fn(ev);
  await sleep(30);
  assert.strictEqual(tables.games[0].status,'Encerrada','finalizado na nuvem');
  assert.strictEqual(tables.games[0].home_score,5);assert.strictEqual(tables.games[0].away_score,2);
  assert.strictEqual(store.get('sf-live-match:'+U1),undefined,'live local limpo (chave por conta)');
  console.log('5 competição+placar OK');

  // 6 galeria vídeo + documento upload + exclusão com arquivo
  await submit('gallery-video',{title:'Melhores momentos',url:'https://youtu.be/abc'});
  assert.strictEqual(tables.team_media.length,1,'vídeo na nuvem');
  assert.strictEqual(tables.team_media[0].kind,'video');
  window.sfModulesV21.render('documents');
  const docInput=registry.get('sfDocumentFile');
  const file=new File(['pdf-content'],'regulamento.pdf',{type:'application/pdf'});
  for(const fn of (docInput.listeners.change||[]).slice())await fn({target:{files:[file],value:'x'}});
  await sleep(20);
  assert.strictEqual(tables.team_documents.length,1,'documento na nuvem');
  assert(content('documents').includes('https://signed.example/documents/fake-regulamento.pdf'),'link assinado');
  await clickAction('delete-document',{id:tables.team_documents[0].id});
  assert.strictEqual(tables.team_documents.length,0,'documento excluído');
  assert(removedFiles.length===1,'arquivo removido do bucket');
  console.log('6 galeria/documentos OK');

  window.sfModulesV21.render('gallery');
  const galInput=registry.get('sfGalleryFile');
  const img=new File(['img'],'treino.png',{type:'image/png'});
  for(const fn of (galInput.listeners.change||[]).slice())await fn({target:{files:[img],value:'x'}});
  await sleep(20);
  assert(tables.team_media.some(m=>m.kind==='image'&&m.storage_path),'foto na nuvem com storage_path');
  assert(content('gallery').includes('signed.example/gallery/'),'foto com URL assinada');
  console.log('6b foto galeria OK');

  // 6c estatísticas/avaliações: faltas, agilidade, observações, validações
  window.sfModulesV21.render('performance');
  assert(content('performance').includes('FALTAS'),'coluna de faltas no resumo');
  assert(content('performance').includes('1 faltas'),'faltas no lançamento recente');
  const statsBefore=tables.player_game_stats.length;
  await submit('stats',{athleteId:A1,date:'2999-01-01',pts:'1',ast:'0',reb:'0',stl:'0',blk:'0',fouls:'0',fgm:'0',fga:'0',tpm:'0',tpa:'0',gameId:''});
  assert.strictEqual(tables.player_game_stats.length,statsBefore,'estatística com data futura não salva');
  await submit('assessment',{athleteId:A1,date:'2026-12-14',height:'180',weight:'75',wingspan:'',vertical:'',sprint:'',agility:'4.25',notes:'Boa evolução no deslocamento lateral.'});
  assert.strictEqual(tables.physical_assessments.length,1,'avaliação gravada');
  window.sfModulesV21.render('assessments');
  assert(content('assessments').includes('Agilidade 4.25 s'),'agilidade exibida');
  assert(content('assessments').includes('Boa evolução no deslocamento lateral.'),'observações exibidas');
  await submit('assessment',{athleteId:A1,date:'2026-12-14',height:'',weight:'',wingspan:'',vertical:'',sprint:'',agility:'',notes:''});
  assert.strictEqual(tables.physical_assessments.length,1,'avaliação vazia não salva');
  assert(toasts.some(t=>t.includes('Avaliação vazia')),'aviso de avaliação vazia');
  await submit('assessment',{athleteId:A1,date:'2999-01-01',height:'180',weight:'',wingspan:'',vertical:'',sprint:'',agility:'',notes:''});
  assert.strictEqual(tables.physical_assessments.length,1,'avaliação futura não salva');
  console.log('6c estatísticas/avaliações OK');

  // 6d exercícios: HTTPS, tamanho e sem arquivo órfão
  const exBefore=tables.exercise_library.length,upBefore=uploadCalls;
  await submit('exercise',{name:'Teste HTTP',modality:'Basquete',category:'Drible',duration:'10 min',positions:'Todas',description:'desc',videoUrl:'http://exemplo.com/v.mp4',videoFile:{name:'v.mp4',size:1000,type:'video/mp4'}});
  assert.strictEqual(tables.exercise_library.length,exBefore,'exercício http não salva');
  assert.strictEqual(uploadCalls,upBefore,'http recusado antes do upload (sem órfão)');
  await submit('exercise',{name:'Teste grande',modality:'Basquete',category:'Drible',duration:'10 min',positions:'Todas',description:'desc',videoUrl:'',videoFile:{name:'v.mp4',size:51*1024*1024,type:'video/mp4'}});
  assert.strictEqual(uploadCalls,upBefore,'vídeo >50MB recusado antes do upload');
  failExerciseInsert=true;
  const removedBefore=removedFiles.length;
  await submit('exercise',{name:'Teste órfão',modality:'Basquete',category:'Drible',duration:'10 min',positions:'Todas',description:'desc',videoUrl:'https://exemplo.com/v',videoFile:{name:'orfao.mp4',size:1000,type:'video/mp4'}});
  failExerciseInsert=false;
  assert.strictEqual(tables.exercise_library.length,exBefore,'gravação falhou, exercício não salva');
  assert(!removedFiles.slice(removedBefore).includes('exercise-videos/fake-orfao.mp4'),'vídeo fica guardado para a retentativa idempotente');
  const upRetry=uploadCalls;
  await submit('exercise',{name:'Teste órfão',modality:'Basquete',category:'Drible',duration:'10 min',positions:'Todas',description:'desc',videoUrl:'https://exemplo.com/v',videoFile:{name:'orfao.mp4',size:1000,type:'video/mp4'}});
  assert.strictEqual(tables.exercise_library.length,exBefore+1,'retentativa salva uma única vez (mesmo UUID)');
  assert.strictEqual(uploadCalls,upRetry,'retentativa reaproveita o vídeo já enviado, sem duplicar upload');
  tables.exercise_library=tables.exercise_library.filter(x=>x.name!=='Teste órfão');
  await submit('exercise',{name:'Teste HTTPS',modality:'Basquete',category:'Drible',duration:'10 min',positions:'Todas',description:'desc',videoUrl:'https://exemplo.com/v',videoFile:{name:'',size:0,type:''}});
  assert.strictEqual(tables.exercise_library.length,exBefore+1,'exercício https salva');
  console.log('6d exercícios OK');

  // 6e URL assinada renova (re-assina) sem recarregar o app
  const signedBefore=signedCalls;
  await window.SF_MODULES_CLOUD.refreshSigned(true);
  assert(signedCalls>signedBefore,'refreshSigned re-assinou galeria/documentos');
  window.sfModulesV21.render('gallery');
  assert(content('gallery').includes('signed.example/gallery/'),'foto segue com URL assinada após renovar');
  console.log('6e renovação de URL assinada OK');

  // 6f paginação além de 500 registros
  for(let i=0;i<501;i++)tables.team_media.push({id:'aaaaaaaa-aaaa-4aaa-8aaa-'+String(i).padStart(12,'0'),kind:'video',external_url:'https://youtu.be/x'+i,file_name:'Video '+i,caption:'Video '+i,storage_path:null,created_at:'2026-12-01T00:00:00Z'});
  await window.SF_MODULES_CLOUD.reload(); await sleep(50);
  window.sfModulesV21.render('gallery');
  assert(content('gallery').includes('Video 0'),'registro além dos 500 mais recentes aparece (paginação)');
  assert(content('gallery').includes('Video 500'),'registro mais recente aparece');
  console.log('6f paginação OK');

  // 7 legado local -> nuvem (ação explícita)
  const before=tables.competitions.length+tables.player_game_stats.length;
  await clickAction('migrate-legacy');
  await sleep(50);
  assert.strictEqual(tables.competitions.length+tables.player_game_stats.length,before+2,'legado enviado');
  assert(tables.competitions.some(c=>c.title==='Copa antiga'),'competição legada na nuvem');
  console.log('7 legado OK');

  // 8 atleta: leitura sem formulário/excluir
  global.SF_AUTH_USER={id:'99999999-9999-4999-8999-999999999999',role:'student',athleteId:A1,email:'atleta@sf.example'};
  await fireWin('sf:signed-out'); await fireWin('sf:cloud-loaded'); await sleep(50);
  window.sfModulesV21.render('performance');
  assert(!content('performance').includes('Registrar desempenho'),'atleta sem formulário');
  assert(!content('performance').includes('delete-stat'),'atleta sem excluir');
  assert(content('performance').includes('12'),'atleta lê estatísticas');
  window.sfModulesV21.render('live-score');
  assert(!content('live-score').includes('score-home'),'atleta sem controles de placar');
  window.sfModulesV21.render('sports-hub');
  assert(content('sports-hub').includes('Estatísticas individuais'),'hub do atleta com módulos');
  console.log('8 atleta leitura OK');


  // 9 volta p/ ADM: flush não trava em recusa do servidor
  global.SF_AUTH_USER={id:U1,role:'admin',email:'adm@sf.example'};
  await fireWin('sf:signed-out'); await fireWin('sf:cloud-loaded'); await sleep(50);
  assert(store.has('sf-cache-sf-reminders:'+U1),'cache com uid');
  assert(!store.has('sf-cache-sf-reminders'),'cache global antigo removido');
  online=false;
  await submit('reminder',{title:'Fila A',kind:'Outro',date:new Date(Date.now()+12*3600*1000).toISOString().slice(0,10),time:'10:00',related:'',athleteId:'',body:''});
  await submit('plan',{title:'Plano recusado',position:'Ala',goal:'Defesa',frequency:'3',sessions:'x',drills:[]});
  await submit('competition',{title:'Copa Fila',season:'2026',format:'Amistosos',status:'Programada',teams:'Santa Força'});
  assert.strictEqual(window.SF_MODULES_CLOUD.pending(),3,'3 na fila da conta');
  online=true; failTables.add('training_plans');
  await window.SF_MODULES_CLOUD.flush(); await sleep(20);
  assert(tables.sf_reminders.some(r=>r.title==='Fila A'),'flush seguiu apos recusa (lembrete)');
  assert(tables.competitions.some(c=>c.title==='Copa Fila'),'flush seguiu apos recusa (competicao)');
  assert.strictEqual(window.SF_MODULES_CLOUD.pending(),0,'fila destravada');
  assert.strictEqual(window.SF_MODULES_CLOUD.failed(),1,'recusada virou falha');
  window.sfModulesV21.render('sports-hub');
  assert(content('sports-hub').includes('recusada(s) pelo servidor'),'falha visivel');
  assert(content('sports-hub').includes('discard-failed'),'falha descartavel');
  const failedId=JSON.parse(store.get('sf-modules-failed-v1:'+U1))[0].qid;
  failTables.delete('training_plans');
  await clickAction('retry-failed',{id:failedId}); await sleep(50);
  assert(tables.training_plans.some(x=>x.title==='Plano recusado'),'retry enviou');
  assert.strictEqual(window.SF_MODULES_CLOUD.failed(),0,'falha limpa apos retry');
  console.log('9 flush sem travar + falha visivel/retry OK');

  // 10 teto 200: bloqueia sem descartar
  const full=Array.from({length:200},(_,i)=>({op:'upsert',table:'competitions',row:{id:'q'+i},label:'x',qid:'q'+i,queuedAt:'2026-01-01'}));
  store.set('sf-modules-pending-v1:'+U1,JSON.stringify(full));
  online=false; const toastsBefore=toasts.length;
  await submit('reminder',{title:'Nao cabe',kind:'Outro',date:new Date(Date.now()+12*3600*1000).toISOString().slice(0,10),time:'10:00',related:'',athleteId:'',body:''});
  const qAfter=JSON.parse(store.get('sf-modules-pending-v1:'+U1));
  assert.strictEqual(qAfter.length,200,'nada descartado nem adicionado');
  assert.strictEqual(qAfter[0].qid,'q0','mais antiga preservada');
  assert(toasts.slice(toastsBefore).some(t=>t.includes('Fila offline cheia')),'aviso claro de bloqueio');
  assert(!tables.sf_reminders.some(r=>r.title==='Nao cabe'),'bloqueada nao salvou');
  store.delete('sf-modules-pending-v1:'+U1); online=true;
  console.log('10 teto 200 sem descarte OK');

  // 11 fila/cache por conta + migracao da fila antiga com dono
  store.set('sf-modules-pending-v1',JSON.stringify([{op:'upsert',table:'competitions',row:{id:'old1',title:'De outra conta',created_by:'outro-uid'},label:'competicao',queuedAt:'2026-01-01'}]));
  global.SF_AUTH_USER={id:'99999999-9999-4999-8999-999999999999',role:'student',athleteId:A1,email:'atleta@sf.example'};
  await fireWin('sf:signed-out'); await fireWin('sf:cloud-loaded'); await sleep(50);
  assert.strictEqual(window.SF_MODULES_CLOUD.pending(),0,'atleta nao ve fila do ADM');
  assert(store.has('sf-modules-pending-v1'),'fila antiga de outro dono preservada');
  assert(store.has('sf-cache-sf-reminders:99999999-9999-4999-8999-999999999999'),'cache do atleta separado');
  console.log('11 por conta OK');

  // 12 legado: sem duplicar, sem reviver lembrete vencido
  global.SF_AUTH_USER={id:U1,role:'admin',email:'adm@sf.example'};
  await fireWin('sf:signed-out'); await fireWin('sf:cloud-loaded'); await sleep(50);
  const today=new Date().toISOString().slice(0,10);
  store.set('sf-reminders',JSON.stringify([
    {id:'leg-vencido',title:'Vencido legado',kind:'Outro',date:'2020-01-01',time:'09:00',createdAt:new Date(Date.now()-48*3600*1000).toISOString()},
    {id:'leg-vivo',title:'Vivo legado',kind:'Outro',date:today,time:'23:59',createdAt:new Date().toISOString()}]));
  store.set('sf-competitions',JSON.stringify([{id:'leg-dup',title:'Copa dup',season:'2025',format:'Amistosos',status:'Encerrada',teams:[]},{id:'leg-dup',title:'Copa dup',season:'2025',format:'Amistosos',status:'Encerrada',teams:[]}]));
  await clickAction('migrate-legacy'); await sleep(50);
  assert(!tables.sf_reminders.some(r=>r.title==='Vencido legado'),'vencido nao revivido');
  assert.strictEqual(tables.sf_reminders.filter(r=>r.title==='Vivo legado').length,1,'vivo migrou 1x');
  assert.strictEqual(tables.competitions.filter(c=>c.title==='Copa dup').length,1,'duplicado local nao duplicou');
  store.delete('sf-modules-legacy-migrated'); // perde o marcador: id deterministico protege
  await clickAction('migrate-legacy'); await sleep(50);
  assert.strictEqual(tables.sf_reminders.filter(r=>r.title==='Vivo legado').length,1,'sem marcador nao duplica lembrete');
  assert.strictEqual(tables.competitions.filter(c=>c.title==='Copa dup').length,1,'sem marcador nao duplica competicao');
  console.log('12 legado idempotente OK');

  // 13 fila obsoleta: flush confere o servidor antes de aplicar
  const pendingStoreKey='sf-modules-pending-v1:'+U1, failedStoreKey='sf-modules-failed-v1:'+U1;
  const queueOps=ops=>store.set(pendingStoreKey,JSON.stringify(ops));
  const failedList=()=>JSON.parse(store.get(failedStoreKey)||'[]');
  async function discardAllFailed(){for(const op of failedList())await clickAction('discard-failed',{id:op.qid});await sleep(20)}
  assert.strictEqual(tables.games[0].status,'Encerrada','pré-condição: jogo finalizado');
  const eventsBefore13=tables.game_score_events.length;
  queueOps([
    {op:'upsert',table:'game_score_events',row:{id:'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa01',game_id:G1,side:'home',points:2,period:'4º quarto',recorded_by:U1},label:'ponto do placar ao vivo',qid:'op-ponto-obsoleto',queuedAt:new Date().toISOString()},
    {op:'update',table:'games',id:G1,changes:{home_score:7,away_score:2,current_period:'4º quarto',status:'Ao vivo'},label:'placar no evento',qid:'op-espelho-obsoleto',queuedAt:new Date().toISOString()},
  ]);
  await window.SF_MODULES_CLOUD.flush(); await sleep(20);
  assert.strictEqual(tables.games[0].status,'Encerrada','espelho pendente NÃO reabriu jogo finalizado');
  assert.strictEqual(tables.games[0].home_score,5,'resultado final intacto');
  assert.strictEqual(tables.game_score_events.length,eventsBefore13,'ponto pendente não entrou em jogo finalizado');
  assert.strictEqual(window.SF_MODULES_CLOUD.pending(),0,'obsoletas saíram da fila');
  assert.strictEqual(window.SF_MODULES_CLOUD.failed(),2,'obsoletas viraram falha visível');
  assert(failedList().every(op=>op.errorCode==='SF_OBSOLETE'),'falhas marcadas como obsoletas');
  assert(toasts.some(t=>t.includes('ficou obsoleta')),'aviso honesto de obsolescência');
  // "Tentar de novo" sem confirmar o conflito não reaplica nada
  global.sfConfirm=async()=>false;
  await clickAction('retry-failed',{id:'op-espelho-obsoleto'}); await sleep(20);
  assert.strictEqual(tables.games[0].status,'Encerrada','retry sem confirmação não reabriu o jogo');
  assert.strictEqual(window.SF_MODULES_CLOUD.failed(),2,'obsoleta continua na lista de falhas');
  global.sfConfirm=async()=>true;
  await discardAllFailed();
  assert.strictEqual(window.SF_MODULES_CLOUD.failed(),0,'falhas descartadas');
  console.log('13a placar obsoleto não ressuscita jogo OK');

  // registro já confirmado e apagado em outro aparelho não é recriado
  await submit('plan',{title:'Plano diário',position:'Ala',goal:'Defesa',frequency:'2',sessions:'x',drills:[]});
  const diarioRow={...tables.training_plans.find(x=>x.title==='Plano diário')};
  assert(diarioRow.id,'plano gravado online');
  tables.training_plans=tables.training_plans.filter(x=>x.id!==diarioRow.id); // apagado em outro aparelho
  queueOps([{op:'upsert',intent:'create',table:'training_plans',row:diarioRow,label:'Plano',qid:'op-recriar-apagado',queuedAt:new Date().toISOString()}]);
  await window.SF_MODULES_CLOUD.flush(); await sleep(20);
  assert(!tables.training_plans.some(x=>x.id===diarioRow.id),'apagado NÃO foi recriado pelo flush');
  assert.strictEqual(window.SF_MODULES_CLOUD.failed(),1,'recriação virou falha obsoleta');
  await discardAllFailed();
  console.log('13b registro apagado não é recriado OK');

  // lembrete vencido na fila, exclusão já cumprida e competição apagada
  queueOps([
    {op:'upsert',intent:'create',table:'sf_reminders',row:{id:'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb01',title:'Lembrete velho da fila',kind:'Outro',remind_at:new Date().toISOString(),body:'',related:'',athlete_id:null,created_by:U1},label:'Lembrete',qid:'op-lembrete-vencido',queuedAt:new Date(Date.now()-25*3600*1000).toISOString()},
    {op:'remove',table:'competitions',id:'cccccccc-cccc-4ccc-8ccc-cccccccccc01',label:'Competição',qid:'op-excluir-ja-apagado',queuedAt:new Date().toISOString()},
    {op:'update',table:'games',id:G1,changes:{competition_id:'dddddddd-dddd-4ddd-8ddd-dddddddddd01'},baseCompetitionId:C1,label:'vínculo partida-competição',qid:'op-vinculo-apagado',queuedAt:new Date().toISOString()},
  ]);
  await window.SF_MODULES_CLOUD.flush(); await sleep(20);
  assert(!tables.sf_reminders.some(r=>r.title==='Lembrete velho da fila'),'lembrete vencido na fila não reviveu');
  assert.strictEqual(tables.games[0].competition_id,C1,'vínculo com competição apagada não aplicado');
  assert.strictEqual(window.SF_MODULES_CLOUD.pending(),0,'fila esvaziou');
  assert.strictEqual(window.SF_MODULES_CLOUD.failed(),2,'só lembrete e vínculo falharam (exclusão já cumprida concluiu)');
  await discardAllFailed();
  console.log('13c lembrete vencido/vínculo obsoleto/exclusão cumprida OK');

  // início de placar pendente em jogo finalizado; espelho recalculado
  queueOps([{op:'update',table:'games',id:G1,changes:{status:'Ao vivo',current_period:'1º quarto',live_base_home:5,live_base_away:2,home_score:5,away_score:2},label:'início do placar ao vivo',qid:'op-inicio-obsoleto',queuedAt:new Date().toISOString()}]);
  await window.SF_MODULES_CLOUD.flush(); await sleep(20);
  assert.strictEqual(tables.games[0].status,'Encerrada','início pendente não reabriu jogo finalizado');
  assert.strictEqual(window.SF_MODULES_CLOUD.failed(),1,'início obsoleto virou falha');
  await discardAllFailed();
  Object.assign(tables.games[0],{status:'Ao vivo',live_base_home:0,live_base_away:0,home_score:3,away_score:0,current_period:'2º quarto'});
  queueOps([{op:'update',table:'games',id:G1,changes:{home_score:3,away_score:0,current_period:'1º quarto',status:'Ao vivo'},label:'placar no evento',qid:'op-espelho-velho',queuedAt:new Date().toISOString()}]);
  await window.SF_MODULES_CLOUD.flush(); await sleep(20);
  assert.strictEqual(tables.games[0].home_score,5,'espelho recalculado da base+eventos, sem total velho');
  assert.strictEqual(tables.games[0].away_score,2,'espelho visitante recalculado');
  assert.strictEqual(tables.games[0].current_period,'2º quarto','período atual do servidor preservado');
  Object.assign(tables.games[0],{status:'Encerrada',live_base_home:null,live_base_away:null,home_score:5,away_score:2});
  console.log('13d início obsoleto + espelho recalculado OK');

  // criação nova aplica; mesma operação de novo não duplica nem sobrescreve edição
  const copaFlush={id:'eeeeeeee-eeee-4eee-8eee-eeeeeeeeee01',title:'Copa Flush',season:'2026',format:'Amistosos',status:'Programada',teams:['Santa Força']};
  queueOps([{op:'upsert',intent:'create',table:'competitions',row:copaFlush,label:'Competição',qid:'op-copa-flush',queuedAt:new Date().toISOString()}]);
  await window.SF_MODULES_CLOUD.flush(); await sleep(20);
  assert.strictEqual(tables.competitions.filter(c=>c.id===copaFlush.id).length,1,'criação pendente aplicou');
  queueOps([{op:'upsert',intent:'create',table:'competitions',row:copaFlush,label:'Competição',qid:'op-copa-flush-2',queuedAt:new Date().toISOString()}]);
  await window.SF_MODULES_CLOUD.flush(); await sleep(20);
  assert.strictEqual(tables.competitions.filter(c=>c.id===copaFlush.id).length,1,'mesma criação não duplicou');
  assert.strictEqual(window.SF_MODULES_CLOUD.failed(),0,'já aplicada conclui sem falha');
  queueOps([{op:'upsert',intent:'create',table:'competitions',row:{...copaFlush,title:'Título velho'},label:'Competição',qid:'op-copa-conflito',queuedAt:new Date().toISOString()}]);
  await window.SF_MODULES_CLOUD.flush(); await sleep(20);
  assert.strictEqual(tables.competitions.find(c=>c.id===copaFlush.id).title,'Copa Flush','edição atual não foi sobrescrita');
  assert.strictEqual(window.SF_MODULES_CLOUD.failed(),1,'conflito virou falha obsoleta');
  await discardAllFailed();
  console.log('13e criação idempotente/conflito OK');

  // 14 UUID estável por formulário: erro + retentativa = mesmo id, 1 registro
  const attemptsFor=table=>upsertAttempts.filter(a=>a.table===table).map(a=>a.id);
  async function stableDraft(kind,data,table,countFn){
    failTables.add(table);
    const before=countFn();
    await submit(kind,data);
    assert.strictEqual(countFn(),before,kind+' recusado não gravou');
    failTables.delete(table);
    await submit(kind,data);
    assert.strictEqual(countFn(),before+1,kind+' retentativa gravou uma vez');
    const attempts=attemptsFor(table);
    assert.strictEqual(attempts[attempts.length-1],attempts[attempts.length-2],kind+' reutilizou o mesmo UUID na retentativa');
    return attempts[attempts.length-1];
  }
  await stableDraft('stats',{athleteId:A1,date:'2026-12-14',pts:'9',ast:'1',reb:'2',stl:'0',blk:'0',fouls:'0',fgm:'4',fga:'7',tpm:'1',tpa:'2',gameId:G1},'player_game_stats',()=>tables.player_game_stats.length);
  await stableDraft('assessment',{athleteId:A1,date:'2026-12-14',height:'181',weight:'76',wingspan:'',vertical:'',sprint:'',agility:'',notes:''},'physical_assessments',()=>tables.physical_assessments.length);
  const planDraftId=await stableDraft('plan',{title:'Plano estável',position:'Pivô',goal:'Defesa',frequency:'3',sessions:'rotina',drills:[]},'training_plans',()=>tables.training_plans.length);
  await stableDraft('competition',{title:'Copa Estável',season:'2026',format:'Amistosos',status:'Programada',teams:'Santa Força'},'competitions',()=>tables.competitions.length);
  await stableDraft('gallery-video',{title:'Vídeo estável',url:'https://youtu.be/estavel'},'team_media',()=>tables.team_media.length);
  await stableDraft('reminder',{title:'Lembrete estável',kind:'Outro',date:new Date(Date.now()+12*3600*1000).toISOString().slice(0,10),time:'10:00',related:'',athleteId:'',body:''},'sf_reminders',()=>tables.sf_reminders.length);
  // depois do sucesso, o próximo envio é registro novo (UUID novo)
  const plansBefore14=tables.training_plans.length;
  await submit('plan',{title:'Plano estável',position:'Pivô',goal:'Defesa',frequency:'3',sessions:'rotina',drills:[]});
  assert.strictEqual(tables.training_plans.length,plansBefore14+1,'novo envio após sucesso cria outro registro');
  const planAttempts=attemptsFor('training_plans');
  assert.notStrictEqual(planAttempts[planAttempts.length-1],planDraftId,'UUID do rascunho limpo após sucesso');
  console.log('14 UUID estável por formulário OK');

  // 15 galeria/documentos: retry reaproveita upload+id; trocar limpa órfão
  const lastChangeHandler=id=>{const ls=registry.get(id).listeners.change||[];return ls[ls.length-1]};
  window.sfModulesV21.render('documents');
  const docHandler=lastChangeHandler('sfDocumentFile');
  const ataFile=new File(['conteudo da ata'],'ata.pdf',{type:'application/pdf'});
  failTables.add('team_documents');
  const upBefore15=uploadCalls,removedBefore15=removedFiles.length,docsBefore15=tables.team_documents.length;
  await docHandler({target:{files:[ataFile],value:'x'}}); await sleep(20);
  assert.strictEqual(uploadCalls,upBefore15+1,'documento subiu uma vez');
  assert.strictEqual(tables.team_documents.length,docsBefore15,'registro recusado não gravou');
  assert.strictEqual(removedFiles.length,removedBefore15,'arquivo NÃO foi apagado na falha do registro');
  assert(toasts.some(t=>t.includes('MESMO documento')),'aviso para selecionar o mesmo documento');
  failTables.delete('team_documents');
  await docHandler({target:{files:[ataFile],value:'x'}}); await sleep(20);
  assert.strictEqual(uploadCalls,upBefore15+1,'retentativa não subiu o documento de novo');
  assert.strictEqual(tables.team_documents.filter(d=>d.file_name==='ata.pdf').length,1,'documento gravado uma única vez');
  const docAttempts=attemptsFor('team_documents');
  assert.strictEqual(docAttempts[docAttempts.length-1],docAttempts[docAttempts.length-2],'mesmo UUID do documento na retentativa');
  console.log('15a documento reaproveita upload OK');

  window.sfModulesV21.render('gallery');
  const galHandler=lastChangeHandler('sfGalleryFile');
  const fotoA=new File(['img-a'],'treino-a.png',{type:'image/png'});
  const fotoB=new File(['img-b'],'treino-b.png',{type:'image/png'});
  failTables.add('team_media');
  const upBefore15b=uploadCalls;
  await galHandler({target:{files:[fotoA],value:'x'}}); await sleep(20);
  assert.strictEqual(uploadCalls,upBefore15b+1,'foto A subiu uma vez');
  assert(!tables.team_media.some(m=>m.caption==='treino-a.png'),'foto A sem registro confirmado');
  await galHandler({target:{files:[fotoB],value:'x'}}); await sleep(20);
  assert.strictEqual(uploadCalls,upBefore15b+2,'foto B subiu');
  assert(removedFiles.includes('gallery/fake-treino-a.jpg'),'órfão da foto A limpo ao trocar de arquivo');
  assert(!tables.team_media.some(m=>m.caption==='treino-b.png'),'foto B ainda sem registro');
  failTables.delete('team_media');
  await galHandler({target:{files:[fotoB],value:'x'}}); await sleep(20);
  assert.strictEqual(uploadCalls,upBefore15b+2,'retentativa da foto B não subiu de novo');
  assert.strictEqual(tables.team_media.filter(m=>m.caption==='treino-b.png').length,1,'foto B gravada uma única vez');
  const mediaAttempts=attemptsFor('team_media');
  assert.strictEqual(mediaAttempts[mediaAttempts.length-1],mediaAttempts[mediaAttempts.length-2],'mesmo UUID da foto na retentativa');
  console.log('15b galeria reaproveita upload + limpa órfão OK');

  // 16 limpezas: caso morto ask-assistant e reset duplicado
  const modulesSource=fs.readFileSync(__dirname+'/modules-v21.js','utf8');
  assert(!modulesSource.includes('ask-assistant'),'ask-assistant removido (sem botão)');
  assert.strictEqual((modulesSource.match(/cloudState\.userKey!==userKey/g)||[]).length,1,'reset de conta sem linha duplicada');
  console.log('16 limpezas OK');

  // 17 placar RPC: total do servidor + timeout sem dobrar (UUID do toque)
  const rpcCalls=[]; let rpcPointMode='ok', rpcExtraHome=0;
  global.SF_DATA.rpc=async(fn,args)=>{
    rpcCalls.push({fn,args:{...args}});
    const g=tables.games[0];
    if(fn==='sf_score_start'){
      tables.game_score_events=[];
      g.status='Ao vivo';g.live_base_home=g.home_score;g.live_base_away=g.away_score;
      g.current_period=args.p_period;
      return[{game_id:g.id,status:g.status,home_score:g.home_score,away_score:g.away_score,
        current_period:g.current_period,live_base_home:g.live_base_home,live_base_away:g.live_base_away}];
    }
    if(fn==='sf_score_point'){
      if(rpcPointMode==='timeout-before-record'){
        rpcPointMode='ok';
        const e=new Error('Tempo esgotado aguardando o servidor.');e.code='SF_TIMEOUT';throw e;
      }
      if(rpcExtraHome){ // ponto de outro aparelho chegou antes do nosso
        tables.game_score_events.push({id:'99999999-9999-4999-8999-999999999991',game_id:g.id,side:'home',points:rpcExtraHome,period:args.p_period,recorded_by:U1});
        g.home_score+=rpcExtraHome;rpcExtraHome=0;
      }
      const ex=tables.game_score_events.find(e=>e.id===args.p_event_id);
      if(!ex){
        tables.game_score_events.push({id:args.p_event_id,game_id:args.p_game_id,side:args.p_side,points:args.p_points,period:args.p_period,recorded_by:U1});
        if(args.p_side==='home')g.home_score+=args.p_points;else g.away_score+=args.p_points;
      }
      if(rpcPointMode==='timeout-after-record'){ // gravou, resposta se perdeu
        rpcPointMode='ok';
        const e=new Error('Tempo esgotado aguardando o servidor.');e.code='SF_TIMEOUT';throw e;
      }
      return[{event_id:args.p_event_id,game_id:g.id,status:g.status,home_score:g.home_score,
        away_score:g.away_score,current_period:g.current_period,duplicated:!!ex}];
    }
    if(fn==='sf_score_finish'){
      g.status='Encerrada';
      return[{game_id:g.id,status:g.status,home_score:g.home_score,away_score:g.away_score,current_period:g.current_period}];
    }
    throw new Error('rpc inesperada '+fn);
  };
  assert.strictEqual(tables.games[0].status,'Encerrada','pré-condição 17: jogo encerrado 5x2');
  await submit('live-start',{gameId:G1,period:'1º quarto'});
  assert.strictEqual(tables.games[0].status,'Ao vivo','RPC start reabriu o placar');
  window.sfModulesV21.render('live-score');
  assert(content('live-score').includes('<strong id="sfHomeScore">5</strong>'),'base da RPC na tela (5)');
  // total devolvido pela RPC manda: outro aparelho +3, nosso toque +2 => 10, não 7
  rpcExtraHome=3;
  await clickAction('score-home',{points:'2'});
  window.sfModulesV21.render('live-score');
  assert(content('live-score').includes('<strong id="sfHomeScore">10</strong>'),'tela usa total da RPC (10), não soma local (7)');
  // timeout DEPOIS de gravar: ponto vai para a fila com o mesmo UUID
  rpcPointMode='timeout-after-record';
  await clickAction('score-away',{points:'2'});
  const timeoutCall=rpcCalls[rpcCalls.length-1];
  assert.strictEqual(timeoutCall.fn,'sf_score_point');
  const fila17=JSON.parse(store.get(pendingStoreKey)||'[]');
  assert(fila17.some(op=>op.table==='game_score_events'&&op.row.id===timeoutCall.args.p_event_id),
    'ponto sem confirmação guardado na fila com o UUID do toque');
  assert(toasts.some(t=>t.includes('sem confirmação do servidor')&&t.includes('sem dobrar')),
    'aviso honesto de ponto sem confirmação');
  window.sfModulesV21.render('live-score');
  assert(content('live-score').includes('<strong id="sfAwayScore">4</strong>'),'ponto pendente aparece na tela (4)');
  // próximo toque sincroniza o pendente antes: não dobra o ponto do timeout
  await clickAction('score-home',{points:'1'});
  assert.strictEqual(tables.game_score_events.filter(e=>e.id===timeoutCall.args.p_event_id).length,1,
    'ponto do timeout entrou uma vez só no servidor');
  assert.strictEqual(window.SF_MODULES_CLOUD.pending(),0,'fila esvaziou após sincronizar');
  window.sfModulesV21.render('live-score');
  assert(content('live-score').includes('<strong id="sfHomeScore">11</strong>'),'placar 11 após sincronizar');
  assert(content('live-score').includes('<strong id="sfAwayScore">4</strong>'),'visitante segue 4 (sem dobrar)');
  // timeout ANTES de gravar: fila aplica depois, uma vez, com o mesmo UUID
  rpcPointMode='timeout-before-record';
  await clickAction('score-away',{points:'3'});
  const timeoutCall2=rpcCalls[rpcCalls.length-1];
  assert(!tables.game_score_events.some(e=>e.id===timeoutCall2.args.p_event_id),
    'timeout antes de gravar: ponto ainda não está no servidor');
  await clickAction('score-home',{points:'1'});
  assert.strictEqual(tables.game_score_events.filter(e=>e.id===timeoutCall2.args.p_event_id).length,1,
    'ponto da fila aplicado uma vez só, mesmo UUID');
  assert.strictEqual(window.SF_MODULES_CLOUD.pending(),0,'fila esvaziou de novo');
  window.sfModulesV21.render('live-score');
  assert(content('live-score').includes('<strong id="sfHomeScore">12</strong>'),'placar final na tela 12');
  assert(content('live-score').includes('<strong id="sfAwayScore">7</strong>'),'visitante final na tela 7');
  // finalizar usa o total da RPC
  const b17={dataset:{sfAction:'finish-live'}};
  const ev17={target:{closest:sel=>b17},preventDefault(){},stopPropagation(){}};
  for(const l of winListeners.click||[])if(l.cap)await l.fn(ev17);
  await sleep(30);
  assert.strictEqual(tables.games[0].status,'Encerrada','finalizado via RPC');
  assert.strictEqual(tables.games[0].home_score,12);assert.strictEqual(tables.games[0].away_score,7);
  console.log('17 placar RPC idempotente + total do servidor OK');

  console.log('\nTODOS OS TESTES PASSARAM');
})().catch(e=>{console.error('FALHOU:',e);process.exit(1)});
