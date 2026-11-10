import assert from 'node:assert/strict';
import {test} from 'node:test';
import {Db} from '../src/db/db.ts';
import {Repo} from '../src/db/repo.ts';
import {Player} from '../src/game/player.ts';
import {endlessFloorsFromSave, clearedEndlessFloors} from '../src/game/services/progress.ts';

test('normal tower scalar reader excludes outside boundaries other games and nonpositive counts', () => {
  const save = {his: {1010000:{count:1},1010001:{count:1},1010500:{count:2},1011199:{count:0},1011200:{count:-1},1011201:{count:1},1080600:{count:1}}};
  const before=structuredClone(save); assert.equal(endlessFloorsFromSave(save),500); assert.deepEqual(save,before);
  save.his[1011200].count=1; assert.equal(endlessFloorsFromSave(save),1200);
});

test('frozen thousand-floor historical saves remain readable without normalization', () => {
  const his=Object.freeze(Object.fromEntries(Array.from({length:1000},(_,i)=>[1010001+i,Object.freeze({count:(i+1)%2===0?1:0})])));
  const save=Object.freeze({his,day:'2000-1-2',endlessAward:Object.freeze([5,10])});
  assert.equal(endlessFloorsFromSave(save),1000); assert.equal(save.day,'2000-1-2'); assert.equal('trial' in save,false);
});

test('only own enumerable histories contribute despite inherited or hidden larger clears', () => {
  const his=Object.create({1011200:{count:1}});his[1010001]={count:1};
  Object.defineProperty(his,'1011199',{value:{count:1},enumerable:false});
  assert.equal(endlessFloorsFromSave({his}),1);
});

test('missing saves and entries retain the scalar reader default without creating any data', () => {
  for(const save of [undefined,{}, {his:undefined},{his:{1010001:undefined}},{his:{1010001:null}}]) assert.equal(endlessFloorsFromSave(save as any),0);
});

test('the reader preserves existing numeric legacy keys and count coercion without rounding', () => {
  assert.equal(endlessFloorsFromSave({his:{'01010002':{count:'1'},'1010003':{count:'0'}}} as any),2);
  assert.equal(endlessFloorsFromSave({his:{'1010001.5':{count:1}}}),1.5);
  assert.equal(endlessFloorsFromSave({his:{1011199:{count:NaN}}}),1199);
  assert.throws(()=>endlessFloorsFromSave({his:{1010001:{count:Symbol('bad')}}} as any),TypeError);
});

test('history value getters finish before any clear count is evaluated', () => {
  const trace:string[]=[],first={count:1},his:Record<string,any>={};
  Object.defineProperty(his,'1010001',{enumerable:true,get(){trace.push('first');return first;}});
  Object.defineProperty(his,'1010002',{enumerable:true,get(){trace.push('second');first.count=0;return{count:0};}});
  assert.equal(endlessFloorsFromSave({his}),0);assert.deepEqual(trace,['first','second']);
});

test('a count conversion cannot replace a later already-captured historical entry', () => {
  const trace:string[]=[],his:any={1011200:{count:0}};
  his[1010001]={count:{valueOf(){trace.push('coercion');his[1011200]={count:1};return 0;}}};
  assert.equal(endlessFloorsFromSave({his}),0);assert.deepEqual(trace,['coercion']);assert.equal(his[1011200].count,1);
});

test('even an unrelated enumerable history getter retains its read and exception behavior', () => {
  const trace:string[]=[],his:any={1010001:{count:1}};
  Object.defineProperty(his,'other',{enumerable:true,get(){trace.push('outside');throw TypeError('history getter');}});
  assert.throws(()=>endlessFloorsFromSave({his}),/history getter/);assert.deepEqual(trace,['outside']);
});

test('real unloaded player reads stay at zero until an explicit load and then observe unmarked pending growth', t => {
  const db=new Db(':memory:'),repo=new Repo(db);t.after(()=>db.close());
  const a=repo.findOrCreateAccount({account:'progress-read-only',zoneId:1});
  const row=repo.createRole({accountId:a.id,zoneId:1,name:'只读进度',lev:200,career:1,sex:1,realm:1,gold:0});
  repo.saveModule(row.rid,'dungeon',{his:{1010012:{count:1}},day:'2000-1-2'});
  const p=new Player(repo,row),before=db.all('SELECT * FROM role_module ORDER BY rid,module'),load=repo.loadModule.bind(repo);let reads=0;
  repo.loadModule=((...args:any[])=>{reads++;return Reflect.apply(load,repo,args);}) as Repo['loadModule'];
  assert.equal(clearedEndlessFloors(p),0);assert.equal(reads,0);assert.equal(p.dirtyCount,0);
  p.read('dungeon');assert.equal(reads,1);assert.equal(clearedEndlessFloors(p),12);assert.equal(reads,1);
  p.read<any>('dungeon').his[1010015]={count:1};assert.equal(clearedEndlessFloors(p),15);assert.equal(p.dirtyCount,0);
  assert.deepEqual(db.all('SELECT * FROM role_module ORDER BY rid,module'),before);assert.equal(p.peek<any>('dungeon').trial,undefined);
});

test('legacy mocks with absent or throwing peek keep the existing no-progress default', () => {
  assert.equal(clearedEndlessFloors({} as Player),0);
  assert.equal(clearedEndlessFloors({peek(){throw Error('unloaded');}} as any),0);
});
