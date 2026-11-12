/** Local tournament receives only. Cross-server mode and server pushes have no receive handlers. */
import type {GameContext,GameModule,ModuleRegistrar} from '../types.ts';
import {WARLORDS_RULES} from '../services/warlordsRules.ts';
import {warlordsStatus} from '../services/warlordsProtocol.ts';
import {warlordsOwnMatch,warlordsGuessPanel,warlordsBracket,warlordsHistoryDetail,warlordsStats,warlordsGuessHistory,warlordsLatestEvent} from '../services/warlordsHistory.ts';
import {placeWarlordsBet} from '../services/warlordsPurse.ts';
import {warlordsWorshipPanel,worshipWarlords} from '../services/warlordsWorship.ts';
import {saveWarlordsTeam} from '../services/warlordsTeams.ts';
import {pushGainPopup} from '../services/rewards.ts';
export class WarlordsModule implements GameModule {
 readonly name='warlords';
 register(reg:ModuleRegistrar):void {
  const query=(cmd:number,read:(ctx:GameContext)=>Record<string,unknown>)=>reg.on(cmd,ctx=>this.query(ctx,()=>ctx.reply(cmd,read(ctx))));
  query(14241,ctx=>warlordsStatus(ctx.world));
  query(14242,ctx=>warlordsOwnMatch(ctx.world,ctx.session.player!.rid));
  query(14243,ctx=>warlordsGuessPanel(ctx.world,ctx.session.player!.rid));
  query(14244,ctx=>warlordsBracket(ctx.world));
  query(14246,ctx=>warlordsWorshipPanel(ctx));
  query(14248,ctx=>warlordsHistoryDetail(ctx.world,ctx.data.stage,ctx.data.role_id));
  query(14249,ctx=>{const {rank,join,win}=warlordsStats(ctx.world,ctx.session.player!.rid);return{rank,join,win};});
  query(14254,ctx=>warlordsGuessHistory(ctx.world,ctx.session.player!.rid));
  reg.on(14253,ctx=>this.mutate(ctx,()=>{saveWarlordsTeam(ctx,ctx.data.list);return{msg:'逐鹿阵容已保存，开赛后调整于下期生效'};}));
  reg.on(14245,ctx=>{
   const raw=typeof ctx.data.id==='bigint'?Number(ctx.data.id):ctx.data.id,id=typeof raw==='number'&&Number.isSafeInteger(raw)&&raw>0?raw:0;
   this.mutate(ctx,()=>{const j=warlordsLatestEvent(ctx.world);if(!j)throw Error('当前没有已开始的逐鹿赛事');const p=placeWarlordsBet(ctx.world,ctx.session.player!,j.event.start,ctx.data.id,ctx.data.num);return{id,guess_coin:p.balance};},{id,guess_coin:0});
  });
  reg.on(14247,ctx=>{
   const pos=typeof ctx.data.pos==='number'&&Number.isInteger(ctx.data.pos)&&ctx.data.pos>=1&&ctx.data.pos<=4?ctx.data.pos:0;
   const saved=this.mutate(ctx,()=>{worshipWarlords(ctx,ctx.data.pos);return{pos};},{pos});
   if(saved)this.notify(ctx,()=>pushGainPopup(ctx.session,{assets:[{label:'prestige',num:50}]}));
  });
 }
 onEnter(ctx:GameContext):void {this.query(ctx,()=>ctx.reply(14241,warlordsStatus(ctx.world)));this.query(ctx,()=>ctx.reply(14246,warlordsWorshipPanel(ctx)));}
 private gate(ctx:GameContext):void {const p=ctx.session.player;if(!p||p.row.zone_id!==ctx.world.deps.config.zoneId||!Number.isSafeInteger(p.lev)||p.lev<WARLORDS_RULES.openLevel)throw Error('角色达到8级开放本服群雄逐鹿');}
 private query(ctx:GameContext,read:()=>void):void {if(!ctx.session.player)return;try{this.gate(ctx);read();}catch(error){ctx.world.log.error(`逐鹿查询拒绝: ${String(error)}`);}}
 private notify(ctx:GameContext,send:()=>void):void {try{send();}catch(error){ctx.world.log.error(`逐鹿已保存，通知失败: ${String(error)}`);}}
 /** Services own their transactions. A reply failure cannot turn a committed action into a failure reply. */
 private mutate(ctx:GameContext,write:()=>Record<string,unknown>,extra:Record<string,unknown>={}):boolean {
  if(!ctx.session.player)return false;let result:Record<string,unknown>;
  try{this.gate(ctx);result=write();}catch(error){ctx.world.log.error(`逐鹿操作拒绝: ${String(error)}`);ctx.reply(ctx.cmd,{res:0,msg:error instanceof Error?error.message:'保存失败，请重试',...extra});return false;}
  this.notify(ctx,()=>ctx.reply(ctx.cmd,{res:1,msg:'',...result}));return true;
 }
}
