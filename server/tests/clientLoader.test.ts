import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { test } from 'node:test';

test('client scripts are scheduled together in manifest order and boot only after every load', () => {
  const html = readFileSync(new URL('../../client/index.html', import.meta.url), 'utf8');
  const script = html.match(/<script>([\s\S]*?)<\/script>/)![1];
  const nodes: any[] = [], removed: any[] = [];
  const body = { appendChild(s: any) { s.parentNode = body; nodes.push(s); }, removeChild(s: any) { removed.push(s); } };
  const context: any = {
    document: { body, createElement() {
      const listeners = new Map();
      return { listeners, addEventListener: (key: string, fn: any) => listeners.set(key, fn), removeEventListener: (key: string) => listeners.delete(key) };
    } },
    XMLHttpRequest: class { open() {} addEventListener() {} send() {} },
  };
  vm.runInNewContext(script, context);
  let completed = 0;
  context.loadScript(['engine.js', 'ui.js', 'game.js'], () => completed++);
  assert.deepEqual(nodes.map(n => n.src), ['engine.js', 'ui.js', 'game.js']);
  assert.ok(nodes.every(n => n.async === false));
  assert.equal(completed, 0);
  for (const index of [2, 0]) { nodes[index].listeners.get('load')(); assert.equal(completed, 0); }
  nodes[1].listeners.get('load')();
  assert.equal(completed, 1);
  assert.equal(removed.length, 3);
  context.loadScript([], () => completed++);
  assert.equal(completed, 2);
});
