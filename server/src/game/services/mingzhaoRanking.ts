import type { World } from '../world.ts';
import { Player } from '../player.ts';
import type { MingzhaoSave } from './mingzhaoState.ts';
import type { TitleSave } from '../modules/title.ts';
import { parseDescriptors } from './rewards.ts';
import { dayKeyOf, weekStartOf } from './mingzhaoRules.ts';
import { pushMailList } from '../modules/mail.ts';
import { markSystemDirty } from './systemSync.ts';
import { assertMingzhaoScoreState } from './mingzhaoScoreStateValidation.ts';
import { mingzhaoQuotaLimits, type MingzhaoQuotaLimits } from './mingzhaoQuotaStateValidation.ts';

export interface MingzhaoRankEntry { rid: number; name: string; zone: number; score: number; time: number }
export interface MingzhaoRankPeriod { week: number; settled: boolean; entries: MingzhaoRankEntry[] }
const key = (world: World) => `mingzhao:rank:${world.deps.config.zoneId}`;
/** Original language15025: Sunday 23:50 Asia/Shanghai; the last ten minutes do not enter this board. */
export const mingzhaoRankCutoff = (week: number) => week + 7 * 86400 - 600;
export function readMingzhaoRanking(world: World): MingzhaoRankPeriod | undefined {
  const raw = world.deps.repo.getGlobal(key(world)); return raw ? JSON.parse(raw) : undefined;
}
function sort(entries: MingzhaoRankEntry[]): MingzhaoRankEntry[] {
  return entries.slice().sort((a, b) => b.score - a.score || a.time - b.time || a.rid - b.rid);
}
function entry(player: Player, week: number, limits: MingzhaoQuotaLimits): MingzhaoRankEntry | undefined {
  try { assertMingzhaoScoreState(player, limits); } catch { return; }
  const s = player.read<MingzhaoSave>('mingzhao');
  if (player.lev < 175 || !s || s.weekStart !== week || !Number.isSafeInteger(s.score) || s.score <= 0 ||
    !Number.isSafeInteger(s.scoreTime) || s.scoreTime <= 0 || s.scoreTime >= mingzhaoRankCutoff(week)) return;
  return { rid: player.rid, name: player.name, zone: player.row.zone_id, score: s.score, time: s.scoreTime };
}
function snapshot(world: World, week: number): MingzhaoRankEntry[] {
  const limits = mingzhaoQuotaLimits(world.deps.data);
  return world.deps.repo.allRoles(world.deps.config.zoneId).flatMap(row => {
    const p = world.getOnline?.(row.rid)?.player ?? new Player(world.deps.repo, row, () => world.now());
    const e = entry(p, week, limits); return e ? [e] : [];
  });
}
function attachment(world: World, raw: unknown) {
  const descriptors = parseDescriptors(raw), rows = raw && typeof raw === 'object' ? ('type' in raw ? [raw] : Object.values(raw)) : [];
  if (!descriptors.length || descriptors.length !== rows.length) throw Error('冥沼排行奖励缺失或不完整');
  return { assets: [], items: descriptors.map(d => {
    if (d.type !== 'gain' || d.label !== 'item' || !Number.isSafeInteger(d.base_id) || Number(d.base_id) <= 0 ||
      !world.deps.data.record('item_data', 'get_data', d.base_id) || !Number.isSafeInteger(Number(d.num)) || Number(d.num) <= 0) throw Error('冥沼排行奖励配置无效');
    return { base_id: Number(d.base_id), bind: Number(d.bind ?? 1), quantity: Number(d.num) };
  }) };
}

/** Atomic mail/title settlement and frozen board, including offline players; never fabricate skipped weeks. */
export function settleMingzhaoRanking(world: World, refresh = false): void {
  const now = Math.floor(world.now()), week = weekStartOf(now), repo = world.deps.repo;
  const previous = readMingzhaoRanking(world);
  if (previous && previous.week > week) return;
  if (previous?.week === week && (previous.settled || (!refresh && now < mingzhaoRankCutoff(week)))) return;
  const notices: number[] = [], updates: { player: Player; title: TitleSave }[] = [];
  repo.transaction(() => {
    let saved = readMingzhaoRanking(world) ?? { week, settled: false, entries: snapshot(world, week) };
    if (saved.week > week) return;
    if (!saved.settled && now >= mingzhaoRankCutoff(saved.week)) {
      const tiers = world.deps.data.records<{ min: number; max: number; award: unknown }>('dungeon_rune_data', 'rkCfg');
      const honors = world.deps.data.records<{ rank1: number; rank2: number; score: number; designation_id: number }>('dungeon_rune_data', 'titCfg');
      if (!tiers.length || !honors.length) throw Error('冥沼排行结算配置缺失');
      saved.entries = sort(saved.entries);
      saved.entries.forEach((e, index) => {
        const rank = index + 1, tier = tiers.find(t => rank >= t.min && rank <= t.max);
        if (tier) {
          repo.addMail({ rid: e.rid, title: `冥沼地道排行奖励 ${dayKeyOf(saved.week)}`,
            content: `本周冥沼地道积分${e.score}，排名第${rank}名。周日23:50后积分不参与本周排名。`, sender: '系统',
            items: JSON.stringify(attachment(world, tier.award)), created_at: now, expire_at: now + 30 * 86400 });
          notices.push(e.rid);
        }
        const honor = honors.find(t => rank >= t.rank1 && rank <= t.rank2 && e.score >= t.score);
        if (!honor) return;
        const config = world.deps.data.record<{ time: number }>('designation_data', '1', honor.designation_id);
        if (!config || !Number.isSafeInteger(config.time) || config.time <= 0) throw Error('冥沼排行称号配置无效');
        const expire = mingzhaoRankCutoff(saved.week) + config.time;
        if (expire <= now) return;
        const row = repo.getRole(e.rid); if (!row) throw Error('冥沼排行角色不存在');
        const p = world.getOnline?.(e.rid)?.player ?? new Player(repo, row, () => world.now());
        const title = structuredClone(p.read<TitleSave>('title') ?? { owned: {} });
        title.owned ??= {};
        const old = title.owned[String(honor.designation_id)];
        title.owned[String(honor.designation_id)] = { expire: Math.max(expire, old?.expire ?? 0), permanent: old?.permanent ?? false };
        repo.saveModule(e.rid, 'title', title); updates.push({ player: p, title });
      });
      saved.settled = true;
    }
    if (saved.week < week) saved = { week, settled: false, entries: snapshot(world, week) };
    else if (refresh && !saved.settled && now < mingzhaoRankCutoff(week)) saved.entries = snapshot(world, week);
    repo.setGlobal(key(world), JSON.stringify(saved));
  });
  for (const update of updates) {
    const online = world.getOnline?.(update.player.rid)?.player;
    if (online) { online.set('title', update.title); markSystemDirty(online, 'title'); }
  }
  if (updates.length) world.invalidateRank?.();
  for (const rid of notices) {
    try { pushMailList(world, rid); }
    catch (error) { world.log.error(`冥沼排行邮件已保存，通知待重拉 rid=${rid}: ${String(error)}`); }
  }
}

/** Called inside the same player transaction that grants a genuine victory. */
export function recordMingzhaoRanking(world: World, player: Player): void {
  const saved = readMingzhaoRanking(world), week = weekStartOf(world.now());
  if (!saved || saved.week !== week || saved.settled || world.now() >= mingzhaoRankCutoff(week)) return;
  const e = entry(player, week, mingzhaoQuotaLimits(world.deps.data)); if (!e) return;
  const index = saved.entries.findIndex(row => row.rid === player.rid);
  if (index < 0) saved.entries.push(e); else saved.entries[index] = e;
  world.deps.repo.setGlobal(key(world), JSON.stringify(saved));
}

export function mingzhaoRankRows(world: World): MingzhaoRankEntry[] {
  settleMingzhaoRanking(world, true);
  return sort(readMingzhaoRanking(world)?.entries ?? []);
}
