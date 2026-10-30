import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Db } from '../src/db/db.ts';
import { Repo } from '../src/db/repo.ts';
import { Player } from '../src/game/player.ts';
import { World } from '../src/game/world.ts';
import { GameData } from '../src/data/configLoader.ts';
import { GuildModule } from '../src/game/modules/guild.ts';
import { guilds } from '../src/game/services/guildState.ts';
import { WORLD_DEPS } from '../tools/testEnv.ts';
const data = new GameData('data/config'), NOW = Date.parse('2026-10-30T12:00:00+08:00') / 1000;
const personalKey = (rid: number) => `guild:fete:personal:1:${rid}`;
function fixture(file = ':memory:') {
    guilds.clear();
    const db = new Db(file), repo = new Repo(db), deps: any = WORLD_DEPS(data);
    deps.repo = repo;
    const world = new World(deps);
    let now = NOW;
    world.now = () => now;
    const players = Array.from({ length: 16 }, (_, i) => { const a = repo.findOrCreateAccount({ account: 'fete-member-' + i, zoneId: 1 }), p = new Player(repo, repo.createRole({ accountId: a.id, zoneId: 1, name: '祭祀成员' + i, lev: 160, career: 1, sex: 1, realm: 1, gold: 0 })); p.updateRole({ guild_id: 8201, guild_name: '共享祭祀', guild_job: i === 0 ? 2 : 0 }); p.set('wallet', { res: { '-2': 1000000, '-3': 10000, '-49': 0 } }); p.flush(true); return p; });
    const g: any = { id: 8201, name: '共享祭祀', lev: 1, exp: 0, board: '', banner: '', flagId: 1, joinType: 1, joinLev: 1, leaderId: players[0].rid, createTime: 1, members: Object.fromEntries(players.map((p, i) => [p.rid, { rid: p.rid, post: i === 0 ? 2 : 0, value: 0, dailyValue: 0, enterTime: 1, lastLogin: 1 }])), applies: [], skills: {}, logs: [] };
    repo.saveGuild(g);
    guilds.set(g.id, g);
    const packets: any[] = [];
    const sessions = players.map(p => ({ world, player: p, isClosed: false, send(cmd: number, value: any) { packets.push({ rid: p.rid, cmd, data: structuredClone(value) }); } }));
    sessions.forEach(s => world.onlineByRid.set(s.player.rid, s as any));
    const handlers = new Map<number, any>();
    new GuildModule().register({ on: (cmd, h) => handlers.set(cmd, h) });
    const call = (cmd: number, payload: any = {}, i = 0) => { packets.length = 0; handlers.get(cmd)?.({ world, session: sessions[i], cmd, data: payload }); return packets.findLast(p => p.rid === players[i].rid && p.cmd === cmd)?.data; };
    const saved = () => ({ guild: repo.allGuilds(), globals: db.all('SELECT k,v FROM global_kv ORDER BY k'), wallets: players.map(p => repo.loadModule(p.rid, 'wallet', null)), rows: players.map(p => repo.getRole(p.rid)) });
    const donate = (n: number) => { for (let i = 0; i < n; i++)
        assert.equal(call(18036, { type: 3 }, i)?.res, 1, 'member ' + i); };
    return { db, repo, world, players, sessions, g, packets, call, saved, donate, time: (t: number) => { now = t; } };
}
test('fresh personal panel lists only actually claimed chests and never creates shared or personal state', () => { const f = fixture(); try {
    const before = f.saved();
    assert.deepEqual(f.call(18035).raward_list, []);
    assert.deepEqual(f.saved(), before);
}
finally {
    f.db.close();
} });
test('every real member may choose one tier daily while guild experience accumulates from all members', () => { const f = fixture(); try {
    for (let i = 0; i < 3; i++)
        assert.equal(f.call(18036, { type: i + 1 }, i).res, 1);
    assert.equal(f.g.fete.num, 350);
    assert.equal(f.g.exp, 350);
    for (let i = 0; i < 3; i++) {
        assert.equal(f.call(18035, {}, i).fate_type, i + 1);
        assert.equal(f.call(18035, {}, i).fate_num, 350);
        assert.equal(f.call(18036, { type: 1 }, i).res, 0);
    }
    assert.equal(f.call(18035, {}, 3).fate_type, 0);
}
finally {
    f.db.close();
} });
test('fifteen distinct member payments reach all three configured chests without a shared one-person cap', () => { const f = fixture(); try {
    f.donate(15);
    assert.equal(f.g.fete.num, 3000);
    assert.equal(f.g.exp, 3000);
    assert.deepEqual(f.call(18035, {}, 15).raward_list, []);
}
finally {
    f.db.close();
} });
test('18037 awards configured exact resources once per character and threshold, independently of other members', () => { const f = fixture(); try {
    f.donate(15);
    for (const who of [0, 15]) {
        const before = f.players[who].read<any>('wallet')!.res;
        const coin = before['-2'], contribution = before['-49'];
        for (const num of [3000, 1000, 2000])
            assert.equal(f.call(18037, { num }, who)?.res, 1);
        assert.equal(f.players[who].read<any>('wallet')!.res['-2'], coin + 45000);
        assert.equal(f.players[who].read<any>('wallet')!.res['-49'], contribution + 350);
        assert.equal(f.players[who].row.contribution, contribution + 350);
        assert.equal(f.g.members[f.players[who].rid].value, contribution + 350);
        assert.deepEqual(f.call(18035, {}, who).raward_list.map((x: any) => x.num), [1000, 2000, 3000]);
        const state = f.saved();
        for (const num of [1000, 2000, 3000])
            assert.equal(f.call(18037, { num }, who).res, 0);
        assert.deepEqual(f.saved(), state);
    }
    assert.deepEqual(f.call(18035, {}, 1).raward_list, []);
}
finally {
    f.db.close();
} });
test('a member can claim a reached chest before donating, then retains their own daily choice', () => { const f = fixture(); try {
    f.donate(5);
    assert.equal(f.call(18037, { num: 1000 }, 5)?.res, 1);
    assert.equal(f.call(18035, {}, 5).fate_type, 0);
    assert.equal(f.call(18036, { type: 1 }, 5).res, 1);
    assert.equal(f.call(18035, {}, 5).fate_type, 1);
    assert.deepEqual(f.call(18035, {}, 5).raward_list, [{ num: 1000 }]);
}
finally {
    f.db.close();
} });
test('unreached, unknown and invalid threshold requests fail without defaults or reward effects', () => { const f = fixture(); try {
    const before = f.saved();
    for (const num of [0, 1, 1000, 999, 1000.5, -1, NaN])
        assert.equal(f.call(18037, { num })?.res, 0);
    assert.deepEqual(f.saved(), before);
    assert.equal(f.packets.some(p => [17021, 12011].includes(p.cmd)), false);
}
finally {
    f.db.close();
} });
for (const cmd of [18036, 18037])
    for (const target of ['personal', 'guild', 'wallet', 'role'])
        test(`${cmd} partial ${target} SQL write rolls back personal marks, shared progress and every resource then retries`, () => {
            const f = fixture();
            try {
                if (cmd === 18037)
                    f.donate(5);
                const who = cmd === 18037 ? 5 : 0, before = f.saved(), g = structuredClone(f.g), p = f.players[who], wallet = structuredClone(p.read('wallet'));
                const global = f.repo.setGlobal.bind(f.repo), guild = f.repo.saveGuild.bind(f.repo), module = f.repo.saveModule.bind(f.repo), role = f.repo.updateRoleFields.bind(f.repo);
                if (target === 'personal')
                    f.repo.setGlobal = (k, v) => { global(k, v); if (k === personalKey(p.rid))
                        throw Error('after personal SQL'); };
                if (target === 'guild')
                    f.repo.saveGuild = g => { guild(g); throw Error('after guild SQL'); };
                if (target === 'wallet')
                    f.repo.saveModule = (rid, m, v) => { module(rid, m, v); if (m === 'wallet')
                        throw Error('after wallet SQL'); };
                if (target === 'role')
                    f.repo.updateRoleFields = (rid, v) => { role(rid, v); throw Error('after role SQL'); };
                const payload = cmd === 18036 ? { type: 3 } : { num: 1000 };
                assert.equal(f.call(cmd, payload, who).res, 0);
                assert.deepEqual(f.saved(), before);
                assert.deepEqual(f.g, g);
                assert.deepEqual(p.read('wallet'), wallet);
                assert.equal(f.packets.some(x => [18035, 18024, 17021, 12011].includes(x.cmd)), false);
                f.repo.setGlobal = global;
                f.repo.saveGuild = guild;
                f.repo.saveModule = module;
                f.repo.updateRoleFields = role;
                assert.equal(f.call(cmd, payload, who).res, 1);
                const after = f.saved();
                assert.equal(f.call(cmd, payload, who).res, 0);
                assert.deepEqual(f.saved(), after);
            }
            finally {
                f.db.close();
            }
        });
test('success acknowledgements and personalized peer refresh see SQL committed; pending peer state stays pending', () => {
    const f = fixture();
    try {
        f.donate(5);
        f.players[6].set('unrelated', { pending: true });
        const send = f.sessions[5].send;
        let observed = false;
        f.sessions[5].send = (cmd, value) => { if (cmd === 18037 && value.res === 1) {
            observed = true;
            assert.deepEqual(JSON.parse(f.repo.getGlobal(personalKey(f.players[5].rid))!).claimed, [1000]);
            assert.equal(f.repo.loadModule<any>(f.players[5].rid, 'wallet', {}).res['-49'], 50);
        } send(cmd, value); };
        assert.equal(f.call(18037, { num: 1000 }, 5).res, 1);
        assert.equal(observed, true);
        assert.equal(f.repo.loadModule(f.players[6].rid, 'unrelated', null), null);
        assert.equal(f.players[6].dirtyCount, 1);
        const own = f.packets.find(p => p.cmd === 18035 && p.rid === f.players[5].rid), other = f.packets.find(p => p.cmd === 18035 && p.rid === f.players[6].rid);
        assert.deepEqual(own.data.raward_list, [{ num: 1000 }]);
        assert.deepEqual(other.data.raward_list, []);
        assert.equal(other.data.fate_type, 0);
    }
    finally {
        f.db.close();
    }
});
test('real leave and free-join retain daily personal choices and claims, while new guild progress remains separate', () => {
    const f = fixture();
    try {
        f.donate(5);
        assert.equal(f.call(18037, { num: 1000 }, 1).res, 1);
        const leader = f.players[15];
        delete f.g.members[String(leader.rid)];
        f.repo.saveGuild(f.g);
        leader.updateRole({ guild_id: 8202, guild_name: '另一军团', guild_job: 2 });
        leader.flush(true);
        const second: any = { ...structuredClone(f.g), id: 8202, name: '另一军团', leaderId: leader.rid, joinType: 0, members: { [leader.rid]: { rid: leader.rid, post: 2, value: 0, dailyValue: 0, enterTime: 1, lastLogin: 1 } }, fete: { version: 2, day: 20261030, num: 3000 }, active: undefined };
        f.repo.saveGuild(second);
        guilds.set(8202, second);
        assert.equal(f.call(18005, {}, 1).res, 1);
        assert.equal(f.call(18004, { id: 8202 }, 1).res, 1);
        const panel = f.call(18035, {}, 1);
        assert.equal(panel.fate_type, 3);
        assert.equal(panel.fate_num, 3000);
        assert.deepEqual(panel.raward_list, [{ num: 1000 }]);
        const before = f.saved();
        assert.equal(f.call(18036, { type: 1 }, 1).res, 0);
        assert.equal(f.call(18037, { num: 1000 }, 1).res, 0);
        assert.deepEqual(f.saved(), before);
        assert.equal(f.call(18037, { num: 2000 }, 1).res, 1);
        assert.equal(second.fete.num, 3000);
        assert.equal(f.g.fete.num, 1000);
    }
    finally {
        f.db.close();
    }
});
test('UTC+8 midnight projects new eligibility without writes; successful payment rolls it over and clock rollback cannot restore it', () => {
    const f = fixture();
    try {
        const midnight = Date.parse('2026-10-31T00:00:00+08:00') / 1000;
        f.time(midnight - 1);
        f.donate(5);
        assert.equal(f.call(18037, { num: 1000 }, 5).res, 1);
        const before = f.saved();
        f.time(midnight);
        assert.deepEqual(f.call(18035, {}, 5), { fate_type: 0, fate_num: 0, raward_list: [] });
        assert.equal(f.call(18037, { num: 1000 }, 5).res, 0);
        assert.deepEqual(f.saved(), before);
        assert.equal(f.call(18036, { type: 1 }, 5).res, 1);
        assert.deepEqual(JSON.parse(f.repo.getGlobal(personalKey(f.players[5].rid))!), { version: 1, day: 20261031, type: 1, claimed: [] });
        assert.equal(f.g.fete.day, 20261031);
        assert.equal(f.g.fete.num, 50);
        const after = f.saved();
        f.time(midnight - 1);
        assert.equal(f.call(18035, {}, 5).fate_type, 255);
        assert.equal(f.call(18036, { type: 2 }, 5).res, 0);
        assert.equal(f.call(18037, { num: 1000 }, 5).res, 0);
        assert.deepEqual(f.saved(), after);
    }
    finally {
        f.db.close();
    }
});
test('unknown legacy authors keep that day blocked and unchanged, then fresh personal records start next natural day', () => {
    const f = fixture();
    try {
        f.g.fete = { day: 20261030, type: 0, num: 200, claimed: [] };
        f.repo.saveGuild(f.g);
        assert.equal(f.call(18035).fate_type,255);assert.equal(f.call(18036,{type:1}).res,0);
        f.g.fete = { day: 20261030, type: 3, num: 200, claimed: [] };
        f.repo.saveGuild(f.g);
        const before = f.saved();
        for (const who of [0, 1]) {
            assert.equal(f.call(18035, {}, who).fate_type, 3);
            assert.equal(f.call(18036, { type: 1 }, who).res, 0);
            assert.equal(f.call(18037, { num: 1000 }, who).res, 0);
        }
        assert.deepEqual(f.saved(), before);
        f.time(Date.parse('2026-10-31T00:00:00+08:00') / 1000);
        assert.equal(f.call(18035, {}, 1).fate_type, 0);
        assert.deepEqual(f.saved(), before);
        assert.equal(f.call(18036, { type: 2 }, 1).res, 1);
        assert.deepEqual(f.g.fete, { version: 2, day: 20261031, num: 100 });
    }
    finally {
        f.db.close();
    }
});
test('malformed, future and duplicate personal or shared records are preserved and never advertise free choices', () => {
    const badPersonal = ['null', '{broken', '[]', JSON.stringify({ version: 1, day: 20261031, type: 0, claimed: [] }), JSON.stringify({ version: 1, day: 20260230, type: 0, claimed: [] }), JSON.stringify({ version: 1, day: 20261030, type: 0, claimed: [1000, 1000] }), JSON.stringify({ version: 2, day: 20261030, type: 0, claimed: [] })];
    for (const raw of badPersonal) {
        const f = fixture();
        try {
            f.repo.setGlobal(personalKey(f.players[0].rid), raw);
            const before = f.saved();
            assert.equal(f.call(18035).fate_type, 255);
            assert.equal(f.call(18036, { type: 1 }).res, 0);
            assert.equal(f.call(18037, { num: 1000 }).res, 0);
            assert.deepEqual(f.saved(), before);
        }
        finally {
            f.db.close();
        }
    }
    for (const value of [null, { version: 2, day: 20261031, num: 0 }, { version: 2, day: 20260230, num: 0 }, { version: 2, day: 20261030, num: 65536 }, { version: 2, day: 20261030, num: 0, type: 0 }]) {
        const f = fixture();
        try {
            f.g.fete = value;
            f.repo.saveGuild(f.g);
            const before = f.saved();
            assert.equal(f.call(18035).fate_type, 255);
            assert.equal(f.call(18036, { type: 1 }).res, 0);
            assert.equal(f.call(18037, { num: 1000 }).res, 0);
            assert.deepEqual(f.saved(), before);
        }
        finally {
            f.db.close();
        }
    }
});
test('membership conflicts and independently changed shared SQL cannot be overwritten by payment or a chest', () => {
    for (const kind of ['member', 'SQL', 'zone', 'shared', 'exp'])
        for (const cmd of [18036, 18037]) {
            const f = fixture();
            try {
                f.donate(5);
                if (kind === 'member')
                    delete f.g.members[String(f.players[5].rid)];
                if (kind === 'SQL')
                    f.repo.updateRoleFields(f.players[5].rid, { guild_id: 9999 });
                if (kind === 'zone')
                    f.repo.updateRoleFields(f.players[5].rid, { zone_id: 2 } as any);
                if (kind === 'exp') f.db.run('UPDATE guild SET exp=exp+1 WHERE guild_id=?',8201);
                if (kind === 'shared')
                    f.db.run('UPDATE guild SET fete=? WHERE guild_id=?', JSON.stringify({ version: 2, day: 20261030, num: 1200 }), 8201);
                const before = f.saved();
                assert.equal(f.call(cmd, cmd === 18036 ? { type: 1 } : { num: 1000 }, 5).res, 0);
                assert.deepEqual(f.saved(), before);
            }
            finally {
                f.db.close();
            }
        }
});
test('bad chest configurations, balances and reward overflow roll back without a claim marker', () => {
    for (const kind of ['negative', 'unknown', 'partial', 'coinOverflow', 'contributionOverflow', 'fraction', 'nullWallet', 'missingWallet']) {
        const f = fixture();
        try {
            f.donate(5);
            const p = f.players[5];
            if (['negative', 'unknown', 'partial'].includes(kind)) {
                const bad: any = structuredClone(data.record('guild_fete_data', '2', 1));
                if (kind === 'negative')
                    bad.award[0].num = -1;
                if (kind === 'unknown')
                    bad.award[0].label = 'guild_exp';
                if (kind === 'partial')
                    bad.award[2] = { nonsense: true };
                f.world.deps.data = { records: () => [bad] } as any;
            }
            else if (kind === 'nullWallet')
                p.set('wallet', null);
            else if (kind === 'missingWallet') {
                f.db.run('UPDATE role_module SET data=? WHERE rid=? AND module=?', '{broken', p.rid, 'wallet');
                f.players[5] = new Player(f.repo, f.repo.getRole(p.rid)!);
                f.sessions[5].player = f.players[5];
            }
            else {
                const w = p.read<any>('wallet')!;
                w.res[kind === 'contributionOverflow' ? '-49' : '-2'] = kind === 'fraction' ? 0.5 : Number.MAX_SAFE_INTEGER;
                p.set('wallet', w);
            }
            const before = f.saved();
            assert.equal(f.call(18037, { num: 1000 }, 5).res, 0, kind);
            assert.deepEqual(f.saved(), before, kind);
            assert.equal(f.repo.getGlobal(personalKey(p.rid)), undefined, kind);
        }
        finally {
            f.db.close();
        }
    }
});
test('actual child-process cold load restores personal chest marks and refuses a paid or claimed replay', async () => {
    const { mkdtempSync, rmSync } = await import('node:fs'), { tmpdir } = await import('node:os'), { join } = await import('node:path'), { spawnSync } = await import('node:child_process');
    const dir = mkdtempSync(join(tmpdir(), 'bwxx-fete-members-')), file = join(dir, 'game.db'), f = fixture(file);
    try {
        f.donate(15);
        assert.equal(f.call(18037, { num: 1000 }).res, 1);
        const rid = f.players[0].rid;
        f.db.close();
        const result = spawnSync(process.execPath, ['--input-type=module', '-e', `
 import assert from 'node:assert/strict';import {Db} from './src/db/db.ts';import {Repo} from './src/db/repo.ts';import {Player} from './src/game/player.ts';import {World} from './src/game/world.ts';import {GameData} from './src/data/configLoader.ts';import {GuildModule,loadGuilds} from './src/game/modules/guild.ts';import {WORLD_DEPS} from './tools/testEnv.ts';
 const db=new Db(process.argv[1]),repo=new Repo(db),deps=WORLD_DEPS(new GameData('data/config'));deps.repo=repo;const world=new World(deps);world.now=()=>${NOW};const player=new Player(repo,repo.getRole(Number(process.argv[2]))),packets=[],ctx={world,session:{player,world,send(cmd,data){packets.push({cmd,data})}},data:{}};loadGuilds(ctx);const h=new Map();new GuildModule().register({on:(c,fn)=>h.set(c,fn)});
 h.get(18035)(ctx);assert.deepEqual(packets.find(p=>p.cmd===18035).data,{fate_type:3,fate_num:3000,raward_list:[{num:1000}]});ctx.data={type:1};h.get(18036)(ctx);assert.equal(packets.findLast(p=>p.cmd===18036).data.res,0);ctx.data={num:1000};h.get(18037)(ctx);assert.equal(packets.findLast(p=>p.cmd===18037).data.res,0);ctx.data={num:2000};h.get(18037)(ctx);assert.equal(packets.findLast(p=>p.cmd===18037).data.res,1);assert.deepEqual(JSON.parse(repo.getGlobal('guild:fete:personal:1:'+player.rid)).claimed,[1000,2000]);db.close();
 `, file, String(rid)], { encoding: 'utf8' });
        assert.equal(result.status, 0, result.stderr);
    }
    finally {
        f.db.close();
        rmSync(dir, { recursive: true, force: true });
    }
});
test('every original fete response includes the complete encoded native schema', async () => { const { loadProtocol } = await import('../src/net/protocol.ts'), { encodeFrame } = await import('../src/net/codec.ts'); const proto = loadProtocol({ protocolDir: 'data/protocol' } as never), f = fixture(); try {
    f.donate(5);
    for (const [cmd, payload] of [[18035, {}], [18036, { type: 1 }], [18037, { num: 1000 }], [18037, { num: 1000 }]] as const) {
        f.call(cmd, payload, 5);
        for (const p of f.packets.filter(p => [18035, 18036, 18037].includes(p.cmd))) {
            const missing: string[] = [];
            encodeFrame(p.cmd, proto.recvSchema(p.cmd)!, p.data, { onMissing: path => missing.push(path) });
            assert.deepEqual(missing, []);
        }
    }
}
finally {
    f.db.close();
} });
