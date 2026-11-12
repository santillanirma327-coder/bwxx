/** Owned goal history. Queries project defaults/migration; only an owning transaction persists them. */
import {isDeepStrictEqual} from 'node:util';
import type {Repo} from '../../db/repo.ts';
import type {GameContext} from '../types.ts';
import type {Player} from '../player.ts';
import {sevenGoalCatalog, sevenGoalWindow, type GoalCatalog} from './sevenGoalRules.ts';

type Row = Record<string, any>;
export interface GoalTaskState {progress: number; claimed: boolean}
export interface SevenGoalSave {
  version: 1; owner: number; zone: number; created: number; start: number; end: number; observed: number;
  tasks: Record<string, GoalTaskState>; gifts: Record<string, number>; chests: number[];
  logins: number[]; counters: Record<string, number>; legacy?: unknown; metadata?: unknown;
}
const object = (v: unknown): v is Row => !!v && typeof v === 'object' && !Array.isArray(v);
const int = (v: unknown, min = 0, max = 0x7fffffff): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= min && v <= max;
const id = (key: string) => /^[1-9]\d*$/.test(key) && int(Number(key), 1);
const fail = (): never => {throw Error('七日目标存档来源异常，请保留原档修复');};
// Read-only requests retain an in-process observation without creating a SQL default.
const observations = new WeakMap<Player,number>();
export const goalCounterNames = ['warRecruit','heroFuse5','heroFuse6','guildFete','travelPurple','travelRefresh','mazeEvents','trialDispatch'] as const;
function counts(value: unknown): asserts value is Record<string, number> {
  if (!object(value) || Object.entries(value).some(([key,n]) => !id(key) || !int(n))) fail();
}
function chests(value: unknown): asserts value is number[] {
  if (!Array.isArray(value) || value.length > 4 || value.some((n,i) => n !== i+1)) fail();
}
function legacy(value: Row): void {
  if (value.version !== undefined || !object(value.tasks)) fail();
  for (const [key, task] of Object.entries(value.tasks)) if (!id(key) || !object(task) || !int(task.progress) || ![0,1,2].includes(task.status)) fail();
  counts(value.gifts); chests(value.treasure);
}
function current(value: Row): asserts value is SevenGoalSave {
  if (value.version !== 1 || !int(value.owner, 1, Number.MAX_SAFE_INTEGER) || !int(value.zone, 1, 0xffffffff) ||
      !int(value.created) || !int(value.observed, value.created, Number.MAX_SAFE_INTEGER) || !object(value.tasks)) fail();
  const period = sevenGoalWindow(value.created, value.observed);
  if (value.start !== period.start || value.end !== period.end) fail();
  for (const [key, task] of Object.entries(value.tasks)) if (!id(key) || !object(task) || !int(task.progress) || typeof task.claimed !== 'boolean') fail();
  counts(value.gifts); chests(value.chests);
  if (!Array.isArray(value.logins) || value.logins.some((day,i) => !int(day,1,period.day) || i > 0 && day <= value.logins[i-1]) || !object(value.counters)) fail();
  for (const [key,n] of Object.entries(value.counters)) if (!(goalCounterNames as readonly string[]).includes(key) || !int(n)) fail();
  if (value.legacy !== undefined) {
    if (!object(value.legacy)) fail(); legacy(value.legacy);
    for (const [key, old] of Object.entries(value.legacy.tasks) as [string,Row][]) if (old.status === 2 && !value.tasks[key]?.claimed) fail();
    for (const [key,n] of Object.entries(value.legacy.gifts) as [string,number][]) if ((value.gifts[key] ?? -1) < n) fail();
    if (value.legacy.treasure.some((n:number,i:number) => value.chests[i] !== n)) fail();
  }
}
export function assertSevenGoalSave(value: unknown, previous?: unknown): void {
  if (value !== undefined) {if (!object(value)) fail(); if (value.version === undefined) legacy(value); else current(value);}
  if (previous === undefined) return;
  assertSevenGoalSave(previous);
  if (!object(value) || !object(previous)) fail();
  if (previous.version === 1) {
    if (value.version !== 1) fail();
    for (const key of ['owner','zone','created','start','end']) if (value[key] !== previous[key]) fail();
    if (value.observed < previous.observed || !isDeepStrictEqual(value.legacy, previous.legacy)) fail();
    for (const [key, old] of Object.entries(previous.tasks) as [string,GoalTaskState][]) {
      const next = value.tasks[key]; if (!next || next.progress < old.progress || old.claimed && !next.claimed) fail();
    }
    for (const [key,n] of Object.entries(previous.counters) as [string,number][]) if ((value.counters[key] ?? -1) < n) fail();
    if (previous.logins.some((day:number) => !value.logins.includes(day))) fail();
  } else if (value.version === 1) {
    assertSevenGoalSave(value.legacy, previous);
    for (const [key, old] of Object.entries(previous.tasks) as [string,Row][]) if (old.status === 2 && !value.tasks[key]?.claimed) fail();
  } else {
    for (const [key, old] of Object.entries(previous.tasks) as [string,Row][]) if (!value.tasks[key] || value.tasks[key].progress < old.progress || old.status === 2 && value.tasks[key].status !== 2) fail();
  }
  const before = previous.version === 1 ? previous.chests : previous.treasure;
  const after = value.version === 1 ? value.chests : value.treasure;
  if (before.some((n:number,i:number) => after[i] !== n)) fail();
  for (const [key,n] of Object.entries(previous.gifts) as [string,number][]) if ((value.gifts[key] ?? -1) < n) fail();
}
export function installSevenGoalValidator(repo: Repo): void {repo.setModuleValidator('sevenGoal', assertSevenGoalSave);}
function catalogSource(value: Row | undefined, catalog: GoalCatalog): void {
  if (!value) return;
  const taskIds = new Set(catalog.tasks.map(task => String(task.id))), giftIds = new Set(catalog.gifts.map(gift => String(gift.id)));
  if (Object.keys(value.tasks).some(key => !taskIds.has(key)) || Object.keys(value.gifts).some(key => !giftIds.has(key))) fail();
}
function source(ctx: GameContext, catalog?: GoalCatalog, player: Player = ctx.session.player!) {
  const repo = ctx.world.deps.repo;
  installSevenGoalValidator(repo);
  const durable = repo.loadModule<unknown>(player.rid, 'sevenGoal', undefined);
  if (durable === undefined && repo.listModules(player.rid).includes('sevenGoal')) fail();
  assertSevenGoalSave(durable);
  const pending = player.read<SevenGoalSave | Row>('sevenGoal');
  assertSevenGoalSave(pending, durable); player.assertModuleSource('sevenGoal');
  const row = repo.getRole(player.rid);
  if (!row || row.zone_id !== player.row.zone_id) fail();
  if (catalog || durable !== undefined || pending !== undefined) if (!int(row.created_at) || row.created_at !== player.row.created_at) fail();
  for (const raw of [durable,pending] as (Row | undefined)[]) {
    if (raw) catalogSource(raw, catalog ??= sevenGoalCatalog(ctx.world.deps.data));
    if (raw?.version === 1 && (raw.owner !== player.rid || raw.zone !== row.zone_id || raw.created !== row.created_at)) fail();
  }
  return {pending, row};
}
/** Candidate ownership is checked before login binds it or closes an older session. */
export function assertSevenGoalSource(ctx: GameContext, player: Player = ctx.session.player!): void {source(ctx,undefined,player);}
/** No save, no invented login or cumulative progress. Legacy unclaimed progress is re-evaluated from real sources. */
export function sevenGoalState(ctx: GameContext, catalog = sevenGoalCatalog(ctx.world.deps.data)): SevenGoalSave {
  const {pending,row} = source(ctx, catalog), now = ctx.world.now();
  const period = sevenGoalWindow(row.created_at, now);
  let save: SevenGoalSave;
  if (pending?.version === 1) save = structuredClone(pending) as SevenGoalSave;
  else {
    save = {version:1,owner:row.rid,zone:row.zone_id,created:row.created_at,start:period.start,end:period.end,observed:now,tasks:{},gifts:{},chests:[],logins:[],counters:{}};
    if (pending) {
      save.legacy = structuredClone(pending); save.gifts = structuredClone(pending.gifts); save.chests = [...pending.treasure];
      for (const task of catalog.tasks) {
        const old = pending.tasks[String(task.id)]; if (!old) continue;
        save.tasks[task.id] = {progress:old.status === 2 ? task.value : 0,claimed:old.status === 2};
        if (old.status === 2 && task.type === 30 && !save.logins.includes(task.day)) save.logins.push(task.day);
      }
      save.logins.sort((a,b) => a-b);
    }
  }
  save.observed = Math.max(now, save.observed, observations.get(ctx.session.player!)??0);
  assertSevenGoalSave(save, pending);observations.set(ctx.session.player!,save.observed); return save;
}
export function saveSevenGoal(ctx: GameContext, save: SevenGoalSave, catalog = sevenGoalCatalog(ctx.world.deps.data)): void {
  const {pending,row} = source(ctx,catalog);
  save.observed = Math.max(save.observed, ctx.world.now());
  assertSevenGoalSave(save,pending); catalogSource(save,catalog);
  if (save.owner !== row.rid || save.zone !== row.zone_id || save.created !== row.created_at) fail();
  ctx.session.player!.set('sevenGoal', save);
}
