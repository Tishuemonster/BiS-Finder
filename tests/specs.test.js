/* Tests every spec in season.json with a stand-in for SimC (see stand-in.js). Run with "npm test". */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { findBest, seasonFor, slotsOf } = require('../site/search.js');
const { readTalents } = require('../site/talents.js');
const { readGearText } = require('../site/gear-text.js');
const { standIn, readItem, readSets } = require('./stand-in.js');

const SITE = path.join(__dirname, '..', 'site');
const allSpecs = JSON.parse(fs.readFileSync(path.join(SITE, 'season.json'), 'utf8'));
const readProfile = (file) => fs.readFileSync(path.join(SITE, file), 'utf8');
const keysOf = (gear) => Object.fromEntries(Object.entries(gear).map(([slot, item]) => [slot, item.k]));

/* "bonus" gives a set extra DPS */
async function run(specId, { build, task = null, changes = {}, bonus = null } = {}) {
  const season = seasonFor(allSpecs, specId);
  const [firstBuild] = Object.keys(season.profiles);
  const profile = readProfile(season.profiles[build || firstBuild]);
  const helper = standIn(season);
  const sim = async (input, ...rest) => {
    const answer = await helper.sim(input, ...rest);
    if (!bonus) return answer;
    const { reference, others } = readSets(input);
    answer.json.sim.players[0].collected_data.dps.mean += bonus(reference);
    others.forEach(([, set], index) => (answer.json.sim.profilesets.results[index].mean += bonus(set)));
    return answer;
  };
  const settings = {
    spec: specId,
    build: build || firstBuild,
    race: 'human',
    prec: 'quick',
    off: ['Delves'],
    targets: 1,
    length: 300,
    ...changes,
  };
  const result = await findBest({ season, profile, settings, sim, task, say() {} });
  return { ...helper, season, profile, result };
}

/* SimC's own Templar set has an empty socket and an old gem. It is only simmed at the end, to check the result. */
const OLD_GEMS = ['wrists: 0 gems instead of 1', 'waist: unknown gem 240888'];

for (const [specId, { profiles, name }] of Object.entries(allSpecs.specs))
  for (const build of Object.keys(profiles))
    test(`a whole search follows the rules: ${name}, ${build}`, async () => {
      const { problems, result, season, used } = await run(specId, { build });
      const expected = build === 'templar' ? OLD_GEMS : [];
      assert.deepEqual([...problems], expected);
      assert.equal(result.spec, specId);
      const { gear, all } = slotsOf(season.spec);
      assert.deepEqual(Object.keys(result.gear).sort(), [...all].sort());
      for (const set of used) for (const slot of gear) assert.ok(set[slot], `no ${slot}`);
    });

const PALADIN = 'protection_paladin';

test('Protection Paladin: every weapon and shield is tried, and no two-handed weapon', async () => {
  const { used, season } = await run(PALADIN);
  const tried = (slot) => new Set(used.map((set) => readItem(set[slot]).id));
  const wanted = (slot) =>
    [...season.items, ...season.crafted]
      .filter((item) => item.slot === slot && item.source !== 'Delves')
      .map(({ id }) => String(id));
  /* SimC's own set is simmed too, but it only wears items that are on the list */
  assert.deepEqual([...tried('main_hand')].sort(), wanted('main_hand').sort());
  assert.deepEqual([...tried('off_hand')].sort(), wanted('off_hand').sort());
  assert.ok(wanted('main_hand').length >= 8 && wanted('off_hand').length >= 7);
});

test('Protection Paladin: every weapon enchant is tried with every flask, only on the weapon', async () => {
  const { used, season, inputs } = await run(PALADIN);
  const pairs = new Set(used.map((set) => `${set.flask} ${readItem(set.main_hand).enchant_id}`));
  for (const flask of season.consumables.flask)
    for (const enchant of season.spec.weapon_enchants) assert.ok(pairs.has(`${flask} ${enchant}`), enchant);
  assert.equal(season.spec.weapon_enchants.length, 8);
  for (const set of used) assert.equal(readItem(set.off_hand).enchant_id, undefined);
  /* the slot is our own idea, so SimC must never see it */
  for (const input of inputs) assert.doesNotMatch(input, /weapon_enchant/);
});

test('Protection Paladin: a better enchant and shield are found, and shown', async () => {
  const bonus = (set) =>
    (readItem(set.main_hand).enchant_id === '7979' ? 2000 : 0) +
    (readItem(set.off_hand).id === '251150' ? 2000 : 0);
  const { result } = await run(PALADIN, { bonus });
  assert.equal(result.gear.weapon_enchant.n, 'Strength of Halazzi');
  assert.equal(result.gear.main_hand.enchant, 'Strength of Halazzi');
  assert.equal(result.gear.off_hand.n, "Tempest's Shelter");
  assert.equal(result.gear.off_hand.enchant, undefined);
  assert.equal(result.alts.weapon_enchant.length, 7);
  assert.match(result.paste, /^off_hand=,id=251150,/m);
  assert.match(result.paste, /^main_hand=.*enchant_id=7979/m);
  assert.match(result.paste, /^spec=protection$/m);
});

test('Protection Paladin: the enchant can depend on the gear', async () => {
  /* good only with one weapon: a check at the end would miss it */
  const bonus = (set) => {
    const { id, enchant_id: enchant } = readItem(set.main_hand);
    return id === '251195' ? (enchant === '8011' ? 5000 : 1500) : 0;
  };
  const { result } = await run(PALADIN, { bonus });
  assert.equal(result.gear.main_hand.n, 'Thorned Reply');
  assert.equal(result.gear.weapon_enchant.n, 'Worldsoul Tenacity');
});

test('Protection Paladin: a set can be made again, swapped and simmed', async () => {
  const { result } = await run(PALADIN);
  const best = keysOf(result.gear);
  const text = await run(PALADIN, { task: { type: 'text', mine: best } });
  assert.equal(text.result.paste, result.paste);
  const shield = result.alts.off_hand[0];
  const bonus = (set) => (readItem(set.main_hand).enchant_id === '8689' ? 3000 : 0);
  const mine = await run(PALADIN, {
    bonus,
    task: { type: 'mine', mine: { ...best, off_hand: shield.k }, best },
  });
  assert.equal(mine.result.gear.off_hand.n, shield.n);
  assert.equal(mine.result.gear.weapon_enchant.n, "Rite of the Hash'ey");
  await assert.rejects(
    run(PALADIN, { task: { type: 'text', mine: { ...best, weapon_enchant: '6241' } } }),
    /new search/,
  );
});

test('Protection Paladin: pasted gear keeps its own weapon enchant, and other specs are refused', async () => {
  const { result, profile, season } = await run(PALADIN);
  const wanted = { className: 'paladin', specName: 'protection', slots: slotsOf(season.spec).gear };
  const { gear } = readGearText(profile, wanted);
  assert.equal(Object.keys(gear).length, 16);
  gear.main_hand.enchant_id = '7983';
  const { inputs } = await run(PALADIN, { task: { type: 'compare', gear, best: keysOf(result.gear) } });
  const [[, mine]] = readSets(inputs.at(-1)).others;
  for (const [slot, options] of Object.entries(gear)) assert.deepEqual(readItem(mine[slot]), options, slot);
  const retribution = profile.replace('spec=protection', 'spec=retribution');
  assert.match(readGearText(retribution, wanted).error, /another spec/);
  assert.match(readGearText(profile.replace(/^off_hand=.*$/m, ''), wanted).error, /missing: off_hand/);
});

test('talents of every build are recognized, and those of another spec are refused', () => {
  const talentsIn = (file) => /^talents=(\S+)/m.exec(readProfile(file))[1];
  const blood = seasonFor(allSpecs, 'blood');
  const paladin = seasonFor(allSpecs, PALADIN);
  for (const [build, file] of Object.entries(paladin.profiles)) {
    assert.deepEqual(readTalents(talentsIn(file), paladin.talents), { talents: talentsIn(file), build });
    assert.match(readTalents(talentsIn(file), blood.talents).error, /another spec, not Blood Death Knight/);
  }
  /* the same string, but with the number of Retribution (70) instead of Protection (66) */
  const retribution = talentsIn(paladin.profiles.lightsmith).replace(/^CIE/, 'CYE');
  assert.match(readTalents(retribution, paladin.talents).error, /another spec, not Protection Paladin/);
});

test('the races of each class', async () => {
  for (const race of ['earthen', 'tauren'])
    assert.equal((await run(PALADIN, { changes: { race } })).result.race, race);
  /* these come with Season 3 */
  for (const race of ['night_elf', 'troll', 'undead', 'orc'])
    await assert.rejects(run(PALADIN, { changes: { race } }), /Pick a race/, race);
});

test('an unknown spec is refused', () => {
  for (const id of ['retribution', 'constructor', undefined, ''])
    assert.throws(() => seasonFor(allSpecs, id), /not in the tool/);
});
