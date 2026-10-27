import { readFileSync } from 'node:fs';
import type { GameContext, GameModule, ModuleRegistrar } from '../types.ts';
import { HeroModule, type HeroSave } from './hero.ts';
import { previewPlayer } from '../services/previewPlayer.ts';
import { guildOf } from './guild.ts';

const policy = JSON.parse(readFileSync(new URL('../../../data/local-gameplay/hero-share.json', import.meta.url), 'utf8'));
if (![policy.keepSeconds, policy.cooldownSeconds].every(n => Number.isSafeInteger(n) && n > 0)) throw Error('Invalid hero share policy');
const uint = (n: unknown): n is number => typeof n === 'number' && Number.isInteger(n) && n > 0 && n <= 0xffffffff;

/** A query ID is a durable snapshot ID, never a hero instance ID. */
export function findHeroShare(ctx: GameContext, id: unknown) {
  const player = ctx.session.player;
  if (!player || !uint(id)) return undefined;
  const share = ctx.world.deps.repo.getHeroShare(player.row.zone_id, ctx.world.deps.config.platform, id, ctx.world.now());
  if (!share || (share.channel === 4 && (!share.guildId || share.guildId !== player.row.guild_id))) return undefined;
  return share;
}

export class HeroShareModule implements GameModule {
  readonly name = 'heroShare';
  register(reg: ModuleRegistrar): void {
    reg.on(10411, ctx => this.create(ctx));
    reg.on(12091, ctx => this.query(ctx));
  }

  private create(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const heroId = ctx.data.hero_id, channel = ctx.data.sign;
    try {
      if (!uint(heroId) || ![1, 4, 8].includes(channel as number)) throw Error('分享参数无效');
      if (channel === 4 && !player.row.guild_id) throw Error('请先加入军团');
      const view = previewPlayer(player), heroes = view.read<HeroSave>('hero')?.heroes;
      if (!Array.isArray(heroes) || heroes.filter(h => h.id === heroId).length !== 1) throw Error('武将不存在');
      const hero = new HeroModule().heroToProto(heroes.find(h => h.id === heroId)!, ctx.world.deps.data, view);
      if (!Number.isInteger(hero.fc) || Number(hero.fc) < 0) throw Error('武将属性无效');
      const guild = guildOf(view), guild_skill_list: { career: number; lev: number }[] = [];
      for (let career = 1; career <= 4; career++) {
        const lev = Math.max(0, ...Object.entries(guild?.skills ?? {}).filter(([key]) => key.includes(':') ? Number(key.split(':')[0]) === career : (Number(player.row.career) || 1) === career).map(([, value]) => Number(value)));
        if (!Number.isInteger(lev) || lev > 32767) throw Error('军团属性无效');
        if (lev) guild_skill_list.push({ career, lev });
      }
      const id = ctx.world.deps.repo.createHeroShare({ zoneId: player.row.zone_id, platform: ctx.world.deps.config.platform, rid: player.rid, guildId: channel === 4 ? player.row.guild_id : 0, channel: channel as number, snapshot: { hero_list: [hero], guild_skill_list }, now: ctx.world.now(), ...policy });
      ctx.session.send(10411, { res: 1, msg: '', hero_id: heroId, id, sign: channel });
    } catch (error) {
      ctx.session.send(10411, { res: 0, msg: error instanceof Error ? error.message : '分享失败', hero_id: uint(heroId) ? heroId : 0, id: 0, sign: typeof channel === 'number' && Number.isInteger(channel) && channel >= -128 && channel <= 127 ? channel : 0 });
    }
  }

  private query(ctx: GameContext): void {
    if (!ctx.session.player) return;
    try {
      if (ctx.data.platform !== ctx.world.deps.config.platform || ctx.data.zone_id !== ctx.session.player.row.zone_id) throw Error('分享不属于当前区服');
      const share = findHeroShare(ctx, ctx.data.query_id);
      if (!share || share.snapshot.hero_list?.length !== 1) throw Error('分享不存在、已过期或无权查看');
      ctx.session.send(12091, { res: 1, msg: '', ...share.snapshot });
    } catch (error) {
      ctx.session.send(12091, { res: 0, msg: error instanceof Error ? error.message : '查看分享失败', hero_list: [], guild_skill_list: [] });
    }
  }
}
