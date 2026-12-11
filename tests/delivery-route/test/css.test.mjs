// 同梱の見た目（delivery-route/vendor/app.css）が index.html のクラスに合っているか
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ROOT } from './helpers.mjs';

test('app.css が最新（古ければ npm run build:css）', () => {
  const out = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'css-')), 'app.css');
  const dir = path.join(ROOT, 'tests/delivery-route');
  execFileSync(path.join(dir, 'node_modules/.bin/tailwindcss'), ['-c', 'tailwind.config.cjs', '-i', 'tailwind.in.css', '-o', out, '--minify'], { cwd: dir, stdio: 'pipe' });
  const committed = fs.readFileSync(path.join(ROOT, 'delivery-route/vendor/app.css'), 'utf8');
  assert.equal(fs.readFileSync(out, 'utf8'), committed, 'delivery-route/vendor/app.css が古い。tests/delivery-route で npm run build:css して入れ直す');
});
