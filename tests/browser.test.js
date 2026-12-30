/* Clicks through the website in a real browser. Run with "npm run test:browser".
   It uses the Chrome that is installed on this computer (or the one in the CHROME setting).
   SimC is replaced by the stand-in, so a whole search takes seconds. */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright-core');
const { serve } = require('./server.js');
const { standIn } = require('./stand-in.js');

const SITE = path.join(__dirname, '..', 'site');
const season = JSON.parse(fs.readFileSync(path.join(SITE, 'season.json'), 'utf8'));
let site;
let browser;

before(async () => {
  site = await serve(SITE);
  const where = process.env.CHROME ? { executablePath: process.env.CHROME } : { channel: 'chrome' };
  browser = await chromium.launch(where);
});
after(async () => {
  await browser?.close();
  site?.close();
});

/* Replaces the worker that runs SimC. "holdBatches" makes it stop answering, so a test can press buttons. */
function fakeWorker() {
  window.holdBatches = false;
  window.workersOpen = 0;
  window.Worker = class {
    constructor() {
      window.workersOpen += 1;
    }
    async postMessage({ input }) {
      const answer = await window.askStandIn(input);
      if (this.ended || window.holdBatches) return;
      this.onmessage({ data: { progress: 1 } });
      this.onmessage({ data: { done: answer } });
    }
    terminate() {
      if (!this.ended) window.workersOpen -= 1;
      this.ended = true;
    }
  };
}

async function openPage({ realWorker = false } = {}) {
  const context = await browser.newContext({ viewport: { width: 1366, height: 850 } });
  const page = await context.newPage();
  const problems = [];
  const outside = [];
  page.on('pageerror', (error) => problems.push(error.message));
  page.on('console', (message) => message.type() === 'error' && problems.push(message.text()));
  page.on('dialog', (dialog) => dialog.accept());
  context.on('request', (request) => {
    if (/^https?:/.test(request.url()) && !request.url().startsWith(site.address))
      outside.push(request.url());
  });
  if (!realWorker) {
    await page.exposeFunction('askStandIn', (input) => standIn(season).sim(input, 0, () => {}));
    await page.addInitScript(fakeWorker);
  }
  await page.goto(site.address);
  await page.waitForSelector('#setup:not([hidden])');
  return { context, page, problems, outside };
}
const finish = ({ problems, outside, context }) => {
  assert.deepEqual(problems, []);
  assert.deepEqual(outside, [], 'the page contacted another website');
  return context.close();
};

test('a whole search: setup, result, every slot, saved result, delete', async () => {
  const tab = await openPage();
  const { page } = tab;
  await page.click('#start');
  await page.waitForSelector('#res:not([hidden])', { timeout: 60000 });
  assert.equal(await page.innerText('#s-h'), 'Best gear found');
  assert.equal(await page.isVisible('#unsaved'), false);
  for (const slot of await page.locator('#d-res .sl').all()) {
    await slot.click();
    assert.equal(await slot.getAttribute('aria-pressed'), 'true');
    const name = await slot.locator('b').innerText();
    assert.equal(await page.innerText('#det h3'), name);
  }
  const dps = await page.innerText('#d-res .orb strong');

  await page.reload();
  await page.waitForSelector('#setup:not([hidden])');
  await page.click('#last');
  assert.equal(await page.innerText('#d-res .orb strong'), dps, 'the saved result is different');

  await page.click('#del');
  assert.match(await page.innerText('#del-q'), /the 1 saved result/);
  await page.click('#del-yes');
  assert.equal(await page.innerText('#del-said'), 'Deleted.');
  await page.click('#again');
  assert.equal(await page.isVisible('#last'), false);
  await finish(tab);
});

test('pause, resume and stop', async () => {
  const tab = await openPage();
  const { page } = tab;
  await page.evaluate(() => (window.holdBatches = true));
  await page.click('#start');
  await page.waitForSelector('#run:not([hidden])', { timeout: 60000 });
  await page.click('#pause');
  assert.equal(await page.innerText('#r-h'), 'Paused');
  assert.equal(await page.evaluate(() => window.workersOpen), 0, 'SimC still runs during a pause');
  await page.click('#pause');
  assert.equal(await page.innerText('#r-h'), 'Starting');
  assert.equal(await page.evaluate(() => window.workersOpen), 1);
  await page.click('#stop');
  await page.click('#stopn');
  assert.equal(await page.isVisible('#stopq'), false);
  await page.evaluate(() => (window.holdBatches = false));
  await page.click('#stop');
  await page.click('#stopy');
  await page.waitForSelector('#res:not([hidden])', { timeout: 60000 });
  assert.equal(await page.innerText('#s-h'), 'Stopped early: best so far');
  await finish(tab);
});

test('Start is off, with the reason, when the setup is not possible', async () => {
  const tab = await openPage();
  const { page } = tab;
  const reason = async () => [await page.isEnabled('#start'), await page.innerText('#sum')];
  await page.fill('#f-t', '0');
  assert.deepEqual(await reason(), [false, 'Enter 1 to 20 enemies']);
  await page.fill('#f-t', '3');
  await page.fill('#f-l', '0:10');
  assert.deepEqual(await reason(), [false, 'Enter a fight length from 0:30 to 30:00']);
  await page.fill('#f-l', '4:30');
  for (const box of await page.locator('[data-source]').all()) await box.uncheck();
  assert.deepEqual(await reason(), [false, 'Pick at least one loot source']);
  await page.locator('[data-source]').first().check();
  assert.deepEqual(await reason(), [true, "San'layn, 3 enemies, 4:30. Quick search"]);
  await finish(tab);
});

test('the visitor is told when a result cannot be saved', async () => {
  const tab = await openPage();
  const { page } = tab;
  await page.evaluate(() => {
    Storage.prototype.setItem = () => {
      throw new Error('full');
    };
  });
  await page.click('#start');
  await page.waitForSelector('#res:not([hidden])', { timeout: 60000 });
  assert.match(await page.innerText('#unsaved'), /could not be saved/);
  await finish(tab);
});

test('no internet, and an update of the website, are explained at Start', async () => {
  const tab = await openPage();
  const { page, context, problems } = tab;
  const bar = (text) => page.waitForSelector(`#sum:has-text("${text}")`, { timeout: 60000 });
  await context.setOffline(true);
  await page.click('#start');
  await bar('Check your internet connection');
  await context.setOffline(false);
  problems.length = 0; /* the browser reports the failed downloads itself */
  await context.route('**/version.txt', (route) => route.fulfill({ body: '999.0' }));
  await page.click('#start');
  await bar('Refresh the page');
  await finish(tab);
});

test('dangerous text in a saved result does not run', async () => {
  const tab = await openPage();
  const { page } = tab;
  await page.click('#start');
  await page.waitForSelector('#res:not([hidden])', { timeout: 60000 });
  await page.evaluate(() => {
    const runs = JSON.parse(localStorage.getItem('tank-bis-runs'));
    const poison = (value) => {
      if (typeof value === 'string') return `${value}<img class="bad" src="x">`;
      if (Array.isArray(value)) return value.map(poison);
      if (value && typeof value === 'object')
        return Object.fromEntries(Object.entries(value).map(([name, inner]) => [name, poison(inner)]));
      return value;
    };
    for (const part of ['gear', 'baseline', 'alts', 'simc', 'warnings'])
      runs[0][part] = poison(runs[0][part]);
    localStorage.setItem('tank-bis-runs', JSON.stringify(runs));
  });
  await page.reload();
  await page.waitForSelector('#setup:not([hidden])');
  await page.click('#last');
  for (const slot of await page.locator('#d-res .sl').all()) await slot.click();
  assert.equal(await page.locator('.bad').count(), 0);
  await finish(tab);
});

test('the page fits on a phone', async () => {
  const tab = await openPage();
  await tab.page.setViewportSize({ width: 390, height: 800 });
  const tooWide = await tab.page.evaluate(() => document.documentElement.scrollWidth > innerWidth);
  assert.equal(tooWide, false);
  await finish(tab);
});

test('the real SimC starts in the browser and a pause ends it', { timeout: 300000 }, async () => {
  const tab = await openPage({ realWorker: true });
  const { page } = tab;
  await page.fill('#f-l', '0:30');
  await page.click('#start');
  await page.waitForSelector('#d-run .orb', { timeout: 60000 });
  await page.waitForSelector('#d-run .o1:has-text("DPS so far")', { timeout: 240000 });
  await page.click('#pause');
  /* the browser needs a moment to close SimC's threads */
  const giveUp = Date.now() + 10000;
  while (page.workers().length && Date.now() < giveUp) await page.waitForTimeout(50);
  assert.equal(page.workers().length, 0, 'SimC still runs during a pause');
  await finish(tab);
});
