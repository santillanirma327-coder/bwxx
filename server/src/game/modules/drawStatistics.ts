import type { GameModule,ModuleRegistrar } from '../types.ts';
import { pavilionStat } from '../services/artifactPavilion.ts';
import { limitedRecruitStat } from '../services/limitedRecruit.ts';
import { eastHanStat } from '../services/eastHanTreasure.ts';
import { newHeroRecruitStat } from '../services/newHeroRecruit.ts';
import { heroChooseStat } from '../services/heroChooseRecruit.ts';
import { artifactChooseStat } from '../services/artifactChoose.ts';
import { treasureStat } from '../services/treasureState.ts';

/** Native shared draw-counter query. Only restored, authoritative counters are returned. */
export class DrawStatisticsModule implements GameModule {
  readonly name='drawStatistics';
  register(reg:ModuleRegistrar):void {
    reg.on(12390,ctx=>{
      const p=ctx.session.player;if(!p)return;
      ctx.session.send(12390,{stat_list:[limitedRecruitStat(ctx.world,p),newHeroRecruitStat(ctx.world,p),eastHanStat(ctx.world,p),pavilionStat(ctx.world,p),heroChooseStat(ctx.world,p),artifactChooseStat(ctx.world,p),treasureStat(ctx.world,p)]});
    });
  }
}
