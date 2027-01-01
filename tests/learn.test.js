/* Tests the step that learns from the sims of a search (site/learn.js). Run with "npm test". */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { makeLearner, proposeSets, highestStat } = require('../site/learn.js');
const { findBest, racesOf, seasonFor } = require('../site/search.js');
const { standIn } = require('./stand-in.js');

const SITE = path.join(__dirname, '..', 'site');
const allSpecs = JSON.parse(fs.readFileSync(path.join(SITE, 'season.json'), 'utf8'));

/* A tiny game: four slots, and one potion that costs 3,000 DPS as soon as Haste is not below Crit. */
const item = (name, crit, haste, extra = 0) => ({ name, crit, haste, extra });
const CHOICES = {
  head: [item('crit head', 110, 90), item('haste head', 90, 110), item('even head', 100, 100)],
  ring: [item('crit ring', 110, 90), item('haste ring', 90, 110), item('bad ring', 100, 100, -900)],
  /* worth 500, but it has so much Haste that it only works together with more Crit somewhere else */
  trinket: [item('plain trinket', 0, 0), item('haste trinket', 0, 30, 500)],
  feet: [item('haste feet', 90, 110, 30), item('crit feet', 110, 90)],
};
const describe = (set) => {
  const worn = Object.entries(set);
  const ratings = [500, 480, 300, 200];
  for (const [, { crit, haste }] of worn) {
    ratings[0] += crit;
    ratings[1] += haste;
  }
  return {
    ratings,
    effects: [...worn.map(([slot, { name }]) => `${slot}:${name}`), 'highest:potion/' + highestStat(ratings)],
  };
};
const trueDps = (set) => {
  const { ratings } = describe(set);
  const extra = Object.values(set).reduce((total, { extra }) => total + extra, 0);
  return 100000 + extra + 4 * (ratings[0] + ratings[1]) - (highestStat(ratings) === 'crit' ? 0 : 3000);
};
const everySet = Object.entries(CHOICES).reduce(
  (sets, [slot, items]) => sets.flatMap((set) => items.map((worn) => ({ ...set, [slot]: worn }))),
  [{}],
);
const namesOf = (set) =>
  Object.values(set)
    .map(({ name }) => name)
    .join();

/* "luck" is a number from -1 to 1 that is always the same for the same sim, so the test never fails by chance */
const luck = (index) => Math.sin(index * 12.9898) % 1;
function trained(sets, noise = 200) {
  const learner = makeLearner(describe);
  sets.forEach((set, index) => learner.remember(set, trueDps(set) + noise * luck(index + 1), noise));
  learner.learn();
  return learner;
}
const STUCK = {
  head: CHOICES.head[2],
  ring: CHOICES.ring[0],
  trinket: CHOICES.trinket[0],
  feet: CHOICES.feet[0],
};
const options = { choices: CHOICES, isAllowed: () => true, nameOf: namesOf, count: 5 };

test('on a tie Haste counts as the highest stat, not Crit', () => {
  assert.equal(highestStat([10, 10, 5, 5]), 'haste');
  assert.equal(highestStat([11, 10, 5, 5]), 'crit');
  assert.equal(highestStat([1, 2, 5, 4]), 'mastery');
  assert.equal(highestStat([1, 2, 3, 4]), 'versatility');
});

test('it finds two swaps that only work together', () => {
  /* the starting point of this test: no single swap is a real gain, but a pair is */
  const singles = Object.keys(CHOICES).flatMap((slot) =>
    CHOICES[slot].map((worn) => trueDps({ ...STUCK, [slot]: worn }) - trueDps(STUCK)),
  );
  assert.ok(Math.max(...singles) <= 0, 'one swap is enough, so this does not test anything');
  const best = Math.max(...everySet.map(trueDps));
  assert.ok(best > trueDps(STUCK) + 300);

  const learner = trained([...everySet, ...everySet, ...everySet]);
  const [first] = proposeSets(learner, STUCK, options);
  assert.equal(trueDps(first), best, namesOf(first));
});

test('it only proposes sets that are allowed, and no set twice', () => {
  const isAllowed = (set) => set.trinket.name !== 'haste trinket';
  const proposed = proposeSets(trained(everySet), STUCK, { ...options, isAllowed, count: 40 });
  assert.ok(proposed.length > 1);
  assert.ok(proposed.every(isAllowed));
  assert.equal(new Set(proposed.map(namesOf)).size, proposed.length);
});

test('sets with something unknown are skipped instead of spoiling the numbers', () => {
  const unknown = { ...STUCK, head: item('unknown', NaN, NaN) };
  const learner = makeLearner((set) => (set === unknown ? null : describe(set)));
  everySet.forEach((set) => learner.remember(set, trueDps(set), 100));
  learner.remember(unknown, 90000, 100);
  learner.learn();
  assert.ok(Number.isFinite(learner.guess(STUCK)));
});

for (const spec of Object.keys(allSpecs.specs))
  test(`a whole search learns, and always ends the same way: ${spec}`, async () => {
    const season = seasonFor(allSpecs, spec);
    const [build] = Object.keys(season.profiles);
    /* specs.test.js checks that every set follows the rules of the game */
    const run = async (changes = {}) => {
      const helper = standIn(season);
      const parts = []; /* in which part of the search every sim was */
      let part = '';
      const result = await findBest({
        season: { ...season, ...changes },
        profile: fs.readFileSync(path.join(SITE, season.profiles[build]), 'utf8'),
        settings: {
          build,
          race: racesOf(season, season.spec.class)[0].id,
          prec: 'quick',
          off: ['Delves'],
          targets: 1,
          length: 300,
        },
        sim: (...asked) => {
          parts.push(part);
          return helper.sim(...asked);
        },
        say: (message) => {
          if (message.type === 'part') part = message.part;
        },
      });
      return { result, inputs: helper.inputs, parts };
    };
    const first = await run();
    const again = await run();
    /* "Continue your search?" gives the saved answers to the search again, so it must ask for the same sims */
    assert.deepEqual(again.inputs, first.inputs);
    const without = await run({ stats: undefined });
    assert.ok(first.parts.includes('learn'), 'nothing was proposed');
    assert.ok(!without.parts.includes('learn'));
    assert.ok(first.result.dps >= without.result.dps, 'learning made the result worse');
  });
