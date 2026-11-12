import type {GameContext, GameModule, ModuleRegistrar} from '../types.ts';
import {Player} from '../player.ts';
import type {HeroSave} from './hero.ts';
import {buildLooks} from './role.ts';
import {previewPlayer} from '../services/previewPlayer.ts';
import {heroLinkConflict} from '../services/heroLinkState.ts';
import {makeBattleRecord, ourUnits} from '../services/battle.ts';
import {publishVideoRecord,videoProfile} from '../services/videoGalleryRecords.ts';

/** Original player-details sparring: a read-only PvP simulation, with no arena settlement. */
export class PlayerDuelModule implements GameModule {
  readonly name = 'playerDuel';

  register(reg: ModuleRegistrar): void {
    reg.on(14030, ctx => this.challenge(ctx));
  }

  private team(ctx: GameContext, player: Player) {
    const heroes = player.read<HeroSave>('hero')?.heroes;
    const positions = player.read<{pos: Record<string, number>}>('formation')?.pos;
    if (!Array.isArray(heroes) || !positions || typeof positions !== 'object' || Array.isArray(positions)) {
      throw new Error('切磋阵容无效，请先布阵');
    }
    const selected = new Set<number>();
    for (const [key, id] of Object.entries(positions)) {
      const pos = Number(key);
      if (String(pos) !== key || !Number.isInteger(pos) || pos < 1 || pos > 6 ||
          typeof id !== 'number' || !Number.isSafeInteger(id) || id <= 0 || id > 0x7fffffff ||
          selected.has(id) || heroes.filter(h => h.id === id).length !== 1) {
        throw new Error('切磋阵容无效，请先布阵');
      }
      const hero = heroes.find(h => h.id === id)!;
      if (!ctx.world.deps.data.record('hero_data', 'heroBase', hero.base_id)) {
        throw new Error('切磋武将不存在');
      }
      selected.add(id);
    }
    if (!selected.size || heroLinkConflict(ctx.world.deps.data, player, selected)) {
      throw new Error('切磋阵容为空或存在羁绊链接冲突');
    }
    const units = ourUnits(ctx, player, undefined, 1, positions);
    if (units.length !== selected.size) throw new Error('切磋阵容无效，请先布阵');
    return units;
  }

  private challenge(ctx: GameContext): void {
    const source = ctx.session.player;
    if (!source) return;
    let record: ReturnType<typeof makeBattleRecord>, recordId: number;
    try {
      const raw = ctx.data.id;
      const id = typeof raw === 'bigint' ? raw :
        typeof raw === 'number' && Number.isSafeInteger(raw) ? BigInt(raw) : 0n;
      if (id <= 0n || id > BigInt(Number.MAX_SAFE_INTEGER) || Number(id) === source.rid) {
        throw new Error('切磋目标无效');
      }
      const online = ctx.world.getOnline?.(Number(id))?.player;
      const row = online?.row ?? ctx.world.deps.repo.getRole(Number(id));
      if (!row || row.rid !== Number(id) || row.zone_id !== source.row.zone_id) {
        throw new Error('切磋对手不存在或不在本区');
      }
      const own = previewPlayer(source);
      const target = previewPlayer(online ?? new Player(ctx.world.deps.repo, row, () => ctx.world.now()));
      const ours = this.team(ctx, own), foes = this.team(ctx, target);
      // The simulator's HP ledger keys by actor ID; two players commonly both own hero #1.
      const used = new Set(ours.map(unit => unit.id));
      let next = 90000;
      for (const unit of foes) {
        while (used.has(next)) next++;
        unit.id = next++;
      }
      record = makeBattleRecord(ctx, own, {type: 2, pvp: true, stageId: 0, sceneId: 101,
        newbieProtection: false, ourUnits: ours, foeUnits: foes, foePlayer: target});
      record.role_list[0].zone_id = own.row.zone_id;
      record.role_list[0].sex = own.row.sex;
      record.role_list[0].looks = buildLooks(own);
      record.role_list[1].looks = buildLooks(target);
      const profiles=ctx.world.modules?.some(m=>m.name==='videoGallery')?[videoProfile(ctx,own),videoProfile(ctx,target)] as const:undefined;
      recordId = ctx.world.deps.repo.saveBattleRecord(source.row.zone_id, source.rid, record,id=>{
        if(profiles)publishVideoRecord(ctx,id,record,4,[profiles[0],profiles[1]]);
      });
    } catch (error) {
      ctx.world.log.error(`切磋未开始: ${String(error)}`);
      ctx.session.send(14030, {res: 0, msg: '切磋失败，请检查对手及双方阵容后重试', record_id: 0});
      return;
    }
    // Persist first: the client stores this ID before entering the original live fight.
    ctx.session.send(14030, {res: 1, msg: '', record_id: recordId});
    ctx.session.send(14002, record);
  }
}
