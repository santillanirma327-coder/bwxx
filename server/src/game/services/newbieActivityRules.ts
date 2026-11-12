/** Complete original new_data contract; a fixed registration window, never renewed on login. */
import type {GameData} from '../../data/configLoader.ts';
import type {Descriptor} from './rewards.ts';
export const introInt=(v:unknown,min=0,max=0x7fffffff):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=min&&v<=max;
export const introObject=(v:unknown):v is Record<string,any>=>!!v&&typeof v==='object'&&!Array.isArray(v);
export interface IntroTask {id:number;type:number;target?:number;value:number;rewards:Descriptor[]}
export interface IntroCatalog {duration:number;required:number;tasks:IntroTask[];extra:Descriptor[]}
const fail=():never=>{throw Error('新人活动配置或期限异常');};
function gains(data:GameData,raw:unknown):Descriptor[]{
  if(!introObject(raw)||!Object.keys(raw).length)fail();
  return Object.entries(raw).map(([key,d])=>{
    if(!/^(0|[1-9]\d*)$/.test(key)||!introObject(d)||d.type!=='gain'||d.label!=='item'||d.bind!==1||
      !introInt(d.base_id,1)||!introInt(d.num,1)||!data.record('item_data','get_data',d.base_id))fail();
    return {type:'gain',label:'item',base_id:d.base_id,bind:1,num:d.num};
  });
}
export function introCatalog(data:GameData):IntroCatalog{
  const roots=data.records<Record<string,any>>('new_data','1'),rows=data.records<Record<string,any>>('new_data','2'),root=roots[0];
  if(roots.length!==1||!root||root.id!==1||root.time!==259200||root.task_number!==3||root.task_list!=='101,102,103'||rows.length!==3)fail();
  const tasks=[101,102,103].map((id,i)=>{
    const row=rows.find(r=>r.id===id),type=[22,30,44][i],value=[75,2,1][i];
    if(!row||row.type!==type||row.value!==value||row.update_type!==(i===0?2:1)||row.target!==(i===2?103002:''))fail();
    // front_ward is the original individual reward. The duplicate award on 103 is not a second grant.
    return {id,type,value,target:i===2?103002:undefined,rewards:gains(data,row.front_ward)};
  });
  return {duration:root.time,required:root.task_number,tasks,extra:gains(data,root.extra_award)};
}
export const introDay=(time:number)=>Math.floor((time+28800)/86400);
export function introEnd(created:number):number{if(!introInt(created)||!introInt(created+259200))fail();return created+259200;}
