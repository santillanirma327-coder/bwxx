import type {GameContext,GameModule,ModuleRegistrar} from '../types.ts';
import {bindJingzhouChamber,chamberPayload} from '../services/jingzhouChamber.ts';
export class JingzhouChamberModule implements GameModule {
  readonly name='jingzhouChamber';
  register(reg:ModuleRegistrar):void {reg.on(19074,ctx=>this.push(ctx));}
  onEnter(ctx:GameContext):void {if(ctx.session.player){bindJingzhouChamber(ctx);this.push(ctx);}}
  private push(ctx:GameContext):void {
    if(!ctx.session.player)return;
    try {bindJingzhouChamber(ctx);ctx.session.send(19074,chamberPayload(ctx));}
    catch(error){ctx.world.log.error('荆州商会查询拒绝: '+String(error));ctx.session.send(19074,{activity_id:2701,status:0,start_time:0,end_time:0,list:[],slogan:''});}
  }
}
