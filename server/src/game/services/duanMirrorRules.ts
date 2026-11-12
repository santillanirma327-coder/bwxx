/** Original mirror tables. No ordinary-season inheritance or king-team eligibility. */
import type {GameData} from '../../data/configLoader.ts';
import {assertRankProgress,advanceRankProgress,type DuanProgress,type DuanResult} from './duanRules.ts';
const fail=():never=>{throw Error('镜像段位赛规则配置异常');};
const integer=(v:unknown,min=0,max=0x7fffffff):number=>{if(typeof v!=='number'||!Number.isSafeInteger(v)||v<min||v>max)fail();return v;};
export function mirrorConfig(data:GameData){
 const base=(id:number)=>data.record<{val:unknown}>('act_kfdan_data','1',id)?.val;
 const roleLevel=integer(base(2),1),worldLevel=integer(base(1),1),free=integer(base(11),1,65535),buy=integer(base(12),1,255),basePoint=integer(base(7),0,32767);
 if(free!==5||buy!==5)fail();
 const ranks=Object.entries(data.sheet<any>('act_kfdan_data','2')).map(([key,row])=>{
  if(!row||typeof row!=='object'||typeof row.name!=='string')fail();
  return{...row,level:integer(Number(key),1,15),need_exp:integer(row.need_exp,1,999999),cond:integer(row.cond,1,2)};
 }).sort((a,b)=>a.level-b.level);
 if(ranks.length!==15||ranks.some((r,i)=>r.level!==i+1||r.cond!==(i<6?1:2)))fail();
 const prices=Array.from({length:buy},(_,i)=>integer(data.record<{gold:unknown}>('act_kfdan_data','3',i+1)?.gold,1,0xffffffff));
 return{roleLevel,worldLevel,free,buy,basePoint,ranks,prices};
}
export const assertMirrorProgress=(data:GameData,p:DuanProgress)=>assertRankProgress(mirrorConfig(data).ranks,p);
export const mirrorProgress=(data:GameData,p:DuanProgress,result:DuanResult)=>advanceRankProgress(mirrorConfig(data).ranks,p,result);
