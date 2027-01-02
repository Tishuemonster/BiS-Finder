/* Tests every spec in season.json with a stand-in for SimC (see stand-in.js). Run with "npm test". */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { findBest, racesOf, seasonFor, slotsOf } = require('../site/search.js');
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
    race: racesOf(season, season.spec.class)[0].id,
    prec: 'quick',
    off: ['Delves'],
    targets: 1,
    length: 300,
    ...changes,
  };
  const result = await findBest({ season, profile, settings, sim, task, say() {} });
  return { ...helper, season, profile, result };
}

/* Some of SimC's own sets have an empty socket, an old gem, or the diamond in another place. They are only simmed at
   the end, to check the result. */
const ODD_GEMS = {
  templar: ['wrists: 0 gems instead of 1', 'waist: unknown gem 240888'],
  colossus: [
    'head: wrong place for gem 240906',
    'wrists: wrong place for gem 240983',
    'waist: 0 gems instead of 1',
  ],
};

for (const [specId, { profiles, name }] of Object.entries(allSpecs.specs))
  for (const build of Object.keys(profiles))
    test(`a whole search follows the rules: ${name}, ${build}`, async () => {
      const { problems, result, season, used } = await run(specId, { build });
      const expected = ODD_GEMS[build] || [];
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

const WARRIOR = 'protection_warrior';

test('Protection Warrior: the same loot and enchants as Protection Paladin, without caster trinkets', () => {
  const [warrior, paladin] = [WARRIOR, PALADIN].map((id) => seasonFor(allSpecs, id));
  assert.deepEqual(
    warrior.items,
    paladin.items.filter(({ specs }) => !specs),
  );
  /* decided by the owner: caster trinkets sometimes work in unexpected ways for a Paladin */
  const extra = paladin.items.filter(({ specs }) => specs);
  assert.equal(extra.length, 8);
  for (const item of extra) assert.equal(item.slot, 'trinket', item.name);
  assert.deepEqual(warrior.crafted, paladin.crafted);
  assert.deepEqual(warrior.spec.weapon_enchants, paladin.spec.weapon_enchants);
  assert.deepEqual(warrior.spec.enchants, paladin.spec.enchants);
  const both = [...Object.values(warrior.tier), ...Object.values(paladin.tier)];
  assert.equal(new Set(both).size, 10);
});

test('an item that is only for some specs is never tried by another one', async () => {
  const limited = allSpecs.items.filter(({ specs, source }) => specs && source !== 'Delves');
  for (const { name, specs } of limited)
    for (const id of specs) assert.ok(allSpecs.specs[id], `${name}: unknown spec ${id}`);
  const triedBy = async (id) => {
    const { used } = await run(id);
    const slots = ['trinket1', 'trinket2', 'main_hand', 'off_hand'].filter((slot) => used[0][slot]);
    return new Set(used.flatMap((set) => slots.map((slot) => readItem(set[slot]).id)));
  };
  for (const id of Object.keys(allSpecs.specs)) {
    const tried = await triedBy(id);
    for (const item of limited)
      assert.equal(tried.has(String(item.id)), item.specs.includes(id), `${id}: ${item.name}`);
  }
});

test('Protection Warrior: talents for the hero tree that SimC has no build for', async () => {
  const season = seasonFor(allSpecs, WARRIOR);
  const own = /^talents=(\S+)/m.exec(readProfile(season.profiles.colossus))[1];
  assert.equal(readTalents(own, season.talents).build, 'colossus');
  /* SimC's own build with the other hero tree. Real SimC accepts it, see simc.test.js. */
  const other =
    'CkEAAAAAAAAAAAAAAAAAAAAAA02AAAzMDzMzMzMzmxsMjxYmGGDLzMzMDGzMAAAAYZAYGDwAbwyiRjZAMbYmNYGzMY2AgZGAAmBGD';
  assert.deepEqual(readTalents(other, season.talents), { talents: other, build: 'mountain_thane' });
  const { result, inputs } = await run(WARRIOR, {
    build: 'colossus',
    changes: { build: 'mountain_thane', talents: other },
  });
  assert.equal(result.hero, 'mountain_thane');
  for (const input of inputs) assert.deepEqual(input.match(/^talents=.*/gm), ['talents=' + other]);
});

test('Protection Warrior: every race', async () => {
  for (const race of ['dracthyr', 'haranir', 'earthen', 'orc'])
    assert.equal((await run(WARRIOR, { changes: { race } })).result.race, race);
  await assert.rejects(run(WARRIOR, { changes: { race: 'murloc' } }), /Pick a race/);
});

const VENGEANCE = 'vengeance';

test('Vengeance: every weapon is tried in every hand that it fits, with the same enchant on both', async () => {
  const { used, season } = await run(VENGEANCE);
  const tried = (slot) => new Set(used.map((set) => readItem(set[slot]).id));
  const weapons = [...season.items, ...season.crafted].filter(
    (item) => item.slot === 'main_hand' && item.source !== 'Delves',
  );
  assert.ok(weapons.length >= 11);
  assert.ok(weapons.every(({ type }) => type === 'one_hand'));
  const idsOf = (list) => list.map(({ id }) => String(id)).sort();
  assert.deepEqual([...tried('main_hand')].sort(), idsOf(weapons));
  assert.deepEqual([...tried('off_hand')].sort(), idsOf(weapons.filter(({ hand }) => hand !== 'main')));
  const pairs = new Set(
    used.map((set) =>
      [set.flask, ...['main_hand', 'off_hand'].map((slot) => readItem(set[slot]).enchant_id)].join(),
    ),
  );
  for (const flask of season.consumables.flask)
    for (const enchant of season.spec.weapon_enchants) assert.ok(pairs.has([flask, enchant, enchant].join()));
});

test('Vengeance: only leather and its own weapons', async () => {
  const { season } = await run(VENGEANCE);
  const loot = [...season.items, ...season.crafted];
  assert.ok(loot.every(({ armor }) => !armor || armor === 'leather'));
  assert.ok(loot.every(({ stat }) => !stat || stat === 'agility'));
  for (const specId of ['blood', 'protection_paladin', 'protection_warrior']) {
    const other = seasonFor(allSpecs, specId);
    const theirs = [...other.items, ...other.crafted];
    assert.ok(theirs.every(({ armor, stat }) => armor !== 'leather' && stat !== 'agility'));
  }
});

test('Vengeance: two weapons that are only good together, and two different enchants, are found', async () => {
  const bonus = (set) => {
    const [main, off] = ['main_hand', 'off_hand'].map((slot) => readItem(set[slot]));
    return (
      (main.id === '251224' ? 1500 : 0) +
      (off.id === '268201' ? 1500 : 0) +
      (main.enchant_id === '7979' ? 2500 : 0) +
      (off.enchant_id === '8011' ? 2500 : 0)
    );
  };
  const { result } = await run(VENGEANCE, { bonus });
  assert.equal(result.gear.main_hand.n, 'Hulking Handaxe');
  assert.equal(result.gear.off_hand.n, 'Venomous Boneglaive');
  assert.equal(result.gear.main_hand.enchant, 'Strength of Halazzi');
  assert.equal(result.gear.off_hand.enchant, 'Worldsoul Tenacity');
  assert.equal(result.gear.weapon_enchant.n, 'Strength of Halazzi, Worldsoul Tenacity');
  assert.match(result.paste, /^main_hand=,id=251224,.*enchant_id=7979/m);
  assert.match(result.paste, /^off_hand=,id=268201,.*enchant_id=8011/m);
  const text = await run(VENGEANCE, { task: { type: 'text', mine: keysOf(result.gear) } });
  assert.equal(text.result.paste, result.paste);
});

const GUARDIAN = 'guardian';

test('Guardian Druid: every weapon is tried, and only kinds that a druid can hold', async () => {
  const { used, season } = await run(GUARDIAN);
  const weapons = [...season.items, ...season.crafted].filter(
    ({ slot, source }) => slot === 'main_hand' && source !== 'Delves',
  );
  assert.ok(weapons.length >= 9);
  assert.ok(weapons.every(({ type }) => type === 'two_hand'));
  assert.ok(!weapons.some(({ name }) => name === 'Bloomforged Greataxe'));
  const tried = new Set(used.map((set) => readItem(set.main_hand).id));
  assert.deepEqual([...tried].sort(), weapons.map(({ id }) => String(id)).sort());
  for (const set of used) assert.equal(set.off_hand, undefined);
});

test('Guardian Druid: nothing from the Season 1 gear of the build is used', async () => {
  const { used, profile, season } = await run(GUARDIAN);
  assert.doesNotMatch(profile, /^(head|neck|main_hand|flask|potion)=/m);
  assert.equal(season.spec.profile_season, 1);
  const known = new Set([...season.items, ...season.crafted].map(({ id }) => String(id)));
  for (const id of Object.values(season.tier)) known.add(String(id));
  for (const set of used)
    for (const slot of slotsOf(season.spec).gear) assert.ok(known.has(readItem(set[slot]).id), slot);
});

const BREWMASTER = 'brewmaster';
const weaponsOf = (set) => [
  readItem(set.main_hand),
  set.off_hand === 'empty' ? null : readItem(set.off_hand),
];

test('Brewmaster: every weapon is tried in every hand, in both setups', async () => {
  const { used, season } = await run(BREWMASTER);
  const weapons = [...season.items, ...season.crafted].filter(
    ({ slot, source }) => slot === 'main_hand' && source !== 'Delves',
  );
  const idsOf = (list) => list.map(({ id }) => String(id)).sort();
  const pairs = used.map(weaponsOf);
  const mains = new Set(pairs.map(([main]) => main.id));
  const offs = new Set(pairs.filter(([, off]) => off).map(([, off]) => off.id));
  assert.deepEqual([...mains].sort(), idsOf(weapons));
  assert.deepEqual(
    [...offs].sort(),
    idsOf(weapons.filter(({ type, hand }) => type === 'one_hand' && hand !== 'main')),
  );
});

test('Brewmaster: two one-handed weapons win when they are better', async () => {
  const bonus = (set) => {
    const [main, off] = weaponsOf(set);
    return (off ? 1000 : 0) + (main.id === '268206' ? 1500 : 0) + (off?.id === '251143' ? 1500 : 0);
  };
  const { result, problems } = await run(BREWMASTER, { bonus });
  assert.deepEqual([...problems], []);
  assert.equal(result.gear.main_hand.n, "Slithering Savage's Gavel");
  assert.equal(result.gear.off_hand.n, 'Grim Harvest Gloves');
  assert.ok(result.gear.off_hand.enchant);
  const twoHanded = result.alts.main_hand.find(({ n }) => n === 'Branch of Pride');
  assert.equal(twoHanded.also, 'off_hand');
  assert.equal(twoHanded.with, 'Nothing');
});

test('Brewmaster: a two-handed weapon wins when it is better, and the off hand is empty', async () => {
  const bonus = (set) => (weaponsOf(set)[0].id === '251192' ? 4000 : 0);
  const { result, problems } = await run(BREWMASTER, { bonus });
  assert.deepEqual([...problems], []);
  assert.equal(result.gear.main_hand.n, 'Branch of Pride');
  assert.equal(result.gear.off_hand.none, 1);
  assert.equal(result.gear.off_hand.enchant, undefined);
  assert.doesNotMatch(result.gear.weapon_enchant.n, /,/);
  assert.doesNotMatch(result.paste, /^off_hand=/m);
  const text = await run(BREWMASTER, { task: { type: 'text', mine: keysOf(result.gear) } });
  assert.equal(text.result.paste, result.paste);

  /* gear from the game with a two-handed weapon has no off hand, and that is fine only for this spec */
  const pasted = result.paste.replace(/^monk=.*$/m, 'monk="Somebody"');
  const settings = { className: 'monk', specName: 'brewmaster', slots: slotsOf(text.season.spec).gear };
  assert.match(readGearText(pasted, settings).error, /off_hand/);
  const { gear } = readGearText(pasted, { ...settings, canBeEmpty: ['off_hand'] });
  const compared = await run(BREWMASTER, { task: { type: 'compare', gear, best: keysOf(result.gear) } });
  assert.ok(compared.result.dps > 0);
  assert.deepEqual([...compared.problems], []);
});

test("Loa Worshiper's Band: tried by every tank, with its own stats, and it counts as an embellishment", async () => {
  const LOA = '251513';
  const wears = (set, id) => ['finger1', 'finger2'].some((slot) => readItem(set[slot]).id === id);
  for (const specId of Object.keys(allSpecs.specs)) {
    const { used, problems } = await run(specId, { bonus: (set) => (wears(set, LOA) ? 4000 : 0) });
    assert.ok(![...problems].some((problem) => /embellishments/.test(problem)), specId);
    const rings = used.flatMap((set) => [readItem(set.finger1), readItem(set.finger2)]);
    const loa = rings.filter(({ id }) => id === LOA);
    assert.ok(loa.length > 0, specId);
    assert.ok(
      loa.every((ring) => !ring.crafted_stats),
      specId,
    );
  }
  const { result } = await run('blood', { bonus: (set) => (wears(set, LOA) ? 4000 : 0) });
  const ring = [result.gear.finger1, result.gear.finger2].find(({ n }) => n === "Loa Worshiper's Band");
  assert.equal(ring.emb, 'Built-in embellishment');
  const text = await run('blood', { task: { type: 'text', mine: keysOf(result.gear) } });
  assert.equal(text.result.paste, result.paste);
});
