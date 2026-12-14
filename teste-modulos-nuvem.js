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
  player_game_stats:[{id:'55555555-5555-4555-8555-555555555555',athlete_id:A1,game_id:G1,game_date:'2026-12-10',points:12,assists:3,rebounds:5,steals:1,blocks:0,fouls:2,field_goals_made:5,field_goals_attempted:9,threes_made:2,threes_attempted:4,created_at:'2026-12-10T20:00:00Z'}],
  physical_assessments:[],training_plans:[],competitions:[{id:C1,title:'Copa Santa Força',season:'2026',format:'Pontos corridos',status:'Em andamento',teams:['Santa Força'],created_at:'2026-12-01T00:00:00Z'}],
  sf_reminders:[{id:'66666666-6666-4666-8666-666666666666',title:'Levar garrafa',kind:'Treinamento',remind_at:new Date().toISOString(),body:'',related:'',athlete_id:null,created_by:U1,created_at:new Date().toISOString()},
    {id:'77777777-7777-4777-8777-777777777777',title:'Lembrete vencido',kind:'Outro',remind_at:new Date().toISOString(),body:'',related:'',athlete_id:null,created_by:U1,created_at:new Date(Date.now()-25*3600*1000).toISOString()}],
  team_media:[],team_documents:[],game_score_events:[],exercise_library:[{id:'77777777-7777-4777-8777-777777777777',name:'Bandeja dos dois lados'}],
  games:[{id:G1,opponent:'Rival FC',game_date:'2026-12-14',game_time:'19:00',place:'Quadra',home_score:null,away_score:null,competition_id:null,status:'Agendada',current_period:'',live_base_home:null,live_base_away:null}],
};
let failPlans=false; const removedFiles=[];
global.SF_DATA={
  _net(){if(!online)throw new Error('TypeError: Failed to fetch')},
  async list(table,opts={}){let rows=(tables[table]||[]).slice();
    for(const[k,v]of Object.entries(opts.filters||{}))rows=rows.filter(r=>r[k]===v);
    return rows.map(r=>({...r}))},
  async upsert(table,row){this._net();if(table==='training_plans'&&failPlans){const e=new Error('permission denied');e.code='42501';throw e}
    const i=tables[table].findIndex(r=>r.id===row.id);if(i>=0)tables[table][i]={...row};else tables[table].push({...row});return[row]},
  async insert(table,row){this._net();tables[table].push({...row});return[row]},
  async update(table,id,changes){this._net();const r=tables[table].find(x=>x.id===id);if(!r){const e=new Error('no rows');e.code='SF_NO_ROWS';throw e}Object.assign(r,changes);return{...r}},
  async remove(table,id){this._net();const i=tables[table].findIndex(r=>r.id===id);if(i<0){const e=new Error('no rows');e.code='SF_NO_ROWS';throw e}tables[table].splice(i,1);return true},
  async removeWhere(table,filters){this._net();tables[table]=tables[table].filter(r=>!Object.entries(filters).every(([k,v])=>r[k]===v));return true},
  async subscribe(){return()=>{}},
  async uploadPrivate(file,folder){return{path:`${folder}/fake-${file.name}`,fileName:file.name,mimeType:file.type,fileSize:file.size}},
  async createSignedUrl(path){return'https://signed.example/'+path},
  async removePrivate(path){removedFiles.push(path);return true},
};
global.SF_AUTH_USER={id:U1,role:'admin',email:'adm@sf.example'};
global.SF_CLOUD_READY=true;
global.SF_APP_DATA={athletes:[{id:A1,name:'Atleta Um'}],trainings:[{id:'t1',name:'Treino A',date:'2026-12-15'}],attendance:{},
  games:[{id:G1,opponent:'Rival FC',date:'2026-12-14',time:'19:00',place:'Quadra',us:null,them:null,roster:''}]};
// legado local antigo
store.set('sf-competitions',JSON.stringify([{id:'legado1',title:'Copa antiga',season:'2025',format:'Amistosos',status:'Encerrada',teams:[]}]));
store.set('sf-player-stats',JSON.stringify([{id:'legado2',athleteId:A1,date:'2025-01-10',pts:10,ast:1,reb:2,stl:0,blk:0,fouls:0,fgm:4,fga:8,tpm:1,tpa:3}]));

eval(fs.readFileSync(process.env.HOME+'/workspace/santa-fossa/modules-v21.js','utf8'));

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
  await submit('reminder',{title:'Offline teste',kind:'Outro',date:'2026-12-20',time:'10:00',related:'',athleteId:'',body:''});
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
  assert.strictEqual(store.get('sf-live-match'),undefined,'live local limpo');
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

  console.log('\nTODOS OS TESTES PASSARAM');
})().catch(e=>{console.error('FALHOU:',e);process.exit(1)});
