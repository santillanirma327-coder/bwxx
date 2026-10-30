/** Reviewed replacement for collaborator 6bcd7c3: observed participation, cutoff journal and atomic mail. */
import type { World } from '../world.ts';
import type { ArenaSave } from '../modules/arena.ts';
import { Player } from '../player.ts';
import { arenaPeriod } from './arenaPeriod.ts';
import { parseDescriptors } from './rewards.ts';
import { labelToAttr, resourceLabelOfItem } from './attrs.ts';
import { pushMailList } from '../modules/mail.ts';
import { markSystemDirty } from './systemSync.ts';

interface Entry { rid: number; point: number; qualifiedAt: number }
export interface ArenaSeasonState {
  version: 1;
  key: string;
  start: number;
  end: number;
  observedAt: number;
  award: 'pending' | 'paid' | 'unobserved';
  decayed: boolean;
  /** Updated in the score-changing transaction until Sunday 21:00, then immutable. */
  entries: Entry[];
}
export const arenaSeasonStorageKey = (zone: number): string => `arena:season:${zone}`;
export const arenaSeasonArchiveKey = (zone: number, key: string): string => `${arenaSeasonStorageKey(zone)}:archive:${key}`;
export function arenaSeasonWindow(now: number) {
  const p = arenaPeriod(now);
  return { ...p, awardAt: p.end - 3 * 3600, decayAt: p.end - 60 };
}
const validPoint = (point: unknown): point is number => Number.isSafeInteger(point) && Number(point) >= 0 && Number(point) <= 32767;

interface LegacySeason { start: number; end: number; settled: boolean }
function legacySeason(raw: string | undefined, now: number): LegacySeason | undefined {
  if (raw === undefined) return;
  let value: any; try { value = JSON.parse(raw); } catch { return; }
  if (!value || Array.isArray(value) || typeof value !== 'object' || Object.keys(value).length !== 3 ||
      !Object.keys(value).every(key => ['start', 'end', 'settled'].includes(key)) || typeof value.settled !== 'boolean' ||
      !Number.isSafeInteger(value.start) || value.start < 0 || !Number.isSafeInteger(value.end) || value.end > 0xffffffff ||
      value.end - value.start !== 7 * 86400 || value.start % 86400 !== 16 * 3600 || Math.floor(value.start / 86400) % 7 !== 0 ||
      value.start > now || (value.settled && value.end > now)) return;
  return value;
}

/** The old epoch-based week had no eligible-player journal. Preserve its bytes and begin observing the current Monday week. */
function migrateLegacySeason(world: World, raw: string, legacy: LegacySeason, now: number): string {
  const repo = world.deps.repo, zone = world.deps.config.zoneId, p = arenaSeasonWindow(now), storage = arenaSeasonStorageKey(zone);
  const archiveKey = arenaSeasonArchiveKey(zone, p.key), archiveBefore = repo.getGlobal(archiveKey);
  const existing = archived(world, p.key);
  let next = existing ?? fresh(world, now);
  // A proven paid old interval overlapping this week cannot be paid again using the new calendar.
  if (!existing && legacy.settled && legacy.end > p.start) next = { ...next, award: 'unobserved', entries: [] };
  const encoded = JSON.stringify(next), backup = `${storage}:legacy:${legacy.start}`;
  repo.transaction(() => {
    if (repo.getGlobal(storage) !== raw || repo.getGlobal(archiveKey) !== archiveBefore) throw Error('擂台旧赛季迁移冲突');
    const previous = repo.getGlobal(backup);
    if (previous !== undefined && previous !== raw) throw Error('擂台旧赛季备份冲突，保留记录等待核实');
    if (previous === undefined) repo.setGlobal(backup, raw);
    repo.setGlobal(storage, encoded);
  });
  try { world.log.warn?.(`擂台浅格式旧档已保留并迁移 start=${legacy.start} current=${p.key} award=${next.award}`); } catch { /* The migration is already durable. */ }
  return encoded;
}

function decodeState(raw: string | undefined): ArenaSeasonState | undefined {
  if (raw === undefined) return;
  const s = JSON.parse(raw) as ArenaSeasonState;
  const p = s && Number.isSafeInteger(s.start) ? arenaSeasonWindow(s.start) : undefined;
  if (!s || s.version !== 1 || !p || s.start !== p.start || s.end !== p.end || s.key !== p.key ||
      !Number.isSafeInteger(s.observedAt) || s.observedAt < s.start || s.observedAt >= s.end ||
      !['pending', 'paid', 'unobserved'].includes(s.award) || typeof s.decayed !== 'boolean' || !Array.isArray(s.entries) ||
      new Set(s.entries.map(e => e?.rid)).size !== s.entries.length || s.entries.some(e => !e ||
        !Number.isSafeInteger(e.rid) || e.rid <= 0 || !validPoint(e.point) || !Number.isSafeInteger(e.qualifiedAt) ||
        e.qualifiedAt < s.start || e.qualifiedAt >= p.awardAt)) throw Error('擂台赛季存档异常，保留原记录等待修复');
  return s;
}

function archived(world: World, key: string): ArenaSeasonState | undefined {
  const s = decodeState(world.deps.repo.getGlobal(arenaSeasonArchiveKey(world.deps.config.zoneId, key)));
  if (s && s.key !== key) throw Error('擂台赛季归档标识异常');
  return s;
}

function players(world: World): Player[] {
  return world.deps.repo.allRoles(world.deps.config.zoneId).map(row => {
    const p = world.getOnline?.(row.rid)?.player ?? world.createPlayer?.(row) ?? new Player(world.deps.repo, row, () => world.now());
    if (p.rid !== row.rid || p.row.zone_id !== row.zone_id) throw Error('擂台玩家权威来源不一致');
    return p;
  });
}

/** Lifetime/week migration counters and defensive logs never establish eligibility. */
function proof(save: ArenaSave, rid: number, start: number, cutoff: number, now: number): number | undefined {
  const marker = save.seasonParticipation;
  if (marker?.key === arenaPeriod(start).key && Number.isSafeInteger(marker.at) && marker.at >= start && marker.at < cutoff && marker.at <= now) return marker.at;
  const times = Array.isArray(save.logs) ? save.logs.filter(log => log && log.s_role_id === rid &&
    (log.result === 1 || log.result === 2) && Number.isSafeInteger(log.time) && log.time >= start && log.time < cutoff && log.time <= now).map(log => log.time) : [];
  return times.length ? Math.min(...times) : undefined;
}

function fresh(world: World, now: number): ArenaSeasonState {
  const p = arenaSeasonWindow(now), observed = now < p.awardAt;
  const entries: Entry[] = [];
  if (observed) for (const player of players(world)) {
    const save = player.read<ArenaSave>('arena');
    if (!save) continue;
    const at = proof(save, player.rid, p.start, p.awardAt, now);
    if (at === undefined) continue;
    if (!validPoint(save.point)) throw Error(`擂台积分存档异常 rid=${player.rid}`);
    entries.push({ rid: player.rid, point: save.point, qualifiedAt: at });
  }
  return { version: 1, key: p.key, start: p.start, end: p.end, observedAt: now,
    award: observed ? 'pending' : 'unobserved', decayed: now >= p.decayAt, entries };
}

function tiers(world: World) {
  const rows = world.deps.data.records<{ low: number; up: number; award: unknown }>('arena_data', 'seasonreward')
    .slice().sort((a, b) => a.low - b.low);
  let last = 0;
  if (!rows.length) throw Error('擂台赛季奖励配置缺失');
  return rows.map(row => {
    if (!Number.isSafeInteger(row.low) || row.low !== last + 1 || !Number.isSafeInteger(row.up) || row.up < row.low) throw Error('擂台赛季奖励档位不完整');
    last = row.up;
    const attach = { assets: [] as { type: number; val: number }[], items: [] as { base_id: number; bind: number; quantity: number }[] };
    const descs = parseDescriptors(row.award), raw = row.award;
    const entries = raw && typeof raw === 'object' ? ('type' in raw ? [raw] : Object.values(raw)) : [];
    if (!descs.length || descs.length !== entries.length) throw Error('擂台赛季奖励为空或损坏');
    for (const d of descs) {
      if (d.type !== 'gain' || !Number.isSafeInteger(d.num) || d.num! <= 0 || d.num! > 0x7fffffff) throw Error('擂台赛季奖励数量无效');
      const label = d.label === 'item' ? resourceLabelOfItem(Number(d.base_id)) : d.label;
      if (d.label === 'item' && !label) {
        if (!Number.isSafeInteger(d.base_id) || d.base_id! <= 0 || !world.deps.data.record('item_data', 'get_data', d.base_id!) ||
            (d.bind !== undefined && d.bind !== 0 && d.bind !== 1)) throw Error('擂台赛季奖励道具无效');
        attach.items.push({ base_id: d.base_id!, bind: d.bind ?? 1, quantity: d.num! });
      } else {
        const type = labelToAttr(label!);
        if (type === undefined || type >= 0) throw Error('擂台赛季奖励资源无效');
        attach.assets.push({ type, val: d.num! });
      }
    }
    return { low: row.low, up: row.up, attach };
  });
}

/** No player/global memory is changed until every mail and journal write commits. */
function award(world: World, s: ArenaSeasonState, now: number): ArenaSeasonState {
  const repo = world.deps.repo, storage = arenaSeasonStorageKey(world.deps.config.zoneId), expected = repo.getGlobal(storage);
  const rewards = tiers(world), ranked = [...s.entries].sort((a, b) => b.point - a.point || a.rid - b.rid);
  const next = { ...s, award: 'paid' as const }, notices: number[] = [];
  repo.transaction(() => {
    if (repo.getGlobal(storage) !== expected) throw Error('擂台赛季状态已变化，请重试');
    for (let i = 0; i < ranked.length; i++) {
      const e = ranked[i], rank = i + 1, tier = rewards.find(t => rank >= t.low && rank <= t.up);
      if (!tier) throw Error('擂台赛季奖励未覆盖全部参赛名次');
      if (repo.getRole(e.rid)?.zone_id !== world.deps.config.zoneId) throw Error('擂台参赛角色记录异常');
      repo.addMail({ rid: e.rid, title: `擂台赛季排名奖励 ${s.key}`,
        content: `本赛季参赛排名第${rank}名，截止积分${e.point}。仅本赛季实际发起过挑战的角色参与排名发奖。`,
        sender: '系统', items: JSON.stringify(tier.attach), created_at: now, expire_at: now + 30 * 86400 });
      notices.push(e.rid);
    }
    repo.setGlobal(storage, JSON.stringify(next));
    repo.setGlobal(arenaSeasonArchiveKey(world.deps.config.zoneId, s.key), JSON.stringify(next));
  });
  for (const rid of notices) {
    try { pushMailList(world, rid); }
    catch (error) { world.log.error(`擂台赛季邮件已保存，通知待重拉 rid=${rid}: ${String(error)}`); }
  }
  return next;
}

function decay(world: World, s: ArenaSeasonState): ArenaSeasonState {
  const repo = world.deps.repo, storage = arenaSeasonStorageKey(world.deps.config.zoneId), expected = repo.getGlobal(storage);
  const changes: { player: Player; save: ArenaSave }[] = [];
  for (const player of players(world)) {
    const save = player.read<ArenaSave>('arena'); if (!save) continue;
    if (!validPoint(save.point)) throw Error(`擂台衰减积分存档异常 rid=${player.rid}`);
    const point = Math.max(1000, Math.floor(save.point * 70 / 100));
    if (point !== save.point) changes.push({ player, save: { ...structuredClone(save), point } });
  }
  const next = { ...s, decayed: true };
  repo.transaction(() => {
    if (repo.getGlobal(storage) !== expected) throw Error('擂台赛季状态已变化，请重试');
    for (const change of changes) repo.saveModule(change.player.rid, 'arena', change.save);
    repo.setGlobal(storage, JSON.stringify(next));
    repo.setGlobal(arenaSeasonArchiveKey(world.deps.config.zoneId, s.key), JSON.stringify(next));
  });
  for (const change of changes) {
    change.player.set('arena', change.save);
    markSystemDirty(change.player, 'arena');
  }
  if (changes.length) world.invalidateRank?.();
  return next;
}

/** Startup/tick plus a synchronous guard before every score-changing challenge. */
export function settleArenaSeason(world: World, now = world.now()): void {
  if (!Number.isSafeInteger(now) || now < 0 || now > 0xffffffff) throw Error('擂台服务器时间异常');
  const repo = world.deps.repo, storage = arenaSeasonStorageKey(world.deps.config.zoneId), p = arenaSeasonWindow(now);
  let raw = repo.getGlobal(storage);
  const legacy = legacySeason(raw, now);
  if (legacy) raw = migrateLegacySeason(world, raw!, legacy, now);
  let s = decodeState(raw);
  if (!s) {
    s = archived(world, p.key) ?? fresh(world, now);
    repo.transaction(() => {
      if (repo.getGlobal(storage) !== undefined) throw Error('擂台赛季初始化冲突');
      repo.setGlobal(storage, JSON.stringify(s));
    });
  }
  if (now < s.start) throw Error('擂台时间已回拨至已记录赛季之前');
  const window = arenaSeasonWindow(s.start);
  if (now >= window.awardAt && s.award === 'pending') s = award(world, s, now);
  if (now >= window.decayAt && !s.decayed) s = decay(world, s);
  if (p.start > s.start) {
    const expected = repo.getGlobal(storage), next = archived(world, p.key) ?? fresh(world, now);
    repo.transaction(() => {
      if (repo.getGlobal(storage) !== expected) throw Error('擂台赛季切换冲突');
      repo.setGlobal(storage, JSON.stringify(next));
    });
  }
}

/** Caller owns the battle transaction. A defensive score update never qualifies a role. */
export function recordArenaSeason(world: World, updates: { rid: number; save: ArenaSave; challenged: boolean }[], at: number): void {
  const storage = arenaSeasonStorageKey(world.deps.config.zoneId), s = decodeState(world.deps.repo.getGlobal(storage));
  if (!s || arenaPeriod(at).key !== s.key) throw Error('擂台赛季记录缺失或已变化');
  if (s.award !== 'pending' || at >= arenaSeasonWindow(s.start).awardAt) return;
  for (const update of updates) {
    if (!validPoint(update.save.point)) throw Error('擂台结算积分无效');
    const e = s.entries.find(e => e.rid === update.rid);
    if (e) e.point = update.save.point;
    else {
      const qualifiedAt = update.challenged ? at : proof(update.save, update.rid, s.start, arenaSeasonWindow(s.start).awardAt, at);
      if (qualifiedAt !== undefined) s.entries.push({ rid: update.rid, point: update.save.point, qualifiedAt });
    }
  }
  world.deps.repo.setGlobal(storage, JSON.stringify(s));
}
