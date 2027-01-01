/* Runs the real SimC from site/simc.bin once, without a browser. Run with "npm run test:simc".
   It proves that the engine works and that the current season data is something SimC understands. */
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');

const SITE = path.join(__dirname, '..', 'site');
const { findBest, racesOf, seasonFor } = require('../site/search.js');
const createSimc = require('../site/simc.js');
const allSpecs = JSON.parse(fs.readFileSync(path.join(SITE, 'season.json'), 'utf8'));
const season = seasonFor(allSpecs, 'blood');
const code = zlib.gunzipSync(fs.readFileSync(path.join(SITE, 'simc.bin')));

/* SimC's threads would keep the test open */
after(() => setTimeout(() => process.exit(), 500));

async function runSimc(input) {
  const wasm = await WebAssembly.compile(code);
  const log = [];
  const simc = await createSimc({
    pool: 4,
    print: (line) => log.push(line),
    printErr: (line) => log.push(line),
    instantiateWasm: (imports, onReady) => {
      WebAssembly.instantiate(wasm, imports).then((instance) => onReady(instance, wasm));
      return {};
    },
  });
  simc.FS.writeFile('/input.simc', input);
  try {
    simc.callMain(['/input.simc', 'threads=2', 'json2=/result.json']);
  } catch (error) {
    if (error?.name !== 'ExitStatus') throw error;
  }
  assert.ok(simc.FS.analyzePath('/result.json').exists, log.slice(-20).join('\n'));
  return { json: JSON.parse(simc.FS.readFile('/result.json', { encoding: 'utf8' })), log };
}

for (const [spec, race] of [
  ['blood', 'orc'],
  ['vengeance', 'void_elf'],
  ['guardian', 'haranir'],
  ['brewmaster', 'pandaren'],
  ['protection_paladin', 'earthen'],
  ['protection_warrior', 'haranir'],
])
  test(
    `SimC runs the first two batches of a real search, the baseline and 128 swaps: ${spec}`,
    { timeout: 600000 },
    async () => {
      const season = seasonFor(allSpecs, spec);
      const [build] = Object.keys(season.profiles);
      const answers = [];
      const profile = fs.readFileSync(path.join(SITE, season.profiles[build]), 'utf8');
      const search = findBest({
        season,
        profile,
        settings: { build, race, prec: 'quick', off: [], targets: 1, length: 30 },
        say: () => {},
        sim: async (input) => {
          if (answers.length === 2) throw new Error('two batches are enough');
          /* much less precise than a real search, to keep the test short */
          const quick = input
            .replace(/target_error=.*/, 'target_error=0')
            .replace(/iterations=.*/, 'iterations=20');
          answers.push(await runSimc(quick));
          return answers.at(-1);
        },
      });
      await assert.rejects(search, /two batches are enough/);

      const [baseline, swaps] = answers;
      const dps = baseline.json.sim.players[0].collected_data.dps.mean;
      assert.ok(dps > 50000 && dps < 1000000, `strange DPS: ${dps}`);
      assert.equal(swaps.json.sim.profilesets.results.length, 128);
      const problems = answers
        .flatMap(({ log }) => log)
        .filter((line) =>
          /^error|\berror:|unknown (item|option|talent)|unsupported|not implemented/i.test(line),
        );
      assert.deepEqual(problems, []);
      console.log(`SimC ${baseline.json.version} ${baseline.json.git_revision}: ${Math.round(dps)} DPS`);
    },
  );

test('SimC knows every rune, and a different one changes the DPS', { timeout: 600000 }, async () => {
  const { choices, everyone } = season.omnium_runes;
  const folio = Object.values(choices).map((runes) => Object.keys(runes)[0]);
  const full = [...folio, ...Object.keys(everyone)];
  const profile = fs.readFileSync(path.join(SITE, season.profiles.sanlayn), 'utf8');
  const sets = full.map((rune, index) => {
    const without = full.filter((other) => other !== rune).join('/');
    return `profileset."without${index}"+=omnium_talents=${without}`;
  });
  const others = Object.values(choices).flatMap((runes) => Object.keys(runes).slice(1));
  const { json, log } = await runSimc(
    [
      profile.replace(/^omnium_talents=.*$/m, 'omnium_talents=' + full.join('/')),
      'iterations=300\ntarget_error=0\nmax_time=60',
      ...sets,
      ...others.map((rune) => `profileset."${rune}"+=omnium_talents=${rune}`),
    ].join('\n') + '\n',
  );
  const { mean } = json.sim.players[0].collected_data.dps;
  const lost = json.sim.profilesets.results.find(
    ({ name }) => name === 'without' + full.indexOf('rune_of_critical_mass'),
  );
  assert.ok(lost.mean < mean * 0.98, `${lost.mean} is not less than ${mean}`);
  assert.deepEqual(
    log.filter((line) => /rune_of/.test(line) && /unknown|invalid|error/i.test(line)),
    [],
  );
});

for (const spec of Object.keys(allSpecs.specs))
  test(`SimC knows every race that can be picked: ${spec}`, { timeout: 600000 }, async () => {
    const season = seasonFor(allSpecs, spec);
    const [file] = Object.values(season.profiles);
    const profile = fs.readFileSync(path.join(SITE, file), 'utf8');
    const races = racesOf(season, season.spec.class).map(({ id }) => id);
    /* one character for each race in the same run, because every start of SimC takes a lot of memory */
    const [first, ...others] = races;
    const { json, log } = await runSimc(
      [
        profile.replace(/^race=.*$/m, 'race=' + first),
        'iterations=2\ntarget_error=0\nmax_time=30',
        ...others.map((id) => `copy=${id}\nrace=${id}`),
      ].join('\n') + '\n',
    );
    /* SimC has some races twice, once for each side */
    const simmed = json.sim.players.map(({ race }) => race.replace(/_(alliance|horde)$/, ''));
    assert.deepEqual(simmed.sort(), races.sort());
    assert.deepEqual(
      log.filter((line) => /unknown race|invalid race/i.test(line)),
      [],
    );
  });

for (const spec of ['vengeance', 'guardian', 'brewmaster', 'protection_paladin', 'protection_warrior'])
  test(
    `SimC knows every weapon, shield and weapon enchant, and all of them count: ${spec}`,
    { timeout: 600000 },
    async () => {
      const season = seasonFor(allSpecs, spec);
      const profile = fs.readFileSync(path.join(SITE, Object.values(season.profiles)[0]), 'utf8');
      /* SimC's build for Guardian Druid is from another season, so it has no gear here */
      const own = /^main_hand=.*$/m.exec(profile)?.[0] || 'main_hand=,id=268215,ilevel=344,enchant_id=8039';
      const usual = own.replace(/enchant_id=\d+/, 'enchant_id=0');
      const lines = season.spec.weapon_enchants.map(
        (id) => `profileset."enchant ${id}"+=${usual.replace('enchant_id=0', 'enchant_id=' + id)}`,
      );
      const twoWeapons = spec === 'vengeance' || spec === 'brewmaster';
      for (const { id, ilevel, slot, type, hand } of [...season.items, ...season.crafted]) {
        if (type) lines.push(`profileset."item ${id}"+=${slot}=,id=${id},ilevel=${ilevel}`);
        /* the build has a two-handed weapon, so a one-handed one needs another one next to it */
        if (spec === 'brewmaster' && type === 'one_hand')
          lines.push(`profileset."item ${id}"+=off_hand=,id=251186,ilevel=341`);
        if (spec === 'brewmaster' && type === 'one_hand' && hand !== 'main')
          lines.push(`profileset."off hand ${id}"+=main_hand=,id=268209,ilevel=344`);
        if (twoWeapons && type && hand !== 'main')
          lines.push(`profileset."off hand ${id}"+=off_hand=,id=${id},ilevel=${ilevel}`);
      }
      const { json, log } = await runSimc(
        [
          profile.replace(/^main_hand=.*$/m, ''),
          usual,
          'iterations=200\ntarget_error=0\nmax_time=120',
          ...lines,
        ].join('\n') + '\n',
      );
      const { results } = json.sim.profilesets;
      const names = new Set(lines.map((line) => /"(.+?)"/.exec(line)[1]));
      assert.equal(results.length, names.size);
      const { mean } = json.sim.players[0].collected_data.dps;
      /* the same random numbers are used, so an enchant that does nothing would give exactly the same DPS */
      for (const { name, mean: dps } of results) {
        assert.ok(dps > mean * 0.85, `${name}: ${dps}`);
        if (name.startsWith('enchant')) assert.notEqual(Math.round(dps), Math.round(mean), name);
      }
      assert.deepEqual(
        log.filter((line) => /^error|unknown (item|option)|not implemented/i.test(line)),
        [],
      );
    },
  );

test(
  'SimC accepts talents for the hero tree that it has no Protection Warrior build for',
  { timeout: 600000 },
  async () => {
    const { profiles } = allSpecs.specs.protection_warrior;
    const profile = fs.readFileSync(path.join(SITE, profiles.colossus), 'utf8');
    const talents =
      'CkEAAAAAAAAAAAAAAAAAAAAAA02AAAzMDzMzMzMzmxsMjxYmGGDLzMzMDGzMAAAAYZAYGDwAbwyiRjZAMbYmNYGzMY2AgZGAAmBGD';
    const { json } = await runSimc(
      profile.replace(/^talents=.*$/m, 'talents=' + talents) +
        '\niterations=20\ntarget_error=0\nmax_time=60\n',
    );
    assert.ok(json.sim.players[0].collected_data.dps.mean > 50000);
  },
);
