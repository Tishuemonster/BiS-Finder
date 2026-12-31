/* Tests reading a talent string. Run with "npm test". */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { readTalents } = require('../site/talents.js');
const { findBest, seasonFor } = require('../site/search.js');
const { standIn } = require('./stand-in.js');

const SITE = path.join(__dirname, '..', 'site');
const season = seasonFor(JSON.parse(fs.readFileSync(path.join(SITE, 'season.json'), 'utf8')), 'blood');
const profileOf = (build) => fs.readFileSync(path.join(SITE, season.profiles[build]), 'utf8');
const talentsOf = (build) => /^talents=(\S+)/m.exec(profileOf(build))[1];
const read = (text) => readTalents(text, season.talents);

for (const build of Object.keys(season.profiles))
  test(`SimC's own talents are recognized: ${build}`, () => {
    const talents = talentsOf(build);
    assert.deepEqual(read(talents), { talents, build });
    assert.deepEqual(read(`  talents=${talents}\n`), { talents, build });
  });

test('wrong strings are refused with a reason', () => {
  const good = talentsOf('sanlayn');
  assert.match(read('').error, /Paste/);
  assert.match(read('hello').error, /not a talent string/);
  assert.match(read(good + '\noutput=/x').error, /not a talent string/);
  assert.match(read('A'.repeat(5000)).error, /not a talent string/);
  assert.match(read(good.slice(0, -10)).error, /not complete|hero tree/);
  assert.match(read(good + 'AAAA').error, /another patch/);
  assert.match(read('CoQ' + good.slice(3)).error, /another spec/);
  assert.match(read('D' + good.slice(1)).error, /cannot|can read/);
  /* nothing chosen at all */
  assert.match(read(good.slice(0, 25) + 'A'.repeat(35)).error, /no hero tree/);
});

test('the search sims the pasted talents, with the gear of the same hero tree', async () => {
  const { sim, inputs } = standIn(season);
  const talents = talentsOf('sanlayn').replace(/.$/, 'A');
  const settings = {
    build: 'sanlayn',
    race: 'orc',
    talents,
    prec: 'quick',
    off: ['Delves'],
    targets: 1,
    length: 300,
  };
  const result = await findBest({ season, profile: profileOf('sanlayn'), settings, sim, say: () => {} });
  for (const input of inputs) assert.deepEqual(input.match(/^talents=.*/gm), ['talents=' + talents]);
  assert.equal(result.talents, talents);
  assert.equal(result.own, 1);
  assert.ok(result.paste.includes('talents=' + talents));
});
