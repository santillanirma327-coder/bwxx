/** Original22 video filters and native controls, plus explicit local Shanghai calendar boundaries. */
import type {GameData} from '../../data/configLoader.ts';
export class VideoGalleryError extends Error {}
export const VIDEO_RULES=Object.freeze({openLevel:10,dailyLikes:3,collectionLimit:30,likeSeconds:2,shareSeconds:10,playSeconds:6});
export type VideoKind=1|2|3|4|5|6|7|8;
export type VideoCondition={type:'all'}|{type:'rank'|'level';min:number;max:number}|{type:'stage';stage:number};
export interface VideoFilter {id:number;kind:VideoKind;label:string;condition:VideoCondition}
type Row=Record<string,any>;
const object=(v:unknown):v is Row=>!!v&&typeof v==='object'&&!Array.isArray(v);
const int=(v:unknown,min=0,max=0x7fffffff):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=min&&v<=max;
const fail=(msg='录像馆配置或来源异常'):never=>{throw new VideoGalleryError(msg);};
const originalKinds:VideoKind[]=[1,2,2,2,2,2,3,3,3,3,3,3,3,4,4,4,4,4,5,6,7,8];
const rangeById:Record<number,[number,number]>={3:[1,10],4:[11,50],5:[51,100],6:[101,99999],15:[151,9999],16:[101,150],17:[51,100],18:[1,50]};

function condition(raw:unknown,kind:VideoKind):VideoCondition {
  if(raw===0)return{type:'all'};
  if(kind===3&&int(raw,1,6))return{type:'stage',stage:raw};
  if((kind===2||kind===4)&&typeof raw==='string') {
    let range:unknown;try{range=JSON.parse(raw);}catch{fail();}
    if(!Array.isArray(range)||range.length!==2||!int(range[0],1)||!int(range[1],range[0]))fail();
    return{type:kind===2?'rank':'level',min:range[0],max:range[1]};
  }
  return fail();
}
/** No missing row can silently become an empty/all filter in the original controller. */
export function videoGalleryCatalog(data:GameData):VideoFilter[] {
  const sheet=data.sheet<unknown>('video_data','video');if(!object(sheet)||Object.keys(sheet).length!==22)fail();
  const rows=Object.entries(sheet).map(([key,raw])=>{
    if(!/^[1-9]\d*$/.test(key)||!object(raw)||!int(raw.id,1,22)||String(raw.id)!==key||raw.type!==originalKinds[raw.id-1]||
      typeof raw.ft_txt!=='string'||!raw.ft_txt.trim()||raw.ft_txt.length>128)fail();
    return{id:raw.id,kind:raw.type as VideoKind,label:raw.ft_txt,condition:condition(raw.ft_cond,raw.type)};
  }).sort((a,b)=>a.id-b.id);
  if(rows.some((row,i)=>row.id!==i+1))fail();
  for(const row of rows) {
    const expected=rangeById[row.id],c=row.condition;
    if(expected){if((c.type!=='rank'&&c.type!=='level')||c.min!==expected[0]||c.max!==expected[1])fail();}
    else if(row.id>=8&&row.id<=13){if(c.type!=='stage'||c.stage!==14-row.id)fail();}
    else if(c.type!=='all')fail();
  }
  for(const kind of [1,2,3,4,5,6,7,8]) {
    const group=rows.filter(row=>row.kind===kind);
    if(group.filter(row=>row.condition.type==='all').length!==1)fail();
    if(kind===2||kind===4) {
      const ranges=group.flatMap(row=>row.condition.type==='rank'||row.condition.type==='level'?[row.condition]:[]).sort((a,b)=>a.min-b.min);
      if(ranges.length!==4||ranges[0].min!==1||ranges.some((r,i)=>i>0&&r.min!==ranges[i-1].max+1)||ranges.at(-1)!.max!==(kind===2?99999:9999))fail();
      const ends=ranges.map(r=>r.max),expected=kind===2?[10,50,100,99999]:[50,100,150,9999];
      if(ends.some((n,i)=>n!==expected[i]))fail();
    }
    if(kind===3){const rounds=group.flatMap(row=>row.condition.type==='stage'?[row.condition.stage]:[]).sort((a,b)=>a-b);if(rounds.length!==6||rounds.some((n,i)=>n!==i+1))fail();}
  }
  return rows;
}
export function videoFilter(catalog:readonly VideoFilter[],raw:unknown):VideoFilter {
  if(!int(raw,1,32767))fail('录像分类参数无效');const filter=catalog.find(row=>row.id===raw);if(!filter)fail('录像分类不存在');return filter;
}
/** Both codec int64 forms are supported; strings, rounded unsafe numbers and nonpositive IDs are refused. */
export function videoRecordId(raw:unknown):number {
  if(typeof raw==='bigint'){if(raw<1n||raw>BigInt(Number.MAX_SAFE_INTEGER))fail('录像编号无效');return Number(raw);}
  if(!int(raw,1,Number.MAX_SAFE_INTEGER))fail('录像编号无效');return raw;
}
/** Local policy: daily likes reset at Shanghai midnight and “this week” starts Monday there. */
export function videoCalendar(now:number) {
  if(!int(now))fail('录像馆服务器时间异常');
  const shifted=new Date((now+28800)*1000),dayStart=Math.floor((now+28800)/86400)*86400-28800;
  const weekStart=dayStart-(shifted.getUTCDay()+6)%7*86400;
  return{day:shifted.toISOString().slice(0,10),dayStart,nextDay:dayStart+86400,weekStart,nextWeek:weekStart+7*86400};
}
