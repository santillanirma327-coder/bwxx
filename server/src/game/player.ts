/**
 * 玩家对象: 角色主表行 + 各系统存档（按 module 惰性加载 / 脏标记落盘）。
 *
 * 存档策略: 内存持有 + 脏标记，定时/登出/关键操作时统一写回 SQLite。
 * 新增一个系统只需要在自己的模块里 get('module_name', 工厂函数) 即可，不用改表结构。
 */
import type { Repo, RoleRow } from '../db/repo.ts';
import { createLogger } from '../core/log.ts';
import { assertActivitySourceSave } from './services/activityChargeStateValidation.ts';
import {installYanshanValidator} from './services/yanshanStateValidation.ts';
import {installArtifactSearchValidator} from './services/artifactSearchStateValidation.ts';

const FLUSH_INTERVAL_MS = 20_000;

export class Player {
  readonly row: RoleRow;
  readonly onlineAt = Date.now();
  private cache = new Map<string, unknown>();
  private dirty = new Set<string>();
  private lastFlush = Date.now();
  private mutationEffects: (() => void)[] | null = null;
  private log;

  private repo: Repo;
  readonly now: () => number;

  constructor(repo: Repo, row: RoleRow, now: () => number = () => Math.floor(Date.now() / 1000)) {
    this.repo = repo;
    this.row = row;
    this.now = now;
    this.log = createLogger(`player:${row.rid}`);
    // Activity state can be flushed before any activity request runs (timer,
    // logout, takeover). Install its source guard at player ownership time so
    // stale warm caches cannot replace durable legacy claim evidence.
    this.repo.setModuleValidator('activity', assertActivitySourceSave);
    installYanshanValidator(this.repo,this.now);
    installArtifactSearchValidator(this.repo,this.now);
  }

  get rid(): number {
    return this.row.rid;
  }

  get name(): string {
    return this.row.name;
  }

  get lev(): number {
    return this.row.lev;
  }

  /** 取某个系统的存档，没有则用工厂函数生成并标记为脏 */
  get<T>(module: string, factory: () => T): T {
    const hit = this.cache.get(module);
    if (hit !== undefined) return hit as T;
    const loaded = this.repo.loadModule<T | null>(this.rid, module, null);
    if (loaded !== null && loaded !== undefined) {
      this.cache.set(module, loaded);
      return loaded;
    }
    const fresh = factory();
    this.cache.set(module, fresh);
    this.dirty.add(module);
    return fresh;
  }

  /** 已经加载过就返回，否则 undefined（用于只读探测） */
  peek<T>(module: string): T | undefined {
    return this.cache.get(module) as T | undefined;
  }

  /** Read an existing save without creating a default or marking it dirty. */
  read<T>(module: string): T | undefined {
    const hit = this.cache.get(module);
    if (hit !== undefined) return hit as T;
    const loaded = this.repo.loadModule<T | null>(this.rid, module, null);
    if (loaded === null || loaded === undefined) return undefined;
    this.cache.set(module, loaded);
    return loaded;
  }

  /** Validate real SQL and pending state with this player's own repository, without creating defaults. */
  readValidated<T>(module: string, validate: (value: unknown) => void): T | undefined {
    this.repo.setModuleValidator(module, validate);
    const durable = this.repo.loadModule<unknown>(this.rid, module, undefined);
    if (durable === undefined && this.repo.listModules(this.rid).includes(module)) throw Error(`持久存档无法读取: ${module}`);
    validate(durable);
    const pending = this.read<T>(module);
    validate(pending);
    return pending;
  }

  /** Cache-first batch reads, with no defaults, dirty marks or negative cache. */
  readMany(modules: readonly string[]): Map<string, unknown> {
    const values = new Map<string, unknown>(), missing: string[] = [];
    for (const key of new Set(modules)) {
      const value = this.cache.get(key);
      values.set(key, value);
      if (value === undefined) missing.push(key);
    }
    if (missing.length) {
      const loaded = this.repo.loadModules(this.rid, missing);
      for (const key of missing) {
        const value = loaded.get(key);
        if (value === undefined || value === null) continue;
        this.cache.set(key, value);
        values.set(key, value);
      }
    }
    return values;
  }

  set<T>(module: string, value: T): void {
    this.cache.set(module, value);
    this.dirty.add(module);
  }

  markDirty(module: string): void {
    this.dirty.add(module);
  }

  get dirtyCount(): number {
    return this.dirty.size;
  }

  /** Defer notifications until the enclosing mutation is durable; discard them on rollback. */
  afterCommit(action: () => void): void {
    if (this.mutationEffects) this.mutationEffects.push(action);
    else action();
  }

  /** Atomic ownership transfers across real players; install caches only after every SQL write commits. */
  static commitModuleBatch(repo: Repo, changes: readonly {player: Player; modules: Record<string, unknown>; includePending?: boolean}[]): void {
    if (!changes.length) return;
    const seen = new Set<number>();
    const plans = changes.map(({player, modules, includePending}) => {
      if (!(player instanceof Player) || !Object.hasOwn(player, 'cache') || player.repo !== repo || player.mutationEffects || seen.has(player.rid))
        throw Error('批量玩家存档必须使用同库独立真实角色，且不能嵌套结算');
      seen.add(player.rid);
      const values = new Map<string, unknown>();
      if (includePending) for (const key of player.dirty) if (player.cache.has(key)) values.set(key, structuredClone(player.cache.get(key)));
      for (const [key, value] of Object.entries(modules)) values.set(key, structuredClone(value));
      return {player, values};
    });
    repo.transaction(() => {
      for (const {player, values} of plans) for (const [key, value] of values) repo.saveModule(player.rid, key, value);
    });
    for (const {player, values} of plans) for (const [key, value] of values) {
      player.cache.set(key, value);
      player.dirty.delete(key);
    }
  }

  /** Commit synchronous resource changes and their claim marker together, restoring memory on failure. */
  commitMutation<T>(action: () => T): T {
    if (this.mutationEffects) throw new Error('不允许嵌套玩家结算事务');
    if (action.constructor.name === 'AsyncFunction') throw new Error('玩家结算事务必须同步执行');
    const cache = structuredClone(this.cache);
    const dirty = new Set(this.dirty);
    const row = structuredClone(this.row);
    const effects: (() => void)[] = [];
    this.mutationEffects = effects;
    let result: T;
    try {
      result = this.repo.transaction(() => {
        const value = action();
        if (value && typeof (value as { then?: unknown }).then === 'function') throw new Error('玩家结算事务不能返回 Promise');
        for (const module of this.dirty) {
          if (this.cache.has(module)) this.repo.saveModule(this.rid, module, this.cache.get(module));
        }
        return value;
      });
      this.dirty.clear();
      this.lastFlush = Date.now();
    } catch (error) {
      this.cache = cache;
      this.dirty = dirty;
      Object.assign(this.row, row);
      throw error;
    } finally {
      this.mutationEffects = null;
    }
    for (const effect of effects) {
      try { effect(); }
      catch (error) { this.log.error(`结算已保存，但通知失败: ${String(error)}`); }
    }
    return result;
  }

  /** 同步角色主表字段到内存与数据库 */
  updateRole(
    fields: Partial<
      Pick<
        RoleRow,
        | 'name'
        | 'lev'
        | 'vip_lev'
        | 'gold'
        | 'career'
        | 'sex'
        | 'realm'
        | 'guild_id'
        | 'guild_name'
        | 'guild_job'
        | 'contribution'
      >
    >
  ): void {
    this.repo.updateRoleFields(this.rid, fields);
    Object.assign(this.row, fields);
  }

  flush(force = false): boolean {
    if (this.dirty.size === 0) return true;
    if (!force && Date.now() - this.lastFlush < FLUSH_INTERVAL_MS) return false;
    const modules = [...this.dirty];
    try {
      this.repo.saveModules(this.rid, modules.filter(module => this.cache.has(module)).map(module => [module, this.cache.get(module)]));
      for (const module of modules) this.dirty.delete(module);
    } catch (e) {
      this.log.error(`存档失败，保留 ${modules.length} 个模块待重试: ${(e as Error).message}`);
      return false;
    }
    this.lastFlush = Date.now();
    return true;
  }

  /** 强制落盘（登出/停服/重要操作后调用） */
  saveAll(): boolean {
    for (const module of this.cache.keys()) this.dirty.add(module);
    return this.flush(true);
  }
}
