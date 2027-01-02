/* Clicks through the website in a real browser. Run with "npm run test:browser".
   It uses the Chrome that is installed on this computer (or the one in the CHROME setting).
   SimC is replaced by the stand-in, so a whole search takes seconds. */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright-core');
const { serve } = require('./server.js');
const { seasonFor } = require('../site/search.js');
const { standIn, readItem, readSets } = require('./stand-in.js');

const SITE = path.join(__dirname, '..', 'site');
const allSpecs = JSON.parse(fs.readFileSync(path.join(SITE, 'season.json'), 'utf8'));
const season = seasonFor(allSpecs, 'blood');
const paladin = seasonFor(allSpecs, 'protection_paladin');
const warrior = seasonFor(allSpecs, 'protection_warrior');
/* the season data for the class in this input for SimC */
const SEASONS = {
  deathknight: season,
  paladin,
  warrior,
  demonhunter: seasonFor(allSpecs, 'vengeance'),
  druid: seasonFor(allSpecs, 'guardian'),
  monk: seasonFor(allSpecs, 'brewmaster'),
};
const seasonOf = (input) => SEASONS[/^(deathknight|paladin|warrior|demonhunter|druid|monk)=/m.exec(input)[1]];
const readProfile = (file) => fs.readFileSync(path.join(SITE, file), 'utf8');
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

const asked = []; /* everything the stand-in was asked */

/* Replaces the worker that runs SimC. A test can make it stop answering ("holdBatches", or "holdAfter" a
   number of batches) or fail ("failAfter"). */
function fakeWorker() {
  window.holdBatches = false;
  window.workersOpen = 0;
  window.batches = 0;
  window.Worker = class {
    constructor() {
      window.workersOpen += 1;
    }
    async postMessage({ input }) {
      window.batches += 1;
      if (window.holdAfter && window.batches > window.holdAfter) return;
      if (window.failAfter && window.batches > window.failAfter)
        return this.onmessage({ data: { error: window.problem || 'made-up problem' } });
      /* several runs: one of them can fail, or like another weapon best */
      const nr = Number(/Run (\d+) of/.exec(document.getElementById('r-h').textContent)?.[1]);
      if (window.failRuns?.includes(nr)) return this.onmessage({ data: { error: 'made-up problem' } });
      const answer = await window.askStandIn(input, window.liked?.[nr] || '');
      if (this.ended || window.holdBatches) return;
      this.onmessage({ data: { progress: 1 } });
      this.onmessage({ data: { done: answer } });
      this.terminate(); /* the real one ends itself after a finished batch */
    }
    terminate() {
      if (!this.ended) window.workersOpen -= 1;
      this.ended = true;
    }
  };
}

/* the same way a visitor does it */
const pickTank = (page, id = 'blood') => page.click(`#tanks [data-tank=${id}]`);
async function pickRace(page, id = 'orc') {
  await page.click('#race');
  await page.click(`#race-list [data-race=${id}]`);
}

async function openPage({ realWorker = false, race = 'orc', tank = 'blood' } = {}) {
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
    await page.exposeFunction('askStandIn', async (input, liked) => {
      asked.push(input);
      if (liked) {
        const answer = await standIn(seasonOf(input)).sim(input, 0, () => {});
        const { reference, others } = readSets(input);
        const bonus = (set) => (readItem(set.main_hand).id === liked ? 5000 : 0);
        answer.json.sim.players[0].collected_data.dps.mean += bonus(reference);
        others.forEach(([, set], index) => (answer.json.sim.profilesets.results[index].mean += bonus(set)));
        return answer;
      }
      return standIn(seasonOf(input)).sim(input, 0, () => {});
    });
    await page.addInitScript(fakeWorker);
  }
  await page.goto(site.address);
  await page.waitForSelector('#setup:not([hidden])');
  if (tank) await pickTank(page, tank);
  if (tank && race) await pickRace(page, race);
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
  assert.deepEqual(await reason(), [true, "Orc, San'layn, 3 enemies, 4:30. Quick search"]);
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
    for (const part of ['gear', 'baseline', 'alts', 'seconds', 'simc', 'warnings'])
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

/* Runs a search until "count" batches are saved, and then closes the tab. */
async function closeInTheMiddle(page, count) {
  await page.evaluate((batches) => (window.holdAfter = batches), count);
  await page.click('#start');
  await page.waitForSelector('#run:not([hidden])', { timeout: 60000 });
  const saved = () => JSON.parse(localStorage.getItem('bis-finder-unfinished'))?.answers.length || 0;
  while ((await page.evaluate(saved)) < count) await page.waitForTimeout(20);
  await page.close({ runBeforeUnload: false });
}
async function secondTab({ context }) {
  const page = await context.newPage();
  await page.exposeFunction('askStandIn', (input) => {
    asked.push(input);
    return standIn(season).sim(input, 0, () => {});
  });
  await page.addInitScript(fakeWorker);
  await page.goto(site.address);
  await page.waitForSelector('#setup:not([hidden])');
  return page;
}
const savedResult = (page) =>
  page.evaluate(() => {
    const { id, date, minutes, ...rest } = JSON.parse(localStorage.getItem('tank-bis-runs'))[0];
    return rest;
  });

test('a closed search continues, asks nothing twice, and ends the same', async () => {
  /* the same search without closing the tab, to compare with */
  const whole = await openPage();
  asked.length = 0;
  await whole.page.click('#start');
  await whole.page.waitForSelector('#res:not([hidden])', { timeout: 60000 });
  const expected = await savedResult(whole.page);
  const questions = [...asked];
  await finish(whole);

  for (const count of [1, 17, 60]) {
    const tab = await openPage();
    await closeInTheMiddle(tab.page, count);
    asked.length = 0;
    const page = await secondTab(tab);
    await page.waitForSelector('#cont:not([hidden])');
    assert.match(
      await page.innerText('#cont-t'),
      /^Blood Death Knight, Orc, San'layn, Single target, 5:00\. Quick search/,
    );
    await page.click('#cont-y');
    await page.waitForSelector('#res:not([hidden])', { timeout: 60000 });
    assert.deepEqual(await savedResult(page), expected, `closed after ${count} batches`);
    assert.deepEqual([...asked], questions.slice(count), `closed after ${count} batches`);
    await page.click('#again');
    await page.waitForTimeout(300);
    assert.equal(await page.isVisible('#cont'), false, 'a finished search is still offered');
    await finish(tab);
  }
});

test('a search in one tab is not offered in another tab', async () => {
  const tab = await openPage();
  await tab.page.evaluate(() => (window.holdAfter = 3));
  await tab.page.click('#start');
  await tab.page.waitForSelector('#d-run .orb', { timeout: 60000 });
  const other = await secondTab(tab);
  await other.waitForTimeout(1500);
  assert.equal(await other.isVisible('#cont'), false);
  await other.evaluate(() => (window.holdAfter = 0));
  await pickTank(other);
  await pickRace(other);
  await other.click('#start');
  await other.waitForSelector('#run:not([hidden])', { timeout: 60000 });
  assert.match(await other.textContent('#r-close'), /cannot be continued/);
  await finish(tab);
});

test('an unfinished search from an older version is not used', async () => {
  const tab = await openPage();
  await closeInTheMiddle(tab.page, 5);
  await tab.context.addInitScript(() => {
    const search = JSON.parse(localStorage.getItem('bis-finder-unfinished'));
    if (search) localStorage.setItem('bis-finder-unfinished', JSON.stringify({ ...search, version: '0.1' }));
  });
  /* the oldest searches have no race: they must be explained too, not silently disappear */
  await tab.context.addInitScript(() => {
    const search = JSON.parse(localStorage.getItem('bis-finder-unfinished'));
    if (!search) return;
    delete search.settings.race;
    localStorage.setItem('bis-finder-unfinished', JSON.stringify(search));
  });
  const page = await secondTab(tab);
  await page.waitForSelector('#cont-old:not([hidden])');
  assert.equal(await page.isVisible('#cont'), false);
  assert.equal(await page.evaluate(() => localStorage.getItem('bis-finder-unfinished')), null);
  await finish(tab);
});

test('a damaged or changed unfinished search is thrown away', async () => {
  const tab = await openPage();
  await closeInTheMiddle(tab.page, 5);
  const page = await secondTab(tab);
  await page.waitForSelector('#cont:not([hidden])');
  const damaged = await page.evaluate(async () => {
    const name = 'bis-finder-unfinished';
    const good = localStorage.getItem(name);
    const changes = {
      'text instead of DPS': (search) => (search.answers[1].json.sim.profilesets.results[0].mean = '<b>'),
      'extra SimC options': (search) => (search.settings.length = '300\noutput=/x'),
      'extra SimC options as a race': (search) => (search.settings.race = 'orc\noutput=/x'),
      'unknown build': (search) => (search.settings.build = 'toString'),
      'no answers': (search) => delete search.answers,
    };
    const accepted = [];
    for (const [what, change] of Object.entries(changes)) {
      const search = JSON.parse(good);
      change(search);
      localStorage.setItem(name, JSON.stringify(search));
      if (await Engine.unfinished()) accepted.push(what);
    }
    localStorage.setItem(name, '{broken');
    if (await Engine.unfinished()) accepted.push('not even JSON');
    return accepted;
  });
  assert.deepEqual(damaged, []);
  await finish(tab);
});

test('deleting also deletes the unfinished search', async () => {
  const tab = await openPage();
  await closeInTheMiddle(tab.page, 2);
  const page = await secondTab(tab);
  await page.waitForSelector('#cont:not([hidden])');
  await page.click('#del');
  assert.match(await page.innerText('#del-q'), /^Delete the unfinished search\?/);
  await page.click('#del-yes');
  assert.equal(await page.isVisible('#cont'), false);
  assert.equal(await page.evaluate(() => localStorage.length), 0);
  await finish(tab);
});

test('a SimC problem does not lose the search', async () => {
  const tab = await openPage();
  const { page } = tab;
  await page.evaluate(() => (window.failAfter = 4));
  await page.click('#start');
  await page.waitForSelector('#err:not([hidden])', { timeout: 60000 });
  await page.waitForSelector('#cont:not([hidden])');
  await page.evaluate(() => (window.failAfter = 0));
  await page.click('#cont-y');
  await page.waitForSelector('#res:not([hidden])', { timeout: 60000 });
  assert.equal(await page.isVisible('#err'), false);
  await finish(tab);
});

test('two sets that tie: the page shows one at a time', async () => {
  const tab = await openPage();
  const { page } = tab;
  await page.click('#start');
  await page.waitForSelector('#res:not([hidden])', { timeout: 60000 });
  await page.evaluate(() => {
    const runs = JSON.parse(localStorage.getItem('tank-bis-runs'));
    const { gear, alts, tier, kept } = runs[0];
    const flask = { ...gear.flask, n: 'Other Flask' };
    runs[0].second = {
      dps: 123456,
      err: 99,
      gear: { ...gear, flask },
      alts,
      tier,
      kept,
      paste: 'second set',
    };
    localStorage.setItem('tank-bis-runs', JSON.stringify(runs));
  });
  await page.reload();
  await page.click('#last');
  const flask = () => page.innerText('#d-res [data-slot=flask] b');
  const first = await flask();
  assert.notEqual(first, 'Other Flask');
  assert.match(await page.innerText('#two-t'), /Set 2 uses Other Flask/);
  await page.click('#pick-set [data-set="2"]');
  assert.equal(await flask(), 'Other Flask');
  assert.equal(await page.innerText('#d-res .orb strong'), '123,456');
  await page.click('#pick-set [data-set="1"]');
  assert.equal(await flask(), first);
  await finish(tab);
});

test('the second item of a slot, the note about mixing, and every option', async () => {
  const tab = await openPage();
  const { page } = tab;
  await page.click('#start');
  await page.waitForSelector('#res:not([hidden])', { timeout: 60000 });
  assert.equal(await page.isVisible('#mix'), true);
  await page.click('#d-res [data-slot=back]');
  assert.match(await page.innerText('#det'), /Every other option/);
  assert.ok((await page.locator('#det .alt').count()) > 5);
  await page.evaluate(() => {
    const runs = JSON.parse(localStorage.getItem('tank-bis-runs'));
    const [option] = runs[0].alts.back;
    Object.assign(option, { close: true, d: 0 });
    delete option.also;
    runs[0].seconds = { back: { ...option, n: option.n } };
    runs[0].mixes = { count: 2, worst: 298, tie: false };
    localStorage.setItem('tank-bis-runs', JSON.stringify(runs));
  });
  await page.reload();
  await page.click('#last');
  assert.match(await page.innerText('#mix'), /^1 slot has a second item.*about 298 DPS \(0\.2%\)/);
  const back = page.locator('#d-res [data-slot=back]');
  assert.equal(await back.locator('.ic').count(), 2, 'the second item has its own icon');
  assert.match(await back.innerText(), /\nor\n/);
  /* flask, potion, runes and gems are not gear, so they are below it */
  const extras = await page
    .locator('#d-res .extras .sl')
    .evaluateAll((slots) => slots.map((slot) => slot.dataset.slot));
  assert.deepEqual(extras, ['flask', 'potion', 'runes', 'gems']);
  /* like the character sheet: hands at the top right, the weapon at the bottom left */
  const side = (number) =>
    page
      .locator(`#d-res .col >> nth=${number}`)
      .locator('.sl')
      .evaluateAll((slots) => slots.map((slot) => slot.dataset.slot));
  assert.equal((await side(0)).at(-1), 'main_hand');
  assert.equal((await side(1))[0], 'hands');
  assert.equal(await page.locator('#d-res [data-slot=off_hand]').count(), 0, 'Blood has no off hand');
  await page.setViewportSize({ width: 390, height: 800 });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
  await page.setViewportSize({ width: 1366, height: 850 });
  await page.click('#d-res [data-slot=back]');
  assert.equal(await page.locator('#det .tie').first().innerText(), 'Also BiS');
  /* results from before version 0.12 */
  await page.evaluate(() => {
    const runs = JSON.parse(localStorage.getItem('tank-bis-runs'));
    for (const part of ['seconds', 'mixes', 'rough']) delete runs[0][part];
    localStorage.setItem('tank-bis-runs', JSON.stringify(runs));
  });
  await page.reload();
  await page.click('#last');
  assert.equal(await page.isVisible('#mix'), false);
  assert.match(await page.innerText('#det'), /Closest rivals/);
  await finish(tab);
});

test('"Good enough": swap, estimate, sim, copy, undo', async () => {
  const tab = await openPage();
  const { page } = tab;
  await tab.context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.click('#start');
  await page.waitForSelector('#res:not([hidden])', { timeout: 60000 });
  assert.ok((await page.locator('#bars-l button').count()) >= 14);
  await page.click('#mode-mine');
  assert.equal(await page.isDisabled('[data-my=sim]'), true, 'nothing is swapped yet');
  await page.click('#d-res [data-slot=back]');
  const choice = page.locator('#det input:not(:checked):not(:disabled)').nth(2);
  const key = await choice.getAttribute('value');
  await page.click(`#det input[value="${key}"]`);
  const chosen = () => page.evaluate(() => document.querySelector('#det input:checked').value);
  assert.equal(await chosen(), key);
  assert.equal(await page.innerText('#d-res .o1'), 'estimate');
  assert.equal(await page.locator('#d-res .sl.mine').count(), 1);
  assert.match(await page.innerText('#mix'), /^1 swap\. /);

  /* the text for Raidbots has the swapped item, also before the sim */
  await page.click('#copy');
  await page.waitForSelector('#copy:has-text("Copied")');
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  assert.match(copied, new RegExp(`^back=,id=${key.split('/')[0]}`, 'm'));

  await page.click('[data-my=sim]');
  await page.waitForSelector('#d-res .o1:has-text("DPS, ±")', { timeout: 60000 });
  assert.match(await page.innerText('#d-res .o2'), /True BiS/);
  /* another swap makes it an estimate again */
  await page.click('#d-res [data-slot=trinket1]');
  await page.locator('#det input:not(:checked):not(:disabled)').first().click();
  assert.equal(await page.innerText('#d-res .o1'), 'estimate');

  /* cancel, and New search during a sim */
  await page.evaluate(() => (window.holdBatches = true));
  await page.click('[data-my=sim]');
  await page.click('[data-my=cancel]');
  await page.waitForSelector('[data-my=sim]');
  assert.equal(await page.evaluate(() => window.workersOpen), 0);
  await page.click('[data-my=undo]');
  assert.equal(await page.locator('#d-res .sl.mine').count(), 0);
  await page.click('#mode [data-mode=best]');
  assert.match(await page.innerText('#d-res .o1'), /^DPS/);
  await finish(tab);
});

test('"Compare with my gear": a problem is explained, good text gives a number', async () => {
  const tab = await openPage();
  const { page } = tab;
  await page.click('#start');
  await page.waitForSelector('#res:not([hidden])', { timeout: 60000 });
  const saved = await page.evaluate(() => JSON.stringify(localStorage));
  await page.fill('#cmp-t', 'hello <img src=x>');
  await page.click('#cmp-go');
  assert.match(await page.innerText('#cmp-out'), /no gear in this text/);
  await page.fill('#cmp-t', fs.readFileSync(path.join(SITE, season.profiles.sanlayn), 'utf8'));
  await page.click('#cmp-go');
  await page.waitForSelector('#cmp-out:has-text("Your gear:")', { timeout: 60000 });
  assert.match(await page.innerText('#cmp-out'), /does not say what to upgrade/);
  /* nothing of it is kept */
  assert.equal(await page.evaluate(() => JSON.stringify(localStorage)), saved);
  await page.setViewportSize({ width: 390, height: 800 });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
  await finish(tab);
});

test('"Good enough" is off for older results', async () => {
  const tab = await openPage();
  const { page } = tab;
  await page.click('#start');
  await page.waitForSelector('#res:not([hidden])', { timeout: 60000 });
  await page.evaluate(() => {
    const runs = JSON.parse(localStorage.getItem('tank-bis-runs'));
    for (const item of Object.values(runs[0].gear)) delete item.k;
    localStorage.setItem('tank-bis-runs', JSON.stringify(runs));
  });
  await page.reload();
  await page.click('#last');
  assert.equal(await page.isDisabled('#mode-mine'), true);
  assert.equal(await page.isVisible('#cmp'), false);
  await finish(tab);
});

test('the orb never drops, and every starting point is shown', async () => {
  const tab = await openPage();
  const { page } = tab;
  await page.evaluate(() => {
    window.levels = [];
    const states = (window.seenStates = new Set());
    new MutationObserver(() => {
      const style = document.querySelector('#d-run .fill')?.style.transform;
      if (style) window.levels.push(100 - parseFloat(style.slice('translateY('.length)));
      for (const box of document.querySelectorAll('#starts div')) states.add(box.textContent);
    }).observe(document.querySelector('#run'), { subtree: true, childList: true, attributes: true });
  });
  await page.click('#start');
  await page.waitForSelector('#res:not([hidden])', { timeout: 60000 });
  const { levels, names } = await page.evaluate(() => ({
    levels: window.levels,
    names: [...window.seenStates].filter((text) => text.includes('Working on it')).length,
  }));
  assert.ok(levels.length > 20);
  levels.forEach((level, index) => assert.ok(!index || level >= levels[index - 1] - 0.01, 'the orb dropped'));
  /* full, but with room for the moving wave on top */
  assert.ok(levels.at(-1) >= 90 && levels.at(-1) <= 94, String(levels.at(-1)));
  assert.ok(names >= 4, 'not every starting point was shown');
  await finish(tab);
});

test('pasted talents: wrong ones are explained, right ones are used', async () => {
  const tab = await openPage();
  const { page } = tab;
  const profile = fs.readFileSync(path.join(SITE, season.profiles.deathbringer), 'utf8');
  const talents = /^talents=(\S+)/m.exec(profile)[1];
  assert.equal(await page.isVisible('#own-t'), false);
  await page.click('#builds [data-value=mine]');
  assert.equal(await page.isEnabled('#start'), false);
  await page.fill('#own-t', 'something else');
  assert.match(await page.innerText('#own-s'), /not a talent string/);
  await page.fill('#own-t', talents);
  assert.match(await page.innerText('#own-s'), /^Deathbringer talents/);
  assert.equal(
    await page.innerText('#sum'),
    'Orc, Deathbringer with your talents, Single target, 5:00. Quick search',
  );
  asked.length = 0;
  await page.click('#start');
  await page.waitForSelector('#res:not([hidden])', { timeout: 60000 });
  assert.ok(asked.every((input) => input.includes('talents=' + talents)));
  assert.match(await page.innerText('#s-s'), /Deathbringer with your talents/);
  await finish(tab);
});

/* Fills the storage with made-up runs, newest first. */
async function withPastRuns(count) {
  const tab = await openPage();
  await tab.page.click('#start');
  await tab.page.waitForSelector('#res:not([hidden])', { timeout: 60000 });
  await tab.page.evaluate((total) => {
    const [first] = JSON.parse(localStorage.getItem('tank-bis-runs'));
    const runs = Array.from({ length: total }, (_, index) => ({
      ...first,
      id: 'run' + index,
      dps: 150000 - index,
    }));
    localStorage.setItem('tank-bis-runs', JSON.stringify(runs));
  }, count);
  await tab.page.click('#tab-past');
  return tab;
}
const row = (page, index) => page.locator('#runs li').nth(index);

test('past runs: open, rename, keep and delete', async () => {
  const tab = await withPastRuns(3);
  const { page } = tab;
  assert.equal(await page.locator('#runs li').count(), 3);
  await row(page, 1).locator('.open').click();
  assert.equal(await page.innerText('#d-res .orb strong'), '149,999');
  await page.click('#tab-past');

  await row(page, 1).locator('[data-action=rename]').click();
  await page.keyboard.type('My <b>raid</b> set');
  await page.keyboard.press('Enter');
  assert.equal(await row(page, 1).locator('.open > b').innerText(), 'My <b>raid</b> set');
  await row(page, 1).locator('[data-action=keep]').click();
  assert.equal(await row(page, 1).locator('[data-action=keep]').getAttribute('aria-pressed'), 'true');

  await row(page, 0).locator('[data-action=delete]').click();
  await row(page, 0).locator('[data-action=close]').click();
  assert.equal(await page.locator('#runs li').count(), 3);
  await row(page, 0).locator('[data-action=delete]').click();
  await row(page, 0).locator('[data-action=delete-yes]').click();
  assert.equal(await page.locator('#runs li').count(), 2);

  await page.reload();
  await page.click('#topast');
  assert.equal(await row(page, 0).locator('.open > b').innerText(), 'My <b>raid</b> set');
  assert.equal(await page.isDisabled('#tab-res'), true);
  await finish(tab);
});

test('only the oldest run without "Keep" makes way for a new one', async () => {
  const tab = await withPastRuns(20);
  const { page } = tab;
  await row(page, 19).locator('[data-action=keep]').click();
  await row(page, 18).locator('[data-action=keep]').click();
  const ids = () =>
    page.evaluate(() => JSON.parse(localStorage.getItem('tank-bis-runs')).map(({ id }) => id));
  const search = async () => {
    await page.click('#past-new');
    await page.click('#start');
    await page.waitForSelector('#res:not([hidden])', { timeout: 60000 });
    await page.click('#tab-past');
  };
  await search();
  await search();
  assert.equal((await ids()).length, 22, '20, and the 2 that are kept');
  await search();
  const left = await ids();
  assert.equal(left.length, 22);
  assert.ok(left.includes('run19') && left.includes('run18'), 'a kept run was deleted');
  assert.ok(!left.includes('run17'), 'the oldest run was not deleted');
  await finish(tab);
});

test('Start waits for a race, and the race reaches every sim and the result', async () => {
  const tab = await openPage({ race: null });
  const { page } = tab;
  assert.equal(await page.isEnabled('#start'), false);
  assert.equal(await page.innerText('#sum'), 'Pick your race to start');
  assert.equal(await page.isVisible('#race-n'), false);
  await pickRace(page, 'vulpera');
  assert.equal(await page.isEnabled('#start'), true);
  assert.match(await page.innerText('#race-n'), /Vulpera may come out a little too low.*Bag of Tricks/);
  asked.length = 0;
  await page.click('#start');
  await page.waitForSelector('#res:not([hidden])', { timeout: 60000 });
  assert.ok(asked.length > 10 && asked.every((input) => /^race=vulpera$/m.test(input)));
  assert.match(await page.innerText('#s-s'), /Vulpera, San'layn, Single target, 5:00\./);

  /* results from before races were a choice: the race comes from the text for Raidbots */
  await page.evaluate(() => {
    const runs = JSON.parse(localStorage.getItem('tank-bis-runs'));
    delete runs[0].race;
    runs[0].paste = runs[0].paste.replace('race=vulpera', 'race=mechagnome');
    localStorage.setItem('tank-bis-runs', JSON.stringify(runs));
  });
  assert.equal(await page.isVisible('#d-res [data-slot=runes]'), true);
  assert.match(await page.innerText('#d-res .o2'), /vs a plain set/);
  assert.match(await page.textContent('#base-t'), /^Your baseline is a plain set/);
  await page.click('#d-res [data-slot=legs]');
  assert.match(await page.innerText('#det'), /Blood Knight's Armor Kit does the same damage/);
  await page.click('#d-res [data-slot=gems]');
  assert.match(await page.innerText('#det'), /Diamond[^]*fewest different gems/);
  await page.click('#d-res [data-slot=runes]');
  assert.match(await page.innerText('#det'), /Rune of [^]*Critical Mass[^]*Defense[^]*Your choice/);
  assert.doesNotMatch(await page.innerText('#det'), /Wowhead/, 'runes have no item page');
  /* results from before version 0.10 have no runes on the board */
  await page.evaluate(() => {
    const runs = JSON.parse(localStorage.getItem('tank-bis-runs'));
    for (const part of ['gear', 'baseline', 'alts']) {
      delete runs[0][part].runes;
      delete runs[0][part].gems;
    }
    delete runs[0].plain;
    localStorage.setItem('tank-bis-runs', JSON.stringify(runs));
  });
  await page.reload();
  assert.equal(await page.innerText('#race'), 'Pick your race', 'the race is not remembered');
  await page.click('#topast');
  assert.match(await row(page, 0).innerText(), /^Blood Death Knight, Mechagnome, San'layn/);
  await row(page, 0).locator('.open').click();
  assert.equal(await page.locator('#d-res .sl').count(), 17);
  assert.match(await page.innerText('#d-res .o2'), /SimC's set/);
  assert.match(await page.textContent('#base-t'), /older run/);
  await finish(tab);
});

test('the race list works with only a keyboard', async () => {
  const tab = await openPage({ race: null });
  const { page } = tab;
  const press = async (...keys) => {
    for (const key of keys) await page.keyboard.press(key);
  };
  const marked = () =>
    page.evaluate(() => {
      const id = document.querySelector('#race').getAttribute('aria-activedescendant');
      return id && document.getElementById(id).textContent;
    });
  const isOpen = () => page.isVisible('#race-list');
  await page.focus('#f-l');
  await press('Tab');
  assert.equal(await page.evaluate(() => document.activeElement.id), 'race');
  await press('Enter');
  assert.equal(await isOpen(), true);
  assert.equal(await marked(), 'Dark Iron Dwarf');
  await press('ArrowDown', 'ArrowRight');
  assert.equal(await marked(), 'Goblin');
  await press('ArrowLeft');
  assert.equal(await marked(), 'Draenei');
  await press('End');
  assert.equal(await marked(), 'Pandaren');
  await press('ArrowDown', 'ArrowRight');
  assert.equal(await marked(), 'Pandaren');
  await press('Escape');
  assert.equal(await isOpen(), false);
  assert.equal(await page.isEnabled('#start'), false, 'Escape picked a race');

  await page.keyboard.type('vu');
  assert.equal(await marked(), 'Vulpera');
  await press('Tab');
  assert.equal(await isOpen(), false);
  assert.equal(await page.isEnabled('#start'), false, 'Tab picked a race');
  await page.focus('#race');
  await page.keyboard.type('dw');
  assert.equal(await marked(), 'Dwarf');
  await press('Escape');
  await page.keyboard.type('blood e');
  assert.equal(await marked(), 'Blood Elf');
  await press('Enter');
  assert.equal(await page.innerText('#race'), 'Blood Elf');
  await press('Space');
  assert.equal(await page.getAttribute('#race-list [aria-selected=true]', 'data-race'), 'blood_elf');
  await page.click('h1');
  assert.equal(await isOpen(), false, 'a click somewhere else does not close it');
  assert.equal(await page.locator('#race-list [role=option]').count(), 23);
  await finish(tab);
});

test('the page fits on a phone', async () => {
  const tab = await openPage();
  await tab.page.click('#race');
  for (const width of [340, 390, 700, 850, 1000, 1366]) {
    await tab.page.setViewportSize({ width, height: 800 });
    const tooWide = await tab.page.evaluate(() => {
      const list = document.querySelector('#race-list').getBoundingClientRect();
      return document.documentElement.scrollWidth > innerWidth || list.right > innerWidth || list.left < 0;
    });
    assert.equal(tooWide, false, `at ${width} pixels`);
  }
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
  /* Chrome needs a moment to close SimC's threads. It is asked directly: the test tool's own list of workers
     was wrong now and then. */
  const chrome = await browser.newBrowserCDPSession();
  const openThreads = async () => {
    const { targetInfos } = await chrome.send('Target.getTargets');
    return targetInfos.filter(({ type }) => type.includes('worker')).map(({ url }) => url);
  };
  const giveUp = Date.now() + 10000;
  while ((await openThreads()).length && Date.now() < giveUp) await page.waitForTimeout(100);
  /* A running SimC has at least 4. Now and then Chrome keeps one that does nothing: measured 2026-12-31, the CPU use
     goes from 110% to 1 or 2% then too. */
  assert.ok((await openThreads()).length <= 1, 'SimC still runs during a pause');
  await finish(tab);
});

test('the page opens with no tank, and the setup only shows after picking one', async () => {
  const tab = await openPage({ tank: null });
  const { page } = tab;
  assert.equal(await page.innerText('h1:visible'), 'Pick your tank');
  for (const id of ['#start', '#srcs', '#builds', '#prec']) assert.equal(await page.isVisible(id), false, id);
  const names = await page
    .locator('#tanks button')
    .evaluateAll((all) => all.map(({ innerText }) => innerText));
  assert.deepEqual(names.map((name) => name.replace(/\s+/g, ' ').trim()).sort(), [
    'Blood Death Knight Ready',
    'Brewmaster Monk Ready',
    'Guardian Druid Ready',
    'Protection Paladin Ready',
    'Protection Warrior Ready',
    'Vengeance Demon Hunter Ready',
  ]);
  await pickTank(page, 'protection_paladin');
  assert.equal(await page.innerText('h1:visible'), 'Set up your search');
  assert.equal(await page.isVisible('#start'), true);
  assert.equal(await page.isEnabled('#start'), false);
  /* the choice is not remembered */
  await page.reload();
  await page.waitForSelector('#setup:not([hidden])');
  assert.equal(await page.innerText('h1:visible'), 'Pick your tank');
  await finish(tab);
});

test('another tank keeps the fight and loot sources, and clears race and talents', async () => {
  const tab = await openPage({ race: 'human' });
  const { page } = tab;
  const color = () =>
    page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--tank'));
  const red = await color();
  await page.fill('#f-t', '4');
  await page.uncheck('[data-source="Crafted"]');
  await page.check('[data-source="Delves"]');
  await page.click('#builds [data-value=mine]');
  await page.fill('#own-t', 'something');
  await pickTank(page, 'protection_paladin');
  assert.notEqual(await color(), red);
  assert.equal(await page.inputValue('#f-t'), '4');
  assert.equal(await page.isChecked('[data-source="Crafted"]'), false);
  assert.equal(await page.isChecked('[data-source="Delves"]'), true);
  assert.equal(await page.innerText('#race'), 'Pick your race');
  assert.equal(await page.inputValue('#own-t'), '');
  assert.equal(await page.isVisible('#own-t'), false);
  assert.match(await page.innerText('#builds'), /Lightsmith[^]*Templar[^]*Any Protection Paladin build/);
  await page.click('#race');
  assert.equal(
    await page.locator('#race-list [data-race]').count(),
    10 - 1,
    'Earthen is one race for both sides',
  );
  await page.click('#race-list [data-race=earthen]');
  assert.equal(await page.innerText('#sum'), 'Earthen, Lightsmith, 4 enemies, 5:00. Quick search');
  /* talents of another spec */
  await page.click('#builds [data-value=mine]');
  await page.fill('#own-t', /^talents=(\S+)/m.exec(readProfile(season.profiles.sanlayn))[1]);
  assert.match(await page.innerText('#own-s'), /another spec, not Protection Paladin/);
  await page.fill('#own-t', /^talents=(\S+)/m.exec(readProfile(paladin.profiles.templar))[1]);
  assert.match(await page.innerText('#own-s'), /^Templar talents/);
  await finish(tab);
});

test('a whole search for Protection Paladin, and results of two tanks next to each other', async () => {
  const tab = await openPage({ tank: 'protection_paladin', race: 'tauren' });
  const { page } = tab;
  const tankOnPage = () => page.evaluate(() => document.documentElement.dataset.tank);
  await page.evaluate(() => (window.holdBatches = true));
  await page.click('#start');
  await page.waitForSelector('#run:not([hidden])', { timeout: 60000 });
  await page.click('#tanks [data-tank=blood]', { force: true });
  assert.equal(await tankOnPage(), 'protection_paladin', 'the tank changed during a search');
  assert.equal(await page.isVisible('#run'), true);
  await page.evaluate(() => (window.holdBatches = false));
  await page.click('#pause'); /* gives the batch again */
  await page.click('#pause');
  await page.waitForSelector('#res:not([hidden])', { timeout: 90000 });
  assert.match(await page.innerText('#s-s'), /Protection Paladin, Tauren, Lightsmith, Single target/);
  const board = page.locator('#d-res');
  assert.match(await board.locator('[data-slot=off_hand]').innerText(), /Off hand/);
  await board.locator('[data-slot=weapon_enchant]').click();
  assert.match(await page.innerText('#det'), /Weapon enchant/);
  assert.equal(await page.locator('#det .alt').count(), 7);
  const enchant = await page.innerText('#det h3');
  await board.locator('[data-slot=main_hand]').click();
  assert.ok((await page.innerText('#det .gd')).includes(enchant));

  /* "Good enough" with another shield */
  await page.click('#mode-mine');
  await board.locator('[data-slot=off_hand]').click();
  await page.locator('#det input:not(:checked):not(:disabled)').first().click();
  await page.click('[data-my=sim]');
  await page.waitForSelector('#d-res .o1:has-text("DPS")', { timeout: 60000 });
  assert.match(await page.innerText('#d-res .est'), /stat rune and weapon enchant/);

  /* the page is on the weapon enchant when a result without that slot opens */
  await page.click('#mode [data-mode=best]');
  await board.locator('[data-slot=weapon_enchant]').click();
  await pickTank(page, 'blood');
  assert.equal(await page.innerText('h1:visible'), 'Set up your search');
  await pickRace(page, 'orc');
  await page.click('#start');
  await page.waitForSelector('#run:not([hidden])', { timeout: 60000 });
  await page.waitForSelector('#res:not([hidden])', { timeout: 90000 });
  assert.equal(await tankOnPage(), 'blood');
  assert.equal(await board.locator('[data-slot=weapon_enchant], [data-slot=off_hand]').count(), 0);
  assert.match(await page.innerText('#det h3'), /\w/);

  await page.click('#tab-past');
  assert.match(await page.innerText('#runs li:nth-child(1)'), /^Blood Death Knight, Orc/);
  assert.match(await page.innerText('#runs li:nth-child(2)'), /^Protection Paladin, Tauren/);
  await page.click('#runs li:nth-child(2) .open');
  assert.equal(await tankOnPage(), 'protection_paladin');
  await page.click('#again');
  assert.equal(await tankOnPage(), 'protection_paladin', '"New search" starts with the tank of the result');
  assert.equal(await page.innerText('#race'), 'Pick your race');
  await finish(tab);
});

test('the talents say which builds are from SimC, and which one is missing', async () => {
  const tab = await openPage({ tank: 'protection_warrior', race: 'dracthyr' });
  const { page } = tab;
  const groups = () =>
    page.locator('#builds [role=group]').evaluateAll((all) => all.map((group) => group.ariaLabel));
  assert.deepEqual(await groups(), ["SimC's default builds", 'Your build']);
  const missing = page.locator('#builds [data-value=mountain_thane]');
  assert.equal(await missing.isDisabled(), true);
  assert.match(await missing.innerText(), /SimC has no default build\. Paste your own/);
  assert.match(await page.innerText('#builds [data-value=colossus]'), /Made by SimC/);
  assert.equal(await page.getAttribute('#builds [data-value=colossus]', 'aria-pressed'), 'true');
  assert.match(await page.innerText('#sum'), /^Dracthyr, Colossus,/);
  await page.click('#start');
  await page.waitForSelector('#res:not([hidden])', { timeout: 90000 });
  assert.match(await page.innerText('#s-s'), /Protection Warrior, Dracthyr, Colossus/);
  assert.equal(await page.evaluate(() => document.documentElement.dataset.tank), 'protection_warrior');
  await pickTank(page, 'blood');
  assert.deepEqual(await groups(), ["SimC's default builds", 'Your build']);
  assert.equal(await page.locator('#builds :disabled').count(), 0);
  await finish(tab);
});

test('talents from an older patch are explained in plain words', async () => {
  const tab = await openPage();
  const { page } = tab;
  await page.evaluate(() => {
    window.failAfter = 1;
    window.problem = "Player 'x': Hash 'CkEAA': Selected node 1 entry 2 is not available to player's spec.";
  });
  await page.click('#start');
  await page.waitForSelector('#err:not([hidden])', { timeout: 60000 });
  assert.match(
    await page.innerText('#errt'),
    /^SimC does not accept these talents[^]*older patch[^]*Selected node/,
  );
  await finish(tab);
});

/* Maze-roa, Lu'selama and Xathuux's Cleave */
const LIKED = { 1: '268213', 2: '280799', 3: '251134' };
const waitForSummary = (page) => page.waitForSelector('#batch:not([hidden])', { timeout: 120000 });
const placesOf = (page) => page.locator('#b-runs .b-place').allInnerTexts();

test('three runs in a row: warning, progress, comparison, summary, past runs', async () => {
  const tab = await openPage();
  const { page } = tab;
  assert.equal(await page.isVisible('#many-w'), false);
  await page.fill('#many', '11');
  assert.equal(await page.innerText('#sum'), 'Enter 1 to 10 runs');
  await page.fill('#many', '3');
  assert.match(await page.innerText('#many-w'), /3 runs take about 7 hours[^]*Keep your PC on and awake/);
  assert.match(await page.innerText('#sum'), /3 runs$/);
  await page.evaluate((liked) => (window.liked = liked), LIKED);
  const first = asked.length;
  await page.click('#start');
  await page.waitForSelector('#r-h:has-text("Run 2 of 3: searching")', { timeout: 60000 });
  await waitForSummary(page);
  assert.equal(await page.innerText('#b-h'), '3 of 3 runs finished');
  const places = await placesOf(page);
  assert.equal(places.filter((place) => place === 'Best').length, 1);
  assert.ok(
    places.every((place) => /^Best$|^Tie$|lower \(/.test(place)),
    places.join(),
  );
  assert.equal(await page.isVisible('#b-cmp'), false);
  assert.match(await page.innerText('#b-best'), /simmed against each other at the end/);
  assert.match(await page.innerText('#b-table'), /Weapon[^]*Maze-roa[^]*Lu'selama[^]*Xathuux/);
  assert.match(asked.at(-1), /target_error=0.04/);
  assert.ok(asked.length - first > 100);
  assert.equal(await page.evaluate(() => localStorage.getItem('bis-finder-unfinished')), null);

  /* one run, back to all of them, and from the past runs */
  await page.locator('#b-runs button').nth(1).click();
  assert.match(await page.innerText('#d-res [data-slot=main_hand]'), /Lu'selama/);
  await page.click('#s-batch');
  assert.equal(await page.innerText('#b-h'), '3 of 3 runs finished');
  await page.reload();
  await page.click('#topast');
  assert.equal(await page.locator('#runs li').count(), 3);
  assert.match(await page.innerText('#runs li:nth-child(1)'), /Run 3 of 3/);
  await page.locator('#runs [data-action=batch]').first().click();
  assert.deepEqual(await placesOf(page), places, 'the comparison was not saved');
  await page.click('#tab-past');
  await page.click('#tab-res');
  assert.equal(await page.isVisible('#batch'), true);
  await finish(tab);
});

test('one run is the same as before: no summary, and nothing about runs', async () => {
  const tab = await openPage();
  await tab.page.click('#start');
  await tab.page.waitForSelector('#res:not([hidden])', { timeout: 60000 });
  assert.equal(await tab.page.isVisible('#s-batch'), false);
  const saved = await tab.page.evaluate(() => JSON.parse(localStorage.getItem('tank-bis-runs'))[0].batch);
  assert.equal(saved, undefined);
  await finish(tab);
});

test('runs that all find the same set say so, without a comparison', async () => {
  const tab = await openPage();
  await tab.page.fill('#many', '2');
  await tab.page.click('#start');
  await waitForSummary(tab.page);
  assert.match(await tab.page.innerText('#b-best'), /Every run found the same set/);
  assert.deepEqual((await placesOf(tab.page)).sort(), ['Best', 'Same set']);
  assert.equal(await tab.page.isVisible('#b-diff'), false);
  await finish(tab);
});

test('a run that fails does not stop the others, but two in a row do', async () => {
  const tab = await openPage();
  const { page } = tab;
  await page.fill('#many', '3');
  await page.evaluate(() => (window.failRuns = [2]));
  await page.click('#start');
  await waitForSummary(page);
  assert.equal(await page.innerText('#b-h'), '2 of 3 runs finished');
  await page.click('#b-again');
  await page.evaluate(() => (window.failRuns = [1, 2]));
  await page.click('#start');
  await page.waitForSelector('#err:not([hidden])', { timeout: 60000 });
  assert.match(await page.innerText('#errt'), /made-up problem/);
  assert.equal(await page.isVisible('#cont'), false);
  await finish(tab);
});

test('stop only this run, or all of them', async () => {
  const tab = await openPage();
  const { page } = tab;
  await page.fill('#many', '4');
  await page.evaluate((liked) => {
    window.liked = liked;
    window.holdBatches = true;
  }, LIKED);
  const nextRun = (nr) => page.waitForSelector(`#r-h:has-text("Run ${nr} of 4")`, { timeout: 60000 });
  const letGo = async () => {
    await page.evaluate(() => (window.holdBatches = false));
  };
  await page.click('#start');
  await nextRun(1);
  await page.click('#stop');
  assert.equal(await page.isVisible('#stopall'), true);
  await letGo();
  await page.click('#stopy');
  await nextRun(3);
  assert.equal(await page.isVisible('#stopq'), false);
  await page.evaluate(() => (window.holdBatches = true));
  await page.click('#stop');
  await letGo();
  await page.click('#stopall');
  await waitForSummary(page);
  const places = await placesOf(page);
  assert.equal(places.length, 3, 'the last run started after "Stop all runs"');
  assert.equal(places[0], 'Stopped early');
  assert.equal(
    await page.innerText('#b-h'),
    `${places.filter((place) => place !== 'Stopped early').length} of 4 runs finished`,
  );
  await finish(tab);
});

test('sets that were not compared can be compared later', async () => {
  const tab = await openPage();
  const { page } = tab;
  await page.fill('#many', '2');
  await page.evaluate((liked) => (window.liked = liked), LIKED);
  await page.click('#start');
  await waitForSummary(page);
  await page.evaluate(() => {
    const runs = JSON.parse(localStorage.getItem('tank-bis-runs'));
    for (const { batch } of runs) {
      delete batch.dps;
      delete batch.err;
    }
    localStorage.setItem('tank-bis-runs', JSON.stringify(runs));
  });
  await page.reload();
  await page.click('#topast');
  await page.locator('#runs [data-action=batch]').first().click();
  assert.match(await page.innerText('#b-note'), /not simmed against each other/);
  await page.click('#b-go');
  await page.waitForSelector('#b-cmp', { state: 'hidden', timeout: 60000 });
  assert.match(await page.innerText('#b-best'), /simmed against each other/);
  await finish(tab);
});

test('several runs go on after the page was closed: in a run, between two, and before the comparison', async () => {
  const tab = await openPage();
  const { page } = tab;
  const setLiked = () => page.evaluate((liked) => (window.liked = liked), LIKED);
  await setLiked();
  await page.fill('#many', '3');
  await page.click('#start');
  await page.waitForSelector('#r-h:has-text("Run 2 of 3")', { timeout: 60000 });
  await page.waitForFunction(
    () => JSON.parse(localStorage.getItem('bis-finder-unfinished'))?.answers.length > 20,
  );
  await page.reload();
  await page.waitForSelector('#cont:not([hidden])');
  assert.match(await page.innerText('#cont-t'), /^Run 2 of 3\. Blood Death Knight, Orc/);
  await setLiked();
  /* the same as closing it right when the third run starts */
  await page.click('#cont-y');
  await page.waitForSelector('#r-h:has-text("Run 3 of 3")', { timeout: 60000 });
  await page.evaluate(() => {
    const search = JSON.parse(localStorage.getItem('bis-finder-unfinished'));
    search.answers = [];
    window.addEventListener('pagehide', () =>
      localStorage.setItem('bis-finder-unfinished', JSON.stringify(search)),
    );
  });
  await page.reload();
  await page.waitForSelector('#cont:not([hidden])');
  assert.match(await page.innerText('#cont-t'), /^Run 3 of 3\./);
  await setLiked();
  await page.click('#cont-y');
  await waitForSummary(page);
  assert.equal(await page.innerText('#b-h'), '3 of 3 runs finished');
  assert.equal((await placesOf(page)).length, 3);
  const { id } = await page.evaluate(() => JSON.parse(localStorage.getItem('tank-bis-runs'))[0].batch);
  const settings = {
    spec: 'blood',
    build: 'sanlayn',
    race: 'orc',
    prec: 'quick',
    cpu: 'quiet',
    targets: 1,
    length: 300,
    off: ['Delves'],
  };
  const save = (batch) =>
    page.evaluate(
      ([search]) => localStorage.setItem('bis-finder-unfinished', JSON.stringify(search)),
      [
        {
          version: fs.readFileSync(path.join(SITE, 'version.txt'), 'utf8').trim(),
          id: 'x',
          settings,
          elapsed: 0,
          savedAt: 1,
          answers: [],
          batch,
        },
      ],
    );
  await save({ id, count: 3, done: ['a', 'b', 'c'], failed: 0 });
  await page.reload();
  await page.waitForSelector('#cont:not([hidden])');
  assert.match(await page.innerText('#cont-t'), /only comparing them is left/);
  await page.click('#cont-y');
  await waitForSummary(page);
  /* numbers that make no sense are thrown away */
  for (const batch of [
    { id, count: 9999, done: ['a'], failed: 0 },
    { id, count: 3, done: ['a', 'b', 'c', 'd'], failed: 0 },
    { id, count: 3, done: 'abc', failed: 0 },
    { id: 5, count: 3, done: ['a'], failed: 0 },
  ]) {
    await save(batch);
    await page.reload();
    await page.waitForSelector('#tanks .ready');
    await page.waitForFunction(() => localStorage.getItem('bis-finder-unfinished') === null);
  }
  await finish(tab);
});

test('a whole search for Vengeance: two weapons, each with its enchant', async () => {
  const tab = await openPage({ tank: 'vengeance', race: null });
  const { page } = tab;
  await page.click('#race');
  const races = await page
    .locator('#race-list [data-race]')
    .evaluateAll((all) => [...new Set(all.map(({ dataset }) => dataset.race))].sort());
  assert.deepEqual(races, ['blood_elf', 'night_elf', 'void_elf']);
  await page.click('#race-list [data-race=void_elf]');
  await page.click('#start');
  await page.waitForSelector('#res:not([hidden])', { timeout: 90000 });
  assert.match(await page.innerText('#s-s'), /Vengeance Demon Hunter, Void Elf, Annihilator, Single target/);
  const board = page.locator('#d-res');
  await board.locator('[data-slot=weapon_enchant]').click();
  const enchants = (await page.innerText('#det h3')).split(', ');
  for (const [slot, enchant] of [
    ['main_hand', enchants[0]],
    ['off_hand', enchants.at(-1)],
  ]) {
    await board.locator(`[data-slot=${slot}]`).click();
    assert.ok((await page.innerText('#det .gd')).includes(enchant), slot);
  }
  /* "Good enough" with another weapon in the off hand */
  await page.click('#mode-mine');
  await board.locator('[data-slot=off_hand]').click();
  await page.locator('#det input:not(:checked):not(:disabled)').first().click();
  await page.click('[data-my=sim]');
  await page.waitForSelector('#d-res .o1:has-text("DPS")', { timeout: 60000 });
  await finish(tab);
});

test('a whole search for Guardian Druid: the Season 1 build is marked, and there is no off hand', async () => {
  const tab = await openPage({ tank: 'guardian', race: 'haranir' });
  const { page } = tab;
  assert.match(await page.innerText('#builds'), /Druid of the Claw\s+Made by SimC for Season 1\./);
  assert.match(await page.innerText('#builds'), /Elune's Chosen\s+SimC has no default build/);
  await page.click('#start');
  await page.waitForSelector('#res:not([hidden])', { timeout: 90000 });
  assert.match(await page.innerText('#s-s'), /Guardian Druid, Haranir, Druid of the Claw, Single target/);
  const board = page.locator('#d-res');
  assert.equal(await board.locator('[data-slot=off_hand]').count(), 0);
  const enchant = await board.locator('[data-slot=weapon_enchant] b').innerText();
  await board.locator('[data-slot=main_hand]').click();
  assert.ok((await page.innerText('#det .gd')).includes(enchant));
  /* the page of another tank does not say "Season 1" */
  await pickTank(page, 'vengeance');
  assert.doesNotMatch(await page.innerText('#builds'), /Season 1/);
  await finish(tab);
});

test('a whole search for Brewmaster Monk: an empty off hand, and both weapon setups in the list', async () => {
  const tab = await openPage({ tank: 'brewmaster', race: 'pandaren' });
  const { page } = tab;
  await page.evaluate(() => (window.liked = { NaN: '268215' }));
  await page.click('#start');
  await page.waitForSelector('#res:not([hidden])', { timeout: 120000 });
  assert.match(await page.innerText('#s-s'), /Brewmaster Monk, Pandaren, Master of Harmony, Single target/);
  const board = page.locator('#d-res');
  assert.equal(await board.locator('[data-slot=main_hand] b').innerText(), "Abyssal Broodfiend's Bardiche");
  assert.equal(await board.locator('[data-slot=off_hand] b').innerText(), 'Nothing');
  await board.locator('[data-slot=main_hand]').click();
  assert.match(await page.innerText('#det'), /Aman'muso[^]*Together with .+ in the off hand\./);
  await board.locator('[data-slot=off_hand]').click();
  assert.match(await page.innerText('#det'), /Together with .+ in the main hand\./);
  /* "Good enough": one swap cannot change both hands */
  await page.click('#mode-mine');
  await board.locator('[data-slot=main_hand]').click();
  assert.match(await page.innerText('#det'), /needs another weapon in the other hand too/);
  await page.locator('#det input:not(:checked):not(:disabled)').first().click();
  await page.click('[data-my=sim]');
  await page.waitForSelector('#d-res .o1:has-text("DPS")', { timeout: 60000 });
  await finish(tab);
});

test('the orb glows in the last part of a search, and there is always something left to fill', async () => {
  const tab = await openPage();
  const { page } = tab;
  await page.evaluate(() => {
    window.seen = [];
    new MutationObserver(() => {
      const orb = document.querySelector('#d-run .orb');
      if (!orb) return;
      const title = document.getElementById('r-r').textContent;
      const level = 100 - parseFloat(orb.querySelector('.fill').style.transform.slice('translateY('.length));
      window.seen.push({ title, level, glows: orb.classList.contains('last') });
    }).observe(document.querySelector('#r-r'), { subtree: true, childList: true, characterData: true });
  });
  await page.click('#start');
  await page.waitForSelector('#res:not([hidden])', { timeout: 60000 });
  const seen = await page.evaluate(() => window.seen);
  const during = (words) => seen.filter(({ title }) => title.includes(words));
  assert.ok(during('checking every option').length > 0);
  assert.ok(during('checking every option').every(({ glows }) => glows));
  assert.ok(during('Final check').every(({ glows }) => glows));
  assert.ok(during(': round').length > 0);
  assert.ok(during(': round').every(({ glows }) => !glows));
  /* before the final check the orb used to be full already */
  const [final] = during('Final check');
  assert.ok(final.level < 92, String(final.level));
  assert.equal(await page.locator('#d-res .orb.last').count(), 0, 'the finished result still glows');
  await finish(tab);
});
