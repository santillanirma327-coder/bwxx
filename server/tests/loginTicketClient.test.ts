import assert from 'node:assert/strict';
import {test} from 'node:test';
import fs from 'node:fs';
import vm from 'node:vm';

test('ticket link stays account-bound in session storage, leaves HTTP URL clean and preserves ordinary login', () => {
  const source = fs.readFileSync('../client/js/main.min_e2686cb9.js', 'utf8').split('/* BWXX_LOGIN_TICKET_V1 */')[1];
  assert.ok(source);
  const values = new Map(), sent: any[] = [], urls: string[] = [];
  function NetMgr() {}
  NetMgr.prototype.sendMsg = (cmd: number, data: unknown) => sent.push({cmd, data});
  vm.runInNewContext(source, {location: {hash: '#bwxx-account=alice&bwxx-ticket=opaque-token&other=1', pathname: '/index.html', search: ''}, URLSearchParams,
    sessionStorage: {setItem: (key: string, value: string) => values.set(key, value), getItem: (key: string) => values.get(key)},
    history: {replaceState: (_a: unknown, _b: unknown, url: string) => urls.push(url)}, NetMgr});
  const net = new NetMgr(), original = {account: 'alice', ticket: 'sdk-old'};
  net.sendMsg(10000, original); assert.equal(sent[0].data.ticket, 'opaque-token'); assert.equal(original.ticket, 'sdk-old');
  net.sendMsg(10000, {account: 'bob', ticket: 'bob-sdk'}); assert.equal(sent[1].data.ticket, 'bob-sdk');
  net.sendMsg(10010, {}); assert.deepEqual(sent[2].data, {});
  assert.equal(urls[0], '/index.html#other=1');
});
