import assert from 'node:assert/strict';import {test} from 'node:test';
import {GameData} from '../src/data/configLoader.ts';
import {WARLORDS_RULES,WarlordsRulesError,warlordsCatalog,warlordsPrize,warlordsSchedule,warlordsGuessBalance} from '../src/game/services/warlordsRules.ts';
const data=new GameData('data/config'),original=data.sheet<any>('warlords_data','2');
function fixture(){const sheet=structuredClone(original),items:Record<number,any>={},titles:Record<number,any>={};for(const id of [4,6,3000005,3000011,3000012,3000013])items[id]=structuredClone(data.record('item_data','get_data',id));for(const id of [3000005,3000011,3000012,3000013])titles[id]=structuredClone(data.record('designation_data','1',id));return{sheet,items,titles,data:{sheet:(name:string,tab:string)=>name==='warlords_data'&&tab==='2'?sheet:data.sheet(name,tab),record:(name:string,tab:string,id:number)=>name==='item_data'?items[id]:name==='designation_data'?titles[id]:data.record(name,tab,id)} as GameData};}
test('complete original eleven prize tiers cover every rank1..128 exactly and separate title display from real money awards',()=>{
  const c=warlordsCatalog(data);assert.equal(c.length,11);assert.deepEqual(c.map(r=>[r.low,r.up]),[[1,1],[2,2],[3,3],[4,4],[5,8],[9,16],[17,32],[33,50],[51,80],[81,100],[101,128]]);
  for(let rank=1;rank<=128;rank++){assert.equal(c.filter(r=>r.low<=rank&&rank<=r.up).length,1);assert.equal(warlordsPrize(c,rank)?.id,c.find(r=>r.low<=rank&&rank<=r.up)?.id);}
  assert.deepEqual(c[0].awards.map(r=>[r.base_id,r.num]),[[6,6000],[4,240000]]);assert.deepEqual(c.at(-1)!.awards.map(r=>[r.base_id,r.num]),[[6,1800],[4,72000]]);assert.equal(warlordsPrize(c,0),undefined);
  assert.deepEqual([WARLORDS_RULES.rosterMax,WARLORDS_RULES.qualifierRounds,WARLORDS_RULES.finalists,WARLORDS_RULES.bestOf,WARLORDS_RULES.maxRounds],[128,7,32,3,20]);
});
test('actual designation attributes are preserved despite different original item descriptions, and projections are detached',()=>{
  const f=fixture(),c=warlordsCatalog(f.data);assert.equal(c[3].title?.name,'力压群雄');assert.deepEqual(c.map(r=>r.title?.attrs['77']).slice(0,4),[400,300,200,200]);
  c[0].awards[0].num=1;c[3].title!.attrs['77']=1;assert.equal(warlordsCatalog(f.data)[0].awards[0].num,6000);assert.equal(warlordsCatalog(f.data)[3].title!.attrs['77'],200);
  const prize=warlordsPrize(warlordsCatalog(f.data),1)!;prize.awards[0].num=9;assert.equal(warlordsPrize(warlordsCatalog(f.data),1)!.awards[0].num,6000);
});
const edits:Record<string,(f:ReturnType<typeof fixture>)=>void>={
 missing:f=>{delete f.sheet[11];},extra:f=>{f.sheet[12]=structuredClone(f.sheet[11]);},wrongKey:f=>{f.sheet['01']=f.sheet[1];delete f.sheet[1];},stringId:f=>{f.sheet[1].id='1';},wrongId:f=>{f.sheet[1].id=2;},gap:f=>{f.sheet[6].low=10;},overlap:f=>{f.sheet[5].up=9;},lastRank:f=>{f.sheet[11].up=129;},swappedRanges:f=>{[f.sheet[5].low,f.sheet[6].low]=[f.sheet[6].low,f.sheet[5].low];},
 loss:f=>{f.sheet[1].award[0].type='loss';},wrongLabel:f=>{f.sheet[1].award[0].label='gold';},wrongCurrency:f=>{f.sheet[1].award[0].base_id=4;},wrongBind:f=>{f.sheet[1].award[0].bind=0;},zeroGain:f=>{f.sheet[1].award[0].num=0;},unsafeGain:f=>{f.sheet[1].award[0].num=2147483648;},stringGain:f=>{f.sheet[1].award[0].num='6000';},missingGain:f=>{delete f.sheet[1].award[1];},gainHole:f=>{f.sheet[1].award[3]=f.sheet[1].award[1];delete f.sheet[1].award[1];},
 showMismatch:f=>{f.sheet[1].show_award[1].num++;},missingTitleDisplay:f=>{delete f.sheet[1].show_award[0];},extraDisplay:f=>{f.sheet[5].show_award[2]=f.sheet[5].show_award[1];},wrongTitle:f=>{f.sheet[1].designation_id=3000011;},inventedTitle:f=>{f.sheet[11].designation_id=3000005;},missingItem:f=>{delete f.items[6];},wrongItem:f=>{f.items[6].type=4;},missingTitle:f=>{delete f.titles[3000005];},wrongTitleId:f=>{f.titles[3000005].id=3000011;},permanentTitle:f=>{f.titles[3000005].time=86400;},nonUnique:f=>{f.titles[3000005].is_unique=0;},emptyTitle:f=>{f.titles[3000005].name='';},inventedItemProseAttribute:f=>{f.titles[3000013].attr[77]=100;},wrongAttribute:f=>{f.titles[3000005].attr={78:400};},extraAttribute:f=>{f.titles[3000005].attr[78]=1;}
 ,paddedAttribute:f=>{f.titles[3000005].attr[77]='0400';},decimalAttribute:f=>{f.titles[3000005].attr[77]='400.0';}
};
for(const [name,edit]of Object.entries(edits))test('bad complete original prize catalog rejects '+name,()=>{const f=fixture();edit(f);assert.throws(()=>warlordsCatalog(f.data),WarlordsRulesError);});
for(const rank of [-1,129,1.5,'1',null,NaN,Infinity])test('untrusted tournament rank rejects '+String(rank),()=>{const c=warlordsCatalog(data);assert.throws(()=>warlordsPrize(c,rank),WarlordsRulesError);});
const at=(s:string)=>Date.parse(s+'+08:00')/1000;
test('original Tue/Thu21 Shanghai boundaries do not invent an active event and next is strictly later',()=>{
  const open=at('2026-11-01T00:00:00'),first=at('2026-11-05T21:00:00'),tue=at('2026-11-10T21:00:00'),thu=at('2026-11-12T21:00:00');
  assert.deepEqual(warlordsSchedule(open,first-1),{eligibleAt:open+3*86400,previous:undefined,next:first});assert.deepEqual(warlordsSchedule(open,first),{eligibleAt:open+3*86400,previous:first,next:tue});
  assert.equal(warlordsSchedule(open,tue-1).previous,first);assert.equal(warlordsSchedule(open,tue-1).next,tue);assert.equal(warlordsSchedule(open,tue).previous,tue);assert.equal(warlordsSchedule(open,tue).next,thu);
  assert.equal(warlordsSchedule(open,at('2026-11-11T01:00:00')).next,thu);assert.equal(warlordsSchedule(open,at('2026-11-08T23:59:59')).next,tue);
});
test('local72-hour server-age precision never opens Thursday21 one hour early or backfills a pre-open race',()=>{
  const open=at('2026-11-02T22:00:00'),thu=at('2026-11-05T21:00:00'),tue=at('2026-11-10T21:00:00');assert.equal(warlordsSchedule(open,thu).previous,undefined);assert.equal(warlordsSchedule(open,thu).next,tue);assert.equal(warlordsSchedule(open,open-86400).next,tue);
});
for(const bad of [-1,1.5,NaN,Infinity,'1',null,2147483648])test('invalid schedule timestamp rejects '+String(bad),()=>{assert.throws(()=>warlordsSchedule(bad as number,at('2026-11-12T21:00:00')),WarlordsRulesError);assert.throws(()=>warlordsSchedule(0,bad as number),WarlordsRulesError);});
test('unwireable future eligibility or next race is refused rather than wrapping signed timestamps',()=>{assert.throws(()=>warlordsSchedule(2147483647,2147483647),WarlordsRulesError);assert.throws(()=>warlordsSchedule(0,2147483647),WarlordsRulesError);assert.ok(warlordsSchedule(0,0).next>0);});
test('original1.5 payout is gross stake return with explicit integer flooring, never the old hash or2x shortcut',()=>{assert.equal(warlordsGuessBalance(100,100,true),150);assert.equal(warlordsGuessBalance(100,100,false),0);assert.equal(warlordsGuessBalance(100,3,true),101);assert.equal(warlordsGuessBalance(100,3,false),97);assert.equal(warlordsGuessBalance(100,1,true),100);});
for(const args of [[0,1,true],[100,0,true],[100,101,true],[100,-1,true],[100,1.5,true],[100,'1',true],['100',1,true],[100,1,1],[100,1,'false'],[32768,1,true],[32767,32767,true]])test('invalid or unwireable coin settlement rejects '+JSON.stringify(args),()=>{assert.throws(()=>warlordsGuessBalance(...args as [unknown,unknown,unknown]),WarlordsRulesError);});
