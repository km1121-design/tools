// テストの下準備：シートのスクリプト（apps-script/delivery-route.gs）を手元で動かす模擬と、アプリを開くブラウザ
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const here = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.resolve(here, '../../..');

// アプリに入っている合言葉（公開ページに載っているもの）をそのまま使う
export const TOKEN = fs.readFileSync(path.join(ROOT, 'delivery-route/index.html'), 'utf8').match(/token: '([^']+)'/)[1];

/** SpreadsheetApp などを最小限まねて、.gs をそのまま動かす */
export function loadGas() {
  const sheets = {};
  const cache = new Map();
  function makeSheet(name) {
    const data = [];
    return {
      name, data,
      getLastRow: () => data.length,
      getMaxRows: () => 1000,
      setFrozenRows() {},
      deleteRow(r) { data.splice(r - 1, 1); },
      getRange(r, c, nr, nc) {
        return {
          setValues(vals) { for (let i = 0; i < nr; i++) { data[r - 1 + i] = data[r - 1 + i] || []; for (let j = 0; j < nc; j++) data[r - 1 + i][c - 1 + j] = vals[i][j]; } return this; },
          getValues() { const out = []; for (let i = 0; i < nr; i++) { const row = []; for (let j = 0; j < nc; j++) row.push((data[r - 1 + i] || [])[c - 1 + j] ?? ''); out.push(row); } return out; },
          setNumberFormat() { return this; }
        };
      }
    };
  }
  const ctx = {
    console,
    PropertiesService: { getScriptProperties: () => ({ getProperty: k => ({ TOKEN })[k] }) },
    ContentService: { createTextOutput: t => ({ text: t, setMimeType() { return this; } }), MimeType: { JSON: 'json' } },
    Utilities: { formatDate: () => '2026-12-05 10:00:00' },
    LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
    CacheService: { getScriptCache: () => ({ get: k => (cache.has(k) ? cache.get(k) : null), put: (k, v) => { cache.set(k, String(v)); } }) },
    SpreadsheetApp: { getActiveSpreadsheet: () => null, openById: () => ({ getName: () => 'テスト', getSheetByName: n => sheets[n], insertSheet: n => (sheets[n] = makeSheet(n)) }) }
  };
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'apps-script/delivery-route.gs'), 'utf8'), ctx);
  const post = body => JSON.parse(ctx.doPost({ postData: { contents: JSON.stringify(Object.assign({ token: TOKEN }, body)) } }).text);
  // タブを作らせてから、利用者を入れる
  post({ action: 'x', code: 'zz' });
  sheets['利用者'].data.push(['テスト', '1111', '', ''], ['八木', '2222', '', '']);
  cache.clear();
  const value = name => vm.runInContext(name, ctx);
  return { ctx, sheets, cache, post, value };
}

/** リポジトリをそのまま配る小さなサーバー */
export function startServer() {
  const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.webp': 'image/webp', '.json': 'application/json', '.webmanifest': 'application/manifest+json' };
  const server = http.createServer((req, res) => {
    let p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    if (p.endsWith('/')) p += 'index.html';
    const file = path.join(ROOT, p);
    if (!file.startsWith(ROOT) || !fs.existsSync(file)) { res.writeHead(404); res.end(); return; }
    res.writeHead(200, { 'content-type': types[path.extname(file)] || 'application/octet-stream' });
    fs.createReadStream(file).pipe(res);
  });
  return new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve({ server, base: `http://127.0.0.1:${server.address().port}` })));
}

export async function launch() {
  const local = '/opt/pw-browsers/chromium';
  return chromium.launch(fs.existsSync(local) ? { executablePath: local } : {});
}

/**
 * アプリを開く。外のサイトへの通信は全部止め（同梱の部品だけで動くことの確認）、シートは模擬につなぐ。
 * 返り値の external に、止めた通信の URL が入る。
 */
export async function openApp(browser, base, { time, gas = loadGas(), code = '1111', name = 'テスト' } = {}) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, timezoneId: 'Asia/Tokyo', serviceWorkers: 'block' });
  const page = await context.newPage();
  const errors = [];
  const external = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.route('**/*', route => {
    const url = route.request().url();
    if (url.startsWith(base)) return route.continue();
    if (url.startsWith('https://script.google.com/')) {
      const req = route.request();
      const out = req.method() === 'POST' ? gas.ctx.doPost({ postData: { contents: req.postData() } }) : gas.ctx.doGet({ parameter: {} });
      return route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: out.text });
    }
    if (!/tile\.openstreetmap\.org/.test(url)) external.push(url);
    return route.abort();
  });
  await page.clock.setFixedTime(new Date(time));
  await page.addInitScript(() => {
    window.__shared = [];
    navigator.share = d => { window.__shared.push(d.text); return Promise.resolve(); };
  });
  await page.addInitScript(([code, name]) => {
    if (!localStorage.getItem('delivery-route-user-v1')) localStorage.setItem('delivery-route-user-v1', JSON.stringify({ code, name }));
  }, [code, name]);
  await page.goto(base + '/delivery-route/');
  await page.waitForTimeout(600);
  return { page, context, gas, errors, external };
}

export const setTime = (page, time) => page.clock.setFixedTime(new Date(time));
export const shared = page => page.evaluate(() => window.__shared);
export const lastShared = async page => (await shared(page)).slice(-1)[0] || '';

/** 準備画面で店を選ぶ（id の順） */
export async function pick(page, ids) {
  for (const id of ids) await page.click(`button[onclick="prepToggle(${id})"][aria-pressed]`);
}

export const names = page => page.evaluate(() => routeList.filter(isDelivering).map(i => i.name));
