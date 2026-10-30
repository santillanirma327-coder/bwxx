import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Db } from '../src/db/db.ts';
import { Repo } from '../src/db/repo.ts';
import { Player } from '../src/game/player.ts';
import { World } from '../src/game/world.ts';
import { GameData } from '../src/data/configLoader.ts';
import { RuneModule } from '../src/game/modules/rune.ts';
import { WORLD_DEPS } from '../tools/testEnv.ts';
const data = new GameData('data/config');
function fixture() { const db = new Db(':memory:'), repo = new Repo(db), deps: any = WORLD_DEPS(data); deps.repo = repo; const world = new World(deps), a = repo.findOrCreateAccount({ account: 'rune-query', zoneId: 1 }), p = new Player(repo, repo.createRole({ accountId: a.id, zoneId: 1, name: 'Rune query', lev: 220, career: 1, sex: 1, realm: 1, gold: 0 })); const packets: any[] = []; const session: any = { world, player: p, send(cmd: number, value: any) { packets.push({ cmd, data: structuredClone(value) }); } }; const handlers = new Map<number, any>(); new RuneModule().register({ on: (c, h) => handlers.set(c, h) }); const call = (cmd: number, payload: any = {}) => { packets.length = 0; handlers.get(cmd)({ world, session, cmd, data: payload }); return packets.findLast(v => v.cmd === cmd)?.data; }; const saved = () => db.all('SELECT module,data FROM role_module WHERE rid=? ORDER BY module', p.rid); return { db, repo, p, world, session, packets, call, saved }; }
for (const cmd of [20901, 20902, 20911, 20912])
    test(`query${cmd} cannot create player modules, dirty flags or deferred SQL defaults`, () => {
        const f = fixture();
        try {
            const before = f.saved(), dirty = f.p.dirtyCount;
            assert.doesNotThrow(() => f.call(cmd, { hero_id: 1, page: 0, pos: 1 }));
            assert.ok(f.packets.some(v => v.cmd === cmd));
            assert.equal(f.p.dirtyCount, dirty);
            assert.equal(f.p.flush(true), true);
            assert.deepEqual(f.saved(), before);
        }
        finally {
            f.db.close();
        }
    });
for (const [cmd, payload] of [[20903, { hero_id: 999, rune_id: 9003001 }], [20904, { src_hero_id: 999, tar_hero_id: 998 }], [20905, { hero_id: 999, item_id: 1, pos: 1 }], [20910, { base_id: 1 }], [17060, { rune_id: 9003001 }], [17061, { hero_id: 0, soul_id: 8110102, type: 0, pos: 0 }]] as const)
    test(`rejected${cmd} retains its exact business failure without persisting read defaults`, () => {
        const f = fixture();
        try {
            const before = f.saved();
            assert.equal(f.call(cmd, payload).res, 0);
            assert.deepEqual(f.saved(), before);
            assert.equal(f.p.dirtyCount, 0);
        }
        finally {
            f.db.close();
        }
    });
test('queries cannot normalize malformed rune fields or touch existing pending wallet state', () => {
    for (const raw of [null, [], { runes: 'broken', books: [1] }, { runes: [9003001], books: 'broken' }]) {
        const f = fixture();
        try {
            f.p.set('rune', raw);
            f.p.flush(true);
            f.p.set('wallet', { res: { '-3': 42 } });
            const before = f.saved(), memory = structuredClone(f.p.read('rune')), dirty = f.p.dirtyCount;
            for (const cmd of [20901, 20902, 20911, 20912]) {
                assert.doesNotThrow(() => f.call(cmd, { hero_id: 1, page: 0, pos: 1 }));
                assert.equal(f.p.dirtyCount, dirty);
                assert.deepEqual(f.p.read('rune'), memory);
                assert.deepEqual(f.saved(), before);
            }
        }
        finally {
            f.db.close();
        }
    }
});
test('a rejected handbook activation cannot flush legitimate pending wallet or rune ownership', () => {
    const f = fixture();
    try {
        f.p.set('wallet', { res: { '-3': 42 } });
        f.p.set('rune', { runes: [9003001], books: [] });
        const before = f.saved(), dirty = f.p.dirtyCount;
        const reply = f.call(20910, { base_id: 1 });
        assert.equal(reply.res, 0);
        assert.match(reply.msg, /还需先合成/);
        assert.deepEqual(f.saved(), before);
        assert.equal(f.p.dirtyCount, dirty);
        assert.deepEqual(f.p.read('rune'), { runes: [9003001], books: [] });
    }
    finally {
        f.db.close();
    }
});
test('activation cannot replace a corrupt book list or array-root save with freshly earned ownership', () => {
    for (const raw of [{ runes: [9003001, 9003002], books: 'broken' }, []]) {
        const f = fixture();
        try {
            f.p.set('rune', raw);
            f.p.flush(true);
            const before = f.saved(), memory = structuredClone(f.p.read('rune'));
            assert.equal(f.call(20910, { base_id: 1 }).res, 0);
            assert.deepEqual(f.saved(), before);
            assert.deepEqual(f.p.read('rune'), memory);
        }
        finally {
            f.db.close();
        }
    }
});
for (const [cmd, payload] of [[20906, { hero_id: 999 }], [20907, { hero_id: 999, pos: 1 }], [20908, { hero_id: 999 }], [20909, { hero_id: 999 }], [20913, { src_hero_id: 999, src_pos: 1, tar_hero_id: 998, tar_pos: 1 }], [17062, { item_id: 999, number: 1 }], [17063, { item_id: 999, number: 1 }]] as const)
    test(`remaining rejected${cmd} does not create defaults or flush pending state`, () => {
        const f = fixture();
        try {
            f.p.set('wallet', { res: { '-3': 42 } });
            const before = f.saved(), dirty = f.p.dirtyCount;
            assert.equal(f.call(cmd, payload).res, 0);
            assert.equal(f.p.dirtyCount, dirty);
            assert.deepEqual(f.saved(), before);
            assert.deepEqual(f.p.read('wallet'), { res: { '-3': 42 } });
        }
        finally {
            f.db.close();
        }
    });
test('query projections expose only unique configured numeric IDs while retaining every original legacy value', () => {
    const f = fixture();
    try {
        const raw: any = { runes: [9003001, '9003001', 9003002, {}, true, [9003001], 99999999], books: [1, '1', true, [2], {}, 999], note: { keep: true } };
        f.p.set('rune', raw);
        f.p.flush(true);
        const before = f.saved();
        assert.deepEqual(f.call(20901).rune_list, [{ base_id: 9003001, hero_id: 0 }, { base_id: 9003002, hero_id: 0 }]);
        assert.deepEqual(f.call(20902).book_list, [{ base_id: 1 }]);
        assert.deepEqual(f.p.read('rune'), raw);
        assert.deepEqual(f.saved(), before);
        assert.equal(f.p.dirtyCount, 0);
        assert.equal(f.call(20910, { base_id: 1 }).res, 0);
        assert.deepEqual(f.saved(), before);
    }
    finally {
        f.db.close();
    }
});
test('valid numeric-string ownership migrates only with a successful explicit action and keeps unrelated metadata', () => {
    const f = fixture();
    try {
        const raw = { runes: ['9003001', '9003002'], books: [], note: { keep: true } };
        f.p.set('rune', raw);
        f.p.flush(true);
        const before = f.saved();
        assert.equal(f.call(20901).rune_list.length, 2);
        assert.deepEqual(f.saved(), before);
        assert.deepEqual(f.p.read('rune'), raw);
        assert.equal(f.call(20910, { base_id: 1 }).res, 1);
        assert.deepEqual(f.repo.loadModule(f.p.rid, 'rune', null), { runes: [9003001, 9003002], books: [1], note: { keep: true } });
        const after = f.repo.loadModule(f.p.rid, 'rune', null);
        assert.equal(f.call(20910, { base_id: 1 }).res, 1);
        assert.deepEqual(f.repo.loadModule(f.p.rid, 'rune', null), after);
    }
    finally {
        f.db.close();
    }
});
test('rejected numeric-string legacy activation rolls normalization back with its original incomplete prerequisite message', () => {
    const f = fixture();
    try {
        const raw = { runes: ['9003001'], books: [], note: 'keep' };
        f.p.set('rune', raw);
        f.p.flush(true);
        const before = f.saved();
        const reply = f.call(20910, { base_id: 1 });
        assert.equal(reply.res, 0);
        assert.match(reply.msg, /还需先合成/);
        assert.deepEqual(f.saved(), before);
        assert.deepEqual(f.p.read('rune'), raw);
        assert.equal(f.p.dirtyCount, 0);
    }
    finally {
        f.db.close();
    }
});
test('missing legacy fields remain query-only projections, then initialize only after successful explicit activation', () => {
    const f = fixture();
    try {
        const raw = { runes: [9003001, 9003002], note: 'keep' };
        f.p.set('rune', raw);
        f.p.flush(true);
        const before = f.saved();
        assert.deepEqual(f.call(20902).book_list, []);
        assert.deepEqual(f.saved(), before);
        assert.deepEqual(f.p.read('rune'), raw);
        assert.equal(f.call(20910, { base_id: 1 }).res, 1);
        assert.deepEqual(f.repo.loadModule(f.p.rid, 'rune', null), { ...raw, books: [1] });
    }
    finally {
        f.db.close();
    }
});
test('invalid JSON and saved null cannot be mistaken for an absent ownership record after a fresh Player load', () => {
    for (const raw of ['{broken', 'null']) {
        const f = fixture();
        try {
            f.repo.saveModule(f.p.rid, 'rune', {});
            f.db.run('UPDATE role_module SET data=? WHERE rid=? AND module=?', raw, f.p.rid, 'rune');
            f.session.player = new Player(f.repo, f.repo.getRole(f.p.rid)!);
            const before = f.saved();
            for (const cmd of [20901, 20902, 20911, 20912])
                assert.doesNotThrow(() => f.call(cmd, { hero_id: 1, page: 0, pos: 1 }));
            assert.equal(f.session.player.dirtyCount, 0);
            assert.equal(f.call(20910, { base_id: 1 }).res, 0);
            assert.deepEqual(f.saved(), before);
            assert.equal(f.session.player.dirtyCount, 0);
        }
        finally {
            f.db.close();
        }
    }
});
test('all normal and damaged ownership query views encode complete original response schemas', async () => {
    const { loadProtocol } = await import('../src/net/protocol.ts'), { encodeFrame } = await import('../src/net/codec.ts');
    const proto = loadProtocol({ protocolDir: 'data/protocol' } as never);
    for (const raw of [null, { runes: [9003001], books: [1] }, { runes: [{}, true], books: 'broken' }]) {
        const f = fixture();
        try {
            f.p.set('rune', raw);
            f.p.flush(true);
            for (const cmd of [20901, 20902, 20911, 20912]) {
                f.call(cmd, { hero_id: 1, page: 0, pos: 1 });
                const response = f.packets.find(p => p.cmd === cmd);
                assert.ok(response);
                const missing: string[] = [];
                assert.doesNotThrow(() => encodeFrame(cmd, proto.recvSchema(cmd)!, response.data, { onMissing: p => missing.push(p) }));
                assert.deepEqual(missing, []);
            }
        }
        finally {
            f.db.close();
        }
    }
});
test('partial SQL failure also rolls successful legacy normalization and activation back to the exact old record', () => {
    const f = fixture();
    try {
        const raw = { runes: ['9003001', '9003002'], books: [], note: 'keep' };
        f.p.set('rune', raw);
        f.p.flush(true);
        const before = f.saved(), save = f.repo.saveModule.bind(f.repo);
        f.repo.saveModule = (rid, module, value) => {
            save(rid, module, value);
            if (module === 'rune')
                throw Error('after normalized rune SQL');
        };
        assert.equal(f.call(20910, { base_id: 1 }).res, 0);
        assert.deepEqual(f.saved(), before);
        assert.deepEqual(f.p.read('rune'), raw);
        assert.equal(f.packets.length, 1);
        f.repo.saveModule = save;
        assert.equal(f.call(20910, { base_id: 1 }).res, 1);
        assert.deepEqual(f.repo.loadModule(f.p.rid, 'rune', null), { runes: [9003001, 9003002], books: [1], note: 'keep' });
    }
    finally {
        f.db.close();
    }
});
test('read-only handbook power cannot create defaults or mask an unreadable durable record before a command', async () => { const { runeHandbookOf } = await import('../src/game/services/fighting.ts'); for (const raw of [undefined, '{broken', 'null']) {
    const f = fixture();
    try {
        if (raw !== undefined) {
            f.repo.saveModule(f.p.rid, 'rune', {});
            f.db.run('UPDATE role_module SET data=? WHERE rid=? AND module=?', raw, f.p.rid, 'rune');
            f.session.player = new Player(f.repo, f.repo.getRole(f.p.rid)!);
        }
        const p = f.session.player, before = f.saved();
        assert.deepEqual(runeHandbookOf(data, p), { flat: {}, fcBonus: 0 });
        assert.equal(p.dirtyCount, 0);
        assert.equal(p.peek('rune'), undefined);
        assert.equal(f.call(20910, { base_id: 1 }).res, 0);
        assert.deepEqual(f.saved(), before);
    }
    finally {
        f.db.close();
    }
} });
test('a seemingly valid pending cache cannot hide a damaged durable ownership record', () => { const f = fixture(); try {
    f.repo.saveModule(f.p.rid, 'rune', {});
    f.db.run('UPDATE role_module SET data=? WHERE rid=? AND module=?', '{broken', f.p.rid, 'rune');
    f.p.set('rune', { runes: [9003001, 9003002], books: [] });
    const before = f.saved(), dirty = f.p.dirtyCount;
    const reply = f.call(20910, { base_id: 1 });
    assert.equal(reply.res, 0);
    assert.match(reply.msg, /存档异常/);
    assert.deepEqual(f.saved(), before);
    assert.deepEqual(f.p.read('rune'), { runes: [9003001, 9003002], books: [] });
    assert.equal(f.p.dirtyCount, dirty);
}
finally {
    f.db.close();
} });
