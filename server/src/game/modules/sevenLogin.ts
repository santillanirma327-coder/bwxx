/** Original classic seven-day registration rewards (SevenLoginCtrl 30801/30802). */
import type {GameContext,GameModule,ModuleRegistrar} from '../types.ts';
import {parseDescriptors,grantByDesc,pushGainPopup} from '../services/rewards.ts';
import {labelToAttr} from '../services/attrs.ts';
import {pushRoleData} from './role.ts';
import {BagModule,StorageType} from './bag.ts';
import {assertEconomicState,assertEconomicRewardState} from '../services/welfareValidation.ts';
interface SevenLoginSave {claimed:number[]}
const dayStart=(t:number)=>Math.floor((t+28800)/86400)*86400-28800;
function age(ctx:GameContext):number {
 const born=ctx.session.player!.row.created_at,now=Math.floor(ctx.world.now());
 if(!Number.isSafeInteger(born)||born<=0||!Number.isSafeInteger(now)||now<born)throw Error('角色注册时间或服务器时间异常');
 return Math.min(127,1+(dayStart(now)-dayStart(born))/86400);
}
function assertSave(value:unknown):void{
 if(value===undefined)return;
 const raw=value as SevenLoginSave;
 if(!raw||typeof raw!=='object'||Array.isArray(raw)||!Array.isArray(raw.claimed)||raw.claimed.some(n=>!Number.isInteger(n)||n<1||n>7)||new Set(raw.claimed).size!==raw.claimed.length)throw Error('七日登录领取记录异常');
}
function claimed(ctx:GameContext):number[]{
 const p=ctx.session.player!,repo=ctx.world.deps.repo;
 // Install before any read can fail; background and unrelated saves must apply
 // the same checks to real SQL and pending state, including after a refusal.
 repo.setModuleValidator('sevenLogin',assertSave);
 const durable=repo.loadModule<SevenLoginSave>(p.rid,'sevenLogin',undefined);
 if(durable===undefined&&repo.listModules(p.rid).includes('sevenLogin'))throw Error('七日登录持久记录无法读取');
 const raw=p.read<SevenLoginSave>('sevenLogin');
 for(const value of [durable,raw])assertSave(value);
 return [...(raw?.claimed??[])].sort((a,b)=>a-b);
}
function gift(ctx:GameContext,day:number){
 const row=ctx.world.deps.data.record<any>('seven_day_login_data','1',day),raw=row?.award,entries=raw&&typeof raw==='object'?('type'in raw?[raw]:Object.values(raw)):[],plan=parseDescriptors(raw);
 if(row?.day!==day||!plan.length||plan.length!==entries.length)throw Error('登录奖励配置缺失');
 for(const d of plan)if(d.type!=='gain'||!Number.isSafeInteger(Number(d.num))||Number(d.num)<1||
  (d.label==='item'?(!Number.isSafeInteger(Number(d.base_id))||Number(d.base_id)<1||!ctx.world.deps.data.record('item_data','get_data',Number(d.base_id))):labelToAttr(d.label)===undefined))throw Error('登录奖励配置异常');
 return plan;
}
export class SevenLoginModule implements GameModule {
 readonly name='sevenLogin';
 register(reg:ModuleRegistrar){reg.on(30801,ctx=>this.info(ctx));reg.on(30802,ctx=>this.claim(ctx));}
 onEnter(ctx:GameContext){this.info(ctx);}
 private info(ctx:GameContext){if(!ctx.session.player)return;try{const days=claimed(ctx);ctx.session.send(30801,{day:age(ctx),day_list:days.map(day=>({day})),is_new:0});}
  catch(error){ctx.world.log.error('七日登录查询失败 rid='+ctx.session.player.rid+': '+String(error));ctx.session.send(30801,{day:0,day_list:[],is_new:0});}}
 private claim(ctx:GameContext){const p=ctx.session.player;if(!p)return;const original=ctx.session,day=ctx.data.day;
  const fail=(msg:string)=>original.send(30802,{res:0,msg,day:Number.isInteger(day)&&Number(day)>=0&&Number(day)<=255?day:0});
  if(!Number.isInteger(day)||Number(day)<1||Number(day)>7)return fail('奖励天数无效');
  const session=Object.create(original);session.send=(cmd:number,value:Record<string,unknown>)=>{const copy=structuredClone(value);p.afterCommit(()=>original.send(cmd,copy));};ctx={...ctx,session};
  try{assertEconomicState(ctx,['wallet','bag']);p.commitMutation(()=>{const days=claimed(ctx);if(days.includes(Number(day)))throw Error('该天奖励已领取');if(Number(day)>age(ctx))throw Error('还没到领取时间');
    const previous={...(p.peek<{res:Record<string,number>}>('wallet')?.res??{})};
    const plan=gift(ctx,Number(day)),got=grantByDesc(p,plan);if(got.items.length+got.assets.length!==plan.length)throw Error('登录奖励发放不完整');
    assertEconomicRewardState(ctx,previous);
    p.set('sevenLogin',{...p.read<SevenLoginSave>('sevenLogin'),claimed:[...days,Number(day)].sort((a,b)=>a-b)});pushRoleData(ctx.session);ctx.session.send(17000,new BagModule().payload(p,StorageType.backpack));ctx.session.send(30802,{res:1,msg:'',day});this.info(ctx);pushGainPopup(ctx.session,got);
   });}
  catch(error){ctx.world.log.error('七日登录领奖失败 rid='+p.rid+': '+String(error));fail(error instanceof Error&&!/SQL|sqlite|database|write/i.test(error.message)?error.message:'奖励保存失败，请重试');}
 }
}
