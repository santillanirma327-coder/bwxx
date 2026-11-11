/** Pure contracts shared by the pending real143xx settlement and its19158/19160 order. No protocol is opened here. */
import type {GameData} from '../../data/configLoader.ts';
import {parseDescriptors,type Descriptor} from './rewards.ts';

type Row=Record<string,any>;
function fail():never{throw Error('段位赛规则、进度或奖励配置异常');}
const object=(v:unknown):v is Row=>!!v&&typeof v==='object'&&!Array.isArray(v);
function integer(v:unknown,min=0,max=0x7fffffff):number {if(typeof v!=='number'||!Number.isSafeInteger(v)||v<min||v>max)fail();return v;}
function date(v:unknown):v is string {if(typeof v!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(v))return false;const ms=Date.parse(v+'T00:00:00Z');return Number.isFinite(ms)&&new Date(ms).toISOString().slice(0,10)===v;}

export function duanConfig(data:GameData){
  const base=(key:number)=>data.record<Row>('kfdan_data','1',key)?.val;
  const worldLevel=integer(base(1),1),roleLevel=integer(base(2),1),days=integer(base(5),1),free=integer(base(11),1,65535),buy=integer(base(12),1,255),kingLevel=integer(base(10),1,22),basePoint=integer(base(7),0,32767);
  if(days!==21)fail(); // The original UI hard-codes day10 and the final3 days.
  const ranks=Object.entries(data.sheet<Row>('kfdan_data','2')).map(([key,row])=>{
    const level=integer(Number(key),1,22);if(!object(row)||typeof row.name!=='string')fail();
    return{...row,level,need_exp:integer(row.need_exp,1,999999),cond:integer(row.cond,1,2)};
  }).sort((a,b)=>a.level-b.level);
  if(ranks.length!==22||ranks.some((r,i)=>r.level!==i+1))fail();
  const prices=Array.from({length:buy},(_,i)=>integer(data.record<Row>('kfdan_data','3',i+1)?.gold,1,0xffffffff));
  return{worldLevel,roleLevel,days,free,buy,kingLevel,basePoint,ranks,prices};
}

export function duanDay(now:number):string {integer(now);return new Date((now+28800)*1000).toISOString().slice(0,10);}
/** World visibility uses the same original threshold as ranked operations. */
export function duanWorldUnlocked(world:{deps:{data:GameData;config:{worldLevel:number}}}):boolean {
  try {return Number.isSafeInteger(world.deps.config.worldLevel)&&world.deps.config.worldLevel>=duanConfig(world.deps.data).worldLevel;}
  catch {return false;}
}
/** The caller supplies the documented local server anchor; this is not evidence of the original absolute epoch. */
export function duanWindow(anchor:number,now:number){
  integer(anchor);integer(now);const origin=Math.floor((anchor+28800)/86400)*86400-28800;
  if(now<origin)fail();const id=Math.floor((now-origin)/(21*86400))+1,start=origin+(id-1)*21*86400,end=start+21*86400;
  integer(id,1,32767);integer(end,1);return{id,start,half:start+10*86400,king:end-3*86400,end};
}
export interface DuanQuota {day:string;freeUsed:number;bought:number;paidUsed:number}
export function duanQuota(raw:DuanQuota|undefined,now:number,free=3,buy=5){
  integer(free,1,65535);integer(buy,1,255);const today=duanDay(now),old=raw??{day:today,freeUsed:0,bought:0,paidUsed:0};
  if(!object(old)||!date(old.day))fail();integer(old.freeUsed,0,free);integer(old.bought,0,buy);integer(old.paidUsed,0,old.bought);
  const q=old.day<today?{day:today,freeUsed:0,bought:0,paidUsed:0}:{...old};
  return{...q,left:free-q.freeUsed+q.bought-q.paidUsed,leftBuy:buy-q.bought};
}

const inherited=[1,1,1,1,1,1,2,3,3,4,5,6,6,7,8,9,9,10,11,12,13,13];
export function duanInheritance(level:number):number{return inherited[integer(level,1,22)-1];}
export interface DuanProgress {level:number;exp:number;cache:number;maxLevel:number;point:number;adv:number[]}
/** Storage0=pending/1=win/2=loss; native setResultList uses1=win/0=loss/other=pending. */
export function duanAdvList(adv:readonly number[]){if(adv.some(n=>![0,1,2].includes(n)))fail();return adv.map(n=>({res:n===0?2:n===1?1:0}));}
export interface DuanResult {win:boolean;experience:number;points:number;promotionLoss:number}
export function assertDuanProgress(data:GameData,old:DuanProgress):void {
  assertRankProgress(duanConfig(data).ranks,old);
}
export function assertRankProgress(ranks:readonly {need_exp:number;cond:number}[],old:DuanProgress):void {
  if(!object(old))fail();
  const level=integer(old.level,1,ranks.length),row=ranks[level-1];integer(old.exp,0,Math.min(32767,row.need_exp));integer(old.cache,0,32767);integer(old.maxLevel,level,ranks.length);integer(old.point,0,32767);
  const length=row.cond===1?1:3;
  if(!Array.isArray(old.adv)||old.adv.length!==0&&old.adv.length!==length||old.adv.some(n=>![0,1,2].includes(n)))fail();
  if(old.adv.length){const empty=old.adv.indexOf(0);if(level===ranks.length||old.exp!==row.need_exp||empty<0||old.adv.slice(empty).some(n=>n!==0)||old.adv.filter(n=>n===1).length>=row.cond||old.adv.filter(n=>n===2).length>length-row.cond)fail();}
  else if(level<ranks.length&&old.exp===row.need_exp)fail();
}
/** Outcome and deltas must come from committed server combat; client requests never supply them. */
export function duanProgress(data:GameData,old:DuanProgress,result:DuanResult):DuanProgress {
  return advanceRankProgress(duanConfig(data).ranks,old,result);
}
export function advanceRankProgress(ranks:readonly {need_exp:number;cond:number}[],old:DuanProgress,result:DuanResult):DuanProgress {
  assertRankProgress(ranks,old);if(!object(result)||typeof result.win!=='boolean')fail();
  const level=old.level,row=ranks[level-1],length=row.cond===1?1:3;
  integer(result.experience,-32767,32767);integer(result.points,-32767,32767);integer(result.promotionLoss,1,32767);
  if(result.win?result.experience<=0||result.points<0:result.experience>=0||result.points>0)fail();
  const next=structuredClone(old);next.point=Math.min(32767,Math.max(0,old.point+result.points));
  if(next.adv.length){
    next.adv[next.adv.indexOf(0)]=result.win?1:2;const won=next.adv.filter(n=>n===1).length,lost=next.adv.filter(n=>n===2).length;
    if(won>=row.cond){next.level++;next.exp=0;next.maxLevel=Math.max(next.maxLevel,next.level);next.adv=[];}
    else if(lost>length-row.cond){next.exp=Math.max(0,next.exp-result.promotionLoss);next.adv=[];}
    return next;
  }
  if(result.win){
    if(level===ranks.length)return next;
    const total=next.exp+result.experience;
    if(total>=row.need_exp){next.exp=row.need_exp;next.cache=integer(next.cache+total-row.need_exp,0,32767);next.adv=Array(length).fill(0);}
    else next.exp=total;
  }else{
    let remaining=next.exp+result.experience;
    if(remaining<0){const used=Math.min(next.cache,-remaining);next.cache-=used;remaining+=used;}
    while(remaining<0&&next.level>1){next.level--;remaining+=ranks[next.level-1].need_exp;}
    next.exp=Math.max(0,remaining);
  }
  return next;
}

export function duanGains(data:GameData,raw:unknown):Descriptor[]{
  if(raw==='')return[];if(!object(raw))fail();const entries='type' in raw?[raw]:Object.values(raw),ds=parseDescriptors(raw);
  if(!entries.length||entries.length!==ds.length)fail();
  for(const d of ds){if(d.type!=='gain'||d.label!=='item'||!data.record('item_data','get_data',integer(d.base_id,1))||d.bind!==undefined&&d.bind!==0&&d.bind!==1)fail();integer(d.num,1,0x7fffffff);}
  return ds.map(d=>({...d}));
}
export function duanOrderRows(data:GameData){
  const phases=data.records<Row>('duan_war_order_data','phase'),seen=new Set<number>();
  for(const p of phases){integer(p.term_id,1,32767);if(p.charge_id!==1302||seen.has(p.term_id))fail();seen.add(p.term_id);}
  if(!seen.size)fail();const tiers=new Set<string>(),conditions=new Map<number,number>();
  const rows=data.records<Row>('duan_war_order_data','award').map(row=>{
    if(!object(row)||!seen.has(row.term_id))fail();integer(row.win_num,0,32767);integer(row.condi,0,1);
    const key=row.term_id+':'+row.win_num;if(tiers.has(key)||conditions.has(row.term_id)&&conditions.get(row.term_id)!==row.condi)fail();tiers.add(key);conditions.set(row.term_id,row.condi);
    return{...row,term_id:row.term_id as number,win_num:row.win_num as number,condi:row.condi as number,normal:duanGains(data,row.award),premium:duanGains(data,row.award2)};
  });
  if(conditions.size!==seen.size)fail();return rows.sort((a,b)=>a.term_id-b.term_id||a.win_num-b.win_num);
}
export interface DuanOrderRights {term:number;wins:number;played:number;advanced:boolean;normal:number[];premium:number[]}
/** Claim only one original exact tier. Empty normal rows do not authorize free premium items. */
export function duanOrderClaim(data:GameData,old:DuanOrderRights,tier:number){
  if(!object(old)||typeof old.advanced!=='boolean')fail();integer(old.term,1);integer(old.played,0,65535);integer(old.wins,0,old.played);integer(tier,0,32767);
  const rows=duanOrderRows(data).filter(r=>r.term_id===old.term),available=new Set(rows.map(r=>r.win_num)),row=rows.find(r=>r.win_num===tier);
  for(const list of [old.normal,old.premium])if(!Array.isArray(list)||new Set(list).size!==list.length||list.some(n=>!available.has(n)))fail();
  if(!old.advanced&&old.premium.length)fail();if(!row||tier>(row.condi===0?old.wins:old.played))fail();
  const next=structuredClone(old),rewards:Descriptor[]=[];
  if(!next.normal.includes(tier))rewards.push(...row.normal);
  if(next.advanced&&!next.premium.includes(tier))rewards.push(...row.premium);
  if(!rewards.length)fail();
  if(!next.normal.includes(tier))next.normal.push(tier);
  if(next.advanced&&!next.premium.includes(tier))next.premium.push(tier);
  return{next,rewards};
}
