import type { Repo } from '../../db/repo.ts';

export const GUILD_RECRUIT_GOLD = 20;
export const GUILD_RECRUIT_HISTORY_MAX = 120;
// Guild IDs can be reused after the highest guild was dissolved and the process restarted.
export const guildRecruitKey = (zone: number, guild: number, createdAt: number): string => `guild:recruit:${zone}:${guild}:${createdAt}`;
export const guildRecruitHistoryKey = (zone: number): string => `guild:recruit:history:${zone}`;
export function guildRecruitDay(now: number): string {
  if (!Number.isSafeInteger(now) || now < 0 || now > 0xffffffff) throw Error('军团招募时间异常');
  return new Date((now + 28800) * 1000).toISOString().slice(0, 10);
}
export interface GuildRecruitCounter { version: 1; createdAt: number; day: string; count: number }
/** A daily projection never writes a reset. The successful publication commits it with payment. */
export function readGuildRecruitCounter(repo: Repo, zone: number, guild: number, createdAt: number, now: number): GuildRecruitCounter {
  if (!Number.isSafeInteger(createdAt) || createdAt < 0 || createdAt > now) throw Error('军团创建时间异常');
  const day = guildRecruitDay(now), raw = repo.getGlobal(guildRecruitKey(zone, guild, createdAt));
  if (raw === undefined) return { version: 1, createdAt, day, count: 0 };
  const value = JSON.parse(raw) as GuildRecruitCounter;
  const at = typeof value?.day === 'string' ? Date.parse(value.day + 'T00:00:00+08:00') / 1000 : NaN;
  if (!value || value.version !== 1 || value.createdAt !== createdAt || !Number.isSafeInteger(at) || at < 0 || at > 0xffffffff || guildRecruitDay(at) !== value.day ||
      value.day > day || !Number.isSafeInteger(value.count) || value.count < 0) throw Error('军团招募次数存档异常，保留原记录');
  return value.day === day ? value : { version: 1, createdAt, day, count: 0 };
}

export interface GuildRecruitPost {
  channel: 1; rid: number; sendtime: number; platform: string; zone_id: number; name: string;
  sex: number; classes: number; lev: number; msg: string; guild_name: string; vip_lev: number;
  looks: { key: number; val: number; str: string }[]; city: string;
}
const integer = (value: unknown, min: number, max: number): boolean => Number.isSafeInteger(value) && Number(value) >= min && Number(value) <= max;
function validPost(value: GuildRecruitPost, zone: number): boolean {
  return !!value && value.channel === 1 && integer(value.rid, 1, Number.MAX_SAFE_INTEGER) && value.zone_id === zone &&
    integer(value.sendtime, 0, 0xffffffff) && integer(value.sex, 0, 255) && integer(value.classes, 0, 255) && integer(value.lev, 0, 65535) &&
    integer(value.vip_lev, -128, 127) && [value.platform, value.name, value.msg, value.guild_name, value.city].every(text => typeof text === 'string') &&
    Array.isArray(value.looks) && value.looks.every(look => !!look && integer(look.key, -2147483648, 2147483647) &&
      integer(look.val, -2147483648, 2147483647) && typeof look.str === 'string');
}
export function readGuildRecruitHistory(repo: Repo, zone: number): GuildRecruitPost[] {
  const raw = repo.getGlobal(guildRecruitHistoryKey(zone));
  if (raw === undefined) return [];
  const value = JSON.parse(raw);
  if (!value || value.version !== 1 || !Array.isArray(value.posts) || value.posts.length > GUILD_RECRUIT_HISTORY_MAX ||
      value.posts.some((post: GuildRecruitPost) => !validPost(post, zone))) throw Error('军团招募公告存档异常，保留原记录');
  return value.posts;
}
export function appendGuildRecruitPost(repo: Repo, zone: number, post: GuildRecruitPost): void {
  if (!validPost(post, zone)) throw Error('军团招募公告资料异常');
  const posts = readGuildRecruitHistory(repo, zone);
  repo.setGlobal(guildRecruitHistoryKey(zone), JSON.stringify({ version: 1, posts: [...posts, post].slice(-GUILD_RECRUIT_HISTORY_MAX) }));
}
