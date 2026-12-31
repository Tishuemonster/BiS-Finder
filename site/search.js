/* The gear search. It knows nothing about the page or about how SimC runs. Whoever calls it passes in:
     sim(input, count, onProgress)  runs one batch of gear sets and returns SimC's answer
     say(message)                   hears about progress

   Words used in this file:
     slot     one place on the character. Flask and potion count as slots too.
     item     { name, options }. "options" is what SimC needs to know: id, ilevel, bonus_id, gem_id and so on.
     set      a full set of gear: { head: item, neck: item, ... }
     season   everything from season.json */

class Stopped extends Error {}

const GEAR_SLOTS = [
  'head',
  'neck',
  'shoulders',
  'back',
  'chest',
  'wrists',
  'hands',
  'waist',
  'legs',
  'feet',
  'finger1',
  'finger2',
  'trinket1',
  'trinket2',
  'main_hand',
];
const CONSUMABLES = ['flask', 'potion'];
const SLOTS = [...GEAR_SLOTS, ...CONSUMABLES];
const PAIRS = [
  ['finger1', 'finger2'],
  ['trinket1', 'trinket2'],
];
const OTHER_OF_PAIR = Object.fromEntries(
  PAIRS.flatMap(([a, b]) => [
    [a, b],
    [b, a],
  ]),
);

/* SimC's numbers for the four secondary stats, and every pair a crafted item can have */
const STAT_NAMES = { 32: 'Crit', 36: 'Haste', 40: 'Vers', 49: 'Mastery' };
const CRAFTED_STATS = ['32/36', '32/40', '32/49', '36/40', '36/49', '40/49'];

/* where each embellishment can go, and the code that marks an item as embellished */
const EMBELLISHMENT_SLOTS = {
  gemstone_bandolier: ['wrists'],
  focusing_iris: ['finger1', 'finger2'],
  arcanoweave: ['wrists', 'waist', 'feet'],
  adorned_fang: ['wrists'],
};
const EMBELLISHED = '8960';

/* the margin of error SimC should reach, in percent, for rough, middle and precise sims */
const PRECISION = { quick: [0.7, 0.35, 0.15], full: [0.3, 0.12, 0.05] };
const MAX_ROUNDS = 8;

/* ---------- small helpers ---------- */

const sum = (numbers) => numbers.reduce((total, number) => total + number, 0);
const has = (object, name) => Object.prototype.hasOwnProperty.call(object, name);
const highestFirst = (value) => (a, b) => value(b) - value(a);
const upTo = (count) => [...Array(count).keys()];
const change = (set, changes) => ({ ...set, ...changes });

/* every way to pick "count" things from a list */
function combinations(list, count) {
  if (count === 0) return [[]];
  return list.flatMap((first, index) =>
    combinations(list.slice(index + 1), count - 1).map((rest) => [first, ...rest]),
  );
}

/* every way to pick one thing from each list */
const onePerList = (lists) =>
  lists.reduce((picks, list) => picks.flatMap((pick) => list.map((thing) => [...pick, thing])), [[]]);

/* "band_of_the_amani" becomes "Band Of The Amani" */
const titleCase = (text) =>
  text
    .replace(/_/g, ' ')
    .toLowerCase()
    .replace(/(^|[^a-z])([a-z])/g, (match, before, letter) => before + letter.toUpperCase());

const statNames = (craftedStats) =>
  craftedStats
    .split('/')
    .map((stat) => STAT_NAMES[stat])
    .join('/');

const slotType = (slot) => slot.replace(/[12]$/, ''); /* finger1 and finger2 are both "finger" */
const idOf = (item) => item.options.id;
const bonusCodes = (item) => (item.options.bonus_id || '').split('/').filter(Boolean);

/* the line SimC reads for one slot */
function simcLine(slot, item) {
  if (CONSUMABLES.includes(slot)) return `${slot}=${item.options.id}`;
  const options = Object.entries(item.options).map(([name, value]) => `${name}=${value}`);
  return `${slot}=,${options.join(',')}`;
}

/* two items with the same key are the same item with the same gem, enchant and stats. Kept, because it is asked often. */
const keyCache = new WeakMap();
function keyOf(item) {
  if (!keyCache.has(item)) {
    const parts = Object.entries(item.options).map(([name, value]) => {
      const sameOrder = name === 'bonus_id' ? value.split('/').sort().join('/') : value;
      return `${name}=${sameOrder}`;
    });
    keyCache.set(item, parts.sort().join());
  }
  return keyCache.get(item);
}
const sameItem = (a, b) => keyOf(a) === keyOf(b);

/* the lines of SimC's output that the visitor should know about */
const isWarning = (line) => /unknown|unsupported|not implemented|ignoring|invalid/i.test(line);

/* ---------- reading SimC's profile ---------- */

/* Turns the profile into the gear it wears ("gear") and every other line ("otherLines"). */
function readProfile(profile, season) {
  const lines = profile.replace(/\r?\n$/, '').split(/\r?\n/);
  const gearLine = new RegExp(`^(${GEAR_SLOTS.join('|')})=`);
  const anySlotLine = new RegExp(`^(${SLOTS.join('|')}|off_hand)=`);
  const gear = {};

  for (const line of lines.filter((text) => gearLine.test(text))) {
    const firstEquals = line.indexOf('=');
    const [name, ...rest] = line
      .trim()
      .slice(firstEquals + 1)
      .split(',');
    const options = {};
    for (const option of rest) {
      const equals = option.indexOf('=');
      options[option.slice(0, equals)] = option.slice(equals + 1);
    }
    gear[line.slice(0, firstEquals)] = { name: titleCase(name), options };
  }
  for (const slot of CONSUMABLES) {
    const line = lines.find((text) => text.startsWith(slot + '='));
    if (!line) continue;
    const name = line.slice(slot.length + 1).trim();
    gear[slot] = { name, options: { id: name } };
  }
  const missing = SLOTS.filter((slot) => !gear[slot]);
  if (missing.length) throw new Error('The profile is missing: ' + missing.join(', '));

  const otherLines = lines
    .filter((line) => !anySlotLine.test(line))
    .map((line) => (line.startsWith('food=') ? 'food=' + season.consumables.food : line));
  return { gear, otherLines };
}

/* SimC's profile can be older than the newest runes: add the ones that everybody gets. */
function addRunes(otherLines, season) {
  const START = 'omnium_talents=';
  const line = otherLines.find((text) => text.startsWith(START));
  const runes = line ? line.slice(START.length).trim().split('/') : [];
  for (const [name, id] of Object.entries(season.omnium_runes.everyone)) {
    const known = runes.includes(name) || runes.some((rune) => rune.split(':')[0] === String(id));
    if (!known) runes.push(name);
  }
  const lines = otherLines.filter((text) => !text.startsWith(START));
  const afterTalents = 1 + lines.findIndex((text) => text.startsWith('talents='));
  lines.splice(afterTalents, 0, START + runes.join('/'));
  return { lines, runes };
}

/* ---------- the search ---------- */

async function findBest({
  season,
  profile,
  settings,
  sim: runBatch,
  say,
  stopped = () => false,
  clearStop = () => {},
  chunk = 128,
  clock = () => 0,
}) {
  const [ROUGH, MIDDLE, PRECISE] = PRECISION[settings.prec === 'quick' ? 'quick' : 'full'];
  const { gear: baseline, otherLines } = readProfile(profile, season);
  const { lines: profileLines, runes } = addRunes(otherLines, season);
  if (settings.talents) {
    const line = profileLines.findIndex((text) => text.startsWith('talents='));
    profileLines[line] = 'talents=' + settings.talents;
  }

  /* ----- loot ----- */

  const crafted = season.crafted.map((item) => ({ ...item, source: 'Crafted' }));
  const lootById = {};
  for (const loot of [...season.items, ...crafted]) lootById[loot.id] = loot;
  const sourcesOff = settings.off;
  const allSources = new Set(Object.values(lootById).map((loot) => loot.source));
  if (allSources.size <= sourcesOff.length)
    throw new Error('Every loot source is turned off. Leave at least one on.');

  const tierIds = {};
  for (const [slot, id] of Object.entries(season.tier)) tierIds[slot] = String(id);
  const TIER_SLOTS = Object.keys(tierIds);
  const isTierSlot = (slot) => has(tierIds, slot);
  const isTier = (slot, item) => isTierSlot(slot) && idOf(item) === tierIds[slot];

  /* the entry in season.json. A catalyzed piece still counts as the item it was made from. */
  const lootOf = (item) => lootById[item.options.redirected_base_stats ?? item.options.id];

  /* SimC's profile leaves out the codes of some special effects */
  for (const slot of GEAR_SLOTS) {
    const item = baseline[slot];
    const codes = bonusCodes(item);
    const missing = (lootOf(item)?.bonus || []).map(String).filter((code) => !codes.includes(code));
    if (missing.length) item.options.bonus_id = [...codes, ...missing].join('/');
  }

  /* Every item in a slot gets the gem and the enchant that the baseline has in that slot. */
  const extras = {};
  for (const slot of SLOTS) {
    extras[slot] = {};
    for (const name of ['gem_id', 'enchant_id', 'enchant'])
      if (has(baseline[slot].options, name)) extras[slot][name] = baseline[slot].options[name];
  }

  /* Dropped items have their built-in sockets plus 1 added. Crafted items have 1 in total. */
  function socketsOf(slot, loot) {
    const type = slotType(slot);
    if (!has(season.add_socket, type)) return { count: 0, addCode: null };
    if (loot && loot.built_in_sockets == null)
      throw new Error('season.json does not say how many sockets ' + loot.name + ' has.');
    const builtIn = loot ? loot.built_in_sockets : 0;
    if (builtIn && loot.source === 'Crafted') return { count: builtIn, addCode: null };
    return { count: builtIn + 1, addCode: String(season.add_socket[type]) };
  }

  /* SimC's profiles are not all written the same way. Use one set of codes, so equal items look equal. */
  for (const slot of GEAR_SLOTS) {
    const { options } = baseline[slot];
    const codes = bonusCodes(baseline[slot]);
    const written = options.embellishment;
    delete options.embellishment;
    if (written) {
      const matches = Object.entries(season.embellishments).filter(([name]) => written.includes(name));
      if (matches.length !== 1) throw new Error('Unknown embellishment in the baseline profile: ' + written);
      codes.push(EMBELLISHED, String(matches[0][1]));
    }
    const { addCode } = socketsOf(slot, lootOf(baseline[slot]));
    if (addCode && !codes.includes(addCode)) codes.unshift(addCode);
    if (codes.length) options.bonus_id = codes.join('/');
  }

  function makeItem(slot, { name, id, ilevel, codes = [], loot = null, more = {} }) {
    const { count, addCode } = socketsOf(slot, loot);
    const allCodes = [...(addCode ? [addCode] : []), ...codes.map(String)];
    const options = { id: String(id), ilevel: String(ilevel) };
    for (const [option, value] of Object.entries(more)) options[option] = String(value);
    Object.assign(options, extras[slot]);
    if (has(options, 'gem_id')) {
      const gem = options.gem_id.split('/')[0];
      options.gem_id = Array(count).fill(gem).join('/');
    }
    if (allCodes.length) options.bonus_id = allCodes.join('/');
    return { name, options };
  }

  const embellishmentsOn = (item) =>
    Object.entries(season.embellishments)
      .filter(([, code]) => bonusCodes(item).includes(String(code)))
      .map(([name]) => name);

  function isAllowed(set) {
    const withoutTier = TIER_SLOTS.filter((slot) => !isTier(slot, set[slot])).length;
    const embellished = sum(SLOTS.map((slot) => embellishmentsOn(set[slot]).length));
    const noDoubles = PAIRS.every(([a, b]) => idOf(set[a]) !== idOf(set[b]));
    return withoutTier <= 1 /* the 4-piece bonus is always on */ && noDoubles && embellished <= 2;
  }

  /* what can go in each slot: plain items, and crafted items with an embellishment */
  const candidates = {};
  const embellishedCandidates = {};
  for (const slot of SLOTS) {
    candidates[slot] = [];
    embellishedCandidates[slot] = [];
  }
  for (const slot of CONSUMABLES)
    candidates[slot] = season.consumables[slot].map((name) => ({ name, options: { id: name } }));

  const slotsFor = (loot) =>
    ['finger', 'trinket'].includes(loot.slot) ? [loot.slot + '1', loot.slot + '2'] : [loot.slot];

  for (const loot of season.items) {
    if (sourcesOff.includes(loot.source)) continue;
    for (const slot of slotsFor(loot)) {
      const common = { ilevel: loot.ilevel, codes: loot.bonus, loot };
      /* the Catalyst keeps stats, sockets and effects, so in a tier slot every drop is simmed as tier */
      const item = isTierSlot(slot)
        ? makeItem(slot, {
            ...common,
            name: loot.name + ' (catalyze)',
            id: tierIds[slot],
            more: { redirected_base_stats: loot.id },
          })
        : makeItem(slot, { ...common, name: loot.name, id: loot.id });
      candidates[slot].push(item);
    }
  }
  for (const slot of TIER_SLOTS)
    candidates[slot].push(
      makeItem(slot, { name: 'Tier drop', id: tierIds[slot], ilevel: season.tier_token_ilevel }),
    );
  if (!sourcesOff.includes('Crafted'))
    for (const loot of crafted)
      for (const slot of slotsFor(loot))
        for (const stats of CRAFTED_STATS) {
          const name = `${loot.name} [${statNames(stats)}]`;
          const common = { id: loot.id, ilevel: loot.ilevel, loot, more: { crafted_stats: stats } };
          for (const [embellishment, slots] of Object.entries(EMBELLISHMENT_SLOTS))
            if (slots.includes(slot))
              embellishedCandidates[slot].push(
                makeItem(slot, {
                  ...common,
                  name: `${name} + ${embellishment}`,
                  codes: [EMBELLISHED, season.embellishments[embellishment]],
                }),
              );
          candidates[slot].push(makeItem(slot, { ...common, name }));
        }

  /* The baseline wears gear from every source: replace what comes from a source that is turned off. */
  const startSet = { ...baseline };
  const keptSlots = []; /* nothing to replace it with, so the baseline item stays */
  for (const slot of GEAR_SLOTS) {
    const loot = lootOf(baseline[slot]);
    if (!loot || !sourcesOff.includes(loot.source)) continue;
    const other = OTHER_OF_PAIR[slot];
    const possible = candidates[slot].filter(
      (item) => (!isTierSlot(slot) || isTier(slot, item)) && !(other && idOf(item) === idOf(startSet[other])),
    );
    if (possible.length)
      startSet[slot] = possible.reduce((best, item) =>
        +item.options.ilevel > +best.options.ilevel ? item : best,
      );
    else keptSlots.push(slot);
  }

  /* ----- running sims ----- */

  const warnings = new Set();
  if (runes.length !== season.omnium_runes.count)
    warnings.add(
      `CHECK THE RUNES: this search used ${runes.length} Omnium runes, but a full folio has ${season.omnium_runes.count}. The DPS is not right.`,
    );
  let setsSimmed = 0;
  let simcVersion = '?';
  let bestSoFar = startSet;
  /* for the progress on the page: the current step, which part of it is running, and the slot of each set */
  let currentStep = 0;
  let progressSpan = [0, 1];
  let slotOfSet = null;

  const commonLines = (precision) => [
    'target_error=' + precision,
    'iterations=200000',
    'max_time=' + settings.length,
    'vary_combat_length=0.2',
    'desired_targets=' + settings.targets,
  ];

  /* SimC reads one full set, and for the others only what is different */
  function writeInput(reference, others, precision) {
    const lines = [
      ...profileLines,
      ...SLOTS.map((slot) => simcLine(slot, reference[slot])),
      ...commonLines(precision),
    ];
    others.forEach((set, index) => {
      const different = SLOTS.filter((slot) => !sameItem(set[slot], reference[slot]));
      if (!different.length) different.push('head'); /* SimC wants at least one line */
      for (const slot of different) lines.push(`profileset."c${index + 1}"+=${simcLine(slot, set[slot])}`);
    });
    return lines.join('\n') + '\n';
  }

  function keepWarnings(log) {
    for (const line of log.filter(isWarning)) {
      const withoutTime = line.trim().replace(/\d{2}:\d{2}:\d{2}\S*/g, '');
      warnings.add(withoutTime.slice(0, 200));
    }
  }

  /* Sims every set and returns [dps, margin of error] for each. The first set is the one the others are compared with. */
  async function simAll(sets, precision) {
    const results = [];
    const [reference] = sets;
    for (let first = 1; first === 1 || first < sets.length; first += chunk) {
      const others = sets.slice(first, first + chunk);
      if (stopped()) throw new Stopped();
      const answer = await runBatch(
        writeInput(reference, others, precision),
        others.length + 1,
        (doneInBatch) => {
          const position = first - 1 + doneInBatch;
          const [from, to] = progressSpan;
          say({
            type: 'progress',
            done: from + ((to - from) * (position - 1)) / sets.length,
            sims: setsSimmed + doneInBatch,
            slot: slotOfSet ? slotOfSet[Math.min(position - 1, slotOfSet.length - 1)] : null,
          });
        },
      );
      if (stopped()) throw new Stopped();
      keepWarnings(answer.log);
      simcVersion = `${answer.json.version} git ${answer.json.git_revision ?? '?'}`;

      if (first === 1) {
        const { mean, mean_std_dev: deviation } = answer.json.sim.players[0].collected_data.dps;
        results.push([mean, (deviation || 0) * 1.96]);
        setsSimmed += 1;
      }
      const byName = {};
      for (const entry of answer.json.sim.profilesets?.results || []) byName[entry.name] = entry;
      others.forEach((set, index) => {
        const entry = byName['c' + (index + 1)];
        if (!entry) throw new Error('SimC did not return a result for every set.');
        results.push([entry.mean, entry.mean_error ?? (entry.mean_stddev || 0) * 1.96]);
      });
      setsSimmed += others.length;
    }
    return results;
  }

  /* ----- items in words, for the page -----
     These short names are also in the results that visitors have saved, so they must not change. */

  function describe(slot, item) {
    const { options } = item;
    const changed = !sameItem(item, baseline[slot]);
    const { names } = season;
    if (CONSUMABLES.includes(slot)) {
      const words = { n: names.consumables[options.id] ?? titleCase(item.name), changed };
      const id = season.consumable_item_ids[options.id];
      if (id) words.id = id;
      return words;
    }
    const loot = lootOf(item);
    const tier = isTier(slot, item);
    const words = { il: +options.ilevel, changed };
    if (loot) Object.assign(words, { n: loot.name, id: loot.id, src: loot.source });
    else Object.assign(words, { n: tier ? 'Tier drop' : item.name, id: +options.id, src: 'Raid' });
    if (tier) words[loot ? 'cat' : 'tok'] = 1; /* needs the Catalyst, or drops as tier */
    if (options.crafted_stats) words.stats = statNames(options.crafted_stats);
    const embellishments = embellishmentsOn(item);
    if (embellishments.length)
      words.emb = embellishments.map((name) => names.embellishments[name] ?? name).join(', ');
    if (options.gem_id) words.gems = options.gem_id.split('/').map((gem) => names.gems[gem] ?? 'Gem ' + gem);
    const enchant = options.enchant_id ?? options.enchant;
    if (enchant) {
      words.enchant = names.enchants[enchant] ?? enchant;
      words.choice = season.your_choice_enchants.includes(enchant);
    }
    if (keptSlots.includes(slot) && !changed) words.kept = 1;
    if (loot?.effect === 'missing') words.miss = 1; /* SimC cannot sim its effect */
    return words;
  }
  const describeSet = (set) => Object.fromEntries(SLOTS.map((slot) => [slot, describe(slot, set[slot])]));

  /* ----- comparing sets ----- */

  /* leaves out sets that break the rules and sets that are in the list twice */
  function onlyAllowed(sets) {
    const seen = new Set();
    return sets.filter((set) => {
      const key = SLOTS.map((slot) => keyOf(set[slot])).join('|');
      if (seen.has(key) || !isAllowed(set)) return false;
      seen.add(key);
      return true;
    });
  }

  function startStep(step, { slots = null, span = [0, 1] } = {}) {
    currentStep = step;
    progressSpan = span;
    slotOfSet = slots;
    say({ type: 'step', step });
  }

  /* Rough sims for everything, then more precise sims for the best few.
     Changes the set only if the winner is ahead by more than the margin of error. */
  async function pickBest(current, options, keep, span = [0, 1]) {
    const [from, to] = span;
    const partOfSpan = (a, b) => [from + (to - from) * a, from + (to - from) * b];
    slotOfSet = null;
    const sets = onlyAllowed([current, ...options]);
    if (sets.length === 1) {
      say({ type: 'step-done', step: currentStep, gain: 0 });
      return current;
    }

    progressSpan = partOfSpan(0, 0.6);
    const rough = await simAll(sets, ROUGH);
    let finalists = upTo(sets.length)
      .slice(1)
      .sort(highestFirst((index) => rough[index][0]))
      .slice(0, keep * 3)
      .map((index) => sets[index]);

    if (finalists.length > keep) {
      progressSpan = partOfSpan(0.6, 0.8);
      const middle = await simAll([current, ...finalists], MIDDLE);
      finalists = upTo(middle.length)
        .slice(1)
        .sort(highestFirst((index) => middle[index][0]))
        .slice(0, keep)
        .map((index) => finalists[index - 1]);
    }

    progressSpan = partOfSpan(0.8, 1);
    const compared = [current, ...finalists];
    const precise = await simAll(compared, PRECISE);
    let winner = 0;
    precise.forEach(([dps], index) => {
      if (dps > precise[winner][0]) winner = index;
    });
    const gain = precise[winner][0] - precise[0][0];
    const margin = Math.hypot(precise[winner][1], precise[0][1]);
    const isBetter = winner > 0 && gain > margin;
    if (isBetter) {
      bestSoFar = compared[winner];
      say({ type: 'better-set', gain, gear: describeSet(bestSoFar) });
    }
    say({ type: 'step-done', step: currentStep, gain: isBetter ? Math.round(gain) : 0 });
    return isBetter ? compared[winner] : current;
  }

  /* ----- the steps of one round ----- */

  /* Step 0: every item in every slot, one at a time. Returns for each slot [gain, item], best first. */
  async function rankEveryItem(current) {
    const swaps = SLOTS.flatMap((slot) =>
      [...candidates[slot], ...embellishedCandidates[slot]].map((item) => ({
        slot,
        set: change(current, { [slot]: item }),
      })),
    ).filter(({ set }) => isAllowed(set));
    startStep(0, { slots: [swaps[0].slot, ...swaps.map(({ slot }) => slot)] });
    const results = await simAll([current, ...swaps.map(({ set }) => set)], ROUGH);
    say({ type: 'step-done', step: 0, gain: null });

    const ranking = {};
    for (const slot of SLOTS) ranking[slot] = [];
    swaps.forEach(({ slot, set }, index) =>
      ranking[slot].push([results[index + 1][0] - results[0][0], set[slot]]),
    );
    for (const slot of SLOTS)
      ranking[slot] = ranking[slot]
        .sort(highestFirst(([gain]) => gain))
        .filter(([, item]) => !sameItem(item, current[slot]));
    return { ranking, currentDps: results[0][0] };
  }

  /* Step 1: the best few swaps, in every mix of up to 5, each with every flask */
  function mixesOfBestSwaps(current, ranking, currentDps) {
    const worthTrying = SLOTS.flatMap((slot) =>
      ranking[slot]
        .slice(0, 2)
        .filter(([gain]) => gain > -0.001 * currentDps)
        .map(([gain, item]) => ({ gain, slot, item })),
    )
      .sort(highestFirst(({ gain }) => gain))
      .slice(0, 9);
    const mixes = [1, 2, 3, 4, 5].flatMap((count) =>
      combinations(worthTrying, count)
        .filter((swaps) => new Set(swaps.map(({ slot }) => slot)).size === count)
        .map((swaps) => change(current, Object.fromEntries(swaps.map(({ slot, item }) => [slot, item])))),
    );
    return [current, ...mixes].flatMap((set) => candidates.flask.map((flask) => change(set, { flask })));
  }

  /* Step 3: which one of the five tier slots is not tier, if any */
  function tierLayouts(current, ranking) {
    const bestItems = (slot, tier) => [
      ...ranking[slot]
        .map(([, item]) => item)
        .filter((item) => isTier(slot, item) === tier)
        .slice(0, 3),
      ...(isTier(slot, current[slot]) === tier ? [current[slot]] : []),
    ];
    return [null, ...TIER_SLOTS].flatMap((slotWithoutTier) => {
      const choices = TIER_SLOTS.map((slot) => {
        const tier = slot !== slotWithoutTier;
        return bestItems(slot, tier)
          .slice(0, tier ? 1 : 3)
          .map((item) => [slot, item]);
      });
      return onePerList(choices).map((choice) => change(current, Object.fromEntries(choice)));
    });
  }

  /* the best items for a pair of slots, starting with the two that are worn now */
  function bestForPair(current, ranking, [slotA, slotB], count) {
    const ranked = [...ranking[slotA].slice(0, count * 2), ...ranking[slotB].slice(0, count * 2)]
      .sort(highestFirst(([gain]) => gain))
      .map(([, item]) => item);
    const seen = new Set();
    return [current[slotA], current[slotB], ...ranked]
      .filter((item) => {
        const key = idOf(item) + (item.options.crafted_stats || '');
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      })
      .slice(0, count);
  }

  /* Step 6: take every embellishment off, then try every allowed pair of them */
  async function tryEmbellishments(current, ranking) {
    startStep(6, { span: [0, 0.3] });
    const bare = { ...current };
    for (const slot of SLOTS) {
      if (!embellishmentsOn(current[slot]).length) continue;
      const replacement = ranking[slot]
        .map(([, item]) => item)
        .find(
          (item) =>
            !embellishmentsOn(item).length &&
            SLOTS.every((other) => other === slot || idOf(item) !== idOf(current[other])),
        );
      if (replacement) bare[slot] = replacement;
    }
    const singles = SLOTS.flatMap((slot) => embellishedCandidates[slot].map((item) => ({ slot, item })));
    const results = await simAll(
      [bare, ...singles.map(({ slot, item }) => change(bare, { [slot]: item }))],
      ROUGH,
    );

    /* keep the best two items for every embellishment in every slot */
    const groups = new Map();
    singles.forEach(({ slot, item }, index) => {
      const group = `${slot}|${embellishmentsOn(item)[0]}`;
      if (!groups.has(group)) groups.set(group, []);
      groups.get(group).push({ dps: results[index + 1][0], slot, item });
    });
    const kept = [...groups.values()].flatMap((group) =>
      group.sort(highestFirst(({ dps }) => dps)).slice(0, 2),
    );
    const sets = [
      bare,
      ...kept.map(({ slot, item }) => change(bare, { [slot]: item })),
      ...combinations(kept, 2)
        .filter(([a, b]) => a.slot !== b.slot)
        .map(([a, b]) => change(bare, { [a.slot]: a.item, [b.slot]: b.item })),
    ];
    return pickBest(current, sets, 8, [0.3, 1]);
  }

  /* Repeats all steps until a whole round changes nothing. */
  async function search(set) {
    let current = set;
    let lastRanking;
    for (let round = 1; round <= MAX_ROUNDS; round++) {
      const before = current;
      say({ type: 'round', round });

      const { ranking, currentDps } = await rankEveryItem(current);
      lastRanking = ranking;

      startStep(1);
      current = await pickBest(current, mixesOfBestSwaps(current, ranking, currentDps), 8);

      startStep(2);
      const drinks = onePerList([candidates.flask, candidates.potion]);
      const withDrinks = drinks.map(([flask, potion]) => change(current, { flask, potion }));
      current = await pickBest(current, withDrinks, 6);

      startStep(3);
      current = await pickBest(current, tierLayouts(current, ranking), 8);

      const weapons = [current.main_hand, ...ranking.main_hand.slice(0, 2).map(([, item]) => item)];
      const trinkets = bestForPair(current, ranking, ['trinket1', 'trinket2'], 8);
      const withTrinkets = combinations(trinkets, 2).flatMap(([trinket1, trinket2]) =>
        weapons.map((weapon) => change(current, { trinket1, trinket2, main_hand: weapon })),
      );
      startStep(4);
      current = await pickBest(current, withTrinkets, 8);

      const rings = bestForPair(current, ranking, ['finger1', 'finger2'], 8);
      const withRings = combinations(rings, 2).map(([finger1, finger2]) =>
        change(current, { finger1, finger2 }),
      );
      startStep(5);
      current = await pickBest(current, withRings, 8);

      current = await tryEmbellishments(current, ranking);

      if (SLOTS.every((slot) => sameItem(current[slot], before[slot]))) break;
    }
    return { set: current, ranking: lastRanking };
  }

  /* ----- run it ----- */

  if (!isAllowed(startSet)) throw new Error('The baseline gear breaks the rules.');
  let finalSet;
  let ranking = null;
  let stoppedEarly = false;
  say({ type: 'begin', gear: describeSet(startSet) });
  try {
    const [[baselineDps], [startDps]] = await simAll([baseline, startSet], PRECISE);
    say({ type: 'baseline', baselineDps, dps: startDps, gear: describeSet(startSet) });
    ({ set: finalSet, ranking } = await search(startSet));
  } catch (error) {
    if (!(error instanceof Stopped)) throw error;
    stoppedEarly = true;
    finalSet = bestSoFar;
    clearStop();
  }

  /* the same two rings or trinkets in the other order is not a change */
  for (const [a, b] of PAIRS) {
    const alreadySame = sameItem(finalSet[a], baseline[a]);
    const crossed = sameItem(finalSet[a], baseline[b]) || sameItem(finalSet[b], baseline[a]);
    if (alreadySame || !crossed) continue;
    finalSet = change(finalSet, { [a]: finalSet[b], [b]: finalSet[a] });
    if (ranking) [ranking[a], ranking[b]] = [ranking[b], ranking[a]];
  }

  progressSpan = [0, 1];
  slotOfSet = null;
  say({ type: 'final-check' });
  const [[baselineDps], [finalDps, finalError]] = await simAll([baseline, finalSet], PRECISE);

  /* up to 3 rivals for each slot, from the rough sims of the last round */
  const noise = (ROUGH / 100) * finalDps * 1.4;
  const rivals = {};
  for (const slot of SLOTS) {
    const seen = new Set([describe(slot, finalSet[slot]).n]);
    rivals[slot] = [];
    for (const [gain, item] of ranking ? ranking[slot] : []) {
      const words = describe(slot, item);
      if (seen.has(words.n) || rivals[slot].length >= 3) continue;
      seen.add(words.n);
      rivals[slot].push({ ...words, d: Math.round(gain), close: gain > -noise });
    }
  }

  const tierPieces = TIER_SLOTS.filter((slot) => isTier(slot, finalSet[slot]));
  const tierDrops = tierPieces.filter((slot) => !lootOf(finalSet[slot])).length;

  /* visitors have results in this form saved in their browser: add to it, but do not rename anything */
  return {
    format: 1,
    season: season.season,
    simc: simcVersion,
    spec: 'blood',
    hero: settings.build,
    ...(settings.talents && { own: 1 }) /* the visitor's own talents */,
    talents: profileLines.find((line) => line.startsWith('talents=')).slice('talents='.length),
    runes,
    targets: settings.targets,
    length: settings.length,
    quick: settings.prec === 'quick',
    off: sourcesOff,
    dps: finalDps,
    err: finalError,
    base_dps: baselineDps,
    sims: setsSimmed,
    minutes: Math.round(clock() / 6) / 10,
    early: stoppedEarly,
    noise,
    gear: describeSet(finalSet),
    baseline: describeSet(baseline),
    alts: rivals,
    kept: keptSlots.filter((slot) => sameItem(finalSet[slot], baseline[slot])),
    tier: { drops: tierDrops, catalyze: tierPieces.length - tierDrops },
    warnings: [...warnings].sort().slice(0, 20),
    paste: [
      ...profileLines.filter((line) => line && !/^(#|actions)/.test(line)),
      ...SLOTS.map((slot) => simcLine(slot, finalSet[slot])),
    ].join('\n'),
  };
}

/* lets the automatic tests use this file outside a browser */
if (typeof module !== 'undefined') module.exports = { findBest, Stopped };
