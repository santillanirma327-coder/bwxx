export interface GuildActivityState {
    day: number;
    today: number;
    week: number;
    weekDay: number;
    tasks: Record<string, number>;
}
export interface GuildActivityClaims {
    version: 2;
    weekDay: number;
    roles: Record<string, number>;
}
const integer = (n: unknown, min = 0, max = 65535) => Number.isSafeInteger(n) && Number(n) >= min && Number(n) <= max;
const dayKey = (d: Date) => d.getUTCFullYear() * 10000 + (d.getUTCMonth() + 1) * 100 + d.getUTCDate();
function dateOf(key: unknown): Date {
    if (!integer(key, 19700101, 21060208))
        throw Error('活跃日期异常');
    const n = Number(key), d = new Date(Date.UTC(Math.floor(n / 10000), Math.floor(n / 100) % 100 - 1, n % 100));
    if (dayKey(d) !== n)
        throw Error('活跃日期异常');
    return d;
}
function monday(key: unknown): boolean { try {
    return dateOf(key).getUTCDay() === 1;
}
catch {
    return false;
} }
export function guildActivityPeriod(now: number): {
    day: number;
    weekDay: number;
} {
    if (!integer(now, 0, 0xffffffff))
        throw Error('活跃时钟异常');
    const d = new Date((now + 28800) * 1000), day = dayKey(d);
    d.setUTCDate(d.getUTCDate() - (d.getUTCDay() + 6) % 7);
    return { day, weekDay: dayKey(d) };
}
/** Read-only daily/weekly projection. Invalid or future state must never become fresh claim eligibility. */
export function projectGuildActivity(raw: unknown, now: number): GuildActivityState {
    const { day, weekDay } = guildActivityPeriod(now);
    if (raw === undefined)
        return { day, today: 0, week: 0, weekDay, tasks: {} };
    const v = raw as GuildActivityState;
    if (!v || typeof v !== 'object' || Array.isArray(v) || !monday(v.weekDay) || dayKey(dateOf(v.day)) !== v.day || v.day > day || v.weekDay > weekDay ||
        !integer(v.today) || !integer(v.week) || !v.tasks || typeof v.tasks !== 'object' || Array.isArray(v.tasks) || Object.entries(v.tasks).some(([k, n]) => !/^\d+$/.test(k) || !integer(Number(k), 1, 255) || !integer(n, 0, 255)))
        throw Error('军团活跃存档异常');
    // A real stored day must belong to the stored Monday, not an unrelated week's progress.
    const own = guildActivityPeriod(dateOf(v.day).getTime() / 1000 - 28800);
    if (own.weekDay !== v.weekDay)
        throw Error('活跃日周不一致');
    if (v.weekDay !== weekDay)
        return { day, today: 0, week: 0, weekDay, tasks: {} };
    return v.day === day ? structuredClone(v) : { day, today: 0, week: v.week, weekDay, tasks: {} };
}
function validRoles(raw: unknown): raw is Record<string, number> { return !!raw && typeof raw === 'object' && !Array.isArray(raw) && Object.entries(raw).every(([k, v]) => /^[1-9]\d*$/.test(k) && Number.isSafeInteger(Number(k)) && integer(v)); }
/** Legacy markers have no timestamp. Keep the observed week's marks; a proven earlier shared week may roll over. */
export function projectGuildActivityClaims(raw: unknown, rawActive: GuildActivityState | null | undefined, now: number): GuildActivityClaims {
    const { weekDay } = guildActivityPeriod(now);
    if (raw === undefined)
        return { version: 2, weekDay, roles: {} };
    let sourceWeek = rawActive?.weekDay ?? weekDay, roles: unknown = raw;
    if (raw && typeof raw === 'object' && !Array.isArray(raw) && Object.hasOwn(raw, 'version')) {
        const v = raw as GuildActivityClaims;
        if (v.version !== 2 || Object.keys(v).some(k => !['version', 'weekDay', 'roles'].includes(k)))
            throw Error('活跃领奖版本异常');
        sourceWeek = v.weekDay;
        roles = v.roles;
    }
    if (!monday(sourceWeek) || sourceWeek > weekDay || !validRoles(roles))
        throw Error('活跃领奖存档异常');
    return { version: 2, weekDay, roles: sourceWeek === weekDay ? structuredClone(roles) : {} };
}
