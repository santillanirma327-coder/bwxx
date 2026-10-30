import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Db } from '../src/db/db.ts';
import { Repo } from '../src/db/repo.ts';
import { Player } from '../src/game/player.ts';
import { World } from '../src/game/world.ts';
import { GameData } from '../src/data/configLoader.ts';
import { RuneModule, getRuneSave } from '../src/game/modules/rune.ts';
import { WORLD_DEPS } from '../tools/testEnv.ts';
const data = new GameData('data/config');
// Adapted from collaborator0774dfe: the mainline already covers handbook attributes,
// deployed/bench FC, combat and persistence. Keep the missing ownership guard for every book.
for (const [key, row] of Object.entries(data.sheet('hero_rune_data', '4') as Record<string, {
    rune_id_list: string;
}>))
    test(`book${key}: any missing prerequisite rejects activation without changing durable ownership`, () => {
        const db = new Db(':memory:'), repo = new Repo(db), a = repo.findOrCreateAccount({ account: 'book-prerequisite-' + key, zoneId: 1 }), p = new Player(repo, repo.createRole({ accountId: a.id, zoneId: 1, name: 'Book prerequisite', lev: 220, career: 1, sex: 1, realm: 1, gold: 0 }));
        const deps: any = WORLD_DEPS(data);
        deps.repo = repo;
        const world = new World(deps), packets: any[] = [];
        const session: any = { world, player: p, send(cmd: number, value: any) { packets.push({ cmd, data: structuredClone(value) }); } };
        const handlers = new Map<number, any>();
        new RuneModule().register({ on: (cmd, h) => handlers.set(cmd, h) });
        const need = row.rune_id_list.split(',').map(Number), id = Number(key);
        try {
            assert.ok(need.length > 0 && need.every(Number.isSafeInteger));
            for (const missing of need) {
                p.set('rune', { runes: need.filter(value => value !== missing), books: [] });
                p.flush(true);
                const saved = repo.loadModule(p.rid, 'rune', null);
                packets.length = 0;
                handlers.get(20910)({ world, session, cmd: 20910, data: { base_id: id } });
                const reply = packets.find(p => p.cmd === 20910)?.data;
                assert.equal(reply.res, 0);
                assert.match(reply.msg, /还需先合成/);
                assert.deepEqual(repo.loadModule(p.rid, 'rune', null), saved);
                assert.deepEqual(getRuneSave(p).books, []);
            }
        }
        finally {
            db.close();
        }
    });
