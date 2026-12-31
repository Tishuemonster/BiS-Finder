/* The gear search. It knows nothing about the page or about how SimC runs. Whoever calls it passes in:
     sim(input, count, onProgress)  runs one batch of gear sets and returns SimC's answer
     say(message)                   hears about progress

   Words used in this file:
     slot     one place on the character. Flask, potion and the Omnium runes count as slots too.
     item     { name, options }. "options" is what SimC needs to know: id, ilevel, bonus_id, gem_id and so on.
     set      a full set of gear: { head: item, neck: item, ... }
     season   everything from season.json */

class Stopped extends Error {}

const CLASS = 'deathknight';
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
const RUNES = 'runes'; /* all Omnium runes together are one item */
const RUNES_LINE = 'omnium_talents=';
const SLOTS = [...GEAR_SLOTS, ...CONSUMABLES, RUNES];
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

/* the margin of error SimC should reach, in percent, for rough, middle, precise and final sims */
const PRECISION = { quick: [0.7, 0.35, 0.15, 0.07], full: [0.3, 0.15, 0.08, 0.04] };
const MAX_ROUNDS = 8;
/* A starting point this far behind the best one after its first round is dropped (0.5%). */
const DROP_BEHIND = 0.005;
const MAX_DOUBLE_CHECKS = 4;
/* An item this far behind in one round is not tried again in the next one (2%). */
const HOPELESS = 0.02;

/* how many items of each slot get a second look, and a double-check at the end */
const SECOND_LOOK = 6;
const DOUBLE_CHECK = 5;
const MAX_STRONG = 3;

/* ---------- small helpers ---------- */

/* the margin of error of the difference between two results. Closer than this is a tie. */
const marginOf = ([, errorA], [, errorB]) => Math.hypot(errorA, errorB);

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
  if (slot === RUNES) return RUNES_LINE + item.options.id;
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
  gear[RUNES] = runesItem(readRunes(lines.find((text) => text.startsWith(RUNES_LINE)) || RUNES_LINE, season));
  const missing = SLOTS.filter((slot) => !gear[slot]);
  if (missing.length) throw new Error('The profile is missing: ' + missing.join(', '));

  const otherLines = lines
    .filter((line) => !anySlotLine.test(line) && !line.startsWith(RUNES_LINE))
    .map((line) => (line.startsWith('food=') ? 'food=' + season.consumables.food : line));
  return { gear, otherLines };
}

/* The races a class can be, from season.json: "except" lists the ones it cannot be, "only" the ones it can.
   SimC does not refuse an impossible race, so this list is the only check. */
function racesOf(season, className) {
  const { only, except = [] } = season.class_races[className];
  return season.races.filter(({ id }) => (only ? only.includes(id) : !except.includes(id)));
}

/* The Omnium runes of the profile, always in the same order and always a full folio. A profile can be older than
   the newest runes: it gets the ones that everybody has, and the first one of a choice it does not know. */
function readRunes(line, season) {
  const { choices, everyone } = season.omnium_runes;
  const written = line
    .slice(RUNES_LINE.length)
    .split('/')
    .map((rune) => rune.split(':')[0].trim()); /* "136822:1" is rune number 136822 */
  const chosen = Object.values(choices).map((options) => {
    const known = Object.entries(options).find(
      ([name, id]) => written.includes(name) || written.includes(String(id)),
    );
    return known ? known[0] : Object.keys(options)[0];
  });
  return [...chosen, ...Object.keys(everyone)];
}
const runesOf = (item) => item.options.id.split('/');
const runesItem = (runes) => ({ name: 'Omnium runes', options: { id: runes.join('/') } });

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
  const [ROUGH, MIDDLE, PRECISE, FINAL] = PRECISION[settings.prec === 'quick' ? 'quick' : 'full'];
  const { gear: baseline, otherLines: profileLines } = readProfile(profile, season);
  if (settings.talents) {
    const line = profileLines.findIndex((text) => text.startsWith('talents='));
    profileLines[line] = 'talents=' + settings.talents;
  }
  /* The race goes into the lines that every sim starts with, so the baseline has the same one. */
  if (!racesOf(season, CLASS).some(({ id }) => id === settings.race))
    throw new Error('Pick a race that this class can be.');
  const raceLine = profileLines.findIndex((text) => text.startsWith('race='));
  if (raceLine < 0) throw new Error('The profile has no race.');
  profileLines[raceLine] = 'race=' + settings.race;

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

  /* Every main rune with every stat rune and every last rune. The defensive rune adds no damage, so it stays. */
  for (const [main, stat, last] of onePerList(
    ['main', 'stat', 'last'].map((choice) => Object.keys(season.omnium_runes.choices[choice])),
  )) {
    const picked = { main, stat, last };
    const runes = Object.keys(season.omnium_runes.choices).map(
      (choice, index) => picked[choice] ?? runesOf(baseline[RUNES])[index],
    );
    candidates[RUNES].push(runesItem([...runes, ...Object.keys(season.omnium_runes.everyone)]));
  }
  const runeIn = (item, choice) => runesOf(item)[Object.keys(season.omnium_runes.choices).indexOf(choice)];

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
  const runeCount = runesOf(baseline[RUNES]).length;
  if (runeCount !== season.omnium_runes.count)
    warnings.add(
      `CHECK THE RUNES: this search used ${runeCount} Omnium runes, but a full folio has ${season.omnium_runes.count}. The DPS is not right.`,
    );
  let setsSimmed = 0;
  let simcVersion = '?';
  let best = { set: startSet, dps: 0 }; /* the best set so far, of all starting points */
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
    if (slot === RUNES) {
      const short = (rune) => names.runes[rune].replace(/^Rune of (the )?/, '');
      return {
        n: names.runes[runeIn(item, 'stat')],
        stats: ['main', 'last'].map((choice) => short(runeIn(item, choice))).join(', '),
        everyone: Object.keys(season.omnium_runes.everyone).map(short),
        changed,
      };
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

  /* The 7 steps of a round are numbered. Everything else has no number (null). */
  function startStep(step, { slots = null, span = [0, 1] } = {}) {
    currentStep = step;
    progressSpan = span;
    slotOfSet = slots;
    say({ type: 'step', step });
  }

  function rememberBest(set, dps) {
    if (dps <= best.dps) return;
    best = { set, dps };
    say({ type: 'better-set', dps, gear: describeSet(set) });
  }

  /* Rough sims for everything, then more precise sims for the best few.
     Changes the set only if the winner is ahead by more than the margin of error. */
  async function pickBest(current, options, keep, { span = [0, 1], from: firstLook = ROUGH } = {}) {
    const [from, to] = span;
    const partOfSpan = (a, b) => [from + (to - from) * a, from + (to - from) * b];
    slotOfSet = null;
    const sets = onlyAllowed([current, ...options]);
    if (sets.length === 1) {
      if (currentStep !== null) say({ type: 'step-done', step: currentStep, gain: 0 });
      return current;
    }

    /* the best "count" of a list, after sims with this precision */
    const bestOf = async (list, precision, count) => {
      const results = await simAll([current, ...list], precision);
      return upTo(list.length)
        .sort(highestFirst((index) => results[index + 1][0]))
        .slice(0, count)
        .map((index) => list[index]);
    };
    let finalists = sets.slice(1);
    if (firstLook === ROUGH) {
      progressSpan = partOfSpan(0, 0.6);
      finalists = await bestOf(finalists, ROUGH, keep * 3);
    }
    if (finalists.length > keep) {
      progressSpan = partOfSpan(0.6, 0.8);
      finalists = await bestOf(finalists, MIDDLE, keep);
    }

    progressSpan = partOfSpan(0.8, 1);
    const compared = [current, ...finalists];
    const precise = await simAll(compared, PRECISE);
    let winner = 0;
    precise.forEach(([dps], index) => {
      if (dps > precise[winner][0]) winner = index;
    });
    const gain = precise[winner][0] - precise[0][0];
    const isBetter = winner > 0 && gain > marginOf(precise[winner], precise[0]);
    if (isBetter) rememberBest(compared[winner], precise[winner][0]);
    if (currentStep !== null)
      say({ type: 'step-done', step: currentStep, gain: isBetter ? Math.round(gain) : 0 });
    return isBetter ? compared[winner] : current;
  }

  /* ----- the steps of one round ----- */

  /* Puts an item on. Only one tier slot can be without tier, so when a second one would lose it, the first one
     gets its best tier piece back. Without this, the search never finds out that another slot is better for it. */
  function wear(set, slot, item, ranking) {
    const worn = change(set, { [slot]: item });
    if (!isTierSlot(slot) || isTier(slot, item)) return worn;
    for (const other of TIER_SLOTS) {
      if (other === slot || isTier(other, set[other])) continue;
      const ranked = (ranking?.[other] || []).map(([, option]) => option);
      const options = [...ranked, ...candidates[other]];
      worn[other] = options.find((option) => isTier(other, option));
    }
    return worn;
  }

  /* Step 0: every item in every slot, one at a time. Rough sims are off by more than most items differ, so the
     best few of each slot get a second look. Returns for each slot [gain, item], best first. */
  async function rankEveryItem(current, { hopeless, ranking: lastRanking }) {
    const swaps = SLOTS.flatMap((slot) =>
      [...candidates[slot], ...embellishedCandidates[slot]].map((item) => ({
        slot,
        set: wear(current, slot, item, lastRanking),
      })),
    ).filter(({ slot, set }) => isAllowed(set) && !hopeless.has(set[slot]));
    startStep(0, { slots: [swaps[0].slot, ...swaps.map(({ slot }) => slot)] });
    progressSpan = [0, 0.7];
    const results = await simAll([current, ...swaps.map(({ set }) => set)], ROUGH);

    const ranking = {};
    for (const slot of SLOTS) ranking[slot] = [];
    swaps.forEach(({ slot, set }, index) =>
      ranking[slot].push([results[index + 1][0] - results[0][0], set[slot]]),
    );
    for (const slot of SLOTS) {
      for (const [gain, item] of ranking[slot]) if (gain < -HOPELESS * results[0][0]) hopeless.add(item);
      ranking[slot] = ranking[slot]
        .sort(highestFirst(([gain]) => gain))
        .filter(([, item]) => !sameItem(item, current[slot]));
    }

    await lookAgain(current, ranking, { count: SECOND_LOOK, precision: MIDDLE, span: [0.7, 1] });
    say({ type: 'step-done', step: 0, gain: null });
    return { ranking, currentDps: results[0][0] };
  }

  /* Sims the best few items of every slot again, more precisely, and puts them in the right order. */
  async function lookAgain(current, ranking, { count, precision, span }) {
    const swaps = SLOTS.flatMap((slot) =>
      ranking[slot]
        .slice(0, count)
        .map(([, item]) => ({ slot, item, set: wear(current, slot, item, ranking) })),
    ).filter(({ set }) => isAllowed(set));
    progressSpan = span;
    slotOfSet = [swaps[0].slot, ...swaps.map(({ slot }) => slot)];
    const results = await simAll([current, ...swaps.map(({ set }) => set)], precision);
    const better = {};
    swaps.forEach(({ slot, item }, index) => {
      const gain = results[index + 1][0] - results[0][0];
      const margin = marginOf(results[index + 1], results[0]);
      (better[slot] ||= []).push([gain, item, margin]);
    });
    for (const [slot, list] of Object.entries(better)) {
      const seen = list.map(([, item]) => item);
      const rest = ranking[slot].filter(([, item]) => !seen.includes(item));
      ranking[slot] = [...list.sort(highestFirst(([gain]) => gain)), ...rest];
    }
    return better;
  }

  /* Step 1: the best few swaps, in every mix of up to 5, each with every flask */
  function mixesOfBestSwaps(current, ranking, currentDps, flasks) {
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
    /* also all the best ones at once: the best 2, the best 3 and so on, one for each slot */
    const bestOfEachSlot = SLOTS.filter((slot) => ranking[slot][0]?.[0] > 0)
      .map((slot) => [slot, ranking[slot][0]])
      .sort(highestFirst(([, [gain]]) => gain));
    for (let count = 6; count <= bestOfEachSlot.length; count++)
      mixes.push(
        change(
          current,
          Object.fromEntries(bestOfEachSlot.slice(0, count).map(([slot, [, item]]) => [slot, item])),
        ),
      );
    return [current, ...mixes].flatMap((set) => flasks.map((flask) => change(set, { flask })));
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
    const singles = SLOTS.flatMap((slot) =>
      embellishedCandidates[slot].map((item) => ({ slot, item })),
    ).filter(({ slot, item }) => isAllowed(change(bare, { [slot]: item })));
    const dpsOf = async (list, precision) => {
      const sets = list.map(({ slot, item }) => change(bare, { [slot]: item }));
      const [, ...results] = await simAll([bare, ...sets], precision);
      return list.map((single, index) => ({ ...single, dps: results[index][0] }));
    };
    /* the best items for every embellishment in every slot */
    const bestOfGroups = (list, count) => {
      const groups = Map.groupBy(list, ({ slot, item }) => `${slot}|${embellishmentsOn(item)[0]}`);
      return [...groups.values()].flatMap((group) =>
        group.sort(highestFirst(({ dps }) => dps)).slice(0, count),
      );
    };
    const promising = bestOfGroups(await dpsOf(singles, ROUGH), 5);
    progressSpan = [0.3, 0.4];
    const kept = bestOfGroups(await dpsOf(promising, MIDDLE), 2);
    const sets = [
      bare,
      ...kept.map(({ slot, item }) => change(bare, { [slot]: item })),
      ...combinations(kept, 2)
        .filter(([a, b]) => a.slot !== b.slot)
        .map(([a, b]) => change(bare, { [a.slot]: a.item, [b.slot]: b.item })),
    ];
    return pickBest(current, sets, 8, { span: [0.4, 1] });
  }

  /* All steps once. A starting point keeps its own flask in the first round, so its gear can adapt to it. */
  async function playRound(point, { keepFlask }) {
    let current = point.set;
    point.rounds += 1;
    say({ type: 'round', round: point.rounds });
    const flasks = keepFlask ? [current.flask] : candidates.flask;

    const { ranking, currentDps } = await rankEveryItem(current, point);
    point.ranking = ranking;

    startStep(1);
    current = await pickBest(current, mixesOfBestSwaps(current, ranking, currentDps, flasks), 8);

    startStep(2);
    const drinks = onePerList([flasks, candidates.potion]);
    /* The best stat rune depends on the flask. Every rune with every flask and potion would take 4 times as long. */
    const withDrinks = [
      ...drinks.map(([flask, potion]) => change(current, { flask, potion })),
      ...onePerList([flasks, statRunesFor(current)]).map(([flask, runes]) =>
        change(current, { flask, runes }),
      ),
    ];
    current = await pickBest(current, withDrinks, 6, { from: MIDDLE });

    startStep(3);
    current = await pickBest(current, tierLayouts(current, ranking), 8);

    const weapons = [current.main_hand, ...ranking.main_hand.slice(0, 2).map(([, item]) => item)];
    const trinkets = bestForPair(current, ranking, ['trinket1', 'trinket2'], 6);
    const withTrinkets = combinations(trinkets, 2).flatMap(([trinket1, trinket2]) =>
      weapons.map((weapon) => change(current, { trinket1, trinket2, main_hand: weapon })),
    );
    startStep(4);
    current = await pickBest(current, withTrinkets, 6);

    const rings = bestForPair(current, ranking, ['finger1', 'finger2'], 8);
    const withRings = combinations(rings, 2).map(([finger1, finger2]) =>
      change(current, { finger1, finger2 }),
    );
    startStep(5);
    current = await pickBest(current, withRings, 8);

    current = await tryEmbellishments(current, ranking);

    const changed = !sameSet(current, point.set);
    point.set = current;
    return changed;
  }

  const sameSet = (a, b) => SLOTS.every((slot) => sameItem(a[slot], b[slot]));

  /* the runes that are worn now, with each of the stat runes */
  const statRunesFor = (set) =>
    candidates[RUNES].filter((item) =>
      ['main', 'last'].every((choice) => runeIn(item, choice) === runeIn(set[RUNES], choice)),
    );

  /* One starting point for every flask, each with the potion and the stat rune that go best with it. */
  async function chooseStartingPoints(set) {
    const drinks = onePerList([candidates.flask, candidates.potion]).map(([flask, potion]) => ({
      flask,
      potion,
    }));
    const statRunes = onePerList([candidates.flask, statRunesFor(set)]).map(([flask, runes]) => ({
      flask,
      runes,
    }));
    const changes = [...drinks, ...statRunes];
    const results = await simAll(
      changes.map((changed) => change(set, changed)),
      MIDDLE,
    );
    const ranked = upTo(changes.length)
      .sort(highestFirst((index) => results[index][0]))
      .map((index) => changes[index]);
    return candidates.flask.map((flask) => {
      const bestWith = (slot) => ranked.find((changed) => changed.flask === flask && changed[slot])[slot];
      const start = { flask, potion: bestWith('potion'), runes: bestWith(RUNES) };
      return { set: change(set, start), startFlask: flask, rounds: 0, hopeless: new Set(), state: 'waiting' };
    });
  }

  /* Tries the best few items of every slot once more, now with precise sims, until nothing is better. */
  async function doubleCheck(point) {
    for (let check = 0; check < MAX_DOUBLE_CHECKS; check++) {
      say({ type: 'round', round: check + 1 });
      startStep(null);
      const before = point.set;
      const closeOnes = await lookAgain(point.set, point.ranking, {
        count: DOUBLE_CHECK,
        precision: PRECISE,
        span: [0, 0.7],
      });
      point.closeOnes = closeOnes;
      const promising = Object.entries(closeOnes)
        .flatMap(([slot, list]) => list.map(([gain, item]) => ({ slot, item, gain })))
        .filter(({ gain }) => gain > 0)
        .sort(highestFirst(({ gain }) => gain))
        .slice(0, 8);
      const mixes = [1, 2, 3, 4].flatMap((count) =>
        combinations(promising, count)
          .filter((swaps) => new Set(swaps.map(({ slot }) => slot)).size === count)
          .map((swaps) => change(point.set, Object.fromEntries(swaps.map(({ slot, item }) => [slot, item])))),
      );
      point.set = await pickBest(point.set, mixes, 8, { span: [0.7, 1], from: MIDDLE });
      if (sameSet(point.set, before)) return;
    }
  }

  /* The parts of a search. "from" and "to" say which part of the whole search it is, from 0 to 1. In an
     "open" part nobody knows how many rounds are left. */
  const startPart = (part, from, to, { open = false, about = '' } = {}) =>
    say({ type: 'part', part, from, to, open, about });
  /* the same, for the first, second, ... of several equal pieces of a part */
  const piece = (from, to, index, count) => [
    from + ((to - from) * index) / count,
    from + ((to - from) * (index + 1)) / count,
  ];

  async function search(set) {
    startPart('choose', 0, 0.03);
    startStep(null);
    const points = await chooseStartingPoints(set);
    const nameOf = (point) => describe('flask', point.startFlask).n;
    const show = (point, state) => {
      if (point) point.state = state;
      say({
        type: 'points',
        points: points.map((other) => ({ name: nameOf(other), state: other.state, dps: other.dps ?? null })),
      });
    };
    const shownOrder = [...points];

    /* 1. one round from every starting point */
    for (const [index, point] of shownOrder.entries()) {
      startPart('round', ...piece(0.03, 0.45, index, points.length), { about: nameOf(point) });
      show(point, 'now');
      await playRound(point, { keepFlask: true });
      show(point, 'waiting');
    }
    startStep(null);
    const firstRound = await simAll(
      shownOrder.map((point) => point.set),
      PRECISE,
    );
    shownOrder.forEach((point, index) => (point.dps = firstRound[index][0]));
    const byDps = [...points].sort(highestFirst((point) => point.dps));
    const strong = byDps
      .filter((point) => point.dps >= byDps[0].dps * (1 - DROP_BEHIND))
      .slice(0, MAX_STRONG);
    for (const point of points) if (!strong.includes(point)) point.state = 'dropped';

    /* 2. the strong ones go on until a whole round changes nothing */
    const finished = [];
    for (const [index, point] of strong.entries()) {
      startPart('round', ...piece(0.45, 0.75, index, strong.length), { open: true, about: nameOf(point) });
      show(point, 'now');
      while (point.rounds < MAX_ROUNDS) {
        const changed = await playRound(point, { keepFlask: false });
        if (!changed || finished.some((other) => sameSet(other.set, point.set))) break;
      }
      point.startedAs = point.set;
      finished.push(point);
      show(point, 'done');
    }

    /* 3. double-check every different ending, and compare them */
    const different = finished.filter(
      (point, index) => finished.findIndex((other) => sameSet(other.set, point.set)) === index,
    );
    for (const [index, point] of different.entries()) {
      startPart('check', ...piece(0.75, 0.9, index, different.length), { open: true, about: nameOf(point) });
      await doubleCheck(point);
    }
    startPart('compare', 0.9, 0.95);
    startStep(null);
    const results = await simAll(
      different.map((point) => point.set),
      FINAL,
    );
    different.forEach((point, index) => (point.dps = results[index][0]));
    show();
    const order = upTo(different.length).sort(highestFirst((index) => results[index][0]));
    const [winner] = order;
    const isTied = (index) =>
      results[winner][0] - results[index][0] <= marginOf(results[winner], results[index]);
    const tied = order.filter(isTied);

    for (const point of different) point.checkedSet = { ...point.set };
    const main = different[winner];
    main.set = await settleTies(main);
    /* A tied set with another flask or potion is shown as a second set. Its pieces must not be mixed. */
    const usesOtherDrinks = (set) => CONSUMABLES.some((slot) => !sameItem(set[slot], main.set[slot]));
    const second = tied.map((index) => different[index]).find(({ set }) => usesOtherDrinks(set));
    if (second) second.set = await settleTies(second);
    const isReallyOther = second && usesOtherDrinks(second.set);

    const agree = finished.filter((point) =>
      tied.some((index) => sameSet(different[index].startedAs, point.startedAs)),
    ).length;
    return {
      main,
      second: isReallyOther ? second : null,
      starts: { count: points.length, finished: finished.length, agree },
    };
  }

  /* ----- ties ----- */

  /* Raid before dungeon, crafted and Delves, and then by name. Never by the measured DPS, because between ties
     that is only luck and would give another list every time. */
  const SOURCE_ORDER = ['Raid', 'Dungeons', 'Crafted', 'Delves'];
  const groupOfSource = {};
  for (const [group, sources] of season.source_groups)
    for (const source of sources) groupOfSource[source] = SOURCE_ORDER.includes(group) ? group : source;
  function preference(slot, item) {
    const { n: name, src: source, stats = '', emb = '' } = describe(slot, item);
    const place = SOURCE_ORDER.indexOf(source === 'Raid' ? 'Raid' : groupOfSource[source]);
    return [String(place < 0 ? SOURCE_ORDER.length : place), name, stats, emb].join('|');
  }

  /* Swaps in items that tie with the worn ones but come first in the order above. The whole new set must still
     tie with the old one: if it does not, the swap that costs most is taken back. */
  async function settleTies({ set, closeOnes }) {
    let swaps = [];
    for (const [slot, list] of Object.entries(closeOnes)) {
      const ties = list
        .filter(([gain, , margin]) => Math.abs(gain) <= margin)
        .map(([, item]) => item)
        .filter((item) => isAllowed(change(set, { [slot]: item })))
        .filter((item) => preference(slot, item) < preference(slot, set[slot]))
        .sort((a, b) => (preference(slot, a) < preference(slot, b) ? -1 : 1));
      if (ties.length) swaps.push([slot, ties[0]]);
    }
    if (!swaps.length) return set;

    startStep(null);
    const [before, ...alone] = await simAll(
      [set, ...swaps.map(([slot, item]) => change(set, { [slot]: item }))],
      FINAL,
    );
    swaps = swaps
      .map((swap, index) => ({ swap, result: alone[index] }))
      .filter(({ result }) => before[0] - result[0] <= marginOf(before, result))
      .sort(highestFirst(({ result }) => result[0]))
      .map(({ swap }) => swap);
    while (swaps.length) {
      const together = change(set, Object.fromEntries(swaps));
      if (isAllowed(together)) {
        const [old, now] = await simAll([set, together], FINAL);
        if (old[0] - now[0] <= marginOf(old, now)) return together;
      }
      swaps.pop();
    }
    return set;
  }

  /* ----- run it ----- */

  if (!isAllowed(startSet)) throw new Error('The baseline gear breaks the rules.');
  let finalSet;
  let main = null; /* the starting points that ended on the best set, and on a set that ties with it */
  let second = null;
  let starts = null;
  let stoppedEarly = false;
  say({ type: 'begin', gear: describeSet(startSet) });
  try {
    const [[baselineDps], [startDps]] = await simAll([baseline, startSet], PRECISE);
    say({ type: 'baseline', baselineDps, dps: startDps, gear: describeSet(startSet) });
    ({ main, second, starts } = await search(startSet));
    finalSet = main.set;
  } catch (error) {
    if (!(error instanceof Stopped)) throw error;
    stoppedEarly = true;
    finalSet = best.set;
    clearStop();
  }

  /* the same two rings or trinkets in the other order is not a change */
  function inBaselineOrder(set, point) {
    let ordered = set;
    for (const [a, b] of PAIRS) {
      const alreadySame = sameItem(set[a], baseline[a]);
      const crossed = sameItem(set[a], baseline[b]) || sameItem(set[b], baseline[a]);
      if (alreadySame || !crossed) continue;
      ordered = change(ordered, { [a]: set[b], [b]: set[a] });
      if (point) {
        for (const slots of [point.closeOnes, point.checkedSet]) [slots[a], slots[b]] = [slots[b], slots[a]];
      }
    }
    return ordered;
  }
  finalSet = inBaselineOrder(finalSet, main);
  const secondSet = second && inBaselineOrder(second.set, second);

  progressSpan = [0, 1];
  slotOfSet = null;
  say({ type: 'final-check' });
  const [[baselineDps], [finalDps, finalError], secondResult] = await simAll(
    [baseline, finalSet, ...(secondSet ? [secondSet] : [])],
    stoppedEarly ? PRECISE : FINAL,
  );

  /* Up to 3 rivals for each slot, from the precise sims of the double-check. "seen" keeps the same item with
     other stats from being listed twice. */
  function rivalsOf(set, point) {
    const rivals = {};
    for (const slot of SLOTS) {
      const list = [...(point?.closeOnes?.[slot] || [])];
      /* a tie was settled here: the item that was worn before is a rival too */
      if (point && !sameItem(point.checkedSet[slot], set[slot])) list.push([0, point.checkedSet[slot], 1]);
      list.sort(highestFirst(([gain]) => gain));
      const seen = new Set([describe(slot, set[slot]).n]);
      rivals[slot] = [];
      for (const [gain, item, margin] of list) {
        const words = describe(slot, item);
        if (seen.has(words.n) || rivals[slot].length >= 3) continue;
        seen.add(words.n);
        rivals[slot].push({ ...words, d: Math.round(gain), close: gain >= -margin });
      }
    }
    return rivals;
  }
  const noise = (PRECISE / 100) * finalDps * Math.SQRT2;
  const keptIn = (set) => keptSlots.filter((slot) => sameItem(set[slot], baseline[slot]));

  function tierCounts(set) {
    const pieces = TIER_SLOTS.filter((slot) => isTier(slot, set[slot]));
    const drops = pieces.filter((slot) => !lootOf(set[slot])).length;
    return { drops, catalyze: pieces.length - drops };
  }
  /* what Raidbots can read */
  const pasteText = (set) =>
    [
      ...profileLines.filter((line) => line && !/^(#|actions)/.test(line)),
      ...SLOTS.map((slot) => simcLine(slot, set[slot])),
    ].join('\n');

  /* visitors have results in this form saved in their browser: add to it, but do not rename anything */
  return {
    format: 1,
    season: season.season,
    simc: simcVersion,
    spec: 'blood',
    hero: settings.build,
    race: settings.race,
    ...(settings.talents && { own: 1 }) /* the visitor's own talents */,
    talents: profileLines.find((line) => line.startsWith('talents=')).slice('talents='.length),
    runes: runesOf(finalSet[RUNES]),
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
    alts: rivalsOf(finalSet, main),
    kept: keptIn(finalSet),
    tier: tierCounts(finalSet),
    warnings: [...warnings].sort().slice(0, 20),
    paste: pasteText(finalSet),
    ...(starts && { starts }),
    ...(secondSet && {
      second: {
        dps: secondResult[0],
        err: secondResult[1],
        gear: describeSet(secondSet),
        alts: rivalsOf(secondSet, second),
        kept: keptIn(secondSet),
        tier: tierCounts(secondSet),
        paste: pasteText(secondSet),
      },
    }),
  };
}

/* lets the automatic tests use this file outside a browser */
if (typeof module !== 'undefined') module.exports = { findBest, racesOf, CLASS, Stopped };
