/* Tests the search with a stand-in for SimC (see stand-in.js). Run with "npm test". */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { findBest, racesOf, CLASS } = require('../site/search.js');
const { standIn, readItem, madeUpDps, readSets } = require('./stand-in.js');
const readLines = (paste) => Object.entries(readSets(paste).reference);
const { SEARCHES, runSearch } = require('./searches.js');

const SITE = path.join(__dirname, '..', 'site');
const recording = JSON.parse(fs.readFileSync(path.join(__dirname, 'recording.json'), 'utf8'));
const liveSeason = JSON.parse(fs.readFileSync(path.join(SITE, 'season.json'), 'utf8'));
const liveProfile = (build) => fs.readFileSync(path.join(SITE, liveSeason.profiles[build]), 'utf8');

const plain = (value) => JSON.parse(JSON.stringify(value));

for (const [name, settings] of Object.entries(SEARCHES))
  test(`the search still does exactly the same: ${name}`, async () => {
    const { result, batches, inputs, problems } = await runSearch(settings);
    assert.deepEqual([...problems], [], 'a gear set broke the rules');
    assert.notEqual(result.gear.finger1.id, result.gear.finger2.id);
    assert.deepEqual(plain(result), recording[name].result);
    assert.equal(batches, recording[name].batches);
    assert.equal(inputs, recording[name].inputs, 'SimC got different input');
  });

const runLive = async (changes = {}, extra = {}) => {
  const helper = standIn(liveSeason);
  const settings = {
    build: 'sanlayn',
    race: 'orc',
    prec: 'quick',
    off: ['Delves'],
    targets: 1,
    length: 300,
    ...changes,
  };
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
    assert.deepEqual([...problems], []);
    assert.notEqual(result.gear.finger1.id, result.gear.finger2.id);
    assert.equal(result.runes.length, liveSeason.omnium_runes.count, 'not every rune is used');
  });

test('the picked race is in every sim, also the baseline, and in the result', async () => {
  const { inputs, result } = await runLive({ race: 'vulpera' });
  assert.ok(inputs.length > 10);
  for (const input of inputs) assert.deepEqual(input.match(/^.*race=.*$/gm), ['race=vulpera']);
  assert.equal(result.race, 'vulpera');
  assert.match(result.paste, /^race=vulpera$/m);
});

const runesUsed = (used) => new Set(used.map((set) => set.omnium_talents));

test('every stat rune is tried with every flask, and every pair of the other runes', async () => {
  const { used, result, problems } = await runLive();
  assert.deepEqual([...problems], []);
  const { main, stat, last, defense } = liveSeason.omnium_runes.choices;
  const tried = new Set(
    used.flatMap(({ omnium_talents: runes, flask }) => runes.split('/').map((rune) => `${flask} ${rune}`)),
  );
  for (const flask of liveSeason.consumables.flask)
    for (const rune of Object.keys(stat)) assert.ok(tried.has(`${flask} ${rune}`), `${flask} ${rune}`);
  const all = [...runesUsed(used)].map((runes) => runes.split('/'));
  for (const one of Object.keys(main))
    for (const other of Object.keys(last))
      assert.ok(
        all.some((runes) => runes.includes(one) && runes.includes(other)),
        `${one} ${other}`,
      );
  /* the defensive rune adds no damage, so no time is spent on it */
  const defensive = all.flatMap((runes) => runes.filter((rune) => rune in defense));
  assert.equal(new Set(defensive).size, 1);
  assert.deepEqual(result.runes, readSets(result.paste).reference.omnium_talents.split('/'));
  assert.equal(result.paste.match(/^omnium_talents=/gm).length, 1);
  assert.match(result.gear.runes.n, /^Rune of /);
});

test('a better stat rune is found', async () => {
  const helper = standIn(liveSeason);
  const best = 'rune_of_critical_power';
  const sim = async (input, ...rest) => {
    const answer = await helper.sim(input, ...rest);
    const { reference, others } = readSets(input);
    const bonus = (set) => (set.omnium_talents.includes(best) ? 2000 : 0);
    answer.json.sim.players[0].collected_data.dps.mean += bonus(reference);
    others.forEach(([, set], index) => (answer.json.sim.profilesets.results[index].mean += bonus(set)));
    return answer;
  };
  const { result } = await runLive({}, { sim });
  assert.ok(result.runes.includes(best));
  assert.equal(result.gear.runes.n, 'Rune of Critical Power');
});

test('runes written as numbers, or missing in an old profile, become a full folio', async () => {
  for (const line of ['136822:1/136819:1/136817:1/136820:1/141201:1', '136822:1', '']) {
    const helper = standIn(liveSeason);
    const text = liveProfile('sanlayn').replace(/^omnium_talents=.*$/m, line && 'omnium_talents=' + line);
    const sim = async (...input) => {
      await helper.sim(...input);
      throw new Error('one batch is enough');
    };
    await assert.rejects(runLive({}, { sim, profile: text }), /one batch/);
    assert.deepEqual([...helper.problems], [], line);
    const [{ omnium_talents: runes }] = helper.used;
    if (line) assert.ok(runes.startsWith('rune_of_unleashed_fire/'), runes);
    if (line.length > 20) assert.ok(runes.includes('rune_of_the_versatile_warrior'), runes);
  }
});

test('a missing, unknown or impossible race is refused', async () => {
  for (const race of [undefined, null, '', 'haranir', 'murloc', 'orc\noutput=/x', 'constructor'])
    await assert.rejects(runLive({ race }), /Pick a race/, String(race));
});

test('a class can list the races it can be, or the ones it cannot be', () => {
  const races = ['a', 'b', 'c'].map((id) => ({ id }));
  const season = { races, class_races: { some: { only: ['c', 'a'] }, most: { except: ['b'] }, all: {} } };
  const ids = (name) => racesOf(season, name).map(({ id }) => id);
  assert.deepEqual(
    [ids('some'), ids('most'), ids('all')],
    [
      ['a', 'c'],
      ['a', 'c'],
      ['a', 'b', 'c'],
    ],
  );
  assert.equal(racesOf(liveSeason, CLASS).length, 23);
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
    if (calls === 40) stop = true;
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

test('ties are settled by source and name, never by the measured DPS', async () => {
  /* a world where every set gives the same DPS: everything ties */
  const helper = standIn(liveSeason);
  const sim = async (...input) => {
    const answer = await helper.sim(...input);
    answer.json.sim.players[0].collected_data.dps = { mean: 140000, mean_std_dev: 50 };
    for (const set of answer.json.sim.profilesets.results)
      Object.assign(set, { mean: 140000 + ((helper.inputs.length * 7) % 20), mean_error: 100 });
    return answer;
  };
  const { result } = await runLive({}, { sim });
  const raid = new Set(liveSeason.source_groups.find(([name]) => name === 'Raid')[1]);
  /* the baseline wears crafted bracers */
  for (const slot of ['back', 'feet', 'waist', 'wrists']) assert.ok(raid.has(result.gear[slot].src), slot);
});

/* Two worlds in one: gear is worth more with the right flask, so there are two different good sets. */
test('two whole sets that tie are both given, and are not mixed', async () => {
  const [flaskA, flaskB] = liveSeason.consumables.flask;
  const helper = standIn(liveSeason);
  const dpsOf = (set) => {
    const feet = readItem(set.feet).id;
    const pairA = set.flask === flaskA && feet === '268245';
    const pairB = set.flask === flaskB && feet === '268260';
    return pairA || pairB ? 150000 : 140000;
  };
  const sim = async (input, count, onProgress) => {
    const from = helper.used.length;
    const answer = await helper.sim(input, count, onProgress);
    const [reference, ...others] = helper.used.slice(from);
    answer.json.sim.players[0].collected_data.dps = { mean: dpsOf(reference), mean_std_dev: 10 };
    answer.json.sim.profilesets.results.forEach((set, index) =>
      Object.assign(set, { mean: dpsOf(others[index]), mean_error: 20 }),
    );
    return answer;
  };
  const { result } = await runLive({}, { sim });
  assert.ok(result.second, 'the second set is missing');
  const pairs = [result, result.second].map(({ gear }) => gear.flask.n + ' + ' + gear.feet.n).sort();
  assert.equal(new Set(pairs).size, 2);
  assert.ok(result.dps > 149000 && result.second.dps > 149000, 'the sets were mixed');
  assert.ok(result.starts.agree >= 2);
});

test('a better place for the piece without tier is found', async () => {
  /* The crafted helmet looks best at first. The crafted chest is better, but only with two trinkets that are only
     good together. The search finds those late in a round, when the helmet already has the only place without
     tier. */
  const helper = standIn(liveSeason);
  const craftedIn = (slot) => String(liveSeason.crafted.find((item) => item.slot === slot).id);
  const goodTrinkets = liveSeason.items
    .filter((item) => item.slot === 'trinket' && item.source === 'Ruby Life Pools')
    .map((item) => String(item.id))
    .slice(0, 2);
  assert.equal(goodTrinkets.length, 2);
  const worn = new Set(
    ['trinket1', 'trinket2'].map((slot) => readItem(readSets(liveProfile('sanlayn')).reference[slot]).id),
  );
  const dpsOf = (set) => {
    const trinkets = [readItem(set.trinket1).id, readItem(set.trinket2).id];
    const good = trinkets.filter((id) => goodTrinkets.includes(id)).length;
    const others = trinkets.filter((id) => !goodTrinkets.includes(id) && !worn.has(id)).length;
    const pair = good === 2;
    const dps = 140000 + (pair ? 1000 : good * -300) - others * 1000;
    if (readItem(set.chest).id === craftedIn('chest')) return dps + (pair ? 6000 : -1000);
    return dps + (readItem(set.head).id === craftedIn('head') ? 3000 : 0);
  };
  const sim = async (input, count, onProgress) => {
    const from = helper.used.length;
    const answer = await helper.sim(input, count, onProgress);
    const [reference, ...others] = helper.used.slice(from);
    answer.json.sim.players[0].collected_data.dps = { mean: dpsOf(reference), mean_std_dev: 10 };
    answer.json.sim.profilesets.results.forEach((set, index) =>
      Object.assign(set, { mean: dpsOf(others[index]), mean_error: 20 }),
    );
    return answer;
  };
  const { result } = await runLive({}, { sim });
  assert.equal(String(result.gear.chest.id), craftedIn('chest'));
});

const trueDps = (paste) => madeUpDps(Object.fromEntries(readLines(paste)));

/* A small made-up world with noise, like real sims. The right answer is known here. */
test('with noisy sims, five searches all end close to the best set', async () => {
  const found = [];
  for (let run = 0; run < 5; run++) {
    const helper = standIn(liveSeason);
    let state = run + 1;
    const random = () => ((state = (state * 48271) % 2147483647) - 1) / 2147483646;
    const luck = () => Math.sqrt(-2 * Math.log(random() + 1e-12)) * Math.cos(2 * Math.PI * random());
    const sim = async (input, count, onProgress) => {
      const answer = await helper.sim(input, count, onProgress);
      const error = (Number(/target_error=(.*)/.exec(input)[1]) / 100) * 125000;
      const { dps } = answer.json.sim.players[0].collected_data;
      dps.mean += (luck() * error) / 1.96;
      dps.mean_std_dev = error / 1.96;
      for (const set of answer.json.sim.profilesets.results) {
        set.mean += (luck() * error) / 1.96;
        set.mean_error = error;
      }
      return answer;
    };
    const { result } = await runLive({}, { sim });
    found.push(trueDps(result.paste));
  }
  const { result: noNoise } = await runLive();
  const best = Math.max(...found, trueDps(noNoise.paste));
  for (const dps of found) assert.ok(best - dps < best * 0.004, `${Math.round(best - dps)} DPS behind`);
});
