import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { after, before, test } from 'node:test';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium } from 'playwright';
import { ratePuzzle } from '../src/difficulty.ts';
import { countSolutions, generatePuzzle, minimumBlanks } from '../src/generator.ts';
import { levels } from '../src/sudoku.ts';

let browser, server, origin, mode = 'online';
let requests = [];
const contentTypes = {
  '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css',
  '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml', '.png': 'image/png',
};

before(async () => {
  server = createServer(async (request, response) => {
    requests.push(request.url);
    if (mode === 'disconnected') return response.destroy();
    if (mode === 'unavailable') return response.writeHead(503).end('Service unavailable');
    const pathname = new URL(request.url, 'http://localhost').pathname;
    const filename = pathname === '/' ? '/index.html' : pathname;
    if (!/^\/[a-zA-Z0-9._/-]+$/.test(filename) || filename.includes('..')) return response.writeHead(404).end();
    try {
      const file = await readFile(new URL('../dist' + filename, import.meta.url));
      const extension = filename.slice(filename.lastIndexOf('.'));
      response.setHeader('content-type', contentTypes[extension] ?? 'application/octet-stream');
      response.setHeader('cache-control', 'no-store');
      response.setHeader('vary', 'Origin');
      // The precache request may carry a different Origin header from scripts and workers.
      if (request.headers.origin) response.setHeader('access-control-allow-origin', request.headers.origin);
      response.end(file);
    } catch {
      response.writeHead(404).end();
    }
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  origin = `http://127.0.0.1:${server.address().port}`;
  browser = await chromium.launch({ channel: 'chrome' });
});

after(async () => {
  await browser?.close();
  if (server?.listening) await new Promise(resolve => server.close(resolve));
});

const action = (page, name) => page.locator(`[data-action="${name}"]`).first();
const key = (page, digit) => page.locator(`[data-digit="${digit}"]`);
const cell = (page, index) => page.locator(`[data-cell="${index}"]`);
const setting = (page, name) => page.locator(`[data-setting="${name}"]`);

async function poll(check, description) {
  const end = Date.now() + 5000;
  while (Date.now() < end) {
    if (await check()) return;
    await delay(50);
  }
  assert.fail(description);
}

async function persisted(page, key = 'current') {
  return page.evaluate(key => new Promise((resolve, reject) => {
    const open = indexedDB.open('sudoku', 1);
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      const tx = db.transaction('state', 'readonly');
      const read = tx.objectStore('state').get(key);
      tx.oncomplete = () => { db.close(); resolve(read.result); };
      tx.onabort = () => { db.close(); reject(tx.error); };
    };
  }), key);
}

async function load(page) {
  const response = await page.goto(origin);
  await page.locator('.levels').waitFor();
  return response;
}

async function controlled(page) {
  await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller));
}

async function start(page, level) {
  await page.locator(`[data-level="${level}"]`).click();
  await page.locator('[data-level-name]').filter({ hasText: level }).waitFor();
  assert.equal(await page.locator('.board [data-cell]').count(), 81);
  return (await persisted(page)).game;
}

async function resumeIfPaused(page) {
  const overlay = page.locator('[data-paused]:visible');
  if (await overlay.count()) await overlay.locator('button').click();
  await overlay.waitFor({ state: 'hidden' });
}

function configure(context) {
  context.setDefaultTimeout(5000);
  context.on('dialog', dialog => dialog.accept());
  return context;
}

async function inBrowser(run) {
  const context = configure(await browser.newContext());
  try {
    await run(context);
  } finally {
    await context.close();
  }
}

test('creates all four levels in a worker from the built application', { timeout: 30000 }, () => inBrowser(async context => {
  const page = await context.newPage();
  const workerURLs = [];
  page.on('worker', worker => workerURLs.push(worker.url()));
  await load(page);
  await controlled(page);
  for (const [index, level] of levels.entries()) {
    const game = await start(page, level);
    assert.equal(game.level, level);
    const rating = ratePuzzle(game.puzzle);
    assert.equal(rating.solved, true);
    assert.equal(rating.level, index);
    assert.ok(game.puzzle.filter(value => !value).length >= minimumBlanks[index]);
    assert.equal(countSolutions(game.puzzle), 1);
    await action(page, 'home').click();
  }
  assert.equal(workerURLs.length, 4);
  assert.ok(workerURLs.every(url => url.includes('/assets/generator.worker-')));
}));

test('synchronizes settings, edits, pause, clock and win statistics in two tabs', { timeout: 45000 }, () => inBrowser(async context => {
  await context.addInitScript(() => {
    const put = IDBObjectStore.prototype.put;
    window.stateWrites = 0;
    IDBObjectStore.prototype.put = function (...args) {
      window.stateWrites++;
      return put.apply(this, args);
    };
  });
  const first = await context.newPage();
  const second = await context.newPage();
  await Promise.all([load(first), load(second)]);
  await first.bringToFront();
  const original = await start(first, levels[0]);
  await action(second, 'settings').click();
  await setting(second, 'dark').check();
  await poll(() => first.locator('html').evaluate(html => html.classList.contains('dark')), 'Remote theme did not update');
  assert.equal((await persisted(second)).game.id, original.id);
  await action(second, 'return').click();
  await action(second, 'continue').click();
  await second.bringToFront();
  await resumeIfPaused(second);

  await action(second, 'pause').click();
  await Promise.all([first, second].map(page => page.locator('[data-paused]:visible').waitFor()));
  const stopped = await action(first, 'pause').innerText();
  assert.equal(await action(second, 'pause').innerText(), stopped);
  await delay(1150);
  assert.equal(await action(first, 'pause').innerText(), stopped);
  await resumeIfPaused(second);
  await first.locator('[data-paused]').waitFor({ state: 'hidden' });
  const writes = await second.evaluate(() => window.stateWrites);
  await poll(async () => {
    const time = (await action(second, 'pause').innerText()).slice(0, 5);
    return time !== stopped.slice(0, 5) && (await action(first, 'pause').innerText()).startsWith(time);
  }, 'Both timers did not advance together');
  assert.equal(await second.evaluate(() => window.stateWrites), writes);

  const empty = original.puzzle.flatMap((value, index) => value ? [] : [index]);
  await cell(second, empty[0]).click();
  await key(second, original.solution[empty[0]]).click();
  await poll(async () => (await cell(first, empty[0]).locator('.value').textContent()) === String(original.solution[empty[0]]), 'Remote move missing');
  await first.evaluate(() => document.querySelector('[data-action="undo"]').click());
  await poll(async () => await cell(second, empty[0]).locator('.value').textContent() === '', 'Remote undo missing');

  await action(first, 'settings').click();
  await action(second, 'settings').click();
  await Promise.all([setting(first, 'check').uncheck(), setting(second, 'conflicts').uncheck()]);
  await poll(async () => !await setting(first, 'conflicts').isChecked() && !await setting(second, 'check').isChecked(), 'Concurrent preferences did not merge');
  await action(first, 'return').click();
  await action(first, 'home').click();
  await action(first, 'stats').click();
  await action(second, 'return').click();
  await resumeIfPaused(second);
  for (const _ of empty) await action(second, 'hint').click();
  await second.locator('[data-won]:visible').waitFor();
  await poll(async () => (await first.locator('.stat').first().innerText()).includes('1 (100%)'), 'Remote win missing');
  const stats = (await persisted(first)).stats[levels[0]];
  assert.deepEqual([stats.started, stats.won, stats.times.length], [1, 1, 1]);
}));

test('an older generation cannot replace a game started in another tab', { timeout: 20000 }, () => inBrowser(async context => {
  const first = await context.newPage();
  const second = await context.newPage();
  await first.addInitScript(() => {
    const original = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (...args) {
      window.releaseGenerator = () => original.apply(this, args);
    };
  });
  await Promise.all([load(first), load(second)]);
  await first.locator(`[data-level="${levels[0]}"]`).click();
  await first.waitForFunction(() => typeof window.releaseGenerator === 'function');
  const current = await start(second, levels[1]);
  await first.evaluate(() => window.releaseGenerator());
  await first.locator('.notice').filter({ hasText: 'другой вкладке' }).waitFor();
  assert.equal((await persisted(first)).game.id, current.id);
  assert.deepEqual(Object.keys((await persisted(second)).stats), [levels[1]]);
}));

test('retains the board DOM, guards notes, handles holds and keyboard, and unlocks after undo', { timeout: 30000 }, () => inBrowser(async context => {
  const page = await context.newPage();
  await load(page);
  const game = await start(page, levels[0]);
  const missingCounts = Array(10).fill(0);
  game.puzzle.forEach((value, offset) => {
    if (!value) missingCounts[game.solution[offset]]++;
  });
  const digit = missingCounts.findIndex(count => count >= 2);
  const index = game.puzzle.findIndex((value, offset) => !value && game.solution[offset] === digit);
  const second = game.puzzle.findIndex((value, offset) => !value && game.solution[offset] !== digit);
  await page.evaluate(() => { window.firstCell = document.querySelector('[data-cell="0"]'); });

  await cell(page, index).click();
  await page.keyboard.press(String(digit));
  await poll(async () => (await cell(page, index).locator('.value').textContent()) === String(digit), 'Keyboard entry missing');
  await action(page, 'notes').click();
  await page.keyboard.press(String(digit === 9 ? 1 : digit + 1));
  assert.equal(await cell(page, index).locator('.value').textContent(), String(digit));
  assert.equal(await page.locator('[data-errors]').innerText(), 'Ошибки: 0');
  await cell(page, second).click();
  await key(page, digit).click();
  await poll(async () => (await cell(page, second).locator('.notes').textContent()).includes(String(digit)), 'Note missing');
  await key(page, digit).click({ delay: 550 });
  assert.match(await action(page, 'digit-mode').innerText(), /: включён/);
  assert.equal(await page.locator('.note-focus').count(), 1);
  assert.equal(await page.locator('.note-focus').innerText(), String(digit));
  await key(page, digit).click({ delay: 550 });
  assert.match(await action(page, 'digit-mode').innerText(), /: выключен/);
  await action(page, 'notes').click();
  await action(page, 'digit-mode').click();
  await page.keyboard.press(String(digit));
  assert.equal(await key(page, digit).evaluate(button => button.classList.contains('active')), true);
  assert.equal(await cell(page, second).locator('.value').textContent(), '');
  assert.equal(await page.evaluate(() => window.firstCell === document.querySelector('[data-cell="0"]')), true);

  const missing = game.puzzle.flatMap((value, offset) => !value && game.solution[offset] === digit ? [offset] : []);
  for (const offset of missing) if (offset !== index) await cell(page, offset).click();
  await poll(() => key(page, digit).isDisabled(), 'Completed digit was not disabled');
  await cell(page, second).click();
  await page.keyboard.press(String(digit));
  assert.equal(await key(page, digit).evaluate(button => button.classList.contains('active')), false);
  assert.equal(await cell(page, second).locator('.value').textContent(), '');
  await action(page, 'digit-mode').click();
  await page.keyboard.press(String(digit));
  assert.equal(await cell(page, second).locator('.value').textContent(), '');
  await action(page, 'undo').click();
  await poll(() => key(page, digit).isEnabled(), 'Undo did not release a completed digit');
}));

test('migrates a legacy save with undo history and keeps it across reload', { timeout: 20000 }, () => inBrowser(async context => {
  const puzzle = generatePuzzle(levels[0]);
  const index = puzzle.puzzle.findIndex(value => !value);
  const notes = Array.from({ length: 81 }, () => []);
  const game = { ...puzzle, board: [...puzzle.puzzle], notes, errors: 3, seconds: 123,
    paused: true, won: false, history: [{ board: puzzle.puzzle, notes }] };
  game.board[index] = puzzle.solution[index];
  const page = await context.newPage();
  await page.addInitScript(({ game }) => {
    if (localStorage.getItem('test-fixture')) return;
    localStorage.setItem('test-fixture', '1');
    localStorage.setItem('sudoku-game', JSON.stringify(game));
    localStorage.setItem('sudoku-settings', JSON.stringify({ dark: true }));
    localStorage.setItem('sudoku-stats', JSON.stringify({ [game.level]: { started: 7, won: 2, times: [15, 25] } }));
  }, { game });
  await load(page);
  await action(page, 'continue').click();
  assert.equal(await action(page, 'pause').innerText(), '02:03 ▶');
  assert.equal(await cell(page, index).locator('.value').textContent(), String(game.board[index]));
  assert.equal((await persisted(page)).stats[game.level].started, 7);
  await resumeIfPaused(page);
  await action(page, 'undo').click();
  await poll(async () => (await cell(page, index).locator('.value').textContent()) === '', 'Migrated undo did not persist');
  await page.reload();
  await action(page, 'continue').click();
  assert.equal(await cell(page, index).locator('.value').textContent(), '');
  assert.equal(await page.locator('[data-errors]').innerText(), 'Ошибки: 3');
  assert.equal(await page.locator('html').evaluate(html => html.classList.contains('dark')), true);
}));

test('shows recoverable worker and storage failures and allows retry or in-memory play', { timeout: 25000 }, () => inBrowser(async context => {
  const page = await context.newPage();
  await load(page);
  await page.evaluate(() => {
    window.realWorker = window.Worker;
    window.Worker = class {
      terminate() {}
      postMessage() { queueMicrotask(() => this.onerror()); }
    };
  });
  await page.locator(`[data-level="${levels[0]}"]`).click();
  await page.locator('.notice').filter({ hasText: 'Не удалось создать' }).waitFor();
  await page.evaluate(() => {
    window.Worker = window.realWorker;
    IDBObjectStore.prototype.put = function () { throw new DOMException('Quota', 'QuotaExceededError'); };
  });
  await page.locator(`[data-level="${levels[0]}"]`).click();
  await page.locator('.notice').filter({ hasText: 'Хранилище недоступно или переполнено' }).waitFor();
  await page.locator('.board').waitFor();
  await action(page, 'hint').click();
  assert.equal(await page.locator('.cell:not(.given) .value').filter({ hasText: /[1-9]/ }).count(), 1);

  const denied = await context.newPage();
  await denied.addInitScript(() => {
    IDBFactory.prototype.open = () => { throw new DOMException('Denied', 'SecurityError'); };
  });
  await load(denied);
  await denied.locator('.notice').filter({ hasText: 'Хранилище недоступно' }).waitFor();
  await denied.locator(`[data-level="${levels[0]}"]`).click();
  await denied.locator('.board').waitFor();
}));

test('recovers from HTTP 503 and generates after restarting Chrome offline', { timeout: 30000 }, async () => {
  const temp = resolve(tmpdir());
  const profile = await mkdtemp(join(temp, 'sudoku-browser-'));
  let context;
  try {
    context = configure(await chromium.launchPersistentContext(profile, { channel: 'chrome' }));
    const page = await context.newPage();
    await load(page);
    await controlled(page);
    const cached = await page.evaluate(async () => {
      const [key] = (await caches.keys()).filter(key => key.startsWith('sudoku-'));
      const cache = await caches.open(key);
      return { key, paths: (await cache.keys()).map(request => new URL(request.url).pathname) };
    });
    assert.match(cached.key, /^sudoku-[0-9a-f]{16}$/);
    assert.ok(cached.paths.some(path => path.includes('generator.worker-')));
    assert.ok(cached.paths.includes('/manifest.webmanifest'));
    const original = await start(page, levels[0]);
    await action(page, 'hint').click();
    await poll(async () => (await persisted(page)).game.history.length === 1, 'Move was not saved');
    const saved = (await persisted(page)).game;
    await action(page, 'home').click();
    await page.close();

    mode = 'unavailable';
    requests = [];
    const fallback = await context.newPage();
    const response = await load(fallback);
    assert.ok(requests.includes('/'));
    assert.equal(response.status(), 200);
    assert.equal(response.fromServiceWorker(), true);
    await action(fallback, 'continue').click();
    assert.equal((await persisted(fallback)).game.id, original.id);
    assert.deepEqual((await persisted(fallback)).game.board, saved.board);
    await action(fallback, 'home').click();
    await start(fallback, levels[3]);
    await action(fallback, 'home').click();
    await context.close();
    context = undefined;

    mode = 'disconnected';
    context = configure(await chromium.launchPersistentContext(profile, { channel: 'chrome' }));
    await context.setOffline(true);
    const offline = await context.newPage();
    const offlineResponse = await load(offline);
    assert.equal(offlineResponse.fromServiceWorker(), true);
    assert.equal(offlineResponse.status(), 200);
    await action(offline, 'continue').click();
    assert.equal(await offline.locator('[data-level-name]').textContent(), levels[3]);
    await action(offline, 'home').click();
    await start(offline, levels[2]);
  } finally {
    mode = 'online';
    await context?.close();
    if (dirname(profile) === temp && basename(profile).startsWith('sudoku-browser-')) {
      await rm(profile, { recursive: true, force: true, maxRetries: 3 });
    }
  }
});

test('restores a paused timer after killing an isolated Chrome process', { timeout: 30000 }, async () => {
  const temp = resolve(tmpdir());
  const profile = await mkdtemp(join(temp, 'sudoku-crash-'));
  let context;
  try {
    const options = { channel: 'chrome', args: ['--disable-breakpad', '--disable-crash-reporter'] };
    context = configure(await chromium.launchPersistentContext(profile, options));
    await context.addInitScript(() => {
      const put = IDBObjectStore.prototype.put;
      window.savedKeys = [];
      IDBObjectStore.prototype.put = function (value, key) {
        window.savedKeys.push(key);
        return put.call(this, value, key);
      };
    });
    const page = await context.newPage();
    await load(page);
    await controlled(page);
    const game = await start(page, levels[0]);
    assert.ok(game.clock);
    const before = await page.evaluate(() => [...window.savedKeys]);
    await delay(2200);
    assert.deepEqual(await page.evaluate(() => window.savedKeys), before);
    await poll(async () => Boolean(await persisted(page, 'clock')), 'The active clock was not checkpointed');
    let checkpoint = await persisted(page, 'clock');
    assert.deepEqual(await page.evaluate(() => window.savedKeys), [...before, 'clock']);
    assert.equal(checkpoint.gameId, game.id);
    assert.ok(checkpoint.elapsedMs >= 5000);
    assert.equal((await persisted(page)).game.elapsedMs, game.elapsedMs);

    const session = await context.newCDPSession(page);
    const closed = context.waitForEvent('close', { timeout: 8000 });
    // This terminates the browser process without dispatching pagehide.
    await Promise.all([closed, session.send('Browser.crash').catch(() => {})]);
    context = undefined;
    await delay(2200);

    context = configure(await chromium.launchPersistentContext(profile, options));
    const recovered = await context.newPage();
    await load(recovered);
    const saved = (await persisted(recovered)).game;
    assert.equal(saved.id, game.id);
    assert.equal(saved.clock, null);
    assert.equal(saved.paused, true);
    assert.equal(saved.elapsedMs, checkpoint.elapsedMs);
    await action(recovered, 'continue').click();
    await recovered.locator('[data-paused]:visible').waitFor();
    const stopped = await action(recovered, 'pause').innerText();
    await delay(1150);
    assert.equal(await action(recovered, 'pause').innerText(), stopped);
    await resumeIfPaused(recovered);
    const resumed = (await persisted(recovered)).game;
    assert.equal(resumed.elapsedMs, checkpoint.elapsedMs);
    assert.notEqual(resumed.clock.owner, game.clock.owner);
    await poll(async () => !(await action(recovered, 'pause').innerText()).startsWith(stopped.slice(0, 5)),
      'The restored clock did not continue from its checkpoint');
  } finally {
    await context?.close();
    if (dirname(profile) === temp && basename(profile).startsWith('sudoku-crash-')) {
      await rm(profile, { recursive: true, force: true, maxRetries: 3 });
    }
  }
});
