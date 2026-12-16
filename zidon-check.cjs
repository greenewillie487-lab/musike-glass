const {stripTypeScriptTypes}=require('node:module'), fs=require('node:fs'), assert=require('node:assert/strict');
const calls=[],storage=new Map(),window=new EventTarget(),document=new EventTarget();
Object.assign(window,{setTimeout,clearTimeout,webkit:{messageHandlers:{musikeAudio:{postMessage:m=>calls.push(m)}}}});
globalThis.window=window;globalThis.webkit=window.webkit;
function read(file){return stripTypeScriptTypes(fs.readFileSync('web/src/'+file+'.ts','utf8').replace(/^import .*$/gm,'').replace(/^export /gm,'').replace('constructor(private to: number) {}','constructor(to: number) {this.to=to}').replace('constructor(private bridge: Bridge) {','constructor(bridge: Bridge) {').replace('super();','super();this.bridge=bridge;'))}
const createAudio=new Function(read('lib/audio')+'\nreturn createAudio')();
document.createElement=()=>Object.assign(new EventTarget(),{setAttribute(){},getAttribute(){return null},pause(){},load(){}});
let state,resolveSlow,radio,recorded=0;
const env={window,document,createAudio,localStorage:{getItem:k=>storage.get(k),setItem:(k,v)=>storage.set(k,v),removeItem:k=>storage.delete(k)},create:fn=>{state=fn(v=>Object.assign(state,typeof v==='function'?v(state):v),()=>state);return {getState:()=>state}},streamSource:id=>id==='pending'?new Promise(r=>resolveSlow=r):Promise.resolve('https://test.invalid/'+id),systemMedia:null,capabilities:{video:false,retryOnError:true},setInterval(){},addEventListener(){},api:{radio:()=>new Promise(r=>radio=r),prepare:async()=>{}},getT:()=>({player:{startingRadio:()=>''}}),toast(){},useLibrary:{getState:()=>({recordPlay:()=>recorded++})}};
const {persist,audio}=new Function(...Object.keys(env),read('player/player')+'\nreturn {persist,audio} ')(...Object.values(env));
const tick=()=>new Promise(r=>setImmediate(r)), track=id=>({id,duration:180,kind:'song',title:id}), event=globalThis.__musikeAudioEvent;
(async()=>{
state.playList([track('pending')]);state.toggle();resolveSlow('old');await tick();assert.equal(state.status,'paused');assert.notEqual(audio.src,'old');
state.playList([track('a'),track('b')]);await tick();event('ready',{duration:180});event('playing');state.seek(120);state.next();await tick();event('time',{position:2});assert.equal(audio.currentTime,2);assert.equal(recorded,1);
state.next();state.playList([track('c')]);radio([track('old')]);await tick();assert.equal(state.queue[0].id,'c');assert.equal(state.queue.length,1);
state.playList(Array.from({length:680},(_,i)=>track(String(i))),635);await tick();persist();const data=JSON.parse(storage.get('musike:player'));assert.equal(data.queue[data.index].id,'635');
event('ready',{duration:180});event('playing');event('time',{position:165});await tick();assert(calls.some(x=>x.cmd==='prime'));storage.set('zidon.fade','4');event('time',{position:177});await tick();assert(calls.some(x=>x.cmd==='load'&&x.fade===3));assert.equal(state.index,636);
event('playing');storage.set('zidon.sleep',String(Date.now()-50));event('sleep');assert.equal(state.status,'paused');
console.log('PASS pending cancellation, seek reset, stale radio, queue persistence, transition and sleep timer')
})().catch(e=>{console.error(e);process.exitCode=1})
