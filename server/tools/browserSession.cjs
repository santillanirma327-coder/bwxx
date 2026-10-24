// Command-line browser inspection. Each stdin line is a JSON command.
const { createRequire } = require('node:module');
const readline = require('node:readline');
const fs = require('node:fs/promises');
const path = require('node:path');

async function main() {
  const playwright = process.env.PLAYWRIGHT_MODULE || 'playwright-core';
  const { chromium } = createRequire(__filename)(playwright);
  const origin = process.env.BROWSER_ORIGIN || 'http://127.0.0.1:19000';
  const output = path.resolve(__dirname, '../data/runtime-verification');
  await fs.mkdir(output, { recursive: true });
  const browser = await chromium.launch({ channel: 'msedge', headless: !process.argv.includes('--headed'),
    args: ['--disable-background-timer-throttling', '--disable-renderer-backgrounding'] });
  const page = await browser.newPage({ viewport: { width: 900, height: 1000 } });
  const errors = [], requests = [], sockets = [];
  page.on('pageerror', error => errors.push(error.stack || error.message));
  page.on('requestfailed', req => requests.push({ url: req.url(), error: req.failure()?.errorText }));
  page.on('response', res => { if (res.status() >= 400) requests.push({ url: res.url(), status: res.status() }); });
  page.on('websocket', ws => sockets.push(ws.url()));
  const write = value => console.log(JSON.stringify(value, (_k, v) => typeof v === 'bigint' ? v.toString() : v));
  try {
    await page.goto(origin + '/index.html');
    write({ ready: true, url: page.url() });
    const input = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
    for await (const line of input) {
      try {
        const command = JSON.parse(line);
        if (command.action === 'exit') break;
        if (command.action === 'eval') write(await page.evaluate(command.source));
        else if (command.action === 'click') { await page.mouse.click(command.x, command.y); write({ clicked: true }); }
        else if (command.action === 'type') { await page.keyboard.type(command.text); write({ typed: true }); }
        else if (command.action === 'reload') { await page.reload(); write({ reloaded: true }); }
        else if (command.action === 'inspect') {
          const screenshot = path.join(output, 'browser.png');
          await page.screenshot({ path: screenshot });
          write({ url: page.url(), errors, requests, sockets, screenshot,
            text: (await page.locator('body').innerText()).slice(0, 2000),
            inputs: await page.locator('input').evaluateAll(es => es.map(e => ({ type: e.type, value: e.value }))) });
        } else throw new Error('Unknown action');
      } catch (error) { write({ error: error.stack || String(error) }); }
    }
  } finally { await browser.close(); process.stdin.pause(); }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
