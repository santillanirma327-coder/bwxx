import type { World } from '../world.ts';
import type { Player } from '../player.ts';
import { parseDescriptors } from './rewards.ts';
import { RES_ITEM_BASE_ID } from './attrs.ts';
import { pushMailList } from '../modules/mail.ts';
import {assertQuickActivityState} from './quickActivityStateValidation.ts';

export interface QuickTerm { id:number; start:number; end:number; close:number; rules:string; rankRules:string; local:boolean }
export interface QuickSeason { term:QuickTerm; scores:Record<string,number>; settled:boolean }
export interface QuickSave { start:number; times:number; claimed:number[] }
export const QUICK_ACTIVITY_ID=1301;
const key=(world:World)=>'quickActivity:season:'+world.deps.config.zoneId;
export function quickSeason(world:World):QuickSeason|undefined {
  const raw=world.deps.repo.getGlobal(key(world));return raw?JSON.parse(raw):undefined;
}
export function quickSave(player:Player):QuickSave {
  assertQuickActivityState(player);
  const save=player.get<QuickSave>('quickActivity',()=>({start:0,times:0,claimed:[]}));
  save.start??=0;save.times??=0;save.claimed??=[];
  return save;
}
export function tuples(raw:string):number[][] {
  return [...String(raw??'').matchAll(/\{([\d,\s]+)\}/g)].map(m=>m[1].split(',').map(Number));
}
/** Actual open-day schedules; openTime=0 uses an explicit, fixed Shanghai weekly local season. */
export function quickTerm(world:World):QuickTerm|undefined {
  const rows=world.deps.data.records<any>('activity_data','2').filter(r=>r.activity_id===QUICK_ACTIVITY_ID&&r.type===13);
  if(!rows.length)return;
  const now=world.now(),opened=Number(world.deps.config.openTime??0);
  if(opened<=0){
    const day=Math.floor((now+8*3600)/86400),weekday=(new Date(day*86400000).getUTCDay()+6)%7;
    const start=(day-weekday)*86400-8*3600,row=rows.sort((a,b)=>a.id-b.id)[0];
    return{id:row.id,start,end:start+7*86400-1,close:start+7*86400,rules:row.rules,rankRules:row.rules2,local:true};
  }
  const terms=rows.map(row=>{
    const a=row.start_time?.open_day,b=row.end_time?.open_day;
    if(!a||!b)return;
    const start=opened+(Number(a[0])-1)*86400+Number(a[1]),end=opened+(Number(b[0])-1)*86400+Number(b[1]);
    return{id:row.id,start,end,close:end+86400,rules:row.rules,rankRules:row.rules2,local:false};
  }).filter((t):t is QuickTerm=>!!t&&Number.isSafeInteger(t.start)&&Number.isSafeInteger(t.end));
  return terms.find(t=>now>=t.start&&now<=t.end)
    ??terms.find(t=>now>t.end&&now<t.close);
}
export function quickOpen(world:World,term=quickTerm(world)):boolean {
  if(!term||world.now()<term.start||world.now()>term.end)return false;
  const saved=quickSeason(world);
  return !saved||saved.term.start<term.start||saved.term.start===term.start&&!saved.settled;
}
export function quickRewards(world:World,awardId:number):{base_id:number;quantity:number}[]{
  const raw=world.deps.data.record<any>('activity_data','3',awardId)?.award;
  const ds=parseDescriptors(raw);
  if(!ds.length)throw Error('速战活动奖励配置缺失');
  return ds.map(d=>{
    const base_id=d.label==='item'?Number(d.base_id):Number(Object.entries(RES_ITEM_BASE_ID).find(([,label])=>label===d.label)?.[0]);
    if(d.type!=='gain'||!Number.isSafeInteger(base_id)||base_id<=0||!Number.isSafeInteger(Number(d.num))||Number(d.num)<=0)
      throw Error('速战活动奖励配置无效');
    return{base_id,quantity:Number(d.num)};
  });
}
export function quickRows(world:World,player:Player,term:QuickTerm){
  const save=quickSave(player),times=save.start===term.start?save.times:0;
  return tuples(term.rules).map(([target,award])=>({
    times:target,status:save.start===term.start&&save.claimed.includes(target)?2:times>=target?1:0,
    items:quickRewards(world,award),
  }));
}
/** Called within the same player transaction as the real 14105 rewards and costs. */
export function recordQuickBattle(world:World,player:Player):void {
  const term=quickTerm(world);if(!quickOpen(world,term))return;
  const save=quickSave(player);if(save.start>term!.start)return;
  if(save.start<term!.start){save.start=term!.start;save.times=0;save.claimed=[];}
  if(save.times>=0x7fffffff)throw Error('速战活动次数已达协议上限');
  save.times++;player.markDirty('quickActivity');
  const season=quickSeason(world);
  if(season&&season.term.start<term!.start&&!season.settled)throw Error('上期速战活动正在结算，请重试');
  const next:QuickSeason=season?.term.start===term!.start?season:{term:term!,scores:{},settled:false};
  next.scores[player.rid]=save.times;
  world.deps.repo.setGlobal(key(world),JSON.stringify(next));
  player.afterCommit(()=>world.getOnline(player.rid)?.send(19044,{activity_id:QUICK_ACTIVITY_ID,times:save.times,list:quickRows(world,player,term!)}));
}
export function quickRanked(world:World,term=quickTerm(world)){
  const season=quickSeason(world);
  if(!term||season?.term.start!==term.start)return [];
  return Object.entries(season.scores).filter(([,n])=>n>0).sort((a,b)=>b[1]-a[1]||Number(a[0])-Number(b[0]))
    .map(([rid,times],index)=>({rid:Number(rid),times,rank:index+1}));
}
/** Only observed participants receive awards; the complete mail batch and marker commit together. */
export function settleQuickActivity(world:World):void {
  const season=quickSeason(world);
  if(!season||season.settled||world.now()<=season.term.end)return;
  const repo=world.deps.repo,notices:number[]=[];
  repo.transaction(()=>{
    const current=quickSeason(world);if(!current||current.settled||world.now()<=current.term.end)return;
    const tiers=tuples(current.term.rankRules);if(!tiers.length)throw Error('速战排行奖励配置缺失');
    for(const row of quickRanked(world,current.term)){
      const award=tiers.find(([min,max])=>row.rank>=min&&row.rank<=max)?.[2];if(!award)continue;
      const items=quickRewards(world,award).map(item=>({base_id:item.base_id,quantity:item.quantity,bind:1}));
      repo.addMail({rid:row.rid,title:'速战达人排行奖励 '+new Date((current.term.start+8*3600)*1000).toISOString().slice(0,10),
        content:'本期速战达人活动排名第'+row.rank+'名，累计快速作战'+row.times+'次。',sender:'系统',
        items:JSON.stringify({assets:[],items}),created_at:world.now(),expire_at:world.now()+30*86400});
      notices.push(row.rid);
    }
    current.settled=true;repo.setGlobal(key(world),JSON.stringify(current));
  });
  for(const rid of notices)try{pushMailList(world,rid);}catch(error){world.log.error('速战排名邮件已保存，通知待拉取: '+String(error));}
}
