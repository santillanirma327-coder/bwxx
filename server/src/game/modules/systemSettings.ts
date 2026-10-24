import type { GameContext, GameModule, ModuleRegistrar } from '../types.ts';
import { NProto } from '../../protocol/consts.ts';
import { systemSettings } from '../services/systemSettings.ts';

/** Native settings including cross-ranking privacy (11101/11102). */
export class SystemSettingsModule implements GameModule {
  readonly name = 'systemSettings';
  register(reg: ModuleRegistrar): void {
    reg.on(NProto.S11101, ctx => {
      if (ctx.session.player) ctx.session.send(NProto.R11101, {content: JSON.stringify(systemSettings(ctx.session.player))});
    });
    reg.on(NProto.S11102, ctx => this.save(ctx));
  }
  private save(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    let settings: Record<string, unknown>;
    try {
      const content = ctx.data.content;
      if (typeof content !== 'string' || Buffer.byteLength(content) > 16384) throw Error('Invalid size');
      settings = JSON.parse(content);
      if (!settings || Array.isArray(settings) || typeof settings !== 'object') throw Error('Invalid object');
      if (Object.keys(settings).some(key => ['__proto__','constructor','prototype'].includes(key))) throw Error('Invalid key');
    } catch {
      ctx.session.send(NProto.R11102, {res: 0, code: 1});
      return;
    }
    try {
      player.commitMutation(() => player.set('systemSettings', settings));
    } catch (error) {
      ctx.world.log.error('系统设置保存失败: ' + String(error));
      ctx.session.send(NProto.R11102, {res: 0, code: 2});
      return;
    }
    ctx.session.send(NProto.R11102, {res: 1, code: 0});
  }
}
