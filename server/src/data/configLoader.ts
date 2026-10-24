/**
 * 游戏配置表加载器。
 *
 * 配置表由 tools/export_configs.js 从客户端导出（文件名已还原成策划表名）。
 *
 * ★ 客户端真实寻址模型是三级: 资源名 . sheet键 . 记录id
 *     RES.getRes("hero_data_json").heroBase[heroId]
 *     ResMgr.getInst().getDefaultRes("item_data_json").get_data[baseId]
 *     GameConfig.getDynamicValue("bigItemCount")            // DynamicConfig 扁平键
 *   因此这里保留同一套模型，服务端校验逻辑可以和客户端逐字对齐。
 *
 * 顶层形态有 4 种（不能假定一定是 {sheet:{id:row}}）:
 *   1. sheet 包裹: {"heroBase": {"101010": {...}}}     —— hero_data / item_data 等 140 张
 *   2. 扁平常量:   {"1001": 3, ...}                    —— error_code_data
 *   3. 顶层数组:   [...]                               —— description
 *   4. 混合扁平:   {"platformEx": "inside", ...}       —— DynamicConfig
 * 且 sheet 键可能只是 "1"/"2"/"13" 这类子表编号。
 */
import fs from 'node:fs';
import path from 'node:path';
import { createLogger } from '../core/log.ts';

export type SheetTable = Record<string, Record<string, unknown>>;

export class GameData {
  private log = createLogger('data');
  private index = new Map<string, string>();
  private cache = new Map<string, unknown>();

  private dir: string;

  constructor(dir: string) {
    this.dir = dir;
    this.buildIndex(dir);
    this.log.info(`配置表索引完成: ${this.index.size} 张表`);
  }

  private buildIndex(dir: string): void {
    if (!fs.existsSync(dir)) {
      this.log.warn(`配置表目录不存在: ${dir}`);
      return;
    }
    const walk = (d: string) => {
      for (const ent of fs.readdirSync(d, { withFileTypes: true })) {
        const p = path.join(d, ent.name);
        if (ent.isDirectory()) walk(p);
        else if (ent.isFile() && ent.name.endsWith('.json') && !ent.name.startsWith('_')) {
          const key = ent.name.slice(0, -5);
          if (!this.index.has(key)) this.index.set(key, p);
        }
      }
    };
    walk(dir);
  }

  /** 允许用 "hero_data" 或客户端资源名 "hero_data_json" 两种写法 */
  private resolve(name: string): string {
    return name.replace(/_json$/, '');
  }

  has(name: string): boolean {
    return this.index.has(this.resolve(name));
  }

  list(): string[] {
    return [...this.index.keys()].sort();
  }

  /** 载入整张表（惰性 + 缓存），返回原始对象 */
  table<T = SheetTable>(name: string): T {
    const key = this.resolve(name);
    const hit = this.cache.get(key);
    if (hit !== undefined) return hit as T;
    const file = this.index.get(key);
    if (!file) {
      this.log.warn(`配置表不存在: ${name}`);
      this.cache.set(key, {});
      return {} as T;
    }
    const raw = JSON.parse(fs.readFileSync(file, 'utf8')) as T;
    this.cache.set(key, raw);
    return raw;
  }

  /** 某张表的所有 sheet 键 */
  sheetKeys(name: string): string[] {
    const t = this.table<Record<string, unknown>>(name);
    return Object.keys(t).filter((k) => t[k] !== null && typeof t[k] === 'object' && !Array.isArray(t[k]));
  }

  /** 取一个 sheet: { id: row } */
  sheet<T = Record<string, unknown>>(name: string, sheetKey?: string | number): Record<string, T> {
    const t = this.table<Record<string, Record<string, T>>>(name);
    const keys = Object.keys(t);
    const key = sheetKey === undefined ? keys[0] : String(sheetKey);
    if (!key || t[key] === undefined) return {};
    const bucket = t[key];
    if (bucket === null || typeof bucket !== 'object' || Array.isArray(bucket)) return {};
    return bucket;
  }

  /** 取一行: table.sheet.id */
  record<T = Record<string, unknown>>(name: string, sheetKey: string | number | undefined, id: number | string): T | undefined {
    return this.sheet<T>(name, sheetKey)[String(id)];
  }

  /** 某个 sheet 的所有行 */
  records<T = Record<string, unknown>>(name: string, sheetKey?: string | number): T[] {
    return Object.values(this.sheet<T>(name, sheetKey));
  }

  /**
   * 语义 sheet 名优先、其次按 sheet 序号查找：很多表 sheet 键是 "1"/"2"。
   * find 会依次尝试: 指定名 -> 遍历所有 sheet 找含该 id 的。
   */
  findRecord<T = Record<string, unknown>>(name: string, id: number | string, preferSheets: (string | number)[] = []): T | undefined {
    const t = this.table<Record<string, Record<string, T>>>(name);
    for (const s of preferSheets) {
      const hit = t[String(s)]?.[String(id)];
      if (hit !== undefined) return hit;
    }
    for (const bucket of Object.values(t)) {
      if (bucket && typeof bucket === 'object' && !Array.isArray(bucket)) {
        const hit = (bucket as Record<string, T>)[String(id)];
        if (hit !== undefined) return hit;
      }
    }
    return undefined;
  }

  /** 兼容旧写法: 不指定 sheet 时取第一个 sheet 的该 id */
  row<T = Record<string, unknown>>(name: string, id: number | string, sheetKey?: string | number): T | undefined {
    return this.record<T>(name, sheetKey, id);
  }

  /** 展平所有 sheet 的行 */
  rows<T = Record<string, unknown>>(name: string): T[] {
    const t = this.table<Record<string, Record<string, T>>>(name);
    const out: T[] = [];
    for (const bucket of Object.values(t)) {
      if (bucket && typeof bucket === 'object' && !Array.isArray(bucket)) {
        for (const v of Object.values(bucket as Record<string, T>)) out.push(v);
      }
    }
    return out;
  }

  /** 常量表取值: base_data 这类 { 分组: { id: { value, desc } } } */
  value<T = number>(name: string, id: number | string, fallback?: T, sheetKey?: string | number): T {
    const r = this.record<{ value?: T }>(name, sheetKey, id);
    if (r && r.value !== undefined) return r.value;
    if (fallback !== undefined) return fallback;
    throw new Error(`配置缺失: ${name}[${id}]`);
  }

  /**
   * base_data 的客户端访问方式: gConstVByK("base_data_json","1") -> { id: { value, desc } }
   * 遍历所有分组，找到第一个含该 id 的。
   */
  constValue<T = number>(id: number | string, fallback?: T): T {
    const t = this.table<Record<string, Record<string, { value?: T }>>>('base_data');
    for (const bucket of Object.values(t)) {
      if (bucket && typeof bucket === 'object' && bucket[String(id)] !== undefined) {
        const v = bucket[String(id)].value;
        if (v !== undefined) return v;
      }
    }
    if (fallback !== undefined) return fallback;
    throw new Error(`全局常量缺失: base_data[${id}]`);
  }

  /** DynamicConfig 的扁平键读取（客户端 GameConfig.getDynamicValue） */
  dynamic<T = unknown>(key: string, fallback?: T): T {
    const t = this.table<Record<string, T>>('DynamicConfig');
    const v = t[key];
    if (v !== undefined) return v;
    if (fallback !== undefined) return fallback;
    throw new Error(`DynamicConfig 缺失键: ${key}`);
  }

  sizeInfo(): { tables: number; cached: number } {
    return { tables: this.index.size, cached: this.cache.size };
  }
}
