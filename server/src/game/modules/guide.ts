/** 新手引导已关闭；保留协议兼容，旧客户端上报不再推进任何引导。 */
import { NProto } from '../../protocol/consts.ts';
import type { Player } from '../player.ts';
import type { GameContext, GameModule, ModuleRegistrar } from '../types.ts';
import { registerSystemPush, qctx } from '../services/systemSync.ts';

export interface GuideSave { done: number[]; last_report: number; }
export function getGuideSave(player: Player): GuideSave {
  const save = player.get<GuideSave>('guide', () => ({ done: [], last_report: 0 }));
  save.done ??= [];
  save.last_report ??= 0;
  return save;
}
export class GuideModule implements GameModule {
  readonly name = 'guide';
  register(reg: ModuleRegistrar): void {
    registerSystemPush('guide', session => this.push(qctx(session)));
    reg.on(NProto.S11201, ctx => this.push(ctx));
    reg.on(NProto.S11202, ctx => {
      if (!ctx.session.player) return;
      ctx.session.send(NProto.R11202, { res: 1, msg: '', id: Number(ctx.data.id ?? 0) });
      this.push(ctx);
    });
  }
  onEnter(ctx: GameContext): void { this.push(ctx); }
  private push(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const save = getGuideSave(player);
    const completed = new Set(save.done);
    for (const row of ctx.world.deps.data.records<{ id: number }>('guide_data', '1')) {
      if (Number(row.id) > 0) completed.add(Number(row.id));
    }
    if (completed.size !== save.done.length) {
      save.done = [...completed];
      player.markDirty('guide');
    }
    ctx.session.send(NProto.R11201, { id: 0 });
  }
}
