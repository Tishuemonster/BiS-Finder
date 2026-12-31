/* Tests "Good enough", "Sim my set" and "Compare with my gear" with a stand-in for SimC. Run with "npm test". */
const { test, before } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { findBest, seasonFor, slotsOf } = require('../site/search.js');
const { whyNotWear, estimatedLoss } = require('../site/my-set.js');
const { readGearText } = require('../site/gear-text.js');
const { standIn, readItem, readSets } = require('./stand-in.js');

const SITE = path.join(__dirname, '..', 'site');
const season = seasonFor(JSON.parse(fs.readFileSync(path.join(SITE, 'season.json'), 'utf8')), 'blood');
const profile = fs.readFileSync(path.join(SITE, season.profiles.sanlayn), 'utf8');
const settings = { build: 'sanlayn', race: 'orc', prec: 'quick', off: ['Delves'], targets: 1, length: 300 };
const keysOf = (gear) => Object.fromEntries(Object.entries(gear).map(([slot, item]) => [slot, item.k]));

let result;
let best;
before(async () => {
  result = await findBest({ season, profile, settings, sim: standIn(season).sim, say() {} });
  best = keysOf(result.gear);
});
async function runTask(task, sim) {
  const helper = standIn(season);
  const answer = await findBest({ season, profile, settings, task, say() {}, sim: sim || helper.sim });
  return { answer, ...helper };
}

test('a set can be made again from its short names, exactly', async () => {
  const { answer } = await runTask({ type: 'text', mine: best });
  assert.equal(answer.paste, result.paste);
});

test('every option on the page can be simmed, unless a rule forbids it', async () => {
  for (const [slot, options] of Object.entries(result.alts)) {
    if (['gems', 'ring_enchants'].includes(slot)) continue;
    for (const option of options) {
      const task = runTask({ type: 'text', mine: { ...best, [slot]: option.k } });
      /* the page and the search must agree about the rules */
      if (whyNotWear(result.gear, slot, option)) await assert.rejects(task, /breaks the rules/, option.n);
      else assert.ok((await task).answer.paste.length > 100, option.n);
    }
  }
});

test('unknown items, gems and enchants are refused', async () => {
  const bad = {
    head: ['1', '271474,output=/x', 'constructor', undefined],
    flask: ['other\noutput=/x', '__proto__'],
    runes: ['rune_of_murlocs'],
    gems: ['240983', best.gems + '/240894', best.gems.replace(/\d+$/, '1')],
    ring_enchants: ['7967', '7967/1', '7967/7967/7967'],
  };
  for (const [slot, keys] of Object.entries(bad))
    for (const key of keys)
      await assert.rejects(
        runTask({ type: 'text', mine: { ...best, [slot]: key } }),
        /new search/,
        `${slot} ${key}`,
      );
});

test('"Sim my set" keeps the gear and finds the gems that fit it', async () => {
  const option = result.alts.back.find((item) => !whyNotWear(result.gear, 'back', item));
  const lapis = season.gems.colors.Lapis[0];
  const helper = standIn(season);
  /* with this back, one gem is suddenly much better */
  const sim = async (input, ...rest) => {
    const answer = await helper.sim(input, ...rest);
    const { reference, others } = readSets(input);
    const bonus = (set) =>
      set.back.includes(option.id) ? Object.values(set).join().split(lapis).length * 2000 : 0;
    answer.json.sim.players[0].collected_data.dps.mean += bonus(reference);
    others.forEach(([, set], index) => (answer.json.sim.profilesets.results[index].mean += bonus(set)));
    return answer;
  };
  const { answer } = await runTask({ type: 'mine', mine: { ...best, back: option.k }, best }, sim);
  assert.deepEqual([...helper.problems], []);
  assert.equal(answer.gear.back.n, option.n);
  for (const slot of ['head', 'neck', 'legs', 'finger1', 'trinket2', 'main_hand'])
    assert.equal(answer.gear[slot].k, best[slot], slot);
  assert.match(answer.gear.gems.n, /^All .* Lapis$/);
  assert.ok(answer.paste.includes(lapis));
});

test('the rules for swaps', () => {
  const tier = { cat: 1 };
  const gear = {
    head: tier,
    shoulders: { n: 'crafted' },
    chest: tier,
    hands: { tok: 1 },
    legs: tier,
    finger1: { id: 1 },
    finger2: { id: 2, emb: 'A' },
    wrists: { emb: 'B' },
    waist: {},
  };
  assert.match(whyNotWear(gear, 'head', {}), /4-piece/);
  assert.equal(whyNotWear(gear, 'head', tier), '');
  assert.equal(whyNotWear(gear, 'shoulders', {}), '', 'the piece without tier may be another one');
  assert.match(whyNotWear(gear, 'finger1', { id: 2 }), /other slot/);
  assert.match(whyNotWear(gear, 'waist', { emb: 'C' }), /embellished/);
  assert.equal(whyNotWear(gear, 'wrists', { emb: 'C' }), '');
  assert.equal(estimatedLoss({ a: { d: -500 }, b: { d: -200, close: true }, c: { d: 40 } }), 500);
});

const wantedGear = ({ spec }) => ({
  className: spec.class,
  specName: spec.simc_spec,
  slots: slotsOf(spec).gear,
});
const BLOOD = wantedGear(season);

test('pasted gear: only the numbers of the worn items are read', async () => {
  const text = `# My name - Blood\ndeathknight="My name"\nserver=somewhere\noutput=/etc/x\n${profile}\n# head=,id=999`;
  const { gear, error } = readGearText(
    text.replace('id=271474', 'id=271474,html=/x,name=<b>,source=5'),
    BLOOD,
  );
  assert.equal(error, undefined);
  assert.equal(Object.keys(gear).length, 15);
  assert.equal(gear.head.id, '271474');
  for (const options of Object.values(gear))
    for (const [name, value] of Object.entries(options))
      assert.match(`${name}=${value}`, /^[a-z_]+=[0-9/:]+$/);
  assert.ok(!JSON.stringify(gear).includes('html'));

  const { inputs, answer } = await runTask({ type: 'compare', gear, best });
  const input = inputs.at(-1);
  assert.ok(!/My name|somewhere|output=/.test(input));
  assert.equal(input.match(/^race=.*$/m)[0], 'race=orc');
  /* the gear is simmed as it is, with its own gems and enchants */
  const [[, mine]] = readSets(input).others;
  for (const [slot, options] of Object.entries(gear)) assert.deepEqual(readItem(mine[slot]), options, slot);
  assert.ok(answer.dps > 0 && answer.bestDps > 0);
});

test('pasted gear: problems are explained', () => {
  const problem = (text) => readGearText(text, BLOOD).error;
  assert.match(problem('  '), /Paste/);
  assert.match(problem('hello'), /no gear/);
  assert.match(problem('head=,id=1'), /missing: neck/);
  assert.match(problem('druid="Bear"\n' + profile), /another class/);
  assert.match(problem(profile.replace('spec=blood', 'spec=frost')), /another spec/);
  assert.match(problem('x'.repeat(300000)), /too long/);
  assert.equal(problem(profile.replace(/\n/g, '\r\n')), undefined);
});
