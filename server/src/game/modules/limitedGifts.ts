import type {GameContext, GameModule, ModuleRegistrar} from '../types.ts';
import {bindAndMigrateLimitedGifts, limitedGiftPayload} from '../services/limitedGifts.ts';
import {qctx, registerSystemPush} from '../services/systemSync.ts';

export class LimitedGiftsModule implements GameModule {
  readonly name = 'limitedGifts';
  register(reg: ModuleRegistrar): void {
    reg.on(12305, ctx => this.push(ctx));
    registerSystemPush('limitedGifts', session => this.push(qctx(session)));
  }
  onEnter(ctx: GameContext): void {
    if (!ctx.session.player) return;
    try {bindAndMigrateLimitedGifts(ctx);} catch (error) {ctx.world.log.error(`限时礼包初始化拒绝: ${String(error)}`);}
    this.push(ctx);
  }
  private push(ctx: GameContext): void {
    if (!ctx.session.player) return;
    try {ctx.session.send(12305, limitedGiftPayload(ctx));}
    catch (error) {
      ctx.world.log.error(`限时礼包查询拒绝: ${String(error)}`);
      ctx.session.send(12305, {gift_list: []});
      ctx.session.send(12307, {res: 0, msg: '限时礼包存档或配置异常，请联系管理员修复', gift_id: 0, left_num: 0});
    }
  }
}
