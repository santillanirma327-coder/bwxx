// Reuses the reference project's saved login without copying its credentials.
const { chromium } = require('./browserRuntime.cjs');
const fs = require('node:fs/promises');
const path = require('node:path');
const readline = require('node:readline');

async function main() {
  const reference = process.env.REFERENCE_PROJECT;
  if (!reference) throw new Error('Set REFERENCE_PROJECT to the explicitly authorized reference project directory.');
  const browser = await chromium.launch({ channel: 'msedge', headless: true,
    args: ['--disable-background-timer-throttling', '--disable-renderer-backgrounding'] });
  try {
    const context = await browser.newContext({ storageState: path.join(reference, '.local/browser-state.json') });
    const page = await context.newPage();
    await page.goto('https://8827wan.com/mediawide.php?s=/game/open_game/game_id/1408%3Fgame_id%3D1408.html');
    if (await page.locator('#username').isVisible()) {
      const memo = await fs.readFile(path.join(reference, 'private/账号备忘录.md'), 'utf8');
      const row = memo.split(/\r?\n/).map(line => line.split('|').map(cell => cell.trim()))
        .find(cells => cells[1] === 'WX_30mYmHcc');
      if (!row?.[2]) throw new Error('Authorized reference credentials missing');
      await page.locator('#username').fill(row[1]);
      await page.locator('#password').fill(row[2]);
      await page.locator('#login-btn').click();
      await page.waitForFunction(() => !document.querySelector('#username'));
      await page.goto('https://8827wan.com/mediawide.php?s=/game/open_game/game_id/1408%3Fgame_id%3D1408.html');
    }
    const frame = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Reference game frame missing')), 30000);
      const find = () => {
        const found = page.frames().find(f => /sanguobwcdn\.h5gamecdn\.club/.test(f.url()));
        if (found) { clearTimeout(timer); page.off('framenavigated', find); resolve(found); }
      };
      page.on('framenavigated', find);
      find();
    });
    const identity = () => frame.evaluate(() => {
      const login = globalThis.LoginCtrl?.gLoginCtrl;
      const server = login?.m_curSelectServerData;
      const role = globalThis.RoleCtrl?.gInst?.().getRoleInfo?.();
      return { zoneId: server?.zone_id, roleName: role?.name,
        connected: globalThis.NetMgr?.gInst?.().isSocketConnect?.() === true };
    });
    console.log(JSON.stringify({ ready: true }));
    const commands = readline.createInterface({ input: process.stdin, terminal: false });
    for await (const line of commands) {
      if (!line.trim()) continue;
      try {
        const command = JSON.parse(line);
        if (command.action === 'exit') break;
        let result;
        if (command.action === 'status') result = await identity();
        else if (command.action === 'start') {
          await frame.waitForFunction(() => !!globalThis.LoginCtrl?.gLoginCtrl?.m_curSelectServerData);
          const selected = await identity();
          if (Number(selected.zoneId) !== 40) throw new Error('Only authorized zone 40 may be entered');
          await frame.evaluate(() => LoginCtrl.gInst().connectServer());
          result = { startRequested: true };
        } else {
          const current = await identity();
          if (Number(current.zoneId) !== 40 || current.roleName !== '八月的风' || !current.connected) {
            throw new Error('Authorized reference role must be connected before research');
          }
          if (command.action !== 'eval') throw new Error('Unknown action');
          result = await frame.evaluate(async source => (0, eval)(source), command.source);
          if (command.save) {
            if (!/^[a-zA-Z0-9_-]+\.json$/.test(command.save)) throw new Error('Invalid evidence filename');
            const directory = path.resolve(__dirname, '../data/runtime-verification/reference');
            await fs.mkdir(directory, { recursive: true });
            await fs.writeFile(path.join(directory, command.save), JSON.stringify({ identity: current, recordedAt: new Date().toISOString(), result }, null, 2));
          }
        }
        console.log(JSON.stringify({ action: command.action,
          result: command.save && command.quiet ? { saved: command.save } : result }));
      } catch (error) { console.log(JSON.stringify({ error: error.message })); }
    }
  } finally { await browser.close(); process.stdin.pause(); }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
