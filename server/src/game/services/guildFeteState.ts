import type { Repo } from '../../db/repo.ts';
export interface GuildFeteProgress {
    version: 2;
    day: number;
    num: number;
}
export interface LegacyGuildFete {
    day: number;
    type: number;
    num: number;
    claimed?: number[];
}
export interface PersonalGuildFete {
    version: 1;
    day: number;
    type: number;
    claimed: number[];
}
export const guildFetePersonalKey = (zone: number, rid: number) => `guild:fete:personal:${zone}:${rid}`;
export function guildFeteDay(now: number): number {
    if (!Number.isSafeInteger(now) || now < 0 || now > 0xffffffff)
        throw Error('祭祀时间异常');
    const d = new Date((now + 28800) * 1000);
    return d.getUTCFullYear() * 10000 + (d.getUTCMonth() + 1) * 100 + d.getUTCDate();
}
const int = (v: unknown, min: number, max = Number.MAX_SAFE_INTEGER) => Number.isSafeInteger(v) && Number(v) >= min && Number(v) <= max;
function validDay(day: unknown): boolean {
    if (!int(day, 19700101, 21060208))
        return false;
    const n = Number(day), year = Math.floor(n / 10000), month = Math.floor(n / 100) % 100, date = n % 100;
    const d = new Date(Date.UTC(year, month - 1, date));
    return d.getUTCFullYear() === year && d.getUTCMonth() + 1 === month && d.getUTCDate() === date;
}
const claims = (v: unknown) => Array.isArray(v) && v.length <= 3 && new Set(v).size === v.length && v.every(n => int(n, 1, 0xffffffff));
/** Unknown legacy authors cannot be assigned to a particular role. Preserve that day's old limit until midnight. */
export function projectGuildFete(repo: Repo, zone: number, rid: number, rawShared: unknown, now: number) {
    const day = guildFeteDay(now), fresh: GuildFeteProgress = { version: 2, day, num: 0 };
    let shared = fresh, legacy: LegacyGuildFete | undefined;
    if (rawShared !== undefined) {
        const value = rawShared as any;
        if (!value || typeof value !== 'object' || Array.isArray(value) || !validDay(value.day) || value.day > day || !int(value.num, 0, 65535))
            throw Error('共享祭祀存档异常');
        if (value.version === 2) {
            if (Object.keys(value).some(k => !['version', 'day', 'num'].includes(k)))
                throw Error('共享祭祀存档字段异常');
            if (value.day === day)
                shared = structuredClone(value);
        }
        else if (value.version === undefined && int(value.type, 0, 3) && (value.claimed === undefined || claims(value.claimed))) {
            if (value.day === day) {
                shared = { ...fresh, num: value.num };
                legacy = structuredClone(value);
            }
        }
        else
            throw Error('共享祭祀存档版本异常');
    }
    const key = guildFetePersonalKey(zone, rid), raw = repo.getGlobal(key);
    let personal: PersonalGuildFete = { version: 1, day, type: 0, claimed: [] };
    if (raw !== undefined) {
        const value = JSON.parse(raw);
        if (!value || typeof value !== 'object' || Array.isArray(value) || value.version !== 1 || !validDay(value.day) || value.day > day || !int(value.type, 0, 3) || !claims(value.claimed))
            throw Error('个人祭祀存档异常');
        if (value.day === day)
            personal = structuredClone(value);
    }
    const legacyBlocked = !!legacy && (legacy.type !== 0 || legacy.num !== 0 || !!legacy.claimed?.length);
    return { shared, personal, key, raw, legacyBlocked, fateType: personal.type || (legacyBlocked ? legacy!.type || 255 : 0), claimed: legacyBlocked ? [...new Set([...personal.claimed, ...(legacy!.claimed ?? [])])] : personal.claimed };
}
