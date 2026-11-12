/** 数据仓库: 账号 / 角色 / 系统存档 / 邮件 的读写封装 */
import type { Db } from './db.ts';

export interface AccountRow {
  id: number;
  account: string;
  zone_id: number;
  pf: string;
  channel: string;
  sdk_uid: string;
  device_id: string;
  banned: number;
  ban_reason: string;
  created_at: number;
  last_login_at: number;
}

export interface RoleRow {
  rid: number;
  account_id: number;
  zone_id: number;
  name: string;
  career: number;
  sex: number;
  realm: number;
  lev: number;
  vip_lev: number;
  gold: number;
  /** ★ 军团归属（`R12011` 的 `guild_id/guild_name/guild_job/contribution` 直接读这几个） */
  guild_id: number;
  guild_name: string;
  guild_job: number;
  contribution: number;
  created_at: number;
  last_login_at: number;
  last_logout_at: number;
}

/** One durable guild row, including untouched serialized domain state. */
export interface GuildRow {
  guild_id: number;
  name: string;
  lev: number;
  exp: number;
  board: string;
  banner: string;
  flag_id: number;
  join_type: number;
  join_lev: number;
  leader_id: number;
  create_time: number;
  members: string;
  applies: string;
  skills: string;
  logs: string;
  dungeon: string;
  boss: string;
  active: string;
  active_claimed: string;
  skill_reset: number;
  fete: string;
}

export interface MailRow {
  id: number;
  rid: number;
  title: string;
  content: string;
  sender: string;
  items: string;
  status: number;
  created_at: number;
  expire_at: number;
  read_at: number;
  claim_at: number;
}

export interface CreateAccountInput {
  account: string;
  zoneId: number;
  pf?: string;
  channel?: string;
  sdkUid?: string;
  deviceId?: string;
}

export interface CreateRoleInput {
  accountId: number;
  zoneId: number;
  name: string;
  career: number;
  sex: number;
  realm: number;
  lev: number;
  gold: number;
  vipLev?: number;
}

export class Repo {
  private db: Db;
  private moduleValidators = new Map<string, (value: unknown, previous?: unknown) => void>();

  constructor(db: Db) {
    this.db = db;
  }

  /* ---------------- 账号 ---------------- */

  findAccount(account: string, zoneId: number): AccountRow | undefined {
    return this.db.get<AccountRow>('SELECT * FROM account WHERE account = ? AND zone_id = ?', account, zoneId);
  }

  getAccountById(id: number): AccountRow | undefined {
    return this.db.get<AccountRow>('SELECT * FROM account WHERE id = ?', id);
  }

  findOrCreateAccount(input: CreateAccountInput): AccountRow {
    const exist = this.findAccount(input.account, input.zoneId);
    if (exist) return exist;
    const now = Math.floor(Date.now() / 1000);
    this.db.run(
      `INSERT INTO account(account, zone_id, pf, channel, sdk_uid, device_id, created_at, last_login_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      input.account,
      input.zoneId,
      input.pf ?? '',
      input.channel ?? '',
      input.sdkUid ?? '',
      input.deviceId ?? '',
      now,
      now
    );
    const row = this.findAccount(input.account, input.zoneId);
    if (!row) throw new Error('账号创建失败');
    return row;
  }

  touchAccountLogin(accountId: number): void {
    this.db.run('UPDATE account SET last_login_at = ? WHERE id = ?', Math.floor(Date.now() / 1000), accountId);
  }

  setAccountBanned(accountId: number, banned: boolean, reason = ''): void {
    this.db.run('UPDATE account SET banned = ?, ban_reason = ? WHERE id = ?', banned ? 1 : 0, reason, accountId);
  }

  /* ---------------- 角色 ---------------- */

  listRoles(accountId: number, zoneId: number): RoleRow[] {
    return this.db.all<RoleRow>(
      'SELECT * FROM role WHERE account_id = ? AND zone_id = ? ORDER BY created_at ASC',
      accountId,
      zoneId
    );
  }

  getRole(rid: number): RoleRow | undefined {
    return this.db.get<RoleRow>('SELECT * FROM role WHERE rid = ?', rid);
  }

  getRoleByName(name: string, zoneId: number): RoleRow | undefined {
    return this.db.get<RoleRow>('SELECT * FROM role WHERE name = ? AND zone_id = ?', name, zoneId);
  }

  createRole(input: CreateRoleInput): RoleRow {
    // 角色 id 生成: 区服号 * 10^11 + 自增序号，保证在 JS 安全整数范围内且全局唯一
    const seq = this.db.nextId(`role_${input.zoneId}`);
    const rid = input.zoneId * 100000000000 + seq;
    const now = Math.floor(Date.now() / 1000);
    this.db.run(
      `INSERT INTO role(rid, account_id, zone_id, name, career, sex, realm, lev, vip_lev, gold, created_at, last_login_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      rid,
      input.accountId,
      input.zoneId,
      input.name,
      input.career,
      input.sex,
      input.realm,
      input.lev,
      input.vipLev ?? 0,
      input.gold,
      now,
      now
    );
    const row = this.getRole(rid);
    if (!row) throw new Error('角色创建失败');
    return row;
  }

  updateRoleFields(rid: number, fields: Partial<Pick<RoleRow, 'name' | 'lev' | 'vip_lev' | 'gold' | 'career' | 'sex' | 'realm' | 'guild_id' | 'guild_name' | 'guild_job' | 'contribution' | 'last_login_at' | 'last_logout_at'>>): void {
    const keys = Object.keys(fields);
    if (keys.length === 0) return;
    const sets = keys.map((k) => `${k} = ?`).join(', ');
    const vals = keys.map((k) => (fields as Record<string, unknown>)[k]);
    this.db.run(`UPDATE role SET ${sets} WHERE rid = ?`, ...vals, rid);
  }

  /* ---------------- 系统存档 ---------------- */

  loadModule<T>(rid: number, module: string, fallback: T): T {
    const row = this.db.get<{ data: string }>('SELECT data FROM role_module WHERE rid = ? AND module = ?', rid, module);
    if (!row) return fallback;
    try {
      return JSON.parse(row.data) as T;
    } catch {
      return fallback;
    }
  }

  /** Fresh, parameterized reads; missing/corrupt values match loadModule's fallback. */
  loadModules(rid: number, modules: readonly string[]): Map<string, unknown> {
    const keys = [...new Set(modules)], values = new Map<string, unknown>();
    // Bound SQL statement shapes and placeholder counts even for non-rank callers.
    for (let offset = 0; offset < keys.length; offset += 64) {
      const batch = keys.slice(offset, offset + 64);
      const rows = this.db.all<{module: string; data: string}>(
        'SELECT module, data FROM role_module WHERE rid = ? AND module IN (' + batch.map(() => '?').join(',') + ')', rid, ...batch);
      for (const row of rows) {
        try { values.set(row.module, JSON.parse(row.data)); }
        catch { /* Match loadModule: corrupt JSON is absent to this reader. */ }
      }
    }
    return values;
  }

  /** Domain modules opt in without coupling persistence to game rules or sessions. */
  setModuleValidator(module: string, validate: (value: unknown, previous?: unknown) => void): void {
    this.moduleValidators.set(module, validate);
  }

  saveModule(rid: number, module: string, data: unknown): void {
    const validate = this.moduleValidators.get(module);
    if (validate) {
      let durable: unknown;
      // Inspect SQL independently of the caller's legitimate pending cache.
      const existing = this.db.get<{data: string}>('SELECT data FROM role_module WHERE rid = ? AND module = ?', rid, module);
      if (existing) {
        try { durable = JSON.parse(existing.data); }
        catch { throw Error(`持久存档无法读取: ${module}`); }
        validate(durable);
      }
      validate(data, durable);
    }
    const now = Math.floor(Date.now() / 1000);
    this.db.run(
      `INSERT INTO role_module(rid, module, data, updated_at) VALUES (?, ?, ?, ?)
       ON CONFLICT(rid, module) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at`,
      rid,
      module,
      JSON.stringify(data, (_k, v) => (typeof v === 'bigint' ? v.toString() : v)),
      now
    );
  }

  saveModules(rid: number, modules: Iterable<[string, unknown]>, beforeSave?: () => void): void {
    this.db.tx(() => {
      beforeSave?.();
      for (const [module, value] of modules) this.saveModule(rid, module, value);
    });
  }

  transaction<T>(action: () => T): T {
    return this.db.tx(action);
  }

  listModules(rid: number): string[] {
    return this.db.all<{ module: string }>('SELECT module FROM role_module WHERE rid = ?', rid).map((r) => r.module);
  }

  /** The record and its owning module's reference must become durable together. */
  saveBattleRecord(zoneId: number, rid: number, record: Record<string, unknown>, link?: (id: number) => void): number {
    return this.db.tx(() => {
      const id = this.insertBattleRecord(zoneId, rid, record);
      link?.(id);
      return id;
    });
  }

  /** Call inside the settlement transaction when resources and several records must commit together. */
  insertBattleRecord(zoneId: number, rid: number, record: Record<string, unknown>): number {
    const data = JSON.stringify(record, (_key, value) => typeof value === 'bigint' ? value.toString() : value);
    return this.db.run(
      'INSERT INTO battle_record(zone_id, rid, data, created_at) VALUES (?, ?, ?, ?)',
      zoneId, rid, data, Math.floor(Date.now() / 1000)
    ).lastInsertRowid;
  }

  getBattleRecord(zoneId: number, id: number): Record<string, unknown> | undefined {
    if (!Number.isSafeInteger(id) || id <= 0) return undefined;
    const row = this.db.get<{ data: string }>('SELECT data FROM battle_record WHERE zone_id = ? AND id = ?', zoneId, id);
    return row ? JSON.parse(row.data) as Record<string, unknown> : undefined;
  }

  /** Store an actual public player message for the original abuse-report evidence view. */
  appendChatReportHistory(input: {zoneId:number;rid:number;channel:number;guildId:number;realm:number;content:string;now:number},
    publication?: (record:()=>void)=>void): void {
    if (![input.zoneId,input.rid,input.channel,input.guildId,input.realm,input.now].every(Number.isSafeInteger) ||
      input.zoneId<=0 || input.rid<=0 || ![1,4,8,13,14,15,16].includes(input.channel) || input.now<0 || input.now>0x7fffffff ||
      input.guildId<0 || input.realm<0 || (input.channel===4?input.guildId===0:input.guildId!==0) ||
      (input.channel!==16&&input.realm!==0) || typeof input.content!=='string' || input.content.length===0 || input.content.length>120) throw Error('聊天记录来源参数无效');
    // Share publishers invoke record inside their own existing transaction, after validating
    // and writing the publication. Ordinary text owns a transaction here. Never nest BEGIN.
    const record=()=>{
      const owner=this.getRole(input.rid);
      if(!owner||owner.zone_id!==input.zoneId||input.channel===4&&owner.guild_id!==input.guildId||
        input.channel===16&&owner.realm!==input.realm)throw Error('聊天记录角色归属已变化');
      const latest=this.db.get<{created_at:number}>('SELECT created_at FROM chat_report_history WHERE zone_id=? AND rid=? ORDER BY created_at DESC,id DESC LIMIT 1',input.zoneId,input.rid);
      if(latest&&latest.created_at>input.now)throw Error('服务器时间早于已保存聊天记录');
      this.db.run('INSERT INTO chat_report_history(zone_id,rid,channel,guild_id,realm,content,created_at) VALUES (?,?,?,?,?,?,?)',
        input.zoneId,input.rid,input.channel,input.guildId,input.realm,input.content,input.now);
      this.db.run('DELETE FROM chat_report_history WHERE zone_id=? AND rid=? AND created_at<?',input.zoneId,input.rid,input.now-30*86400);
      this.db.run(`DELETE FROM chat_report_history WHERE zone_id=? AND rid=? AND id NOT IN
        (SELECT id FROM chat_report_history WHERE zone_id=? AND rid=? ORDER BY created_at DESC,id DESC LIMIT 100)`,
        input.zoneId,input.rid,input.zoneId,input.rid);
    };
    if(publication)publication(record);else this.db.tx(record);
  }

  /** Only public messages are retained; private chat has a separate, non-reportable contract. */
  chatReportHistory(input: {zoneId:number;rid:number;guildId:number;realm:number;now:number}): {channel:number;content:string}[] {
    return this.chatReportEvidence(input).map(row=>({channel:row.channel,content:row.content}));
  }

  /** Internal evidence identities are snapshotted into a report, never added to the original10418 wire. */
  chatReportEvidence(input: {zoneId:number;rid:number;guildId:number;realm:number;now:number}):
    {id:number;channel:number;content:string;guild_id:number;realm:number;created_at:number}[] {
    const rows=this.db.all<{id:number;channel:number;content:string;guild_id:number;realm:number;created_at:number}>(`SELECT id,channel,content,guild_id,realm,created_at FROM chat_report_history
      WHERE zone_id=? AND rid=? AND created_at>=? AND created_at<=?
        AND channel IN (1,4,8,13,14,15,16)
        AND (channel<>4 OR (guild_id>0 AND guild_id=?)) AND (channel<>16 OR realm=?)
      ORDER BY created_at DESC,id DESC LIMIT 100`,input.zoneId,input.rid,input.now-30*86400,input.now,input.guildId,input.realm);
    return rows.reverse();
  }

  /* ---------------- 全服 kv ---------------- */

  createHeroShare(input: { zoneId: number; platform: string; rid: number; guildId: number; channel: number; snapshot: unknown; now: number; keepSeconds: number; cooldownSeconds: number }): number {
    return this.db.tx(() => {
      const last = this.db.get<{ created_at: number }>('SELECT created_at FROM hero_share WHERE zone_id = ? AND rid = ? ORDER BY created_at DESC LIMIT 1', input.zoneId, input.rid);
      if (last && input.now - last.created_at < input.cooldownSeconds) throw new Error('分享太频繁，请稍后再试');
      const id = this.db.run('INSERT INTO hero_share(zone_id,platform,rid,guild_id,channel,data,created_at,expires_at) VALUES (?,?,?,?,?,?,?,?)', input.zoneId, input.platform, input.rid, input.guildId, input.channel, JSON.stringify(input.snapshot), input.now, input.now + input.keepSeconds).lastInsertRowid;
      if (!Number.isSafeInteger(id) || id <= 0 || id > 0xffffffff) throw new Error('分享编号已用尽');
      return id;
    });
  }

  getHeroShare(zoneId: number, platform: string, id: number, now: number): { rid: number; guildId: number; channel: number; published: boolean; snapshot: { hero_list: Record<string, unknown>[]; guild_skill_list: unknown[] } } | undefined {
    const row = this.db.get<{ rid: number; guild_id: number; channel: number; data: string; published_at: number | null }>('SELECT rid,guild_id,channel,data,published_at FROM hero_share WHERE zone_id=? AND platform=? AND id=? AND expires_at>?', zoneId, platform, id, now);
    return row ? { rid: row.rid, guildId: row.guild_id, channel: row.channel, published: row.published_at !== null, snapshot: JSON.parse(row.data) } : undefined;
  }

  publishHeroShare(id: number, rid: number, message: unknown, now: number, beforeCommit?:()=>void): void {
    this.db.tx(() => {
      const result = this.db.run('UPDATE hero_share SET message=?,published_at=? WHERE id=? AND rid=? AND expires_at>? AND published_at IS NULL', JSON.stringify(message), now, id, rid, now);
      if (result.changes !== 1) throw new Error('分享不存在、已发布或已过期');
      beforeCommit?.();
    });
  }

  heroShareHistory(zoneId: number, now: number): Record<string, unknown>[] {
    return this.db.all<{ message: string }>('SELECT message FROM hero_share WHERE zone_id=? AND expires_at>? AND message IS NOT NULL ORDER BY published_at DESC,id DESC LIMIT 120', zoneId, now).reverse().map(row => JSON.parse(row.message));
  }

  createEquipmentShare(input: {zoneId: number; platform: string; rid: number; snapshot: unknown; now: number; keepSeconds: number; cooldownSeconds: number}): number {
    return this.db.tx(() => {
      const last = this.db.get<{created_at: number}>('SELECT created_at FROM equipment_share WHERE zone_id=? AND rid=? ORDER BY created_at DESC LIMIT 1', input.zoneId, input.rid);
      if (last && input.now - last.created_at < input.cooldownSeconds) throw Error('分享太频繁，请稍后再试');
      const id = this.db.run('INSERT INTO equipment_share(zone_id,platform,rid,data,created_at,expires_at) VALUES (?,?,?,?,?,?)', input.zoneId,input.platform,input.rid,JSON.stringify(input.snapshot),input.now,input.now+input.keepSeconds).lastInsertRowid;
      if (!Number.isSafeInteger(id) || id <= 0 || id > 0xffffffff) throw Error('分享编号已用尽');
      return id;
    });
  }

  getEquipmentShare(zoneId: number, platform: string, id: number, now: number): {rid: number; snapshot: Record<string, any>; message: Record<string, any> | null} | undefined {
    const row = this.db.get<{rid: number; data: string; message: string | null}>('SELECT rid,data,message FROM equipment_share WHERE zone_id=? AND platform=? AND id=? AND expires_at>?',zoneId,platform,id,now);
    return row ? {rid:row.rid,snapshot:JSON.parse(row.data),message:row.message ? JSON.parse(row.message) : null} : undefined;
  }

  publishEquipmentShare(id: number, rid: number, message: unknown, now: number, beforeCommit?:()=>void): void {
    this.db.tx(() => {
      const result = this.db.run('UPDATE equipment_share SET message=?,published_at=? WHERE id=? AND rid=? AND expires_at>? AND published_at IS NULL',JSON.stringify(message),now,id,rid,now);
      if (result.changes !== 1) throw Error('分享不存在、已发布或已过期');
      beforeCommit?.();
    });
  }

  equipmentShareHistory(zoneId: number, now: number): Record<string, unknown>[] {
    return this.db.all<{message: string}>('SELECT message FROM equipment_share WHERE zone_id=? AND expires_at>? AND message IS NOT NULL ORDER BY published_at DESC,id DESC LIMIT 120',zoneId,now).reverse().map(row=>JSON.parse(row.message));
  }

  publishDuelShare(input: {zoneId: number; platform: string; rid: number; recordId: number;
    sourceName: string; targetName: string; channel: number; guildId: number; message: unknown;
    now: number; keepSeconds: number; cooldownSeconds: number}, beforeCommit?:()=>void): void {
    this.db.tx(() => {
      const row = this.db.get<{data: string}>('SELECT data FROM battle_record WHERE zone_id=? AND rid=? AND id=?', input.zoneId,input.rid,input.recordId);
      const record = row ? JSON.parse(row.data) : undefined;
      const source = record?.role_list?.find((r: any) => r.group === 1);
      const target = record?.role_list?.find((r: any) => r.group === 2);
      if (!record || record.type !== 2 || record.record_type !== 0 || Number(source?.id) !== input.rid ||
          source?.name !== input.sourceName || target?.name !== input.targetName ||
          !Number.isSafeInteger(Number(target?.id)) || Number(target?.id) <= 0 ||
          ![1,4,8].includes(input.channel) || (input.channel === 4 && input.guildId <= 0)) {
        throw Error('切磋录像不存在或不属于当前玩家');
      }
      const last = this.db.get<{created_at: number}>('SELECT created_at FROM duel_share WHERE zone_id=? AND rid=? ORDER BY created_at DESC,id DESC LIMIT 1',input.zoneId,input.rid);
      if (last && input.now - last.created_at < input.cooldownSeconds) throw Error('切磋分享太频繁');
      this.db.run('INSERT INTO duel_share(zone_id,platform,rid,record_id,channel,guild_id,message,created_at,expires_at) VALUES (?,?,?,?,?,?,?,?,?)',
        input.zoneId,input.platform,input.rid,input.recordId,input.channel,input.guildId,JSON.stringify(input.message),input.now,input.now+input.keepSeconds);
      beforeCommit?.();
    });
  }

  duelSharePublished(input: {zoneId: number; platform: string; rid: number; recordId: number;
    channel: number; guildId: number; msg: string; now: number}): boolean {
    const row = this.db.get<{message: string}>('SELECT message FROM duel_share WHERE zone_id=? AND platform=? AND rid=? AND record_id=? AND channel=? AND guild_id=? AND expires_at>?',
      input.zoneId,input.platform,input.rid,input.recordId,input.channel,input.guildId,input.now);
    return !!row && JSON.parse(row.message).msg === input.msg && !!this.getBattleRecord(input.zoneId,input.recordId);
  }

  duelShareHistory(zoneId: number, platform: string, now: number): Record<string, unknown>[] {
    return this.db.all<{message: string}>('SELECT s.message FROM duel_share s JOIN battle_record b ON b.id=s.record_id AND b.zone_id=s.zone_id WHERE s.zone_id=? AND s.platform=? AND s.expires_at>? ORDER BY s.created_at DESC,s.id DESC LIMIT 120',
      zoneId,platform,now).reverse().map(row=>JSON.parse(row.message));
  }

  getGlobal(key: string): string | undefined {
    const row = this.db.get<{ v: string }>('SELECT v FROM global_kv WHERE k = ?', key);
    return row?.v;
  }

  setGlobal(key: string, value: string): void {
    this.db.run('INSERT INTO global_kv(k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v', key, value);
  }

  /* ---------------- 邮件 ---------------- */

  addMail(mail: Omit<MailRow, 'id' | 'status' | 'read_at' | 'claim_at'> & Partial<Pick<MailRow, 'status'>>): number {
    const r = this.db.run(
      `INSERT INTO mail(rid, title, content, sender, items, status, created_at, expire_at, read_at, claim_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, 0)`,
      mail.rid,
      mail.title,
      mail.content,
      mail.sender,
      mail.items,
      mail.status ?? 0,
      mail.created_at,
      mail.expire_at
    );
    return r.lastInsertRowid;
  }

  listMails(rid: number, limit = 50): MailRow[] {
    return this.db.all<MailRow>('SELECT * FROM mail WHERE rid = ? ORDER BY created_at DESC, id DESC LIMIT ?', rid, limit);
  }

  getMail(id: number, rid: number): MailRow | undefined {
    return this.db.get<MailRow>('SELECT * FROM mail WHERE id = ? AND rid = ?', id, rid);
  }

  updateMailStatus(id: number, status: number, extra: { read_at?: number; claim_at?: number } = {}): void {
    const readAt = extra.read_at ?? 0;
    const claimAt = extra.claim_at ?? 0;
    this.db.run('UPDATE mail SET status = ?, read_at = ?, claim_at = ? WHERE id = ?', status, readAt, claimAt, id);
  }

  deleteMail(id: number, rid: number): void {
    this.db.run('DELETE FROM mail WHERE id = ? AND rid = ?', id, rid);
  }

  countUnreadMails(rid: number): number {
    const row = this.db.get<{ c: number }>('SELECT COUNT(*) AS c FROM mail WHERE rid = ? AND status = 0', rid);
    return Number(row?.c ?? 0);
  }

  /* ---------------- 排行榜 ---------------- */

  /** 全部角色（用于排行榜，含离线玩家） */
  allRoles(zoneId = 1): RoleRow[] {
    return this.db.all<RoleRow>('SELECT * FROM role WHERE zone_id = ? ORDER BY rid ASC', zoneId);
  }

  /** Real local roles across every zone, for cross rankings. */
  crossRankRoles(): RoleRow[] {
    return this.db.all<RoleRow>('SELECT * FROM role ORDER BY rid ASC');
  }

  /* ---------------- 军团（跨玩家共享，独立表） ---------------- */

  /** Read the current authoritative record by its primary key; no guild cache or full-table materialization. */
  getGuild(id: number): GuildRow | undefined {
    if (!Number.isSafeInteger(id) || id <= 0) return undefined;
    return this.db.get<GuildRow>('SELECT * FROM guild WHERE guild_id = ?', id);
  }

  /** 读全部军团（服务端启动时载入到内存） */
  allGuilds(): GuildRow[] {
    return this.db.all('SELECT * FROM guild ORDER BY guild_id ASC');
  }

  /** 写一个军团（新增或更新） */
  saveGuild(g: {
    id: number;
    name: string;
    lev: number;
    exp: number;
    board: string;
    banner: string;
    flagId: number;
    joinType: number;
    joinLev: number;
    leaderId: number;
    createTime: number;
    members: unknown;
    applies: unknown;
    skills: unknown;
    logs: unknown;
    /** ★ 军团副本状态（`GdState`） */
    dungeon?: unknown;
    /** ★ 军团 BOSS 状态（`GbState`） */
    boss?: unknown;
    active?: unknown;
    activeClaimed?: unknown;
    skillReset?: number;
    fete?: unknown;
  }): void {
    this.db.run(
      `INSERT INTO guild(guild_id, name, lev, exp, board, banner, flag_id, join_type, join_lev,
                         leader_id, create_time, members, applies, skills, logs, dungeon, boss, active, active_claimed, skill_reset, fete)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(guild_id) DO UPDATE SET
         name = excluded.name, lev = excluded.lev, exp = excluded.exp, board = excluded.board,
         banner = excluded.banner, flag_id = excluded.flag_id, join_type = excluded.join_type,
         join_lev = excluded.join_lev, leader_id = excluded.leader_id,
         members = excluded.members, applies = excluded.applies,
         skills = excluded.skills, logs = excluded.logs,
         dungeon = excluded.dungeon, boss = excluded.boss,
         active = excluded.active, active_claimed = excluded.active_claimed,
         skill_reset = excluded.skill_reset, fete = excluded.fete`,
      g.id,
      g.name,
      g.lev,
      g.exp,
      g.board,
      g.banner,
      g.flagId,
      g.joinType,
      g.joinLev,
      g.leaderId,
      g.createTime,
      JSON.stringify(g.members ?? {}),
      JSON.stringify(g.applies ?? []),
      JSON.stringify(g.skills ?? {}),
      JSON.stringify(g.logs ?? []),
      g.dungeon === undefined || g.dungeon === null ? '' : JSON.stringify(g.dungeon),
      g.boss === undefined || g.boss === null ? '' : JSON.stringify(g.boss),
      g.active === undefined ? '' : JSON.stringify(g.active),
      g.activeClaimed === undefined ? '' : JSON.stringify(g.activeClaimed),
      g.skillReset === undefined ? 0 : g.skillReset,
      g.fete === undefined ? '' : JSON.stringify(g.fete)
    );
  }

  /** 删军团（解散 / 最后一人离开） */
  deleteGuild(id: number): void {
    this.db.run('DELETE FROM guild WHERE guild_id = ?', id);
  }

  /* ---------------- 行为日志 ---------------- */

  logAction(rid: number, accountId: number, action: string, detail: unknown = ''): void {
    this.db.run(
      'INSERT INTO log_action(rid, account_id, action, detail, created_at) VALUES (?, ?, ?, ?, ?)',
      rid,
      accountId,
      action,
      typeof detail === 'string' ? detail : JSON.stringify(detail),
      Math.floor(Date.now() / 1000)
    );
  }
}
