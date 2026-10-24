// Shared Windows browser configuration. Relative paths resolve from server/.
const path = require('node:path');
const serverRoot = path.resolve(__dirname, '..');
function settings(env = process.env) {
  const resolve = value => path.resolve(serverRoot, value);
  const origin = new URL(env.BROWSER_ORIGIN || `http://127.0.0.1:${env.HTTP_PORT || 19000}`).origin;
  return { origin, dbFile: resolve(env.DB_FILE || 'data/runtime-verification/game.db'),
    outputRoot: resolve(env.ACCEPTANCE_OUTPUT || 'data/runtime-verification') };
}
function launchOptions(options = {}, env = process.env) {
  const result = { ...options };
  delete result.executablePath;
  delete result.channel;
  if (env.BROWSER_EXECUTABLE) result.executablePath = path.resolve(serverRoot, env.BROWSER_EXECUTABLE);
  else if (env.BROWSER_CHANNEL === 'chromium') { /* Playwright-installed Chromium */ }
  else result.channel = env.BROWSER_CHANNEL || 'msedge';
  return result;
}
function loadPlaywright() {
  const name = process.env.PLAYWRIGHT_MODULE || 'playwright-core';
  try { return require(name); } catch (error) {
    throw new Error('Browser test dependency unavailable. Run npm.cmd ci in server/, or set PLAYWRIGHT_MODULE to an installed module.', { cause: error });
  }
}
const chromium = { launch: options => loadPlaywright().chromium.launch(launchOptions(options)) };
module.exports = { chromium, settings, launchOptions, loadPlaywright, serverRoot };
