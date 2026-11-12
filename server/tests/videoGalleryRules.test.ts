import assert from 'node:assert/strict';import {test} from 'node:test';
import {GameData} from '../src/data/configLoader.ts';
import {videoGalleryCatalog,videoCalendar,videoRecordId,videoFilter,VIDEO_RULES} from '../src/game/services/videoGalleryRules.ts';
const data=new GameData('data/config'),raw=structuredClone(data.sheet<any>('video_data','video'));
function changed(edit:(rows:any)=>void):GameData {const rows=structuredClone(raw);edit(rows);return{sheet:()=>rows}as any;}
test('the entire original22-row catalog retains eight kinds and native personal/collection IDs',()=>{
  const rows=videoGalleryCatalog(data);assert.equal(rows.length,22);assert.deepEqual([...new Set(rows.map(row=>row.kind))],[1,2,3,4,5,6,7,8]);assert.deepEqual(rows.filter(row=>row.condition.type==='all').map(row=>row.id),[1,2,7,14,19,20,21,22]);assert.equal(videoFilter(rows,21).kind,7);assert.equal(videoFilter(rows,22).kind,8);
  assert.deepEqual(rows[2].condition,{type:'rank',min:1,max:10});assert.deepEqual(rows[14].condition,{type:'level',min:151,max:9999});assert.deepEqual(rows[7].condition,{type:'stage',stage:6});assert.deepEqual(VIDEO_RULES,{openLevel:10,dailyLikes:3,collectionLimit:30,likeSeconds:2,shareSeconds:10,playSeconds:6});
});
test('catalog projections are detached from configuration and from subsequent callers',()=>{
  const rows=videoGalleryCatalog(data);rows[0].label='changed';rows[2].condition={type:'all'};assert.equal(videoGalleryCatalog(data)[0].label,'全部');assert.equal(videoGalleryCatalog(data)[2].condition.type,'rank');assert.deepEqual(data.sheet('video_data','video'),raw);
});
const badCatalogs:Record<string,(r:any)=>void>={
  swappedRanges:r=>{[r[3].ft_cond,r[4].ft_cond]=[r[4].ft_cond,r[3].ft_cond];},swappedAll:r=>{[r[2].ft_cond,r[3].ft_cond]=[r[3].ft_cond,r[2].ft_cond];},swappedStages:r=>{[r[8].ft_cond,r[9].ft_cond]=[r[9].ft_cond,r[8].ft_cond];},
  missing:r=>{delete r[3];},extra:r=>{r[23]={id:23,type:4,ft_cond:0,ft_txt:'extra'};},wrongKey:r=>{r['03']=r[3];delete r[3];},wrongId:r=>{r[3].id=4;},unknownKind:r=>{r[3].type=9;},wrongKind:r=>{r[3].type=4;},emptyLabel:r=>{r[3].ft_txt='  ';},longLabel:r=>{r[3].ft_txt='a'.repeat(129);},duplicateAll:r=>{r[3].ft_cond=0;},stringAll:r=>{r[1].ft_cond='0';},
  reversed:r=>{r[3].ft_cond='[10,1]';},zero:r=>{r[3].ft_cond='[0,10]';},fraction:r=>{r[3].ft_cond='[1,10.5]';},extraRange:r=>{r[3].ft_cond='[1,10,11]';},numericRange:r=>{r[3].ft_cond=[1,10];},unsafe:r=>{r[3].ft_cond='[1,9007199254740992]';},code:r=>{r[3].ft_cond='(()=>[1,10])()';},object:r=>{r[3].ft_cond='{"0":1,"1":10}';},hole:r=>{r[4].ft_cond='[12,50]';},overlap:r=>{r[4].ft_cond='[10,50]';},wrongBoundary:r=>{r[3].ft_cond='[1,11]';r[4].ft_cond='[12,50]';},wrongLast:r=>{r[6].ft_cond='[101,100000]';},levelGap:r=>{r[15].ft_cond='[152,9999]';},stageMissing:r=>{r[8].ft_cond=5;},stageOutside:r=>{r[8].ft_cond=7;},stageString:r=>{r[8].ft_cond='6';},conditionOnPersonal:r=>{r[21].ft_cond=1;},
};
for(const [name,edit]of Object.entries(badCatalogs))test('malformed complete catalog is rejected instead of widening/filtering it: '+name,()=>assert.throws(()=>videoGalleryCatalog(changed(edit))));
for(const value of [null,undefined,[],{video:raw}])test('missing or mislocated video sheet is rejected: '+String(value),()=>assert.throws(()=>videoGalleryCatalog({sheet:()=>value}as any)));
for(const value of [undefined,null,'1',0,-1,1.5,NaN,Infinity,32768,23])test('invalid original category ID is refused: '+String(value),()=>assert.throws(()=>videoFilter(videoGalleryCatalog(data),value)));
test('record IDs preserve both legitimate int64 codec forms without rounding',()=>{
  for(const value of [1,100000000001,Number.MAX_SAFE_INTEGER]){assert.equal(videoRecordId(value),value);assert.equal(videoRecordId(BigInt(value)),value);}
});
for(const value of [undefined,null,'1',0,0n,-1,-1n,1.5,NaN,Infinity,Number.MAX_SAFE_INTEGER+1,BigInt(Number.MAX_SAFE_INTEGER)+1n])test('unsafe or nonnumeric record ID is rejected: '+String(value),()=>assert.throws(()=>videoRecordId(value)));
const at=(s:string)=>Date.parse(s)/1000;
test('Shanghai daily boundary is explicit, exact and independent of host calendar',()=>{
  const before=videoCalendar(at('2026-11-12T15:59:59Z')),after=videoCalendar(at('2026-11-12T16:00:00Z'));assert.equal(before.day,'2026-11-12');assert.equal(after.day,'2026-11-13');assert.equal(before.nextDay,after.dayStart);assert.equal(after.nextDay-after.dayStart,86400);
});
test('the local weekly filter starts Monday Shanghai rather than host Sunday or rolling seven days',()=>{
  const sunday=videoCalendar(at('2026-11-15T23:59:59+08:00')),monday=videoCalendar(at('2026-11-16T00:00:00+08:00'));
  assert.equal(sunday.weekStart,at('2026-11-09T00:00:00+08:00'));assert.equal(monday.weekStart,at('2026-11-16T00:00:00+08:00'));assert.equal(sunday.nextWeek,monday.weekStart);assert.equal(monday.nextWeek-monday.weekStart,7*86400);
});
for(const value of [-1,1.5,NaN,Infinity,2147483648])test('invalid or unwireable calendar timestamp is refused: '+String(value),()=>assert.throws(()=>videoCalendar(value)));
