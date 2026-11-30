const test = require('node:test');
const assert = require('node:assert/strict');
const {JSDOM} = require('jsdom');
const fs = require('node:fs'),path = require('node:path');
const core = require('../js/player-core.js');
const source = fs.readFileSync(path.join(__dirname,'../js/art.js'),'utf8');
const song={id:'UqyT8IEBkvY',title:'First song',artist:'Artist'};
const flush=()=>new Promise(resolve=>setImmediate(resolve));
function setup(t,cache){
 const dom=new JSDOM('<div id="images"></div>',{url:'https://test.example/',runScripts:'outside-only'});
 t.after(()=>dom.window.close());const w=dom.window,requests=[],observed=[];let observer;
 if(cache)w.localStorage.setItem('spotibai:art',JSON.stringify(cache));
 w.PlayerCore=core;w.SB={};
 w.IntersectionObserver=class{constructor(fn){observer=fn}observe(img){observed.push(img)}unobserve(){}};
 const append=w.document.head.appendChild.bind(w.document.head);
 w.document.head.appendChild=node=>{if(node.tagName==='SCRIPT')requests.push(node);return append(node)};
 w.eval(source);
 return {w,art:w.SB.art,requests,seen:()=>observer(observed.map(target=>({target,isIntersecting:true}))),reply(index,data){const url=new URL(requests[index].src);w[url.searchParams.get('callback')](data)}};
}
const result={results:[{kind:'song',trackName:song.title,artistName:song.artist,collectionName:'Original Album',trackTimeMillis:210000,artworkUrl100:'https://cover.example/100x100bb.jpg'}]};
test('matched art stores album/time, upgrades marked queue and adopted PiP images, and cached callbacks fire',async t=>{
 const {w,art,reply}=setup(t);
 const pip=new JSDOM('<body></body>');t.after(()=>pip.window.close());w.SB.pip={getDocument:()=>pip.window.document};
 const img=art.makeImg(song,'','hqdefault',{officialOnly:true});pip.window.document.body.append(pip.window.document.adoptNode(img));
 assert.equal(img.hasAttribute('src'),false);
 await flush();reply(0,result);await flush();
 assert.equal(img.src,'https://cover.example/600x600bb.jpg');assert.equal(img.hidden,false);
 assert.equal(art.metadataFor(song.id).album,'Original Album');assert.equal(art.metadataFor(song.id).duration,210);
 let called=0;await art.refreshTrack(song,()=>called++);assert.equal(called,1);
 const parsed=core.parseArtCache(w.localStorage.getItem('spotibai:art'));
 assert.equal(parsed.get(song.id).album,'Original Album');
});
test('visible cover lookups are deduplicated, limited to two and prioritize current tracks',async t=>{
 const {art,requests,reply}=setup(t);
 const tracks=Array.from({length:5},(_,i)=>({...song,id:`a${String(i).padStart(10,'0')}`}));
 tracks.slice(0,4).forEach(track=>art.prefetchNext(track));art.lookupOfficialArt(tracks[4]);
 await flush();assert.equal(requests.length,2);
 reply(0,result);await flush();assert.equal(requests.length,3);
 // The current track is queued ahead of speculative rows.
 assert.ok(art.officialArtFor(tracks[0].id));
 reply(1,result);reply(2,result);await flush();
 assert.ok(art.officialArtFor(tracks[4].id));
});
test('strict floating artwork retries the same cover via proxy then uses a neutral placeholder, never YouTube',async t=>{
 const {art}=setup(t,{[song.id]:{u:'https://cover.example/album.jpg',t:Date.now()}});
 const img=art.makeImg(song,'','hqdefault',{officialOnly:true});
 img.onerror();assert.match(img.src,/wsrv.nl/);assert.equal(new URL(img.src).searchParams.get('url'),'https://cover.example/album.jpg');
 img.onerror();assert.equal(img.hasAttribute('src'),false);assert.equal(img.hidden,true);
});
test('corrected metadata retries a cached miss rather than permanently showing video artwork',async t=>{
 const signature=JSON.stringify(core.artSearchQuery('Wrong title',song.artist));
 const {art,requests,reply}=setup(t,{[song.id]:{u:'',t:Date.now(),q:signature}});
 const pending=art.lookupOfficialArt(song);await flush();assert.equal(requests.length,1);
 reply(0,result);await pending;assert.ok(art.officialArtFor(song.id));
});
test('visible normal images trigger lookups without blocking creation and concurrent duplicate lookups share one request',async t=>{
 const {w,art,seen,requests,reply}=setup(t);
 const img=art.makeImg(song,'art');w.document.body.append(img);
 assert.match(img.src,/i.ytimg.com/);assert.equal(requests.length,0);
 seen();art.prefetchNext(song);await flush();assert.equal(requests.length,1);
 reply(0,result);await flush();assert.match(img.src,/cover.example/);
});

test('catalog image upgrades cannot independently override a desktop main-art mirror', t => {
 const {w,art}=setup(t,{[song.id]:{u:'https://cover.example/album.jpg',t:Date.now()}});
 const mirror=w.document.createElement('img');mirror.dataset.trackId=song.id;mirror.dataset.mirrorCurrent='1';mirror.src='https://i.ytimg.com/vi/UqyT8IEBkvY/hqdefault.jpg';w.document.body.append(mirror);
 const displayed=mirror.src;art.applyImages(song.id);assert.equal(mirror.src,displayed);
});
