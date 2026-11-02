import type {GameContext, GameModule, ModuleRegistrar} from '../types.ts';
import {bindAndMigrateLuoyangGifts, luoyangGiftPayload} from '../services/luoyangGifts.ts';
export class LuoyangGiftsModule implements GameModule {
  readonly name = 'luoyangGifts';
  register(reg: ModuleRegistrar): void {reg.on(31601, ctx => this.push(ctx));}
  onEnter(ctx: GameContext): void {
    if (!ctx.session.player) return;
    try {bindAndMigrateLuoyangGifts(ctx);} catch (error) {ctx.world.log.error(`洛阳礼包初始化拒绝: ${String(error)}`);}
    this.push(ctx);
  }
  private push(ctx: GameContext): void {
    if (!ctx.session.player) return;
    try {ctx.session.send(31601, luoyangGiftPayload(ctx));}
    catch (error) {ctx.world.log.error(`洛阳礼包查询拒绝: ${String(error)}`);ctx.session.send(31601, {gift_list: []});}
  }
}
