import assert from 'node:assert/strict';
import {test} from 'node:test';
import {Db} from '../src/db/db.ts';
import {Repo} from '../src/db/repo.ts';
import {Player} from '../src/game/player.ts';
import {previewPlayer} from '../src/game/services/previewPlayer.ts';

function fixture() {
  const values=new Map<string,any>([['hero',{heroes:[{id:1,lev:40}]}],['arena',{point:200}],['artifact',{n:1}]]),single:string[]=[],batches:string[][]=[];
  const player={row:{rid:1,name:'按需预览'},read(key:string){single.push(key);return values.get(key);},readMany(keys:readonly string[]){batches.push([...keys]);return new Map(keys.map(key=>[key,values.get(key)]));}} as unknown as Player;
  return {values,single,batches,player};
}

test('an explicitly selected trigger includes only its needed source and existing batch when first requested', () => {
  const f=fixture(),p=previewPlayer(f.player,undefined,['artifact','arena'],'hero');
  assert.deepEqual(f.batches,[]);assert.deepEqual(p.read('hero'),f.values.get('hero'));assert.deepEqual(p.read('arena'),{point:200});
  assert.deepEqual(f.single,[]);assert.equal(f.batches.length,1);assert.deepEqual(new Set(f.batches[0]),new Set(['hero','artifact','arena']));
  p.read<any>('hero').heroes[0].lev=99;assert.equal(f.values.get('hero').heroes[0].lev,40);
});

test('a regular batch request does not prefetch an unused optional trigger', () => {
  const f=fixture(),p=previewPlayer(f.player,undefined,['artifact','arena'],'hero');
  p.read('arena');assert.deepEqual(f.batches,[['artifact','arena']]);assert.deepEqual(f.single,[]);
  p.read('hero');assert.deepEqual(f.single,['hero']);assert.equal(f.batches.length,1);
});

test('local overrides including explicit absence suppress trigger reads and stay out of other batches', () => {
  const f=fixture(),p=previewPlayer(f.player,{hero:undefined,arena:{point:123}},['artifact','arena'],'hero');
  assert.equal(p.read('hero'),undefined);assert.deepEqual(p.get('hero',()=>({heroes:[]})),{heroes:[]});p.read('artifact');
  assert.deepEqual(f.batches,[['artifact']]);assert.deepEqual(f.single,[]);assert.deepEqual(p.read('arena'),{point:123});
});

test('the trigger is opt-in and cannot activate batching without an explicit module pool', () => {
  const f=fixture(),p=previewPlayer(f.player,undefined,undefined,'hero');p.read('hero');
  assert.deepEqual(f.single,['hero']);assert.deepEqual(f.batches,[]);
});

test('a failed triggered batch can retry without poisoning the same detached view', () => {
  const f=fixture(),readMany=f.player.readMany.bind(f.player);let unavailable=true;
  f.player.readMany=keys=>{if(unavailable)throw Error('batch unavailable');return readMany(keys);};
  const p=previewPlayer(f.player,undefined,['artifact','arena'],'hero');assert.throws(()=>p.read('hero'),/batch unavailable/);
  unavailable=false;assert.equal(p.read<any>('hero').heroes[0].lev,40);assert.equal(p.read<any>('arena').point,200);assert.deepEqual(f.single,[]);
});

test('triggered reads clone frozen source graphs and leave unrelated modules lazy', () => {
  const f=fixture();f.values.set('hero',Object.freeze({heroes:Object.freeze([Object.freeze({id:1,lev:40})])}));
  const p=previewPlayer(f.player,undefined,['artifact','arena'],'hero');p.read<any>('hero').heroes.push({id:2,lev:50});
  assert.equal(f.values.get('hero').heroes.length,1);assert.deepEqual(f.single,[]);assert.equal(p.read('unrelated'),undefined);assert.deepEqual(f.single,['unrelated']);
});

test('missing persisted modules stay absent only in one preview and later SQL creation is visible to the next', t => {
  const db=new Db(':memory:'),repo=new Repo(db);t.after(()=>db.close());
  const a=repo.findOrCreateAccount({account:'read-ahead-absence',zoneId:1}),player=new Player(repo,repo.createRole({accountId:a.id,zoneId:1,name:'新存档可见',lev:10,career:1,sex:1,realm:1,gold:0}));
  repo.saveModule(player.rid,'hero',{heroes:[{id:1}]});
  const first=previewPlayer(player,undefined,['late'],'hero');first.read('hero');assert.equal(first.read('late'),undefined);
  repo.saveModule(player.rid,'late',{n:2});assert.equal(first.read('late'),undefined);
  const second=previewPlayer(player,undefined,['late'],'hero');second.read('hero');assert.deepEqual(second.read('late'),{n:2});assert.equal(player.dirtyCount,0);
});
