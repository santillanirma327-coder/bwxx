/**
 * 持久化层 —— 使用 Node 内置 node:sqlite，零外部依赖。
 *
 * 设计:
 *   account      账号
 *   role         角色主表（登录/选角列表只需要这里的字段）
 *   role_module  各系统存档（module 名 -> JSON），新系统扩展不需要改表结构
 *   global_kv    全服共享状态（排行榜快照、活动状态等）
 *   mail         邮件（单独表，便于全服群发与过期清理）
 *   log_action   关键行为日志（充值、GM、封号等）
 */
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync, type StatementSync } from 'node:sqlite';
import { createLogger } from '../core/log.ts';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS account (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  account       TEXT    NOT NULL,
  zone_id       INTEGER NOT NULL DEFAULT 1,
  pf            TEXT    NOT NULL DEFAULT '',
  channel       TEXT    NOT NULL DEFAULT '',
  sdk_uid       TEXT    NOT NULL DEFAULT '',
  device_id     TEXT    NOT NULL DEFAULT '',
  banned        INTEGER NOT NULL DEFAULT 0,
  ban_reason    TEXT    NOT NULL DEFAULT '',
  created_at    INTEGER NOT NULL,
  last_login_at INTEGER NOT NULL DEFAULT 0,
  UNIQUE(account, zone_id)
);

CREATE TABLE IF NOT EXISTS role (
  rid           INTEGER PRIMARY KEY,
  account_id    INTEGER NOT NULL,
  zone_id       INTEGER NOT NULL DEFAULT 1,
  name          TEXT    NOT NULL,
  career        INTEGER NOT NULL DEFAULT 0,
  sex           INTEGER NOT NULL DEFAULT 0,
  realm         INTEGER NOT NULL DEFAULT 0,
  lev           INTEGER NOT NULL DEFAULT 1,
  vip_lev       INTEGER NOT NULL DEFAULT 0,
  gold          INTEGER NOT NULL DEFAULT 0,
  -- ★ 军团归属：客户端 R12011 要 guild_id / guild_name / guild_job / contribution，
  --   这几个字段每局都要读（主界面、军团面板），放角色行比放模块 JSON 更直接。
  guild_id      INTEGER NOT NULL DEFAULT 0,
  guild_name    TEXT    NOT NULL DEFAULT '',
  guild_job     INTEGER NOT NULL DEFAULT 0,
  contribution  INTEGER NOT NULL DEFAULT 0,
  created_at    INTEGER NOT NULL,
  last_login_at INTEGER NOT NULL DEFAULT 0,
  last_logout_at INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_role_account ON role(account_id, zone_id);

CREATE TABLE IF NOT EXISTS role_module (
  rid        INTEGER NOT NULL,
  module     TEXT    NOT NULL,
  data       TEXT    NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY(rid, module)
);

CREATE TABLE IF NOT EXISTS global_kv (
  k TEXT PRIMARY KEY,
  v TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS mail (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  rid        INTEGER NOT NULL,
  title      TEXT    NOT NULL DEFAULT '',
  content    TEXT    NOT NULL DEFAULT '',
  sender     TEXT    NOT NULL DEFAULT '系统',
  items      TEXT    NOT NULL DEFAULT '[]',
  status     INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  expire_at  INTEGER NOT NULL DEFAULT 0,
  read_at    INTEGER NOT NULL DEFAULT 0,
  claim_at   INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_mail_rid ON mail(rid, status);

CREATE TABLE IF NOT EXISTS log_action (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  rid        INTEGER NOT NULL DEFAULT 0,
  account_id INTEGER NOT NULL DEFAULT 0,
  action     TEXT    NOT NULL,
  detail     TEXT    NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_log_rid ON log_action(rid, created_at);

CREATE TABLE IF NOT EXISTS id_seq (
  name TEXT PRIMARY KEY,
  v    INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS battle_record (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  zone_id    INTEGER NOT NULL,
  rid        INTEGER NOT NULL,
  data       TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_battle_record_owner ON battle_record(zone_id, rid, id);

-- One actual daily podium worship receipt, indexed for real owner quota and received counts.
CREATE TABLE IF NOT EXISTS warlords_worship (
  zone_id INTEGER NOT NULL,
  day INTEGER NOT NULL,
  actor INTEGER NOT NULL,
  pos INTEGER NOT NULL CHECK(pos BETWEEN 1 AND 4),
  target INTEGER NOT NULL,
  start INTEGER NOT NULL,
  at INTEGER NOT NULL,
  reward INTEGER NOT NULL CHECK(reward = 50),
  data TEXT NOT NULL,
  PRIMARY KEY(zone_id, day, actor, pos)
);
CREATE INDEX IF NOT EXISTS idx_warlords_worship_target ON warlords_worship(zone_id, target);

CREATE TABLE IF NOT EXISTS hero_share (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  zone_id INTEGER NOT NULL,
  platform TEXT NOT NULL,
  rid INTEGER NOT NULL,
  guild_id INTEGER NOT NULL DEFAULT 0,
  channel INTEGER NOT NULL,
  data TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  message TEXT,
  published_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_hero_share_owner ON hero_share(zone_id, rid, created_at);
CREATE INDEX IF NOT EXISTS idx_hero_share_history ON hero_share(zone_id, published_at);

CREATE TABLE IF NOT EXISTS equipment_share (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  zone_id INTEGER NOT NULL,
  platform TEXT NOT NULL,
  rid INTEGER NOT NULL,
  data TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  message TEXT,
  published_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_equipment_share_owner ON equipment_share(zone_id, rid, created_at);
CREATE INDEX IF NOT EXISTS idx_equipment_share_history ON equipment_share(zone_id, published_at);

CREATE TABLE IF NOT EXISTS duel_share (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  zone_id INTEGER NOT NULL,
  platform TEXT NOT NULL,
  rid INTEGER NOT NULL,
  record_id INTEGER NOT NULL,
  channel INTEGER NOT NULL,
  guild_id INTEGER NOT NULL DEFAULT 0,
  message TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  UNIQUE(zone_id, platform, rid, record_id, channel, guild_id)
);
CREATE INDEX IF NOT EXISTS idx_duel_share_owner ON duel_share(zone_id, rid, created_at);
CREATE INDEX IF NOT EXISTS idx_duel_share_history ON duel_share(zone_id, platform, created_at);

-- Recent public-channel text used by the original report chat-history panel.
CREATE TABLE IF NOT EXISTS chat_report_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  zone_id INTEGER NOT NULL,
  rid INTEGER NOT NULL,
  channel INTEGER NOT NULL,
  guild_id INTEGER NOT NULL DEFAULT 0,
  realm INTEGER NOT NULL DEFAULT 0,
  content TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_chat_report_owner ON chat_report_history(zone_id, rid, created_at DESC, id DESC);

-- A successful original12095 acknowledges a durable allegation, not an automatic penalty.
CREATE TABLE IF NOT EXISTS chat_report (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  zone_id INTEGER NOT NULL CHECK(zone_id>0),
  reporter_rid INTEGER NOT NULL CHECK(reporter_rid>0),
  target_rid INTEGER NOT NULL CHECK(target_rid>0 AND target_rid<>reporter_rid),
  reporter_name TEXT NOT NULL,
  target_name TEXT NOT NULL,
  report_type INTEGER NOT NULL CHECK(report_type BETWEEN 1 AND 6),
  content TEXT NOT NULL CHECK(length(content)<=100),
  evidence TEXT NOT NULL CHECK(json_valid(evidence) AND json_type(evidence)='array'),
  fingerprint TEXT NOT NULL CHECK(length(fingerprint)=64),
  created_at INTEGER NOT NULL CHECK(typeof(created_at)='integer' AND created_at>=0 AND created_at<=2147483647),
  day_start INTEGER NOT NULL CHECK(day_start=((created_at+28800)/86400)*86400-28800),
  UNIQUE(zone_id,reporter_rid,day_start,fingerprint)
);
CREATE INDEX IF NOT EXISTS idx_chat_report_daily ON chat_report(zone_id,reporter_rid,created_at DESC,id DESC);

-- Each participant owns a separate copy; deletion/pruning cannot erase the peer's copy.
CREATE TABLE IF NOT EXISTS private_chat_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  message_key TEXT NOT NULL,
  zone_id INTEGER NOT NULL,
  platform TEXT NOT NULL,
  owner_rid INTEGER NOT NULL,
  peer_rid INTEGER NOT NULL,
  sender_rid INTEGER NOT NULL,
  target_rid INTEGER NOT NULL,
  packet TEXT NOT NULL CHECK(json_valid(packet) AND json_type(packet)='object'),
  created_at INTEGER NOT NULL,
  CHECK(owner_rid<>peer_rid AND sender_rid<>target_rid AND
    ((owner_rid=sender_rid AND peer_rid=target_rid) OR (owner_rid=target_rid AND peer_rid=sender_rid))),
  UNIQUE(zone_id,platform,owner_rid,message_key)
);
CREATE INDEX IF NOT EXISTS idx_private_chat_owner ON private_chat_history(zone_id,platform,owner_rid,id DESC);
CREATE INDEX IF NOT EXISTS idx_private_chat_peer ON private_chat_history(zone_id,platform,owner_rid,peer_rid,id DESC);
CREATE TABLE IF NOT EXISTS private_chat_clock (
  zone_id INTEGER NOT NULL,
  platform TEXT NOT NULL,
  rid INTEGER NOT NULL,
  observed_at INTEGER NOT NULL,
  PRIMARY KEY(zone_id,platform,rid)
);

-- ★ 军团：跨玩家共享，必须独立成表（不能放 role_module，那是每角色一份）
CREATE TABLE IF NOT EXISTS guild (
  guild_id     INTEGER PRIMARY KEY,
  name         TEXT    NOT NULL,
  lev          INTEGER NOT NULL DEFAULT 1,
  exp          INTEGER NOT NULL DEFAULT 0,
  board        TEXT    NOT NULL DEFAULT '',
  banner       TEXT    NOT NULL DEFAULT '',
  flag_id      INTEGER NOT NULL DEFAULT 0,
  join_type    INTEGER NOT NULL DEFAULT 0,
  join_lev     INTEGER NOT NULL DEFAULT 0,
  leader_id    INTEGER NOT NULL DEFAULT 0,
  create_time  INTEGER NOT NULL DEFAULT 0,
  -- 成员 / 申请 / 技能 / 日志 都是变长结构，序列化成 JSON 存（读的时候整条反序列化）
  members      TEXT    NOT NULL DEFAULT '{}',
  applies      TEXT    NOT NULL DEFAULT '[]',
  skills       TEXT    NOT NULL DEFAULT '{}',
  logs         TEXT    NOT NULL DEFAULT '[]',
  -- ★ 军团副本 / BOSS 状态也是变长结构，同样序列化成 JSON。
  --   少了这两列的话「副本进度」不会落库（重启就回到第一章、进度条永远 0%）。
  dungeon      TEXT    NOT NULL DEFAULT '',
  boss         TEXT    NOT NULL DEFAULT '',
  active       TEXT    NOT NULL DEFAULT '',
  active_claimed TEXT  NOT NULL DEFAULT '',
  skill_reset  INTEGER NOT NULL DEFAULT 0,
  fete         TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_guild_name ON guild(name);
`;

export class Db {
  readonly raw: DatabaseSync;
  private log = createLogger('db');
  // Cache compiled statements, never rows: every call still observes the current transaction.
  // Bound dynamic UPDATE/query shapes so long-lived servers cannot accumulate unlimited SQL.
  private statements = new Map<string, StatementSync>();
  private readonly statementLimit = 256;

  constructor(file: string) {
    if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
    this.raw = new DatabaseSync(file);
    this.raw.exec('PRAGMA journal_mode = WAL;');
    this.raw.exec('PRAGMA synchronous = NORMAL;');
    this.raw.exec('PRAGMA foreign_keys = ON;');
    this.raw.exec(SCHEMA);
    this.migrate();
    this.log.info(`数据库就绪: ${file}`);
  }

  /**
   * ★ 自动加列迁移。
   *
   *   `CREATE TABLE IF NOT EXISTS` **不会给已存在的表补列** —— 老存档里
   *   `role` 表没有军团列（`guild_id/guild_name/guild_job/contribution`），
   *   直接 `SELECT` 会报 no such column。
   *   这里读 `PRAGMA table_info` 对比期望列，缺的用 `ALTER TABLE ADD COLUMN` 补上。
   */
  private migrate(): void {
    /** 表 -> 期望的额外列（`列名 类型 DEFAULT 值`） */
    const WANT: Record<string, string[]> = {
      role: [
        'guild_id INTEGER NOT NULL DEFAULT 0',
        'guild_name TEXT NOT NULL DEFAULT \'\'',
        'guild_job INTEGER NOT NULL DEFAULT 0',
        'contribution INTEGER NOT NULL DEFAULT 0',
      ],
      /**
       * ★ 军团副本 / BOSS 状态列。
       *   忘了加这两列 → `saveGuild` 写不进去 → **副本进度不落库**
       *   （表现：进度条永远 0%、重启回到第一章）。
       */
      guild: [
        'dungeon TEXT NOT NULL DEFAULT \'\'',
        'boss TEXT NOT NULL DEFAULT \'\'',
        'active TEXT NOT NULL DEFAULT \'\'',
        'active_claimed TEXT NOT NULL DEFAULT \'\'',
        'skill_reset INTEGER NOT NULL DEFAULT 0',
        'fete TEXT NOT NULL DEFAULT \'\'',
      ],
    };
    for (const [table, cols] of Object.entries(WANT)) {
      let have: string[] = [];
      try {
        const rows = this.raw.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[];
        have = rows.map((r) => String(r.name));
      } catch {
        continue; // 表不存在（首次建库时 SCHEMA 已建好）
      }
      if (have.length === 0) continue;
      for (const spec of cols) {
        const name = spec.split(/\s+/)[0];
        if (have.includes(name)) continue;
        try {
          this.raw.exec(`ALTER TABLE ${table} ADD COLUMN ${spec}`);
          this.log.info(`数据库迁移: ${table} 补列 ${name}`);
        } catch (e) {
          this.log.warn(`数据库迁移失败 ${table}.${name}: ${(e as Error).message}`);
        }
      }
    }
  }

  get<T = Record<string, unknown>>(sql: string, ...params: unknown[]): T | undefined {
    return this.statement(sql).get(...(params as never[])) as T | undefined;
  }

  all<T = Record<string, unknown>>(sql: string, ...params: unknown[]): T[] {
    return this.statement(sql).all(...(params as never[])) as T[];
  }

  run(sql: string, ...params: unknown[]): { changes: number; lastInsertRowid: number } {
    const r = this.statement(sql).run(...(params as never[]));
    return { changes: Number(r.changes), lastInsertRowid: Number(r.lastInsertRowid) };
  }

  private statement(sql: string): StatementSync {
    const cached = this.statements.get(sql);
    if (cached) {
      this.statements.delete(sql);
      this.statements.set(sql, cached);
      return cached;
    }
    const statement = this.raw.prepare(sql);
    if (this.statements.size >= this.statementLimit) {
      this.statements.delete(this.statements.keys().next().value!);
    }
    this.statements.set(sql, statement);
    return statement;
  }

  /** 自增 id（避免依赖 AUTOINCREMENT 的跨表唯一性） */
  nextId(name: string, step = 1): number {
    const row = this.get<{ v: number }>('SELECT v FROM id_seq WHERE name = ?', name);
    if (!row) {
      this.run('INSERT INTO id_seq(name, v) VALUES (?, ?)', name, step);
      return step;
    }
    const next = Number(row.v) + step;
    this.run('UPDATE id_seq SET v = ? WHERE name = ?', next, name);
    return next;
  }

  tx<T>(fn: () => T): T {
    this.raw.exec('BEGIN');
    try {
      const r = fn();
      this.raw.exec('COMMIT');
      return r;
    } catch (e) {
      try {
        this.raw.exec('ROLLBACK');
      } catch {
        /* ignore */
      }
      throw e;
    }
  }

  close(): void {
    this.statements.clear();
    try {
      this.raw.close();
    } catch {
      /* ignore */
    }
  }
}
