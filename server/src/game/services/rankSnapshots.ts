import type {World} from '../world.ts';
import type {RoleRow} from '../../db/repo.ts';
import type {RankEntry} from '../modules/rank.ts';
import {Player} from '../player.ts';
import {computeFightCapacity} from '../modules/role.ts';
import {getHangup} from '../modules/hangup.ts';
import {getArenaSave} from '../modules/arena.ts';
import {getDungeonSave} from './dungeonState.ts';
import {clearedEndlessFloors, endlessFloorsFromSave} from './progress.ts';
import {previewPlayer} from './previewPlayer.ts';
import {ysyjRankOf} from '../modules/yanshan.ts';
import {getRgmanSave} from '../modules/rgman.ts';

// A request-local SQL batch, not a cache of authoritative module state.
const fightModules = ['dgn', 'animalSoul', 'heroMethod', 'heroAttic', 'artifact',
  'tactics', 'horse', 'rune', 'soulBook', 'title'] as const;
const fullModules = ['dungeon', ...fightModules, 'hangup', 'arena', 'rgman'] as const;
const titleModules = [...fightModules, 'arena'] as const;

export type ArenaRankEntry = Pick<RankEntry, 'player' | 'arenaPoint'>;
export type ProfileRankEntry = Pick<RankEntry, 'player'>;
export type CampaignRankEntry = Pick<RankEntry, 'player' | 'stage'>;
export type TrialRankEntry = Pick<RankEntry, 'player'> & { trialBest: number };
export type HardTowerRankEntry = Pick<RankEntry, 'player' | 'ggzj'>;
export type CountryRankEntry = Pick<RankEntry, 'player'> & {countryClears: [number, number, number, number]};
export type FightRankEntry = Pick<RankEntry, 'player' | 'fc'>;
export type TowerRankEntry = Pick<RankEntry, 'player' | 'runningMan'>;
export type TitleRankEntry = Pick<RankEntry, 'player' | 'fc' | 'arenaPoint' | 'runningMan'>;
export type YanshanRankEntry = Pick<RankEntry, 'player'> & { difficulty: number | undefined; stars: number };
export type ProjectedRankEntry = RankEntry | ProfileRankEntry | ArenaRankEntry | CampaignRankEntry | TrialRankEntry | HardTowerRankEntry | CountryRankEntry | FightRankEntry | TowerRankEntry | TitleRankEntry | YanshanRankEntry;
export type RankScope = 'full' | 'profile' | 'arena' | 'campaign' | 'trial' | 'hardTower' | 'country' | 'fc' | 'runningMan' | 'titles' | 'yanshan';

interface CachedRankEntry { row: RoleRow; entry?: ProjectedRankEntry }

/** Owns detached offline snapshots and synchronous live projections for one world. */
export class RankSnapshots {
  private caches = new Map<RankScope, {at: number; list: CachedRankEntry[]}>();
  private world: Pick<World, 'deps' | 'now'>;
  private live: (row: RoleRow) => Player | undefined;

  constructor(world: Pick<World, 'deps' | 'now'>, live: (row: RoleRow) => Player | undefined) {
    this.world = world; this.live = live;
  }

  invalidate(): void { this.caches.clear(); }

  entries(scope: RankScope): ProjectedRankEntry[] {
    const now = Date.now();
    let cache = this.caches.get(scope), rebuilt = false;
    if (!cache || now - cache.at >= 30_000) {
      const list: CachedRankEntry[] = [];
      for (const row of this.world.deps.repo.allRoles(this.world.deps.config.zoneId)) {
        try {
          const entry = this.project(this.live(row) ?? new Player(this.world.deps.repo, row, () => this.world.now()), scope);
          list.push({row: entry.player.row, entry});
        } catch {
          // Keep only the persisted identity so a repaired live source can be
          // retried without rebuilding the offline cache or retaining bad data.
          list.push({row});
        }
      }
      cache = {at: now, list}; this.caches.set(scope, cache); rebuilt = true;
    }
    // A rebuild already projected each live source once. Subsequent calls still
    // refresh direct, unmarked changes; cached Player objects never escape.
    return cache.list.flatMap(({row, entry}) => {
      const current = rebuilt ? undefined : this.live(row);
      try {
        if (current) return [this.project(current, scope)];
        if (!entry) return [];
        const copy = {...entry, player: previewPlayer(entry.player)};
        if ('countryClears' in copy) copy.countryClears = [...copy.countryClears];
        return [copy];
      }
      catch { return []; }
    });
  }

  private project(source: Player, scope: RankScope): ProjectedRankEntry {
    if (scope === 'profile') return {player: previewPlayer(source)};
    if (scope === 'yanshan') {
      const player = previewPlayer(source);
      const score = player.lev < 185 ? undefined : ysyjRankOf(player, this.world.deps.data);
      return {player, difficulty: score?.difficulty, stars: score?.stars ?? 0};
    }
    if (scope === 'campaign') {
      const player = previewPlayer(source);
      return {player, stage: Number(getHangup(player).cur_id ?? 1)};
    }
    if (scope === 'trial') {
      const player = previewPlayer(source);
      return {player, trialBest: getDungeonSave(player).trial.best};
    }
    if (scope === 'hardTower') {
      const player = previewPlayer(source);
      return {player, ggzj: Number(getRgmanSave(player).hard_pass ?? 0)};
    }
    if (scope === 'country') {
      const player = previewPlayer(source), countryClears: CountryRankEntry['countryClears'] = [0, 0, 0, 0];
      for (const [key, history] of Object.entries(getDungeonSave(player).his)) {
        const id = Number(key), country = Math.floor(id / 10000) - 108, layer = id % 10000;
        if (history.count > 0 && country >= 0 && country < 4 && layer > 0 && layer <= 600)
          countryClears[country] = Math.max(countryClears[country], layer);
      }
      return {player, countryClears};
    }
    if (scope === 'arena') {
      const player = previewPlayer(source);
      return {player, arenaPoint: Number(getArenaSave(player).point ?? 0)};
    }
    if (scope === 'fc') {
      const player = previewPlayer(source, undefined, fightModules);
      return {player, fc: computeFightCapacity(player, this.world.deps.data)};
    }
    if (scope === 'runningMan' || scope === 'titles') {
      const player = previewPlayer(source, undefined, scope === 'titles' ? titleModules : undefined, scope === 'titles' ? 'hero' : undefined);
      // Normal tower progress is scalar-only. Trial migration and daily resets
      // belong to their own paths and must not force a history clone here.
      const runningMan = endlessFloorsFromSave(source.read('dungeon'));
      return scope === 'runningMan' ? {player, runningMan}
        : {player, runningMan, fc: computeFightCapacity(player, this.world.deps.data), arenaPoint: Number(getArenaSave(player).point ?? 0)};
    }
    const player = previewPlayer(source, undefined, fullModules), dungeon = getDungeonSave(player);
    return {player, fc: computeFightCapacity(player, this.world.deps.data), stage: Number(getHangup(player).cur_id ?? 1),
      arenaPoint: Number(getArenaSave(player).point ?? 0), runningMan: clearedEndlessFloors(player),
      trialBest: dungeon.trial.best, ggzj: Number(player.read<{hard_pass?: number}>('rgman')?.hard_pass ?? 0)};
  }
}
