#!/usr/bin/env node
/* Fills in the Crit, Haste, Mastery and Versatility of every item, gem and flask, so nobody has to type them.

   Source: SimulationCraft itself (site/simc.bin). It puts every item on once and says which stats it has.
     node tools/fill_stats.js
   Run it whenever the loot list, an item level, a gem or a flask in season.json changes. Takes a few minutes. */
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const { execFileSync } = require('node:child_process');

const SITE = path.join(__dirname, '..', 'site');
const SEASON = path.join(SITE, 'season.json');
const RATINGS = ['crit_rating', 'haste_rating', 'mastery_rating', 'versatility_rating'];
const CODE_OF_STAT = ['32', '36', '49', '40']; /* how crafted items name the same four stats */

/* ---------- one run of SimC ----------
   Every run gets its own process, because SimC's memory is only given back when the process ends. */

async function runOnce() {
  const createSimc = require(path.join(SITE, 'simc.js'));
  const wasm = await WebAssembly.compile(zlib.gunzipSync(fs.readFileSync(path.join(SITE, 'simc.bin'))));
  const log = [];
  const simc = await createSimc({
    pool: 3,
    print: (line) => log.push(line),
    printErr: (line) => log.push(line),
    instantiateWasm: (imports, onReady) => {
      WebAssembly.instantiate(wasm, imports).then((instance) => onReady(instance, wasm));
      return {};
    },
  });
  simc.FS.writeFile('/input.simc', fs.readFileSync(0, 'utf8'));
  try {
    simc.callMain(['/input.simc', 'threads=1', 'iterations=1', 'json2=/result.json']);
  } catch (error) {
    if (error?.name !== 'ExitStatus') throw error;
  }
  if (!simc.FS.analyzePath('/result.json').exists) throw new Error(log.slice(-15).join('\n'));
  const [player] = JSON.parse(simc.FS.readFile('/result.json', { encoding: 'utf8' })).sim.players;
  const answer = { gear: player.gear, total: player.collected_data.buffed_stats.stats };
  fs.writeSync(1, JSON.stringify(answer));
  process.exit(0);
}

function runSimc(input) {
  const answer = execFileSync(process.execPath, [__filename, '--one-run'], { input, encoding: 'utf8' });
  return JSON.parse(answer);
}

/* ---------- what to ask ---------- */

const ratingsOf = (stats) => RATINGS.map((rating) => Math.round(stats[rating] || 0));

/* the profile with other lines for some slots */
function withLines(profile, lines) {
  const replaced = Object.keys(lines);
  const kept = profile.split(/\r?\n/).filter((line) => !replaced.some((slot) => line.startsWith(slot + '=')));
  return [...kept, ...Object.entries(lines).map(([slot, value]) => `${slot}=${value}`)].join('\n') + '\n';
}

/* Puts all things on, as many at once as there are slots. Returns the stats of each, in the same order. */
function statsOfItems(profile, things) {
  const waiting = things.map((thing, index) => ({ ...thing, index }));
  const answers = [];
  while (waiting.length) {
    const worn = {};
    for (let i = 0; i < waiting.length; i++)
      if (!worn[waiting[i].slot]) worn[waiting[i].slot] = waiting.splice(i--, 1)[0];
    const lines = Object.fromEntries(Object.entries(worn).map(([slot, { line }]) => [slot, line]));
    const { gear } = runSimc(withLines(profile, lines));
    /* SimC leaves out an item that has no stats at all. An item it does not know ends the run with an error. */
    for (const [slot, { index }] of Object.entries(worn)) answers[index] = ratingsOf(gear[slot] || {});
    process.stdout.write('.');
  }
  return answers;
}

const slotFor = ({ slot }) => (['finger', 'trinket'].includes(slot) ? slot + '1' : slot);

function main() {
  const season = JSON.parse(fs.readFileSync(SEASON, 'utf8'));
  const stats = { items: {}, crafted: {}, gems: {}, flasks: {} };
  const specs = Object.values(season.specs);
  const { seasonFor } = require(path.join(SITE, 'search.js'));
  const profileOf = (spec) => fs.readFileSync(path.join(SITE, Object.values(spec.profiles)[0]), 'utf8');

  for (const [specId, spec] of Object.entries(season.specs)) {
    const usable = seasonFor(season, specId); /* only what this spec can use */
    const isNew = ({ id }) => !(id in stats.items) && !(id in stats.crafted);
    /* a crafted item with an embellishment of its own has fixed stats, like a dropped one */
    const dropped = [...usable.items, ...usable.crafted.filter((item) => item.embellished)].filter(isNew);
    const tier = Object.entries(spec.tier).map(([slot, id]) => ({
      name: `tier piece ${id}`,
      slot,
      id,
      ilevel: season.tier_token_ilevel,
    }));
    const line = ({ id, ilevel }) => `,id=${id},ilevel=${ilevel}`;
    const things = [...dropped, ...tier];
    statsOfItems(
      profileOf(spec),
      things.map((item) => ({ slot: slotFor(item), line: line(item) })),
    ).forEach((found, index) => (stats.items[things[index].id] = found));

    /* a crafted item has the same amount of both stats that the crafter picks */
    const crafted = usable.crafted.filter((item) => !item.embellished && isNew(item));
    statsOfItems(
      profileOf(spec),
      crafted.map((item) => ({
        slot: slotFor(item),
        line: `${line(item)},crafted_stats=${CODE_OF_STAT[0]}/${CODE_OF_STAT[1]}`,
      })),
    ).forEach(([crit, haste, mastery, versatility], index) => {
      const item = crafted[index];
      if (!crit || crit !== haste || mastery || versatility)
        throw new Error(`${item.name} does not have two equal stats: ${[crit, haste, mastery, versatility]}`);
      stats.crafted[item.id] = crit;
    });
  }

  /* Gems and flasks: the difference they make for the whole character. */
  const [spec] = specs;
  const profile = profileOf(spec);
  const neck = season.items.find((item) => item.slot === 'neck');
  const totalWith = (lines) => ratingsOf(runSimc(withLines(profile, lines)).total);
  const minus = (a, b) => a.map((value, index) => value - b[index]);
  const neckLine = `,id=${neck.id},ilevel=${neck.ilevel}`;
  const withoutGem = totalWith({ neck: neckLine });
  for (const gem of [...season.gems.diamonds, ...Object.values(season.gems.colors).flat()])
    stats.gems[gem] = minus(totalWith({ neck: `${neckLine},gem_id=${gem}` }), withoutGem);
  const withoutFlask = totalWith({ flask: 'disabled' });
  for (const flask of season.consumables.flask)
    stats.flasks[flask] = minus(totalWith({ flask }), withoutFlask);

  season.stats = stats;
  /* four short numbers on one line are easier to read than on four */
  const text = JSON.stringify(season, null, 1).replace(
    /\[\s+(-?\d+),\s+(-?\d+),\s+(-?\d+),\s+(-?\d+)\s+\]/g,
    '[$1, $2, $3, $4]',
  );
  fs.writeFileSync(SEASON, text + '\n');
  console.log(
    `\nDone: ${Object.keys(stats.items).length} items, ${Object.keys(stats.crafted).length} crafted items,`,
    `${Object.keys(stats.gems).length} gems and ${Object.keys(stats.flasks).length} flasks.`,
  );
}

if (process.argv[2] === '--one-run') runOnce();
else main();
