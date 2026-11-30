const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { webcrypto } = require('node:crypto');
const { JSDOM } = require('jsdom');
const core = require('../js/player-core.js');
const api = require('../js/spotify-import.js');
const html = fs.readFileSync('index.html','utf8');
const source = fs.readFileSync('js/spotify-import.js','utf8');
const ID = 'dQw4w9WgXcQ', ID2 = 'UqyT8IEBkvY';
const link = 'https://open.spotify.com/playlist/37i9dQZF1EIYIe6aZAczQL?si=example';
const match = { id:ID, title:'Artist - Song', author:'Artist', duration:200 };
const plain = x => JSON.parse(JSON.stringify(x));
const reply = data => ({ok:true,json:async()=>data});
const tick = () => new Promise(r=>setTimeout(r,0));
function setup(t) {
 const dom = new JSDOM(html,{url:'https://spotibai.test/SpotiBai/',runScripts:'outside-only'});
 t.after(()=>dom.window.close());
 const w=dom.window, el=id=>w.document.getElementById(id), calls=[];
 Object.defineProperty(w.crypto,'subtle',{value:webcrypto.subtle}); w.TextEncoder=TextEncoder;
 w.PlayerCore=core;
 const App={state:{queue:[{id:ID2,title:'Existing',artist:'Singer'}]},closeAddModal(){calls.push(['close'])}};
 w.SB={search:{async fetchResults(q,signal){calls.push(['search',q,signal]);return [match];}},
  importer:{async importTracks(ids,lists,opts){calls.push(['import',plain(ids),plain(opts)]); for(const id of ids)App.state.queue.push({id,...opts.metadata[id]});}},
  playlists:{openPicker(tracks){calls.push(['picker',plain(tracks)])}}};
 vm.runInContext(source,dom.getInternalVMContext());w.SB.spotifyImport.init(App);
 const api=w.SB.spotifyImport;
 function paste(text='Song — Artist') {el('sp-text').value=text;el('sp-parse').click();}
 async function find(){el('sp-find').click();await tick();}
 function choose(id=ID){const select=el('sp-review').querySelector('select');select.value=id;select.dispatchEvent(new w.Event('change'));}
 return {w,el,App,api,calls,paste,find,choose};
}
async function signIn(s, options={}) {
 const popup={location:{href:''},closed:false,close(){this.closed=true;}};
 s.w.open=()=>popup;
 s.el('sp-client').value='a'.repeat(32); s.el('sp-connect').click();
 for(let i=0;i<30&&!popup.location.href;i++)await tick();
 const auth=new URL(popup.location.href);
 const state=options.state ?? auth.searchParams.get('state');
 s.w.fetch=async(url,opts)=>{s.calls.push(['fetch',url,opts]);return reply({access_token:'test-access-token',expires_in:3600})};
 s.w.dispatchEvent(new s.w.MessageEvent('message',{origin:options.origin||s.w.location.origin,source:options.source||popup,data:{type:'spotibai-spotify-auth',state,code:'test-code'}}));
 await tick();
 return {popup,auth};
}
test('Spotify URL parser accepts only actual HTTPS playlist URLs, including the supplied link',()=>{
 assert.equal(api.playlistId(link),'37i9dQZF1EIYIe6aZAczQL');
 assert.equal(api.playlistId(link.replace('/playlist/','/intl-en/playlist/')),'37i9dQZF1EIYIe6aZAczQL');
 for(const url of ['javascript:alert(1)','https://open.spotify.com.evil.test/playlist/37i9dQZF1EIYIe6aZAczQL','http://open.spotify.com/playlist/37i9dQZF1EIYIe6aZAczQL','https://evil@open.spotify.com/playlist/37i9dQZF1EIYIe6aZAczQL','https://open.spotify.com/track/37i9dQZF1EIYIe6aZAczQL','https://open.spotify.com/playlist/short'])assert.equal(api.playlistId(url),null);
});
test('plain lists, quoted/multiline CSV, TSV and export headers are parsed and deduplicated',()=>{
 assert.deepEqual(api.parseText('Song — Artist\nSong — Artist\nOther - Singer'),[{title:'Song',artist:'Artist'},{title:'Other',artist:'Singer'}]);
 assert.deepEqual(api.parseText('\uFEFFTrack URI,Track Name,Artist Name(s)\r\nspotify:track:x,"Hello, ""World""",Singer\r\nspotify:track:y,"Another\nSong",Artist'),[{title:'Hello, "World"',artist:'Singer'},{title:'Another Song',artist:'Artist'}]);
 assert.deepEqual(api.parseText('Title\tArtist\nHello\tSinger'),[{title:'Hello',artist:'Singer'}]);
 assert.deepEqual(api.parseText('title;artist\nHello;Singer'),[{title:'Hello',artist:'Singer'}]);
 assert.throws(()=>api.parseText('title,artist\n"oops'),/unclosed quote/);
 assert.throws(()=>api.parseText('Track Name,Album\nHello,Album'),/title and artist/);
 assert.throws(()=>api.parseText(link),/playlist link field/);
 assert.throws(()=>api.parseText('x'.repeat(262145)),/256 KB/);
 assert.throws(()=>api.parseText(Array.from({length:101},(_,i)=>`Song${i} — Artist`).join('\n')),/100 songs/);
 assert.throws(()=>api.parseText(''),/No songs/);
});
test('Spotify normalizer skips local files, episodes and missing tracks in both API shapes',()=>{
 const track={type:'track',name:'Song',artists:[{name:'Artist'}]};
 assert.deepEqual(api.spotifyTracks([{track},{item:track},{track:null},{item:{type:'episode',name:'Podcast'}},{track:{...track,is_local:true}}]),[{title:'Song',artist:'Artist'},{title:'Song',artist:'Artist'}]);
});
test('review never auto-selects/imports/plays; only explicitly chosen YouTube matches are enqueued',async t=>{
 const s=setup(t);s.paste('Song — Artist\nOther — Singer');await s.find();
 assert.equal(s.calls.filter(c=>c[0]==='search').length,2);
 assert.equal(s.el('sp-add').disabled,true);assert.equal(s.calls.filter(c=>c[0]==='import').length,0);
 s.choose();assert.equal(s.el('sp-add').disabled,false);
 s.el('sp-add').click();await tick();
 const imported=s.calls.find(c=>c[0]==='import');assert.deepEqual(imported[1],[ID]);assert.equal(imported[2].enqueueOnly,true);
 assert.equal(s.App.state.queue[0].id,ID2);
 s.el('sp-add').click();await tick();assert.equal(s.calls.filter(c=>c[0]==='import').length,1);
 assert.match(s.el('sp-status').textContent,/already in Your Tracks/);
});
test('playlist save sends independent selected matches to existing/new picker without touching playback collection',async t=>{
 const s=setup(t);s.paste();await s.find();s.choose();s.el('sp-save').click();
 assert.equal(s.App.state.queue.length,1);
 assert.deepEqual(s.calls.slice(-2).map(c=>c[0]),['close','picker']);
 assert.equal(s.calls.at(-1)[1][0].id,ID);
});
test('editing a search clears stale choices; matching failures are retryable and untrusted titles are text only',async t=>{
 const s=setup(t);s.paste('<img src=x onerror=alert(1)> — Artist');await s.find();s.choose();
 assert.equal(s.el('sp-review').querySelector('img'),null);
 const input=s.el('sp-review').querySelector('input');input.value='New query';input.dispatchEvent(new s.w.Event('input'));
 assert.equal(s.el('sp-add').disabled,true);assert.equal(s.el('sp-review').querySelector('select').options.length,1);
 s.w.SB.search.fetchResults=async()=>{throw Error('offline')};await s.find();
 assert.match(s.el('sp-review').textContent,/Search unavailable/);assert.equal(s.el('sp-find').disabled,false);
});
test('stop/close aborts matching and late results cannot replace a new list',async t=>{
 const s=setup(t);s.paste();let resolve,signal;
 s.w.SB.search.fetchResults=(q,abort)=>{signal=abort;return new Promise(r=>resolve=r)};
 s.el('sp-find').click();s.api.cancel();assert.equal(signal.aborted,true);
 s.paste('New Song — New Artist');resolve([match]);await tick();
 assert.match(s.el('sp-review').textContent,/New Song/);assert.equal(s.el('sp-review').querySelector('select').options.length,1);
 assert.equal(s.el('sp-find').disabled,false);
});
test('Spotify load explains access/setup requirements rather than silently scraping',t=>{
 const s=setup(t);s.el('sp-url').value=link;s.el('sp-load').click();assert.match(s.el('sp-status').textContent,/Connect Spotify first/);
 s.el('sp-connect').click();assert.equal(s.el('sp-setup').open,true);assert.match(s.el('sp-status').textContent,/Never enter a client secret/);
});
test('OAuth uses PKCE and exact redirect, verifies sender/state, stores no token and disconnect clears it',async t=>{
 const s=setup(t);const {auth,popup}=await signIn(s);
 assert.equal(auth.origin,'https://accounts.spotify.com');assert.equal(auth.searchParams.get('code_challenge_method'),'S256');
 assert.equal(auth.searchParams.get('redirect_uri'),'https://spotibai.test/SpotiBai/spotify-callback.html');
 assert.equal(auth.searchParams.get('code_challenge').length,43);assert.equal(popup.closed,true);
 const call=s.calls.find(c=>c[0]==='fetch');assert.equal(call[1],'https://accounts.spotify.com/api/token');
 const body=new URLSearchParams(call[2].body);assert.equal(body.get('code_verifier').length,64);assert.equal(body.has('client_secret'),false);
 assert.equal(s.w.localStorage.length,0);assert.equal(s.w.sessionStorage.length,0);assert.equal(s.el('sp-disconnect').hidden,false);
 s.el('sp-disconnect').click();s.el('sp-url').value=link;s.el('sp-load').click();assert.match(s.el('sp-status').textContent,/Connect Spotify first/);
});
test('OAuth ignores foreign windows/origins and rejects wrong state without exchanging a code',async t=>{
 for(const options of [{origin:'https://evil.test'},{source:{}},{state:'wrong-state'}]) {
  const s=setup(t);await signIn(s,options);
  assert.equal(s.calls.filter(c=>c[0]==='fetch').length,0);assert.equal(s.el('sp-disconnect').hidden,true);
  s.api.cancel();
 }
});
test('Spotify paginates authorized metadata, leaves YouTube search for explicit review, handles 403 and expired sessions',async t=>{
 const s=setup(t);await signIn(s);let pages=0;
 s.w.fetch=async(url,opts)=>{assert.equal(opts.headers.Authorization,'Bearer test-access-token');pages++;return reply(pages===1?{items:{items:[{item:{type:'track',name:'First',artists:[{name:'A'}]}}],next:'https://api.spotify.com/v1/playlists/37i9dQZF1EIYIe6aZAczQL/items?offset=1'}}:{items:[{item:{type:'track',name:'Second',artists:[{name:'B'}]}}],next:null});};
 s.el('sp-url').value=link;s.el('sp-load').click();await tick();
 assert.equal(pages,2);assert.equal(s.el('sp-review').children.length,2);assert.equal(s.calls.filter(c=>c[0]==='search').length,0);
 s.w.fetch=async()=>({ok:false,status:403});s.el('sp-load').click();await tick();assert.match(s.el('sp-status').textContent,/own or collaborate/);
 s.w.fetch=async()=>({ok:false,status:401});s.el('sp-load').click();await tick();assert.match(s.el('sp-status').textContent,/expired/);assert.equal(s.el('sp-disconnect').hidden,true);
});
test('Spotify missing contents, foreign pagination, rate limits and oversized lists fail without partial replacement',async t=>{
 const s=setup(t);await signIn(s);s.paste('Keep Me — Artist');s.el('sp-url').value=link;
 const track={item:{type:'track',name:'Song',artists:[{name:'Artist'}]}};
 for(const response of [reply({name:'Hidden playlist'}),reply({items:{items:[track],next:'https://evil.test/steal'}}),{ok:false,status:429},reply({items:{items:Array.from({length:101},(_,i)=>({item:{type:'track',name:`Song${i}`,artists:[]}})),next:null}})]){
  s.w.fetch=async()=>response;s.el('sp-load').click();await tick();
  assert.match(s.el('sp-review').textContent,/Keep Me/);assert.equal(s.el('sp-load').disabled,false);
 }
});
test('queue capacity is checked and busy saves cannot be submitted twice',async t=>{
 const s=setup(t);s.paste();await s.find();s.choose();
 const original=s.App.state.queue;s.App.state.queue=Array.from({length:500},(_,i)=>({id:`x${i}`}));s.el('sp-add').click();assert.match(s.el('sp-status').textContent,/500-song limit/);
 s.App.state.queue=original;let finish;s.w.SB.importer.importTracks=()=>{s.calls.push(['saving']);return new Promise(r=>finish=r)};
 s.el('sp-add').click();s.el('sp-add').click();assert.equal(s.calls.filter(c=>c[0]==='saving').length,1);
 assert.equal(s.el('sp-stop').hidden,true);s.api.cancel();assert.equal(s.el('sp-add').disabled,true);
 finish();await tick();assert.equal(s.el('sp-add').disabled,false);
});
test('file parsing has size checks, invalid file feedback and stale read protection',async t=>{
 const s=setup(t);let finish;
 Object.defineProperty(s.el('sp-file'),'files',{configurable:true,value:[{size:20,text:()=>new Promise(r=>finish=r)}]});
 s.el('sp-file').dispatchEvent(new s.w.Event('change'));s.paste('Latest — Artist');finish('Stale — Artist');await tick();
 assert.match(s.el('sp-review').textContent,/Latest/);
 Object.defineProperty(s.el('sp-file'),'files',{configurable:true,value:[{size:262145}]});s.el('sp-file').dispatchEvent(new s.w.Event('change'));await tick();assert.match(s.el('sp-status').textContent,/256 KB/);
});
test('OAuth callback removes sensitive query and targets messages to its own origin',()=>{
 const code=fs.readFileSync('js/spotify-callback.js','utf8'),sent=[],history=[];
 const result={};vm.runInNewContext(code,{URLSearchParams,location:{search:'?code=abc&state=state123',pathname:'/SpotiBai/spotify-callback.html',origin:'https://spotibai.test'},history:{replaceState(...args){history.push(args)}},document:{getElementById(){return result}},window:{opener:{closed:false,postMessage(...args){sent.push(args)}}}});
 assert.equal(history[0][2],'/SpotiBai/spotify-callback.html');assert.equal(sent[0][1],'https://spotibai.test');assert.equal(sent[0][0].code,'abc');
});

test('popup blocking and user denial leave the fallback usable; canceled token exchange is ignored',async t=>{
 const s=setup(t);s.el('sp-client').value='a'.repeat(32);s.w.open=()=>null;s.el('sp-connect').click();assert.match(s.el('sp-status').textContent,/Allow.*popup/);
 let popup={location:{href:''},closed:false,close(){this.closed=true;}};
 s.w.open=()=>popup;s.el('sp-connect').click();for(let i=0;i<30&&!popup.location.href;i++)await tick();
 let state=new URL(popup.location.href).searchParams.get('state');
 s.w.dispatchEvent(new s.w.MessageEvent('message',{origin:s.w.location.origin,source:popup,data:{type:'spotibai-spotify-auth',state,error:'access_denied'}}));
 assert.match(s.el('sp-status').textContent,/not completed/);assert.equal(s.el('sp-disconnect').hidden,true);
 popup={location:{href:''},closed:false,close(){this.closed=true;}};s.el('sp-connect').click();for(let i=0;i<30&&!popup.location.href;i++)await tick();
 state=new URL(popup.location.href).searchParams.get('state');let finish;
 s.w.fetch=()=>new Promise(r=>finish=r);
 s.w.dispatchEvent(new s.w.MessageEvent('message',{origin:s.w.location.origin,source:popup,data:{type:'spotibai-spotify-auth',state,code:'code'}}));
 s.api.cancel();finish(reply({access_token:'late-token',expires_in:3600}));await tick();assert.equal(s.el('sp-disconnect').hidden,true);assert.equal(s.el('sp-parse').disabled,false);
});
test('closing the importer prevents an outstanding file read from replacing the review',async t=>{
 const s=setup(t);s.paste('Keep — Artist');let finish;
 Object.defineProperty(s.el('sp-file'),'files',{value:[{size:30,text:()=>new Promise(r=>finish=r)}]});
 s.el('sp-file').dispatchEvent(new s.w.Event('change'));s.api.cancel();finish('Late — Artist');await tick();assert.match(s.el('sp-review').textContent,/Keep/);
});
