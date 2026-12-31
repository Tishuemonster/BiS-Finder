/* Tests what the page says about several runs of the same search. Run with "npm test". */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { findBest, seasonFor } = require('../site/search.js');
const { isSameGear, differentRuns, summarize, batchText } = require('../site/batch.js');
const { standIn, readSets } = require('./stand-in.js');

const SITE = path.join(__dirname, '..', 'site');
const season = seasonFor(JSON.parse(fs.readFileSync(path.join(SITE, 'season.json'), 'utf8')), 'blood');

const gearWith = (changes = {}) => {
  const keys = {
    head: 'h1',
    finger1: 'r1',
    finger2: 'r2',
    trinket1: 't1',
    trinket2: 't2',
    gems: 'g',
    ...changes,
  };
  return Object.fromEntries(Object.entries(keys).map(([slot, k]) => [slot, { k, n: 'Item ' + k }]));
};
const runOf = (nr, dps, changes, more = {}) => ({
  id: 'id' + nr,
  dps,
  err: 100,
  sims: 9000,
  minutes: 100,
  simc: 'x',
  warnings: [],
  gear: gearWith(changes),
  batch: { id: 'b', nr, count: 3 },
  ...more,
});

test('two rings or trinkets the other way around are the same set', () => {
  const swapped = gearWith({ finger1: 'r2', finger2: 'r1', trinket1: 't2', trinket2: 't1' });
  assert.ok(isSameGear(gearWith(), swapped));
  assert.ok(!isSameGear(gearWith(), gearWith({ finger1: 'r3' })));
  assert.ok(!isSameGear(gearWith(), gearWith({ gems: 'other' })));
});

test('the comparison decides which run is best, not the DPS of the run itself', () => {
  const runs = [
    runOf(1, 143000),
    runOf(2, 144000, { head: 'h2' }),
    runOf(3, 142900, { finger1: 'r2', finger2: 'r1' }),
  ];
  const before = summarize(runs);
  assert.equal(before.best.run.id, 'id2');
  assert.equal(before.isCompared, false);
  runs[0].batch = { ...runs[0].batch, dps: 143500, err: 50 };
  runs[1].batch = { ...runs[1].batch, dps: 143100, err: 50 };
  runs[2].batch = { ...runs[2].batch, dps: 143500, err: 50 };
  const { best, isCompared, rows, slots } = summarize(runs);
  assert.equal(isCompared, true);
  assert.equal(best.run.id, 'id1');
  assert.equal(rows[1].behind, 400);
  assert.equal(rows[1].isTie, false);
  assert.equal(rows[2].isSame, true);
  assert.deepEqual(slots, ['head'], 'swapped rings are not a difference');
});

test('close sets are a tie, never a gain', () => {
  const runs = [runOf(1, 1000), runOf(2, 1000, { head: 'h2' })];
  runs[0].batch = { ...runs[0].batch, dps: 143500, err: 50 };
  runs[1].batch = { ...runs[1].batch, dps: 143440, err: 50 };
  assert.equal(summarize(runs).rows[1].isTie, true);
});

test('runs that were stopped early do not count', () => {
  const runs = [runOf(1, 999999, { head: 'h9' }, { early: true }), runOf(2, 1000)];
  const { best, allSame, slots } = summarize(runs);
  assert.equal(best.run.id, 'id2');
  assert.equal(allSame, true);
  assert.deepEqual(slots, []);
  assert.equal(differentRuns(runs).length, 1);
  assert.equal(summarize([runs[0]]).best, null);
});

test('the text to copy says how sure it is', () => {
  const runs = [runOf(1, 143000), runOf(2, 144000, { head: 'h2' })];
  assert.match(batchText(runs, 'Orc'), /NOT simmed against each other/);
  for (const [index, dps] of [143500, 143100].entries()) Object.assign(runs[index].batch, { dps, err: 50 });
  const text = batchText(runs, 'Orc');
  assert.match(text, /Run 1: 143,000 [^]*BEST, 143,500/);
  assert.match(text, /400 behind the best/);
  assert.match(text, /head: Item h2 \[h2\]/);
  assert.match(text, /does not measure survival/);
});

test('the sets of several runs are simmed together, exactly as they were', async () => {
  const profile = fs.readFileSync(path.join(SITE, season.profiles.sanlayn), 'utf8');
  const settings = { build: 'sanlayn', race: 'orc', prec: 'quick', off: ['Delves'], targets: 1, length: 300 };
  const result = await findBest({ season, profile, settings, sim: standIn(season).sim, say() {} });
  const keys = Object.fromEntries(Object.entries(result.gear).map(([slot, item]) => [slot, item.k]));
  const other = { ...keys, back: result.alts.back[0].k };
  const helper = standIn(season);
  const task = { type: 'versus', sets: [keys, other] };
  const { results } = await findBest({ season, profile, settings, task, sim: helper.sim, say() {} });
  assert.equal(results.length, 2);
  assert.equal(helper.inputs.length, 1);
  assert.match(helper.inputs[0], /^target_error=0.04$/m);
  assert.deepEqual(readSets(helper.inputs[0]).reference, readSets(result.paste).reference);
  assert.deepEqual([...helper.problems], []);
  task.sets = [keys, { ...keys, back: '1,output=/x' }];
  await assert.rejects(
    findBest({ season, profile, settings, task, sim: helper.sim, say() {} }),
    /new search/,
  );
});
