/* Checks the files of the website themselves. Run with "npm test". */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { readHeaders } = require('./server.js');

const ROOT = path.join(__dirname, '..');
const SITE = path.join(ROOT, 'site');
const read = (...name) => fs.readFileSync(path.join(...name), 'utf8');
const html = read(SITE, 'index.html');
const season = JSON.parse(read(SITE, 'season.json'));
const OUR_CODE = [
  'page.js',
  'engine.js',
  'storage.js',
  'talents.js',
  'race-list.js',
  'my-set.js',
  'gear-text.js',
  'batch.js',
  'search.js',
  'learn.js',
  'worker.js',
];

test('the version is the same in all three places', () => {
  const version = read(SITE, 'version.txt').trim();
  assert.match(version, /^\d+\.\d+$/);
  assert.equal(/<meta name="version" content="([^"]+)">/.exec(html)[1], version);
  assert.equal(/Version ([\d.]+)/.exec(html)[1], version);
});

test('the page has no code or styles inside it, because the security settings block them', () => {
  assert.doesNotMatch(html, /<style|\sstyle=|\son\w+=|<script>/);
  assert.doesNotMatch(read(SITE, 'page.js'), /\sstyle="|\son\w+="/);
});

test('nothing is loaded from other websites', () => {
  const loaded = [...html.matchAll(/(?:src|<link[^>]*href)="([^"]+)"/g)].map((match) => match[1]);
  assert.ok(loaded.length >= 5);
  for (const address of loaded) assert.doesNotMatch(address, /^(https?:)?\/\//);
  assert.doesNotMatch(read(SITE, 'style.css'), /url\(["']?(https?:)?\/\//);
  for (const name of OUR_CODE) {
    /* links that a visitor can click are fine */
    const addresses = read(SITE, name).match(/(?<!href=")https?:\/\/[^\s"'`]+/g) || [];
    assert.deepEqual(addresses, [], name);
  }
});

test('the security settings are strict', () => {
  const headers = readHeaders(SITE);
  const rules = headers['Content-Security-Policy'];
  assert.match(rules, /default-src 'none'/);
  assert.doesNotMatch(rules, /unsafe-inline|'unsafe-eval'|https?:|\*/);
  assert.equal(headers['X-Content-Type-Options'], 'nosniff');
  /* SimC cannot use several CPU threads without these two */
  assert.equal(headers['Cross-Origin-Opener-Policy'], 'same-origin');
  assert.equal(headers['Cross-Origin-Embedder-Policy'], 'require-corp');
});

test('the required notices are there', () => {
  assert.match(html, /unofficial fan project/);
  assert.match(html, /trademarks of Blizzard Entertainment/);
  assert.match(html, /Coded by Claude, an AI/);
  assert.match(html, /does not measure survival/);
  assert.match(html, /<h2>Privacy<\/h2>/);
  assert.match(html, /href="licenses\.txt"/);
  const licenses = read(SITE, 'licenses.txt');
  for (const name of [
    'GENERAL PUBLIC LICENSE',
    'Barlow',
    'Grenze',
    'fmt',
    'RapidJSON',
    'RapidXml',
    'musl',
    'mimalloc',
  ])
    assert.ok(licenses.includes(name), name);
});

test('the SimC version is the same in the build script and the README', () => {
  const commit = /COMMIT:-([0-9a-f]{40})/.exec(read(ROOT, 'tools', 'build_engine.sh'))[1];
  assert.ok(read(ROOT, 'README.md').includes(commit));
});

test('season.json is complete', () => {
  const SLOTS =
    'head neck shoulders back chest wrists hands waist legs feet finger trinket main_hand off_hand'.split(
      ' ',
    );
  const all = [...season.items, ...season.crafted];
  assert.equal(new Set(all.map((item) => item.id)).size, all.length, 'an item is listed twice');
  for (const item of all) {
    assert.ok(Number.isInteger(item.id) && Number.isInteger(item.ilevel), item.name);
    assert.ok(SLOTS.includes(item.slot), `${item.name}: ${item.slot}`);
    if (season.add_socket[item.slot])
      assert.ok(Number.isInteger(item.built_in_sockets), `${item.name}: run fill_sockets.py`);
  }
  for (const item of season.items) assert.ok(item.source, item.name);
  const knownSources = season.source_groups.flatMap(([, sources]) => sources);
  for (const item of season.items)
    assert.ok(knownSources.includes(item.source), `${item.name}: ${item.source} has no group`);
  const { stats } = season;
  const isStats = (list) => Array.isArray(list) && list.length === 4 && list.every(Number.isInteger);
  for (const item of season.items)
    assert.ok(isStats(stats.items[item.id]), `${item.name}: run fill_stats.js`);
  for (const item of season.crafted) {
    /* one with an embellishment of its own has fixed stats, like a dropped item */
    const isFilled = item.embellished ? isStats(stats.items[item.id]) : stats.crafted[item.id] > 0;
    assert.ok(isFilled, `${item.name}: run fill_stats.js`);
  }
  for (const id of Object.values(season.specs).flatMap(({ tier }) => Object.values(tier)))
    assert.ok(isStats(stats.items[id]), `tier piece ${id}: run fill_stats.js`);
  for (const gem of [...season.gems.diamonds, ...Object.values(season.gems.colors).flat()])
    assert.ok(isStats(stats.gems[gem]), `gem ${gem}: run fill_stats.js`);
  for (const flask of season.consumables.flask)
    assert.ok(isStats(stats.flasks[flask]), `${flask}: run fill_stats.js`);
  for (const drink of [...season.consumables.flask, ...season.consumables.potion]) {
    assert.ok(season.names.consumables[drink], `${drink} has no name`);
    assert.ok(season.consumable_item_ids[drink], `${drink} has no item number`);
  }
  const races = new Set(season.races.map(({ id }) => id));
  assert.equal(races.size, season.races.length, 'a race is listed twice');
  for (const { id, name, side } of season.races) {
    assert.match(id, /^[a-z_]+$/);
    assert.ok(name && ['Alliance', 'Horde', 'Both'].includes(side), id);
  }
  const lists = Object.values(season.class_races).flatMap(({ only = [], except = [] }) => [
    ...only,
    ...except,
  ]);
  const racials = Object.values(season.specs).flatMap((spec) => Object.keys(spec.unused_racials));
  for (const id of [...lists, ...racials]) assert.ok(races.has(id), `unknown race ${id}`);
  const { count, everyone, choices } = season.omnium_runes;
  assert.deepEqual(Object.keys(choices).sort(), ['defense', 'last', 'main', 'stat'], 'run fill_runes.py');
  assert.equal(Object.keys(everyone).length + Object.keys(choices).length, count);
  for (const rune of [everyone, ...Object.values(choices)].flatMap((runes) => Object.keys(runes)))
    assert.match(season.names.runes[rune], /^Rune of /);
  const { default: usual, diamonds, colors } = season.gems;
  assert.equal(Object.keys(colors).length, 4);
  assert.ok(Object.values(colors).flat().includes(usual));
  for (const gem of [...diamonds, ...Object.values(colors).flat()]) assert.ok(season.names.gems[gem], gem);
  for (const enchant of season.ring_enchants) assert.ok(season.names.enchants[enchant], enchant);
});

for (const [id, spec] of Object.entries(season.specs))
  test(`season.json has everything for ${id}`, () => {
    const enchants = [...Object.values(spec.enchants), ...(spec.weapon_enchants || [])];
    for (const enchant of enchants) assert.ok(season.names.enchants[enchant], enchant);
    assert.ok(
      Boolean(spec.enchants.main_hand) !== Boolean(spec.weapon_enchants),
      'one weapon enchant, or a choice',
    );
    assert.ok(spec.talents.count > 100, 'run fill_talents.py');
    assert.ok(season.class_races[spec.class]);
    /* SimC does not have a build for every hero tree, but the first one always has to be there */
    for (const build of Object.keys(spec.profiles)) assert.ok(spec.build_names[build], build);
    assert.ok(Object.keys(spec.profiles).length > 0);
    assert.deepEqual([...spec.talents.hero_trees].sort(), Object.keys(spec.build_names).sort());
    assert.deepEqual(Object.keys(spec.tier).sort(), ['chest', 'hands', 'head', 'legs', 'shoulders']);
    for (const file of Object.values(spec.profiles)) {
      const profile = read(SITE, file);
      assert.match(profile, new RegExp(`^${spec.class}=`, 'm'));
      assert.match(profile, new RegExp(`^spec=${spec.simc_spec}\\r?$`, 'm'));
      /* a build from an older season only gives talents and rotation. Its gear would be wrong here. */
      if (spec.profile_season) {
        assert.doesNotMatch(profile, /^(head|trinket1|main_hand)=/m);
        continue;
      }
      /* a season has one tier set for each spec, so SimC's own profile must wear ours */
      const worn = Object.values(spec.tier).filter((tier) => profile.includes(`id=${tier}`));
      assert.ok(worn.length >= 4, `SimC's set only wears ${worn.length} of our tier pieces`);
    }
    const weapons = new Set([...season.items, ...season.crafted].map(({ type }) => type));
    for (const type of spec.weapons) assert.ok(weapons.has(type), type);
    assert.match(read(SITE, 'page.js'), new RegExp(`id: '${id}', name: "?'?${spec.name}`));
    assert.match(read(SITE, 'style.css'), new RegExp(`\\[data-tank='${id}'\\]`), 'no colors');
  });

test('every weapon and shield says what it is', () => {
  for (const { name, slot, type } of [...season.items, ...season.crafted]) {
    const slots = { two_hand: 'main_hand', one_hand: 'main_hand', shield: 'off_hand' };
    assert.equal(slots[type], ['main_hand', 'off_hand'].includes(slot) ? slot : undefined, name);
  }
});
