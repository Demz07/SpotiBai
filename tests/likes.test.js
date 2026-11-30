const test = require('node:test');
const assert = require('node:assert/strict');
const {JSDOM} = require('jsdom');
const fs = require('node:fs'), path = require('node:path');
const core = require('../js/player-core.js');
const html = fs.readFileSync(path.join(__dirname,'../index.html'),'utf8');
const source = fs.readFileSync(path.join(__dirname,'../js/likes.js'),'utf8');
const song = {id:'UqyT8IEBkvY',title:'First song',artist:'Artist'};
const other = {id:'OPf0YbXqDm0',title:'Other song',artist:'Other'};
function setup(t, raw) {
 const dom = new JSDOM(html,{url:'https://test.example/',runScripts:'outside-only'});
 t.after(()=>dom.window.close()); const w = dom.window;
 if(raw)w.localStorage.setItem('spotibai:likes',raw);
 const played=[],messages=[];
 const App={state:{queue:[{...song},{...other}],currentIndex:0},displayCase:s=>s||'',flash:s=>messages.push(s),playSavedPlaylist:(...args)=>played.push(args)};
 w.PlayerCore=core;w.SB={art:{makeImg:()=>w.document.createElement('img')}};
 w.eval(source);w.SB.likes.init(App);
 return {w,likes:w.SB.likes,App,played,messages,el:id=>w.document.getElementById(id)};
}
test('likes persist independent snapshots and update row/current controls without playing',t=>{
 const {w,likes,App,played,el}=setup(t);
 const row=likes.makeButton(App.state.queue[0]);w.document.body.append(row);
 row.click();
 assert.equal(likes.has(song.id),true);assert.equal(el('np-like').getAttribute('aria-pressed'),'true');
 App.state.queue[0].title='Edited';App.state.queue=[];
 assert.equal(likes.getAll()[0].title,song.title);
 const reloaded=setup(t,w.localStorage.getItem('spotibai:likes'));
 assert.equal(reloaded.likes.has(song.id),true);
 assert.equal(played.length,0);
});
test('row like clicks do not bubble to play handlers and repeated toggles do not duplicate',t=>{
 const {w,likes}=setup(t);let plays=0;
 const row=w.document.createElement('div');row.onclick=()=>plays++;
 const button=likes.makeButton(song);row.append(button);w.document.body.append(row);
 button.click();button.click();button.click();
 assert.equal(plays,0);assert.equal(likes.getAll().length,1);
 assert.equal(button.getAttribute('aria-pressed'),'true');
});
test('Liked Songs can play a chosen snapshot, unlike it, close and restore focus',t=>{
 const {likes,el,played,w}=setup(t);likes.toggle(song);likes.toggle(other);
 el('library-liked').focus();el('library-liked').click();
 assert.equal(el('liked-dialog').open,true);
 el('liked-body').querySelectorAll('.playlist-song-play')[1].click();
 assert.equal(played[0][1],1);assert.equal(played[0][2],'Liked Songs');
 assert.equal(w.document.activeElement,el('library-liked'));
 likes.open();el('liked-body').querySelector('.like-button').click();
 assert.equal(likes.has(song.id),false);assert.equal(el('liked-body').querySelectorAll('.playlist-song').length,1);
 el('liked-dialog').dispatchEvent(new w.Event('cancel',{cancelable:true}));
 assert.equal(el('liked-dialog').open,false);
});
test('denied storage never changes saved state or reports a successful like',t=>{
 const {w,likes,messages}=setup(t);
 w.Storage.prototype.setItem=()=>{throw Error('Denied')};likes.toggle(song);
 assert.equal(likes.has(song.id),false);assert.match(messages[0],/COULD NOT SAVE/);
});
test('malformed and duplicate stored likes are validated and the 500-song bound is enforced',t=>{
 const bad=setup(t,'{');assert.equal(bad.likes.getAll().length,0);
 const dup=setup(t,JSON.stringify({tracks:[song,song,{id:'bad'},other]}));assert.equal(dup.likes.getAll().length,2);
 const many=Array.from({length:500},(_,i)=>({id:`a${String(i).padStart(10,'0')}`,title:'Song',artist:'Artist'}));
 const full=setup(t,core.serializeQueue(many,0));full.likes.toggle(song);
 assert.equal(full.likes.getAll().length,500);assert.match(full.messages[0],/LIMIT/);
});

test('like/unlike success notifications happen only after persistence and are readable inside Liked Songs',t=>{
 const {w,likes,messages,el}=setup(t);
 likes.toggle(song);
 assert.equal(messages.at(-1),'Song added to Liked Songs');
 assert.equal(el('liked-status').dataset.kind,'success');
 assert.ok(w.localStorage.getItem('spotibai:likes').includes(song.id));
 likes.open();
 el('liked-body').querySelector('.like-button').click();
 assert.equal(messages.at(-1),'Song removed from Liked Songs');
 assert.equal(el('liked-status').textContent,'Song removed from Liked Songs');
 w.Storage.prototype.setItem=()=>{throw Error('Denied')};
 const before=messages.length;
 likes.toggle(other);
 assert.equal(messages.length,before+1);
 assert.doesNotMatch(messages.at(-1),/Song added/);
 assert.equal(el('liked-status').dataset.kind,'error');
 assert.equal(likes.has(other.id),false);
});

test('like buttons for saved playlist tracks not in the playback collection correctly repaint after unlike',t=>{
 const {w,likes,App}=setup(t);
 const track={id:'fJ9rUzIMcZQ',title:'Saved only',artist:'Artist'};
 assert.equal(App.state.queue.some(t=>t.id===track.id),false);
 const b=likes.makeButton(track);w.document.body.append(b);
 b.click();assert.equal(b.getAttribute('aria-pressed'),'true');
 b.click();assert.equal(b.getAttribute('aria-pressed'),'false');assert.equal(likes.has(track.id),false);
});
