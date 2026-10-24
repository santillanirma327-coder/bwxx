// Read-only snapshot replay of a saved role; never logs in or changes the live database.
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import { loadConfig } from '../src/core/config.ts';
import { GameData } from '../src/data/configLoader.ts';
import { Player } from '../src/game/player.ts';
import { makeBattleRecord } from '../src/game/services/battle.ts';
import { unitHeroes } from '../src/game/services/units.ts';

const cfg = loadConfig();
const db = new DatabaseSync(cfg.dbFile, { readOnly: true });
const rid = Number(process.argv[2]);
const stage = Number(process.argv[3]);
const row: any = db.prepare('SELECT * FROM role WHERE rid=?').get(rid);
if (!row || !stage) throw new Error('Supply existing role ID and dungeon ID');
const modules = new Map(db.prepare('SELECT module,data FROM role_module WHERE rid=?').all(rid).map((r: any) => [r.module, JSON.parse(r.data)]));
db.close();
const player = new Player({ loadModule: (_: number, mod: string, fallback: unknown) => structuredClone(modules.get(mod) ?? fallback), updateRole() {} } as any, row);
const data = new GameData(cfg.configDir);
let record: any;
const world: any = { deps: { data, config: cfg, repo: {} }, log: { info() {}, warn() {}, error() {}, debug() {} }, invalidateRank() {}, getOnline() {}, now: () => Math.floor(Date.now()/1000) };
const ctx: any = { data: { dungeon_id: stage }, world, session: { player, world, send(cmd: number, payload: any) { if (cmd === 14002) record = payload; } }, reply() {} };
const stageRow: any = data.record('dungeon_data', 'baseConfig', stage);
record = makeBattleRecord(ctx, player, { type: 3, stageId: stage, sceneId: 101, formationSign: 3,
  foes: unitHeroes(data, Number(stageRow.unit_id)).map((u:any)=>({base_id:Number(u.hero_base_id),lev:Number(u.lev),star:Number(u.star),pos:Number(u.pos)})) });
if (!record) throw new Error('No battle record generated');
const names = new Map<string, string>();
const hp = new Map<string, number>();
for(const r of record.role_list) for(const h of r.hero_list) { names.set(`${r.group}:${h.id}`, `${r.group===1?'我':'敌'}${h.pos}:${h.name}`); hp.set(`${r.group}:${h.id}`,h.hp); }
const lines: string[] = [`rounds=${record.round_list.length}`];
for(const round of record.round_list) {
  for(const action of [...round.skill_action_list,...round.buff_action_list].sort((a,b)=>a.order-b.order)) {
    const p=action.skill_play_list?.[0];
    if(p) lines.push(`R${round.round} order${action.order} ${names.get(`${p.self_group}:${p.self_id}`)} hp=${hp.get(`${p.self_group}:${p.self_id}`)} skill=${p.skill_id} -> ${action.skill_play_list.map((x:any)=>names.get(`${x.target_group}:${x.target_id}`)??x.target_id).join(',')}`);
    for(const x of [...(action.skill_play_list??[]),...(action.buff_play_list??[])]) for(const e of x.target_change_effs??[]) if([2,3,5,27].includes(e.key)) {const k=`${x.target_group}:${x.target_id}`;hp.set(k,Math.max(0,(hp.get(k)??0)+e.val));}
  }
}
fs.writeFileSync(`data/diagnostic-battle-${stage}.json`,JSON.stringify(record));
fs.writeFileSync(`data/diagnostic-battle-${stage}.log`,lines.join('\n'));
console.log(lines.join('\n'));
