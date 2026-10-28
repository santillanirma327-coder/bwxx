// Read-only environment check; --browser also launches and closes a blank browser.
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { settings, chromium, serverRoot } = require('./browserRuntime.cjs');
async function main() {
  const failures = [];
  if (Number(process.versions.node.split('.')[0]) !== 24) failures.push('Install Node.js 24 and add it to PATH.');
  const git = spawnSync('git', ['--version'], { encoding: 'utf8' });
  if (git.status !== 0) failures.push('Install Git for Windows and add it to PATH.');
  try { require('node:sqlite'); } catch { failures.push('Node.js built-in SQLite is unavailable.'); }
  for (const rel of ['src/start.mjs', 'src/main.ts', 'data/config/_index.json', 'data/protocol/send.json', '../client/index.html', '../resources-merged/assets']) {
    if (!fs.existsSync(path.resolve(serverRoot, rel))) failures.push('Missing project file: ' + rel);
  }
  if (typeof require('node:module').enableCompileCache !== 'function') failures.push('Node TypeScript compile cache is unavailable.');
  const browser = process.argv.includes('--browser');
  if (browser && !failures.length) {
    try { const instance = await chromium.launch({ headless: true }); await instance.close(); }
    catch (error) { failures.push(error.message); }
  }
  console.log(JSON.stringify({ node: process.version, git: git.stdout?.trim(), serverRoot, ...settings(), browserChecked: browser, failures }, null, 2));
  if (failures.length) process.exitCode = 1;
}
main().catch(error => { console.error(error); process.exitCode = 1; });
