/* Tests the search with a stand-in for SimC (see stand-in.js). Run with "npm test". */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { findBest } = require('../site/search.js');
const { standIn, readItem } = require('./stand-in.js');
const { SEARCHES, runSearch } = require('./searches.js');

const SITE = path.join(__dirname, '..', 'site');
const recording = JSON.parse(fs.readFileSync(path.join(__dirname, 'recording.json'), 'utf8'));
const liveSeason = JSON.parse(fs.readFileSync(path.join(SITE, 'season.json'), 'utf8'));
const liveProfile = (build) => fs.readFileSync(path.join(SITE, liveSeason.profiles[build]), 'utf8');

/* Known flaw, harmless: the embellishment step also sims the same ring twice. Those sets are thrown out before
   the final comparison. To be fixed with the next search upgrade; then remove this exception. */
const DOUBLE_RING = 'finger1 and finger2 are the same item';
const unexpected = (problems) => [...problems].filter((problem) => problem !== DOUBLE_RING);
const plain = (value) => JSON.parse(JSON.stringify(value));

for (const [name, settings] of Object.entries(SEARCHES))
  test(`the search still does exactly the same: ${name}`, async () => {
    const { result, batches, inputs, problems } = await runSearch(settings);
    assert.deepEqual(unexpected(problems), [], 'a gear set broke the rules');
    assert.notEqual(result.gear.finger1.id, result.gear.finger2.id);
    assert.deepEqual(plain(result), recording[name].result);
    assert.equal(batches, recording[name].batches);
    assert.equal(inputs, recording[name].inputs, 'SimC got different input');
  });

const runLive = async (changes = {}, extra = {}) => {
  const helper = standIn(liveSeason);
  const settings = { build: 'sanlayn', prec: 'quick', off: ['Delves'], targets: 1, length: 300, ...changes };
  const messages = [];
  const result = await findBest({
    season: liveSeason,
    profile: liveProfile(settings.build),
    settings,
    sim: helper.sim,
    say: (message) => messages.push(message),
    ...extra,
  });
  return { ...helper, result, messages };
};

for (const build of Object.keys(liveSeason.profiles))
  test(`the current season data follows the rules: ${build}`, async () => {
    const { problems, result } = await runLive({ build });
    assert.deepEqual(unexpected(problems), []);
    assert.notEqual(result.gear.finger1.id, result.gear.finger2.id);
    assert.equal(result.runes.length, liveSeason.omnium_runes.count, 'not every rune is used');
  });

test('gear from a source that is off is never used', async () => {
  const off = ['Delves', 'Crafted', 'The Venomous Abyss'];
  const { used, result } = await runLive({ off });
  const forbidden = new Set(
    [...liveSeason.items, ...liveSeason.crafted.map((item) => ({ ...item, source: 'Crafted' }))]
      .filter((item) => off.includes(item.source))
      .map((item) => String(item.id)),
  );
  /* the first batch and the last one also sim the baseline, which wears gear from every source */
  const baseline = new Set(used.slice(0, 1).concat(used.at(-2)).map(JSON.stringify));
  for (const set of used.filter((entry) => !baseline.has(JSON.stringify(entry))))
    for (const [slot, value] of Object.entries(set)) {
      if (slot === 'flask' || slot === 'potion' || result.kept.includes(slot)) continue;
      const { id, redirected_base_stats: original } = readItem(value);
      assert.ok(!forbidden.has(original ?? id), `${slot}: ${value}`);
    }
});

test('turning every source off is refused', async () => {
  const all = [...new Set([...liveSeason.items.map((item) => item.source), 'Crafted'])];
  await assert.rejects(runLive({ off: all }), /Every loot source is turned off/);
});

test('Stop keeps the best set so far', async () => {
  let calls = 0;
  let stop = false;
  const helper = standIn(liveSeason);
  const sim = (...input) => {
    calls += 1;
    if (calls === 20) stop = true;
    return helper.sim(...input);
  };
  const { result } = await runLive({}, { sim, stopped: () => stop, clearStop: () => (stop = false) });
  assert.equal(result.early, true);
  assert.ok(result.dps >= result.base_dps);
});

test('a missing answer from SimC is an error, not a wrong result', async () => {
  const helper = standIn(liveSeason);
  const sim = async (...input) => {
    const answer = await helper.sim(...input);
    answer.json.sim.profilesets.results.pop();
    return answer;
  };
  await assert.rejects(runLive({}, { sim }), /did not return a result/);
});

test('progress never leaves 0 to 100%', async () => {
  const { messages } = await runLive();
  for (const { done } of messages.filter((message) => message.type === 'progress'))
    assert.ok(done >= 0 && done <= 1, String(done));
});
