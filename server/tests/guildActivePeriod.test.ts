import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Db } from '../src/db/db.ts';
import { Repo } from '../src/db/repo.ts';
import { Player } from '../src/game/player.ts';
import { World } from '../src/game/world.ts';
import { GameData } from '../src/data/configLoader.ts';
import { GuildModule } from '../src/game/modules/guild.ts';
import { guilds, activeOf, addActive, guildActiveLevelAttr } from '../src/game/services/guildState.ts';
import { WORLD_DEPS } from '../tools/testEnv.ts';
const data = new GameData('data/config'), SUNDAY = Date.parse('2026-11-01T23:59:59+08:00') / 1000, MONDAY = SUNDAY + 1;
function fixture(file = ':memory:') {
    guilds.clear();
    const db = new Db(file), repo = new Repo(db), deps: any = WORLD_DEPS(data);
    deps.repo = repo;
    const world = new World(deps);
    let now = SUNDAY;
    world.now = () => now;
    const players = Array.from({ length: 2 }, (_, i) => { const a = repo.findOrCreateAccount({ account: 'active-period-' + i, zoneId: 1 }), p = new Player(repo, repo.createRole({ accountId: a.id, zoneId: 1, name: '周期成员' + i, lev: 160, career: 1, sex: 1, realm: 1, gold: 0 }), () => world.now()); p.updateRole({ guild_id: 8401, guild_name: '活跃周期', guild_job: i === 0 ? 2 : 0 }); p.set('wallet', { res: { '-2': 1000000, '-3': 10000, '-49': 1000 } }); p.flush(true); return p; });
    const g: any = { id: 8401, name: '活跃周期', lev: 1, exp: 0, board: '', banner: '', flagId: 1, joinType: 1, joinLev: 1, leaderId: players[0].rid, createTime: 1, members: Object.fromEntries(players.map((p, i) => [p.rid, { rid: p.rid, post: i === 0 ? 2 : 0, value: 0, dailyValue: 0, enterTime: 1, lastLogin: 1 }])), applies: [], skills: {}, logs: [], active: { day: 20261101, today: 10, week: 10, weekDay: 20261026, tasks: { '2': 1 } } };
    repo.saveGuild(g);
    guilds.set(g.id, g);
    const packets: any[] = [];
    const sessions = players.map(p => ({ world, player: p, isClosed: false, send(cmd: number, value: any) { packets.push({ rid: p.rid, cmd, data: structuredClone(value) }); } }));
    sessions.forEach(s => world.onlineByRid.set(s.player.rid, s as any));
    const handlers = new Map<number, any>();
    new GuildModule().register({ on: (cmd, h) => handlers.set(cmd, h) });
    const call = (cmd = 18025, who = 0, payload: any = {}) => { packets.length = 0; handlers.get(cmd)({ world, session: sessions[who], cmd, data: payload }); return packets.findLast(p => p.cmd === cmd && p.rid === players[who].rid)?.data; };
    const bump = (task = 2, who = 0) => players[who].commitMutation(() => { const result = addActive({ world, session: sessions[who] } as any, g, task); repo.saveGuild(g); return result; });
    const saved = () => ({ guilds: repo.allGuilds(), wallets: players.map(p => repo.loadModule(p.rid, 'wallet', null)) });
    return { db, repo, world, g, players, packets, call, bump, saved, time: (value: number) => { now = value; } };
}
test('activeOf uses the supplied UTC+8 game clock across a natural day and Monday, preserving only same-week progress', () => { const g: any = { active: { day: 20261101, today: 10, week: 30, weekDay: 20261026, tasks: { '2': 1 } } }; assert.equal((activeOf as any)(structuredClone(g), SUNDAY).day, 20261101); assert.deepEqual((activeOf as any)(structuredClone(g), MONDAY), { day: 20261102, today: 0, week: 0, weekDay: 20261102, tasks: {} }); });
test('the native panel projects Monday zero progress without modifying the stored Sunday state', () => { const f = fixture(); try {
    const before = f.saved(), g = structuredClone(f.g);
    f.time(MONDAY);
    const info = f.call();
    assert.equal(info.week_exp, 0);
    assert.equal(info.daily_exp, 0);
    assert.deepEqual(info.events, []);
    assert.deepEqual(f.saved(), before);
    assert.deepEqual(f.g, g);
}
finally {
    f.db.close();
} });
test('an old weekly claim cannot block next Monday when an actual activity is recorded before the next claim', () => { const f = fixture(); try {
    f.g.activeClaimed = { [f.players[0].rid]: 2 };
    f.repo.saveGuild(f.g);
    assert.equal(f.call(18026).res, 0);
    f.time(MONDAY);
    assert.equal(f.bump().ok, true);
    assert.equal(f.g.active.week, 10);
    assert.equal(f.call(18026).res, 1);
    assert.equal(f.players[0].read<any>('wallet')!.res['-2'], 1010000);
    assert.equal(f.call(18026).res, 0);
}
finally {
    f.db.close();
} });
test('versioned current-week marks reject replays instead of being mistaken for an empty legacy map', () => { const f = fixture(); try {
    f.g.activeClaimed = { version: 2, weekDay: 20261026, roles: { [f.players[0].rid]: 2 } };
    f.repo.saveGuild(f.g);
    const before = f.saved();
    assert.equal(f.call().exp, 0);
    assert.equal(f.call(18026).res, 0);
    assert.deepEqual(f.saved(), before);
}
finally {
    f.db.close();
} });
test('attribute projections use the role game clock and cannot retain last week’s guild bonus after Monday', () => { const f = fixture(); try {
    assert.deepEqual(guildActiveLevelAttr(f.players[0], data), { '11': 100, '13': 10 });
    const before = f.saved();
    f.time(MONDAY);
    assert.deepEqual(guildActiveLevelAttr(f.players[0], data), {});
    assert.deepEqual(f.saved(), before);
}
finally {
    f.db.close();
} });
test('daily task caps reset at UTC+8 midnight while same-week experience is retained', () => { const f = fixture(); try {
    f.time(Date.parse('2026-10-30T23:59:59+08:00') / 1000);
    f.g.active = { day: 20261030, today: 20, week: 50, weekDay: 20261026, tasks: { '7': 1 } };
    f.repo.saveGuild(f.g);
    assert.equal(f.bump(7).ok, false);
    f.time(Date.parse('2026-10-31T00:00:00+08:00') / 1000);
    assert.equal(f.bump(7).ok, true);
    assert.equal(f.g.active.today, 20);
    assert.equal(f.g.active.week, 70);
    assert.equal(f.g.active.tasks['7'], 1);
}
finally {
    f.db.close();
} });
for (const target of ['guild', 'wallet'])
    test(`new-week ${target} partial SQL failure cannot consume the reset claim, then retries once`, () => { const f = fixture(); try {
        f.g.activeClaimed = { [f.players[0].rid]: 2 };
        f.repo.saveGuild(f.g);
        f.time(MONDAY);
        f.bump();
        const before = f.saved(), g = structuredClone(f.g), wallet = structuredClone(f.players[0].read('wallet')), saveGuild = f.repo.saveGuild.bind(f.repo), saveModule = f.repo.saveModule.bind(f.repo);
        if (target === 'guild')
            f.repo.saveGuild = value => { saveGuild(value); throw Error('after guild SQL'); };
        else
            f.repo.saveModule = (rid, module, value) => { saveModule(rid, module, value); if (module === 'wallet')
                throw Error('after wallet SQL'); };
        assert.equal(f.call(18026).res, 0);
        assert.deepEqual(f.saved(), before);
        assert.deepEqual(f.g, g);
        assert.deepEqual(f.players[0].read('wallet'), wallet);
        assert.equal(f.packets.some(p => [17021, 12011, 18025].includes(p.cmd)), false);
        f.repo.saveGuild = saveGuild;
        f.repo.saveModule = saveModule;
        assert.equal(f.call(18026).res, 1);
        assert.equal(f.call(18026).res, 0);
    }
    finally {
        f.db.close();
    } });
test('legacy observed-week claims stay independent and queries do not eagerly convert or clear their stored map', () => { const f = fixture(); try {
    f.g.activeClaimed = { [f.players[0].rid]: 2, [f.players[1].rid]: 1 };
    f.repo.saveGuild(f.g);
    const before = f.saved(), g = structuredClone(f.g);
    assert.equal(f.call(18025, 0).exp, 0);
    assert.equal(f.call(18025, 1).exp, 10);
    assert.deepEqual(f.saved(), before);
    assert.deepEqual(f.g, g);
    assert.equal(f.call(18026, 1).res, 1);
    assert.deepEqual(f.g.activeClaimed, { version: 2, weekDay: 20261026, roles: { [f.players[0].rid]: 2, [f.players[1].rid]: 2 } });
}
finally {
    f.db.close();
} });
test('first actual sacrifice in a new week atomically stamps the old claim period before shared evidence rolls over', () => { const f = fixture(); try {
    f.g.activeClaimed = { [f.players[0].rid]: 2 };
    f.repo.saveGuild(f.g);
    f.time(MONDAY);
    assert.equal(f.call(18036, 0, { type: 2 }).res, 1);
    assert.equal(f.g.active.week, 10);
    assert.equal(f.g.active.weekDay, 20261102);
    assert.deepEqual(f.g.activeClaimed, { version: 2, weekDay: 20261102, roles: {} });
    assert.equal(f.call(18026).res, 1);
    assert.equal(f.players[0].read<any>('wallet')!.res['-49'], 1350);
}
finally {
    f.db.close();
} });
test('a failed new-week sacrifice rolls back period migration along with payment and personal records', () => { const f = fixture(); try {
    f.g.activeClaimed = { [f.players[0].rid]: 2 };
    f.repo.saveGuild(f.g);
    f.time(MONDAY);
    const before = f.saved(), g = structuredClone(f.g), save = f.repo.saveGuild.bind(f.repo);
    f.repo.saveGuild = value => { save(value); throw Error('after migrated guild SQL'); };
    assert.equal(f.call(18036, 0, { type: 2 }).res, 0);
    assert.deepEqual(f.saved(), before);
    assert.deepEqual(f.g, g);
    assert.equal(f.repo.getGlobal('guild:fete:personal:1:' + f.players[0].rid), undefined);
    f.repo.saveGuild = save;
    assert.equal(f.call(18036, 0, { type: 2 }).res, 1);
    assert.equal(f.call(18026).res, 1);
}
finally {
    f.db.close();
} });
test('future or malformed versioned claims remain blocked even after activity and never become an empty allowance', () => { for (const bad of [null, [], { version: 2, weekDay: 20261102, roles: {} }, { version: 2, weekDay: 20261027, roles: {} }, { version: 2, weekDay: 20261026, roles: { '1000': -1 } }, { version: 2, weekDay: 20261026, roles: null }, { version: 3, weekDay: 20261026, roles: {} }, { version: 2, weekDay: 20261026, roles: {}, extra: 1 }]) {
    const f = fixture();
    try {
        f.g.activeClaimed = bad;
        f.repo.saveGuild(f.g);
        const before = f.saved();
        assert.equal(f.call().exp, 0);
        assert.equal(f.call(18026).res, 0);
        assert.deepEqual(f.saved(), before);
        f.bump();
        assert.deepEqual(f.g.activeClaimed, bad);
        assert.equal(f.call().exp, 0);
        assert.equal(f.call(18026).res, 0);
    }
    finally {
        f.db.close();
    }
} });
test('clock rollback and malformed shared dates/counters cannot restore spent claims or normalize damaged saves', () => { for (const bad of [null, { day: 20261102, today: 10, week: 10, weekDay: 20261102, tasks: {} }, { day: 20261101, today: -1, week: 10, weekDay: 20261026, tasks: {} }, { day: 20261101, today: 10, week: 65536, weekDay: 20261026, tasks: {} }, { day: 20261101, today: 10, week: 10, weekDay: 20261026, tasks: { '2': 256 } }, { day: 20261101, today: 10, week: 10, weekDay: 20261019, tasks: {} }]) {
    const f = fixture();
    try {
        f.g.active = bad;
        f.repo.saveGuild(f.g);
        const before = f.saved(), g = structuredClone(f.g);
        assert.equal(f.call().exp, 0);
        assert.equal(f.call(18026).res, 0);
        assert.equal(f.call(18036, 0, { type: 2 }).res, 0);
        assert.deepEqual(f.saved(), before);
        assert.deepEqual(f.g, g);
    }
    finally {
        f.db.close();
    }
} });
test('leaked guild IDs, stale SQL membership and independently changed weekly marks cannot receive rewards', () => { for (const kind of ['cacheMember', 'SQLMember', 'SQLProgress', 'SQLMarks']) {
    const f = fixture();
    try {
        if (kind === 'cacheMember')
            delete f.g.members[String(f.players[1].rid)];
        if (kind === 'SQLMember')
            f.repo.updateRoleFields(f.players[1].rid, { guild_id: 0 });
        if (kind === 'SQLProgress')
            f.db.run('UPDATE guild SET active=? WHERE guild_id=?', JSON.stringify({ ...f.g.active, week: 20 }), 8401);
        if (kind === 'SQLMarks')
            f.db.run('UPDATE guild SET active_claimed=? WHERE guild_id=?', JSON.stringify({ [f.players[1].rid]: 2 }), 8401);
        const before = f.saved();
        assert.equal(f.call(18026, 1).res, 0);
        assert.deepEqual(f.saved(), before);
    }
    finally {
        f.db.close();
    }
} });
test('an activity preserves explicitly damaged claim data while a valid next-week record still resets all members together', () => { const f = fixture(); try {
    f.g.activeClaimed = { version: 2, weekDay: 20261026, roles: { [f.players[0].rid]: 2, [f.players[1].rid]: 50 } };
    f.repo.saveGuild(f.g);
    f.time(MONDAY);
    f.bump();
    assert.deepEqual(f.g.activeClaimed, { version: 2, weekDay: 20261102, roles: {} });
    assert.equal(f.call(18026, 0).res, 1);
    assert.equal(f.call(18026, 1).res, 1);
    assert.equal(f.call(18026, 1).res, 0);
}
finally {
    f.db.close();
} });
test('the weekly projection is independent of host timezone, including Sunday UTC while Shanghai is already Monday', async () => { const { spawnSync } = await import('node:child_process'); for (const TZ of ['UTC', 'America/Los_Angeles', 'Asia/Shanghai']) {
    const result = spawnSync(process.execPath, ['--input-type=module', '-e', `import assert from 'node:assert/strict';import {guildActivityPeriod} from './src/game/services/guildActivityState.ts';assert.deepEqual(guildActivityPeriod(${MONDAY}),{day:20261102,weekDay:20261102});assert.deepEqual(guildActivityPeriod(${SUNDAY}),{day:20261101,weekDay:20261026});`], { encoding: 'utf8', env: { ...process.env, TZ } });
    assert.equal(result.status, 0, TZ + result.stderr);
} });

test('hero rows, role capacity and real battle units lose the same guild bonus at the role-clock Monday',async()=>{
 const {createHero}=await import('../src/game/modules/hero.ts'),{projectHero}=await import('../src/game/services/heroProjection.ts'),{ourUnits}=await import('../src/game/services/battleUnits.ts'),{computeFightCapacity}=await import('../src/game/modules/role.ts'),{previewPlayer}=await import('../src/game/services/previewPlayer.ts');const f=fixture();try{const p=f.players[0],hero=createHero(105010,1,100,5);p.set('hero',{heroes:[hero],next_id:2,max_num:100,buy_count:0});p.set('formation',{pos:{1:hero.id}});p.flush(true);const snapshot=()=>{const view=previewPlayer(p),row:any=projectHero(hero,data,view),unit=ourUnits({world:f.world} as any,view)[0];return{row,unit,fc:computeFightCapacity(view,data)};};const before=f.saved(),sunday=snapshot();f.time(MONDAY);const monday=snapshot();assert.ok(sunday.row.fc>monday.row.fc);assert.ok(sunday.fc>monday.fc);assert.ok(sunday.unit.hp_max>monday.unit.hp_max);assert.ok(sunday.unit.atk>monday.unit.atk);assert.equal(sunday.row.fc,sunday.fc);assert.equal(monday.row.fc,monday.fc);assert.deepEqual(f.saved(),before);assert.equal(p.dirtyCount,0);}finally{f.db.close();}
});
test('broken shared activity JSON cold-loads blocked and cannot turn into a new-week reward or sacrifice allowance',async()=>{
 const {mkdtempSync,rmSync}=await import('node:fs'),{tmpdir}=await import('node:os'),{join}=await import('node:path'),{spawnSync}=await import('node:child_process');const dir=mkdtempSync(join(tmpdir(),'bwxx-active-period-bad-')),file=join(dir,'game.db'),f=fixture(file);try{f.db.run('UPDATE guild SET active=? WHERE guild_id=?','{broken',8401);f.db.close();const result=spawnSync(process.execPath,['--input-type=module','-e',`import assert from 'node:assert/strict';import {Db} from './src/db/db.ts';import {Repo} from './src/db/repo.ts';import {Player} from './src/game/player.ts';import {World} from './src/game/world.ts';import {GameData} from './src/data/configLoader.ts';import {GuildModule,loadGuilds,findGuild} from './src/game/modules/guild.ts';import {WORLD_DEPS} from './tools/testEnv.ts';const db=new Db(process.argv[1]),repo=new Repo(db),deps=WORLD_DEPS(new GameData('data/config'));deps.repo=repo;const world=new World(deps);world.now=()=>${MONDAY};const p=new Player(repo,repo.getRole(Number(process.argv[2])),()=>world.now()),packets=[],ctx={world,session:{player:p,send(cmd,data){packets.push({cmd,data})}},data:{type:2}};loadGuilds(ctx);assert.equal(findGuild(8401).active,null);const h=new Map();new GuildModule().register({on:(cmd,fn)=>h.set(cmd,fn)});h.get(18025)(ctx);assert.equal(packets.find(p=>p.cmd===18025).data.exp,0);h.get(18026)(ctx);assert.equal(packets.find(p=>p.cmd===18026).data.res,0);h.get(18036)(ctx);assert.equal(packets.find(p=>p.cmd===18036).data.res,0);assert.equal(repo.allGuilds()[0].active,'{broken');assert.equal(repo.getGlobal('guild:fete:personal:1:'+p.rid),undefined);db.close();`,file,String(f.players[0].rid)],{encoding:'utf8'});assert.equal(result.status,0,result.stderr);}finally{f.db.close();rmSync(dir,{recursive:true,force:true});}
});
