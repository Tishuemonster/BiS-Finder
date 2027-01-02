/* Tests the search with a stand-in for SimC (see stand-in.js). Run with "npm test". */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { findBest, racesOf, seasonFor } = require('../site/search.js');
const { standIn, readItem, madeUpDps, readSets } = require('./stand-in.js');
const readLines = (paste) => Object.entries(readSets(paste).reference);
const { SEARCHES, runSearch } = require('./searches.js');

const SITE = path.join(__dirname, '..', 'site');
const recording = JSON.parse(fs.readFileSync(path.join(__dirname, 'recording.json'), 'utf8'));
const allSpecs = JSON.parse(fs.readFileSync(path.join(SITE, 'season.json'), 'utf8'));
const liveSeason = seasonFor(allSpecs, 'blood');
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
  assert.equal(racesOf(liveSeason, 'deathknight').length, 23);
});

test('gear from a source that is off is never used', async () => {
  const off = ['Delves', 'Crafted', 'The Venomous Abyss'];
  const { used, result } = await runLive({ off });
  const forbidden = new Set(
    [...liveSeason.items, ...liveSeason.crafted.map((item) => ({ ...item, source: 'Crafted' }))]
      .filter((item) => off.includes(item.source))
      .map((item) => String(item.id)),
  );
  for (const set of used)
    for (const [slot, value] of Object.entries(set)) {
      if (['flask', 'potion', 'omnium_talents'].includes(slot) || result.kept.includes(slot)) continue;
      const { id, redirected_base_stats: original } = readItem(value);
      assert.ok(!forbidden.has(original ?? id), `${slot}: ${value}`);
    }
});

const GEAR =
  /^(head|neck|shoulders|back|chest|wrists|hands|waist|legs|feet|finger\d|trinket\d|main_hand|flask|potion)=/;

test('the baseline needs no gear from SimC, and is always the same plain set', async () => {
  const withoutGear = liveProfile('sanlayn')
    .split('\n')
    .filter((line) => !GEAR.test(line))
    .join('\n');
  const first = await runLive({}, { profile: withoutGear });
  const { result } = await runLive({ build: 'deathbringer' });
  assert.deepEqual([...first.problems], []);
  /* the runes come from the profile, so those may differ */
  const gear = ({ baseline: { runes, ...rest } }) => plain(rest);
  assert.deepEqual(gear(first.result), gear(result));
  const levels = {};
  for (const item of liveSeason.items.filter(({ source }) => source !== 'Delves'))
    levels[item.slot] = Math.max(levels[item.slot] || 0, item.ilevel);
  for (const [slot, item] of Object.entries(result.baseline)) {
    if (item.il && !/[12]$/.test(slot)) assert.equal(item.il, levels[slot], slot);
    if (['head', 'shoulders', 'chest', 'hands', 'legs'].includes(slot)) assert.ok(item.cat || item.tok, slot);
  }
});

/* a stand-in where "bonus" says how much extra DPS a set gets */
const withBonus =
  (helper, bonus) =>
  async (input, ...rest) => {
    const answer = await helper.sim(input, ...rest);
    const { reference, others } = readSets(input);
    answer.json.sim.players[0].collected_data.dps.mean += bonus(reference);
    others.forEach(([, set], index) => (answer.json.sim.profilesets.results[index].mean += bonus(set)));
    return answer;
  };
const gemsOf = (set) => Object.values(set).flatMap((value) => readItem(value).gem_id?.split('/') || []);

test('every gem is tried in all sockets, and both diamonds with 4 colors', async () => {
  const { used, problems } = await runLive();
  assert.deepEqual([...problems], []);
  const { colors, diamonds } = liveSeason.gems;
  const colorOf = (gem) => Object.keys(colors).find((color) => colors[color].includes(gem));
  const tried = new Set(
    used.map((set) => {
      const gems = gemsOf(set);
      const others = new Set(gems.filter((gem) => !diamonds.includes(gem)));
      const diamond = gems.find((gem) => diamonds.includes(gem));
      return others.size === 1 ? [...others][0] : `${diamond} ${new Set([...others].map(colorOf)).size}`;
    }),
  );
  for (const gem of Object.values(colors).flat()) assert.ok(tried.has(gem), gem);
  for (const diamond of diamonds) assert.ok(tried.has(`${diamond} 4`), diamond);
});

test('the gems are counted the way they are worn', async () => {
  const { result } = await runLive();
  for (const { gems, neck, waist, wrists, finger1, finger2 } of [result.gear, result.baseline]) {
    const worn = [neck, waist, wrists, finger1, finger2].flatMap((item) => item.gems);
    const counts = [...gems.n.matchAll(/(\d+)x /g)].map((match) => Number(match[1]));
    const singles = gems.n.split(', ').length - counts.length;
    if (!gems.n.startsWith('All '))
      assert.equal(counts.reduce((a, b) => a + b, 0) + singles, worn.length, gems.n);
    assert.equal(new Set(worn).size, gems.different);
  }
});

test('better gems and better ring enchants are found', async () => {
  const [, powerful] = liveSeason.gems.diamonds;
  const colors = Object.values(liveSeason.gems.colors);
  const bonus = (set) => {
    const gems = gemsOf(set);
    const count = colors.filter((color) => gems.some((gem) => color.includes(gem))).length;
    const enchants = ['finger1', 'finger2'].filter(
      (slot) => readItem(set[slot]).enchant_id === '8025',
    ).length;
    return count * 3000 + (gems.includes(powerful) ? 3000 : 0) + enchants * 3000;
  };
  const { result } = await runLive({}, { sim: withBonus(standIn(liveSeason), bonus) });
  assert.equal(result.gear.gems.different, 4);
  assert.equal(result.gear.gems.stats, 'Powerful Diamond');
  assert.deepEqual(result.gear.head.gems, ['Powerful Eversong Diamond']);
  assert.equal(result.gear.finger1.enchant, "Silvermoon's Alacrity");
  assert.equal(result.gear.finger2.enchant, "Silvermoon's Alacrity");
});

test('when gems make no difference, the mix with the fewest different gems is shown', async () => {
  const sim = (input, ...rest) => {
    /* the stand-in does not see the gems, so all mixes tie. A mix gets a few DPS more, like luck would give. */
    const without = input.replace(/gem_id=[\d/]+/g, 'gem_id=0');
    const lucky = (set) => (new Set(gemsOf(set)).size > 2 ? 3 : 0);
    return standIn(liveSeason)
      .sim(without, ...rest)
      .then((answer) => {
        const { reference, others } = readSets(input);
        answer.json.sim.players[0].collected_data.dps.mean += lucky(reference);
        others.forEach(([, set], index) => (answer.json.sim.profilesets.results[index].mean += lucky(set)));
        return answer;
      });
  };
  const { result } = await runLive({}, { sim });
  assert.equal(result.gear.gems.different, 1);
});

test('the page gets the cost of every item that fits in a slot', async () => {
  const { result } = await runLive();
  for (const slot of ['neck', 'back', 'waist', 'feet', 'trinket1', 'main_hand']) {
    const type = slot.replace(/\d$/, '');
    const all = [...liveSeason.items.filter(({ source }) => source !== 'Delves'), ...liveSeason.crafted];
    const expected = all.filter((item) => item.slot === type).map(({ name }) => name);
    /* the item in the slot itself, and the same ring or trinket in the other slot */
    const worn = [result.gear[slot].n, result.gear[slot === 'trinket1' ? 'trinket2' : slot].n];
    const listed = result.alts[slot].map(({ n }) => n);
    for (const name of expected) assert.ok(listed.includes(name) || worn.includes(name), `${slot}: ${name}`);
    assert.equal(new Set(listed).size, listed.length, `${slot}: something is listed twice`);
    const losses = result.alts[slot].map(({ d }) => d);
    assert.deepEqual(
      losses,
      [...losses].sort((x, y) => y - x),
    );
  }
});

/* items that tie: boots and belts, from the raid and from a dungeon */
const idOfItem = (name) => String(liveSeason.items.find((item) => item.name === name).id);
/* the third pair of boots is from the raid too, so it must not take the place of the dungeon one */
const BOOTS = ["Entombed Cultist's Sabatons", 'Poison-Proof Stompers', "Scaled Fiend's Warboots"].map(
  idOfItem,
);
const BELTS = ['Girdle of Toxic Regret', 'Sand-Scoured Greatbelt'].map(idOfItem);
const wears = (set, slot, ids) => ids.includes(readItem(set[slot]).id);

/* the stand-in gives every item its own DPS. Here these are worth the same, and more than all others. */
const tiedSim = (extra = () => 0) => {
  const helper = standIn(liveSeason);
  const same = (input) =>
    input.replace(/^((?:profileset\."\w+"\+=)?(?:feet|waist))=,id=(\d+).*$/gm, (line, start, id) =>
      [...BOOTS, ...BELTS].includes(id) ? `${start}=,id=1` : line,
    );
  return async (input, ...rest) => {
    const answer = await helper.sim(same(input), ...rest);
    const { reference, others } = readSets(input);
    const bonus = (set) =>
      (wears(set, 'feet', BOOTS) ? 4000 : 0) + (wears(set, 'waist', BELTS) ? 4000 : 0) + extra(set);
    answer.json.sim.players[0].collected_data.dps.mean += bonus(reference);
    others.forEach(([, set], index) => (answer.json.sim.profilesets.results[index].mean += bonus(set)));
    return answer;
  };
};

test('an item that ties is shown next to the worn one: the raid first, then the dungeon', async () => {
  const { result } = await runLive({}, { sim: tiedSim() });
  assert.equal(result.gear.feet.n, "Entombed Cultist's Sabatons");
  assert.equal(result.seconds.feet.n, 'Poison-Proof Stompers');
  assert.equal(result.gear.waist.n, 'Girdle of Toxic Regret');
  assert.equal(result.seconds.waist.n, 'Sand-Scoured Greatbelt');
  assert.equal(result.mixes.count, 2 ** Object.keys(result.seconds).length);
  assert.equal(result.mixes.tie, true);
});

test('two items that are fine alone but bad together are never both shown', async () => {
  const bothSecond = (set) => wears(set, 'feet', [BOOTS[1]]) && wears(set, 'waist', [BELTS[1]]);
  const { result } = await runLive({}, { sim: tiedSim((set) => (bothSecond(set) ? -5000 : 0)) });
  assert.ok(!(result.seconds.feet && result.seconds.waist), 'both are shown');
  assert.ok(result.seconds.feet || result.seconds.waist, 'one of them is fine');
  assert.ok(result.mixes.worst <= result.dps * 0.005);
});

test('Stop while the options are checked keeps the finished result', async () => {
  const messages = [];
  let stop = false;
  const helper = standIn(liveSeason);
  const { result } = await runLive(
    {},
    {
      sim: helper.sim,
      say: (message) => {
        messages.push(message);
        if (message.type === 'progress' && messages.some(({ part }) => part === 'options'))
          stop ||= !messages.stopped;
        if (stop) messages.stopped = true;
      },
      stopped: () => stop,
      clearStop: () => (stop = false),
    },
  );
  assert.equal(result.early, false);
  assert.equal(result.optionsStopped, 1);
  assert.equal(result.mixes, undefined);
  const whole = await runLive();
  assert.deepEqual(result.gear.head, whole.result.gear.head);
});

test('the visitor is told when SimC has a better set', async () => {
  const profile = liveProfile('sanlayn');
  const simcFeet = /^feet=.*?id=(\d+)/m.exec(profile)[1];
  const isSimcs = (set) =>
    set.wrists.includes('8960/13454') && readItem(set.feet).id === simcFeet && set.head.includes('268229');
  const run = (changes) =>
    runLive(changes, {
      sim: withBonus(standIn(liveSeason), (set) =>
        isSimcs(set) && set.finger2.includes('32/36') && set.neck.includes('268265') ? 90000 : 0,
      ),
    });
  const { result } = await run({});
  const warned = result.warnings.filter((warning) => warning.startsWith('CHECK THE SEARCH'));
  assert.equal(warned.length, 1, 'not told');
  /* SimC's set wears gear from a source that is off: comparing would not be fair */
  const other = await run({ off: ['Delves', 'The Venomous Abyss'] });
  assert.deepEqual(
    other.result.warnings.filter((warning) => warning.startsWith('CHECK THE SEARCH')),
    [],
  );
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
  /* One run can be unlucky: in 60 runs in 15 such worlds the average was 257 DPS behind, and the worst 693 to 1,004. */
  const behind = found.map((dps) => best - dps);
  const average = behind.reduce((total, dps) => total + dps) / behind.length;
  assert.ok(average < best * 0.004, `${behind.map(Math.round)} DPS behind`);
  assert.ok(Math.max(...behind) < best * 0.01, `${behind.map(Math.round)} DPS behind`);
});
