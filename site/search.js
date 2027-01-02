/* The gear search. It knows nothing about the page or about how SimC runs. Whoever calls it passes in:
     sim(input, count, onProgress)  runs one batch of gear sets and returns SimC's answer
     say(message)                   hears about progress

   Words used in this file:
     slot     one place on the character. Flask, potion, the Omnium runes, the weapon enchant, all gems together
              and the two ring enchants count as slots too.
     spec     what is different for one spec: its class, weapons, tier, enchants and so on. See "specs" in season.json
     item     { name, options }. "options" is what SimC needs to know: id, ilevel, bonus_id, gem_id and so on.
     set      a full set of gear: { head: item, neck: item, ... }
     season   everything from season.json, made ready for one spec by seasonFor() */

/* The website loads learn.js before this file, the automatic tests do not. */
const LEARN =
  typeof module !== 'undefined' ? require('./learn.js') : { makeLearner, proposeSets, highestStat };

class Stopped extends Error {}

/* The off hand is only there when the spec uses one, see slotsOf() */
const EVERY_GEAR_SLOT = [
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
  'off_hand',
];
const CONSUMABLES = ['flask', 'potion'];
const RUNES = 'runes'; /* all Omnium runes together are one item */
const RUNES_LINE = 'omnium_talents=';
/* All gems of a set together are one item: "diamond/gem/gem/...". So are the enchants of the two rings. That way
   the search can change them without making every piece of gear again. */
const GEMS = 'gems';
const RING_ENCHANTS = 'ring_enchants';
/* the diamond goes in the head, and the other gems in these slots, in this order */
const GEM_SLOTS = ['finger1', 'finger2', 'waist', 'wrists', 'neck'];
/* Only for specs that can choose one. The rune of a Death Knight is always the same. It is a slot of its own, because
   like a flask it can change which gear is best. */
const WEAPON_ENCHANT = 'weapon_enchant';
/* Where a weapon or shield goes: "type" in season.json. A spec with two one-handed weapons has one in each hand. */
const WEAPON_SLOTS = { two_hand: 'main_hand', one_hand: 'main_hand', shield: 'off_hand' };
const hasTwoWeapons = ({ weapons }) => weapons.filter((type) => type === 'one_hand').length === 2;
/* This spec can also use one two-handed weapon instead. Then this "item" is in the off hand. */
const canChooseWeapons = (spec) => hasTwoWeapons(spec) && spec.weapons.includes('two_hand');
const NOTHING = { name: 'Nothing', options: { id: 'empty' } };
const isNothing = (item) => item.options.id === NOTHING.options.id;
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
/* the sets of several runs are compared with each other even more precisely, see runTask() */
const VERSUS = 0.04;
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

/* On the final set every option is simmed. The ones closer than this (0.7%) get precise sims. */
const NEAR = 0.007;
/* A slot can show a second item that ties. All mixes of those are simmed, so there is a limit to how many slots. */
const MAX_SECOND_ITEMS = 6;
/* No mix of the shown items may cost more than this (0.5%) */
const MIX_LIMIT = 0.005;
/* after the first round, only this many of the 12 gems are tried in all sockets again */
const GEMS_TRIED_AGAIN = 5;
/* learning from the search's own sims, see learn.js: so many sets are proposed, and the best few get very precise
   sims. That is repeated until nothing is better, but not more often than this. */
const PROPOSED = 40;
const PROPOSED_LAST = 6;
const MAX_LEARNING = 4;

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

/* season.json for one spec: only the loot it can use, with its own tier and profiles */
function seasonFor(season, specId) {
  if (!has(season.specs, specId)) throw new Error('This spec is not in the tool.');
  const spec = { id: specId, ...season.specs[specId] };
  /* "armor" is plate or leather. "stat" is only there when an item has strength or agility and nothing else, and
     "specs" when it is not for everybody who could wear it. */
  const canUse = ({ type, armor, stat, specs }) =>
    (!type || spec.weapons.includes(type)) &&
    (!armor || armor === spec.armor) &&
    (!stat || stat === spec.stat) &&
    (!specs || specs.includes(specId));
  return {
    ...season,
    spec,
    tier: spec.tier,
    profiles: spec.profiles,
    talents: { ...spec.talents, name: spec.name },
    items: season.items.filter(canUse),
    crafted: season.crafted.filter(canUse),
  };
}

/* every slot of a spec, and the ones with gear */
function slotsOf(spec) {
  const { weapons, weapon_enchants: weaponEnchants } = spec;
  const usesOffHand = hasTwoWeapons(spec) || weapons.some((type) => WEAPON_SLOTS[type] === 'off_hand');
  const gear = EVERY_GEAR_SLOT.filter((slot) => slot !== 'off_hand' || usesOffHand);
  const enchant = weaponEnchants ? [WEAPON_ENCHANT] : [];
  return { gear, all: [...gear, ...CONSUMABLES, RUNES, ...enchant, GEMS, RING_ENCHANTS] };
}

const slotType = (slot) => slot.replace(/[12]$/, ''); /* finger1 and finger2 are both "finger" */
const idOf = (item) => item.options.id;
const bonusCodes = (item) => (item.options.bonus_id || '').split('/').filter(Boolean);

/* the gems in one piece of gear */
function gemsIn(slot, set) {
  const { sockets = 0 } = set[slot];
  const [diamond, ...others] = set[GEMS].options.id.split('/');
  if (!sockets) return [];
  if (slot === 'head') return [diamond];
  const before = GEM_SLOTS.slice(0, GEM_SLOTS.indexOf(slot));
  const first = sum(before.map((other) => set[other].sockets));
  return others.slice(first, first + sockets);
}
const ringEnchant = (slot, set) => set[RING_ENCHANTS].options.id.split('/')[slot === 'finger1' ? 0 : 1];
/* "main hand/off hand" with two weapons, and otherwise only the main hand. Nothing for other slots, or a shield. */
const weaponEnchant = (slot, set) =>
  set[WEAPON_ENCHANT]?.options.id.split('/')[['main_hand', 'off_hand'].indexOf(slot)];

/* The lines SimC reads for a set, one for each slot. An item that already has its own gem or enchant keeps it. */
function simcLines(set) {
  const lines = {};
  for (const slot of EVERY_GEAR_SLOT) {
    if (!set[slot]) continue; /* no off hand */
    if (isNothing(set[slot])) {
      lines[slot] = `${slot}=empty`;
      continue;
    }
    const options = { ...set[slot].options };
    const { asItIs } = set[slot]; /* gear that the visitor pasted */
    const gems = gemsIn(slot, set);
    if (gems.length && !options.gem_id && !asItIs) options.gem_id = gems.join('/');
    if (slotType(slot) === 'finger' && !options.enchant_id && !options.enchant && !asItIs)
      options.enchant_id = ringEnchant(slot, set);
    if (weaponEnchant(slot, set) && !options.enchant_id && !options.enchant && !asItIs)
      options.enchant_id = weaponEnchant(slot, set);
    const written = Object.entries(options).map(([name, value]) => `${name}=${value}`);
    lines[slot] = `${slot}=,${written.join(',')}`;
  }
  for (const slot of CONSUMABLES) lines[slot] = `${slot}=${set[slot].options.id}`;
  lines[RUNES] = RUNES_LINE + set[RUNES].options.id;
  return lines;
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
/* ("Target: ..." describes the training dummy, whose type SimC calls "unknown") */
const isWarning = (line) =>
  !/^\s*Target:/.test(line) && /unknown|unsupported|not implemented|ignoring|invalid/i.test(line);

/* ---------- reading SimC's profile ---------- */

/* Turns the profile into the gear it wears ("gear", or null when it has none) and every other line
   ("otherLines"). At the start of a season SimC has no gear for anybody. */
function readProfile(profile, season) {
  const lines = profile.replace(/\r?\n$/, '').split(/\r?\n/);
  const { gear: gearSlots } = slotsOf(season.spec);
  const gearLine = new RegExp(`^(${gearSlots.join('|')})=`);
  const anySlotLine = new RegExp(`^(${[...EVERY_GEAR_SLOT, ...CONSUMABLES].join('|')})=`);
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
  const runes = runesItem(readRunes(lines.find((text) => text.startsWith(RUNES_LINE)) || RUNES_LINE, season));
  if (canChooseWeapons(season.spec)) gear.off_hand ??= NOTHING;
  const isComplete = [...gearSlots, ...CONSUMABLES].every((slot) => gear[slot]);

  const otherLines = lines
    .filter((line) => !anySlotLine.test(line) && !line.startsWith(RUNES_LINE))
    .map((line) => (line.startsWith('food=') ? 'food=' + season.consumables.food : line));
  return { gear: isComplete ? { ...gear, [RUNES]: runes } : null, runes, otherLines };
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
  task = null /* something small instead of a search, see runTask() */,
}) {
  const { spec } = season;
  const { gear: GEAR_SLOTS, all: SLOTS } = slotsOf(spec);
  const [ROUGH, MIDDLE, PRECISE, FINAL] = PRECISION[settings.prec === 'quick' ? 'quick' : 'full'];
  let baseline = null; /* made by plainSet() */
  const { gear: simcGear, runes: profileRunes, otherLines: profileLines } = readProfile(profile, season);
  if (settings.talents) {
    const line = profileLines.findIndex((text) => text.startsWith('talents='));
    profileLines[line] = 'talents=' + settings.talents;
  }
  /* The race goes into the lines that every sim starts with, so the baseline has the same one. */
  if (!racesOf(season, spec.class).some(({ id }) => id === settings.race))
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

  const { enchants } = spec;

  function makeItem(slot, { name, id, ilevel, codes = [], loot = null, more = {} }) {
    const { count, addCode } = socketsOf(slot, loot);
    const allCodes = [...(addCode ? [addCode] : []), ...codes.map(String)];
    const options = { id: String(id), ilevel: String(ilevel) };
    for (const [option, value] of Object.entries(more)) options[option] = String(value);
    /* the enchants of the rings are a choice, see RING_ENCHANTS */
    if (slotType(slot) !== 'finger' && has(enchants, slot)) options.enchant_id = enchants[slot];
    if (allCodes.length) options.bonus_id = allCodes.join('/');
    return { name, options, sockets: count };
  }

  /* "embellished" in season.json is for a crafted item that always has an embellishment of its own */
  const embellishmentsOn = (item) => {
    const added = Object.entries(season.embellishments)
      .filter(([, code]) => bonusCodes(item).includes(String(code)))
      .map(([name]) => name);
    const own = lootOf(item)?.embellished;
    return own ? [...added, own] : added;
  };

  /* Either a two-handed weapon and nothing else, or two one-handed ones. */
  const isTwoHanded = (item) => lootOf(item)?.type === 'two_hand';
  const weaponsFit = (set) =>
    !canChooseWeapons(spec) || isTwoHanded(set.main_hand) === isNothing(set.off_hand);

  function isAllowed(set) {
    const withoutTier = TIER_SLOTS.filter((slot) => !isTier(slot, set[slot])).length;
    const embellished = sum(SLOTS.map((slot) => embellishmentsOn(set[slot]).length));
    const noDoubles = PAIRS.every(([a, b]) => idOf(set[a]) !== idOf(set[b]));
    return (
      withoutTier <= 1 /* the 4-piece bonus is always on */ &&
      noDoubles &&
      embellished <= 2 &&
      weaponsFit(set)
    );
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

  const hasWeaponEnchants = SLOTS.includes(WEAPON_ENCHANT);
  const twoWeapons = hasTwoWeapons(spec);
  const choosesWeapons = canChooseWeapons(spec);
  const weaponEnchantItem = (main, off) => ({
    name: season.names.enchants[main],
    options: { id: twoWeapons ? main + '/' + off : main },
  });
  if (hasWeaponEnchants)
    candidates[WEAPON_ENCHANT] = spec.weapon_enchants.map((id) => weaponEnchantItem(id, id));

  /* Every main rune with every stat rune and every last rune. The defensive rune adds no damage, so it stays. */
  for (const [main, stat, last] of onePerList(
    ['main', 'stat', 'last'].map((choice) => Object.keys(season.omnium_runes.choices[choice])),
  )) {
    const picked = { main, stat, last };
    const runes = Object.keys(season.omnium_runes.choices).map(
      (choice, index) => picked[choice] ?? runesOf(profileRunes)[index],
    );
    candidates[RUNES].push(runesItem([...runes, ...Object.keys(season.omnium_runes.everyone)]));
  }
  const runeIn = (item, choice) => runesOf(item)[Object.keys(season.omnium_runes.choices).indexOf(choice)];

  /* "hand" is only there for a one-handed weapon that the game allows in just one hand */
  const slotsFor = ({ slot, type, hand }) => {
    if (['finger', 'trinket'].includes(slot)) return [slot + '1', slot + '2'];
    return twoWeapons && type === 'one_hand' && hand !== 'main' ? ['main_hand', 'off_hand'] : [slot];
  };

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
  if (choosesWeapons) candidates.off_hand.push(NOTHING);
  for (const slot of TIER_SLOTS)
    candidates[slot].push(
      makeItem(slot, { name: 'Tier drop', id: tierIds[slot], ilevel: season.tier_token_ilevel }),
    );
  if (!sourcesOff.includes('Crafted'))
    for (const loot of crafted)
      for (const slot of slotsFor(loot)) {
        /* its stats are fixed too, so there is only one of it */
        if (loot.embellished) {
          const { name, id, ilevel } = loot;
          embellishedCandidates[slot].push(makeItem(slot, { name, id, ilevel, loot, codes: [EMBELLISHED] }));
          continue;
        }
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
      }

  /* ----- the baseline -----
     A plain set that needs nothing but the loot list, so it also works when SimC has no gear for a new season yet:
     tier in every tier slot, and the highest item level everywhere else. Ties go by source and then by name, so
     the same settings always give the same baseline. */

  const everyLoot = Object.values(lootById);
  const keptSlots =
    []; /* no ticked source has anything for these slots, so they get an item that is not ticked */
  const byItemLevel = (a, b) =>
    b.options.ilevel - a.options.ilevel || (preference(a.slot, a) < preference(b.slot, b) ? -1 : 1);

  function plainItems(slot, count) {
    const possible = candidates[slot].filter(
      (item) => !isNothing(item) && (!isTierSlot(slot) || isTier(slot, item)),
    );
    const listed = possible.length ? possible : itemsNotTicked(slot);
    if (!possible.length) keptSlots.push(slot);
    const seen = new Set();
    const best = listed
      .map((item) => ({ ...item, slot }))
      .sort(byItemLevel)
      .filter((item) => !seen.has(idOf(item)) && seen.add(idOf(item)))
      .slice(0, count);
    return best.map(({ name, options, sockets }) => ({ name, options, sockets }));
  }
  function itemsNotTicked(slot) {
    return everyLoot
      .filter((loot) => slotsFor(loot).includes(slot))
      .map((loot) => {
        const more = loot.source === 'Crafted' ? { crafted_stats: CRAFTED_STATS[0] } : {};
        return makeItem(slot, { ...loot, codes: loot.bonus, loot, more });
      });
  }

  const { default: DEFAULT_GEM, diamonds: DIAMONDS, colors: GEM_COLORS } = season.gems;
  const ALL_GEMS = Object.values(GEM_COLORS).flat();
  /* the most sockets a set can have, without the head */
  const GEM_COUNT = sum(
    GEM_SLOTS.map((slot) =>
      Math.max(
        ...everyLoot
          .filter((loot) => slotsFor(loot).includes(slot))
          .map((loot) => socketsOf(slot, loot).count),
      ),
    ),
  );
  /* Gems that are in the mix only once come first, so a set with fewer sockets does not lose one of them. */
  function gemsItem(diamond, gems) {
    const count = (gem) => gems.filter((other) => other === gem).length;
    const ordered = [...gems].sort((a, b) => count(a) - count(b) || (a < b ? -1 : a > b ? 1 : 0));
    return { name: 'Gems', options: { id: [diamond, ...ordered].join('/') } };
  }
  const allTheSame = (gem) => Array(GEM_COUNT).fill(gem);
  const colorOfGem = (gem) => Object.keys(GEM_COLORS).find((color) => GEM_COLORS[color].includes(gem));
  const ringEnchantsItem = (first, second) => ({
    name: 'Ring enchants',
    options: { id: first + '/' + second },
  });

  /* A function, because it needs describe(), which needs the baseline to say what changed. */
  function plainSet() {
    const set = {
      flask: candidates.flask[0],
      potion: candidates.potion[0],
      [RUNES]: profileRunes,
      ...(hasWeaponEnchants && { [WEAPON_ENCHANT]: candidates[WEAPON_ENCHANT][0] }),
      [GEMS]: gemsItem(DIAMONDS[0], allTheSame(DEFAULT_GEM)),
      [RING_ENCHANTS]: ringEnchantsItem(enchants.finger, enchants.finger),
    };
    for (const slot of GEAR_SLOTS) {
      const other = OTHER_OF_PAIR[slot];
      /* the main hand comes first in the list, so it is known here */
      if (slot === 'off_hand' && choosesWeapons && isTwoHanded(set.main_hand)) set[slot] = NOTHING;
      else if (!other) [set[slot]] = plainItems(slot, 1);
      else if (slot.endsWith('1')) {
        [set[slot], set[other]] = plainItems(slot, 2);
        if (keptSlots.includes(slot)) keptSlots.push(other);
        /* only one ring or trinket is ticked */
        if (!set[other]) {
          set[other] = itemsNotTicked(other)
            .sort(byLevelOnly)
            .find((item) => idOf(item) !== idOf(set[slot]));
          keptSlots.push(other);
        }
      }
    }
    return set;
  }
  const byLevelOnly = (a, b) => b.options.ilevel - a.options.ilevel || (a.name < b.name ? -1 : 1);

  /* SimC's own set, when it has one. It is only used to check the result at the end. */
  function readySimcSet() {
    if (!simcGear) return null;
    const set = { ...baseline, ...simcGear }; /* its gear has its own gems and enchants */
    for (const slot of GEAR_SLOTS) {
      const loot = lootOf(set[slot]);
      if (loot && sourcesOff.includes(loot.source)) return null;
      /* the profile leaves out the codes of some special effects */
      const codes = bonusCodes(set[slot]);
      const missing = (loot?.bonus || []).map(String).filter((code) => !codes.includes(code));
      const { count, addCode } = socketsOf(slot, loot);
      if (addCode && !codes.includes(addCode)) missing.push(addCode);
      const options = { ...set[slot].options };
      if (missing.length) options.bonus_id = [...codes, ...missing].join('/');
      /* some profiles have more gems than the item has sockets, and SimC would count them all */
      const gems = options.gem_id?.split('/') || [];
      if (gems.length > count) options.gem_id = gems.slice(0, count).join('/');
      set[slot] = { ...set[slot], options };
    }
    return set;
  }

  /* ----- running sims ----- */

  const warnings = new Set();
  const runeCount = runesOf(profileRunes).length;
  if (runeCount !== season.omnium_runes.count)
    warnings.add(
      `CHECK THE RUNES: this search used ${runeCount} Omnium runes, but a full folio has ${season.omnium_runes.count}. The DPS is not right.`,
    );
  let setsSimmed = 0;
  let simcVersion = '?';
  let best = { set: null, dps: 0 }; /* the best set so far, of all starting points */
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
    const lines = [...profileLines, ...Object.values(simcLines(reference)), ...commonLines(precision)];
    const referenceLines = simcLines(reference);
    others.forEach((set, index) => {
      const written = simcLines(set);
      const different = Object.keys(written).filter((slot) => written[slot] !== referenceLines[slot]);
      if (!different.length) different.push('head'); /* SimC wants at least one line */
      for (const slot of different) lines.push(`profileset."c${index + 1}"+=${written[slot]}`);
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
        const { dps, buffed_stats: total } = answer.json.sim.players[0].collected_data;
        results.push([dps.mean, (dps.mean_std_dev || 0) * 1.96]);
        if (total) noteOwnRatings(reference, total.stats);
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
    if (isLearning) sets.forEach((set, index) => learner.remember(set, ...results[index]));
    return results;
  }

  /* ----- what learn.js needs to know about a set ----- */

  let isLearning = false; /* only the big search learns, not "Sim my set" and the like */
  const { stats } = season;
  const STAT_ORDER = ['32', '36', '49', '40']; /* Crit, Haste, Mastery, Versatility, as in season.stats */
  const plus = (a, b) => a.map((value, index) => value + b[index]);

  /* what the character has without any gear, gems and flask: mostly from the race. Measured by SimC. */
  let ownRatings = [0, 0, 0, 0];
  function noteOwnRatings(set, total) {
    const about = ratingsOf(set);
    if (!about) return;
    const ratings = [total.crit_rating, total.haste_rating, total.mastery_rating, total.versatility_rating];
    ownRatings = ratings.map((value, index) => value - about.ratings[index]);
  }

  /* the stats and effects of one item, null when season.json does not know its stats */
  const aboutItems = new WeakMap();
  function aboutItem(slot, item) {
    if (!aboutItems.has(item)) aboutItems.set(item, readItem(slot, item));
    return aboutItems.get(item);
  }
  function readItem(slot, item) {
    const nothing = [0, 0, 0, 0];
    if (slot === RUNES) return { ratings: nothing, effects: runesOf(item).map((rune) => 'rune:' + rune) };
    const effect = `${slotType(slot)}:${item.options.redirected_base_stats ?? item.options.id}`;
    if (slot === 'flask')
      return stats.flasks[item.options.id] && { ratings: stats.flasks[item.options.id], effects: [effect] };
    if (!GEAR_SLOTS.includes(slot)) return { ratings: nothing, effects: [effect] };

    if (isNothing(item)) return { ratings: nothing, effects: [effect] };
    const id = item.options.redirected_base_stats ?? item.options.id;
    const { crafted_stats: picked } = item.options;
    const ratings = picked
      ? has(stats.crafted, id) &&
        STAT_ORDER.map((stat) => (picked.split('/').includes(stat) ? stats.crafted[id] : 0))
      : stats.items[id];
    const embellishments = embellishmentsOn(item).map((name) => 'embellishment:' + name);
    return ratings ? { ratings, effects: [effect, ...embellishments] } : null;
  }

  /* the gems of a set that has this many sockets */
  const aboutGems = new Map();
  function readGems(id, sockets) {
    const key = id + '|' + sockets;
    if (!aboutGems.has(key)) {
      const [diamond, ...all] = id.split('/');
      const used = all.slice(0, sockets);
      aboutGems.set(key, {
        ratings: used.map((gem) => stats.gems[gem]).reduce(plus, [0, 0, 0, 0]),
        /* some effects get stronger with every color */
        colors: new Set(used.map(colorOfGem)).size,
        diamond,
      });
    }
    return aboutGems.get(key);
  }

  /* only from gear, gems and flask */
  function ratingsOf(set) {
    let ratings = [0, 0, 0, 0];
    let sockets = 0;
    const effects = [];
    for (const slot of SLOTS) {
      if (slot === GEMS || slot === RING_ENCHANTS) continue;
      const about = aboutItem(slot, set[slot]);
      if (!about) return null;
      ratings = plus(ratings, about.ratings);
      effects.push(...about.effects);
      if (GEM_SLOTS.includes(slot)) sockets += set[slot].sockets || 0;
    }
    const gems = readGems(set[GEMS].options.id, sockets);
    effects.push('diamond:' + gems.diamond, `colors:${gems.diamond}/${gems.colors}`);
    if (effects.includes('embellishment:focusing_iris')) effects.push('colors:iris/' + gems.colors);
    if (effects.includes('embellishment:loa_worshipers_band')) effects.push('colors:loa/' + gems.colors);
    return { ratings: plus(ratings, gems.ratings), effects };
  }

  const learner = LEARN.makeLearner((set) => {
    const about = ratingsOf(set);
    if (!about) return null;
    const ratings = plus(about.ratings, ownRatings);
    return {
      ratings,
      effects: [...about.effects, `highest:${set.potion.options.id}/${LEARN.highestStat(ratings)}`],
    };
  });

  /* ----- items in words, for the page -----
     These short names are also in the results that visitors have saved, so they must not change. */

  const gemName = (gem) => names.gems[gem] ?? 'Gem ' + gem;
  const shortGemName = (gem) => gemName(gem).replace(/^Flawless | Eversong/g, '');

  /* "3x Versatile Peridot, Quick Lapis" */
  function describeGems(item, changed, set) {
    const [diamond, ...all] = item.options.id.split('/');
    /* a set with fewer sockets than others does not use the last ones */
    const gems = set ? all.slice(0, sum(GEM_SLOTS.map((slot) => set[slot].sockets))) : all;
    const different = [...new Set(gems)].reverse();
    const inWords = different.map((gem) => {
      const count = gems.filter((other) => other === gem).length;
      return (count > 1 ? count + 'x ' : '') + shortGemName(gem);
    });
    const n = different.length === 1 ? 'All ' + shortGemName(different[0]) : inWords.join(', ');
    return { n, stats: shortGemName(diamond), different: different.length, changed };
  }

  const { names } = season;
  /* "set" is only needed for the gems and the ring enchants of an item */
  function describe(slot, item, set) {
    const { options } = item;
    const changed = Boolean(baseline) && !sameItem(item, baseline[slot]);
    if (slot === GEMS) return describeGems(item, changed, set);
    if (slot === RING_ENCHANTS)
      return {
        n: options.id
          .split('/')
          .map((id) => names.enchants[id])
          .join(', '),
        changed,
      };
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
    if (slot === WEAPON_ENCHANT) {
      const ids = options.id.split('/');
      const different = [
        ...new Set(set && choosesWeapons && isNothing(set.off_hand) ? ids.slice(0, 1) : ids),
      ];
      return { n: different.map((id) => names.enchants[id]).join(', '), changed };
    }
    if (isNothing(item)) return { n: 'Nothing', none: 1, changed };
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
    if (set && item.sockets) words.gems = gemsIn(slot, set).map(gemName);
    let enchant = options.enchant_id;
    if (slotType(slot) === 'finger') enchant = set && ringEnchant(slot, set);
    if (hasWeaponEnchants && set) enchant ??= weaponEnchant(slot, set);
    if (enchant) {
      words.enchant = names.enchants[enchant] ?? enchant;
      words.choice = season.your_choice_enchants.includes(enchant);
      if (season.enchant_notes[enchant]) words.enchant_note = season.enchant_notes[enchant];
    }
    if (keptSlots.includes(slot) && !changed) words.kept = 1;
    if (choosesWeapons && loot?.type === 'two_hand') words.two = 1; /* nothing goes in the off hand */
    if (loot?.effect === 'missing') words.miss = 1; /* SimC cannot sim its effect */
    return words;
  }
  /* A short name for an item, so the page can ask for the same one later: "268245", or "237834/36-49/gemstone_bandolier".
     The page never keeps or gives SimC's own options, because saved results could have been changed. */
  function keyFor(slot, item) {
    if (!GEAR_SLOTS.includes(slot) || isNothing(item)) return item.options.id;
    const stats = item.options.crafted_stats?.replace('/', '-') || '';
    return [lootOf(item)?.id ?? 'tier', stats, embellishmentsOn(item).join('+')]
      .join('/')
      .replace(/\/+$/, '');
  }
  const describeSet = (set) =>
    Object.fromEntries(
      SLOTS.map((slot) => [slot, { ...describe(slot, set[slot], set), k: keyFor(slot, set[slot]) }]),
    );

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

  /* The 8 steps of a round are numbered. Everything else has no number (null). */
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

  /* Another kind of weapon in one hand also changes the other hand, to the best one for it so far. */
  function fitWeapons(set, slot, ranking) {
    if (weaponsFit(set) || !['main_hand', 'off_hand'].includes(slot)) return set;
    const other = slot === 'main_hand' ? 'off_hand' : 'main_hand';
    const ranked = (ranking?.[other] || []).map(([, item]) => item);
    const fitting = [...ranked, ...candidates[other], ...itemsNotTicked(other)];
    return fitting.map((item) => change(set, { [other]: item })).find(weaponsFit);
  }
  /* several swaps at once, as [slot, item] */
  function wearAll(set, swaps, ranking) {
    const worn = change(set, Object.fromEntries(swaps));
    const weapon =
      swaps.find(([slot]) => slot === 'main_hand') || swaps.find(([slot]) => slot === 'off_hand');
    return weapon ? fitWeapons(worn, weapon[0], ranking) : worn;
  }

  /* Puts an item on. Only one tier slot can be without tier, so when a second one would lose it, the first one
     gets its best tier piece back. Without this, the search never finds out that another slot is better for it. */
  function wear(set, slot, item, ranking) {
    const worn = fitWeapons(change(set, { [slot]: item }), slot, ranking);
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
        .map((swaps) =>
          wearAll(
            current,
            swaps.map(({ slot, item }) => [slot, item]),
            ranking,
          ),
        ),
    );
    /* also all the best ones at once: the best 2, the best 3 and so on, one for each slot */
    const bestOfEachSlot = SLOTS.filter((slot) => ranking[slot][0]?.[0] > 0)
      .map((slot) => [slot, ranking[slot][0]])
      .sort(highestFirst(([, [gain]]) => gain));
    for (let count = 6; count <= bestOfEachSlot.length; count++)
      mixes.push(
        wearAll(
          current,
          bestOfEachSlot.slice(0, count).map(([slot, [, item]]) => [slot, item]),
          ranking,
        ),
      );
    return [current, ...mixes].flatMap((set) => flasks.map((flask) => change(set, { flask })));
  }

  /* Step 4: which one of the five tier slots is not tier, if any */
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

  /* Step 7: take every embellishment off, then try every allowed pair of them */
  async function tryEmbellishments(current, ranking) {
    startStep(7, { span: [0, 0.3] });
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

  /* Step 3: gems. First every gem in all sockets. Then mixes of the best ones: half and half, and with one gem of
     2, 3 or 4 colors, because some effects get stronger with every color. The good diamond for that is only tried
     with 3 colors or more. Swapping one single gem changes less than the margin of error, so that is not tried. */
  async function tryGems(current, point) {
    startStep(3, { span: [0, 0.35] });
    const [diamond] = current[GEMS].options.id.split('/');
    const plain = (point.gemOrder?.slice(0, GEMS_TRIED_AGAIN) || ALL_GEMS).map((gem) => ({ gem }));
    const setOf = (gems, withDiamond = diamond) => change(current, { [GEMS]: gemsItem(withDiamond, gems) });
    const [now, ...results] = await simAll(
      [current, ...plain.map(({ gem }) => setOf(allTheSame(gem)))],
      MIDDLE,
    );
    plain.forEach((entry, index) => (entry.dps = results[index][0]));
    const order = plain.sort(highestFirst(({ dps }) => dps)).map(({ gem }) => gem);
    point.gemOrder ||= order;

    const bestOfColor = Object.keys(GEM_COLORS).map((color) =>
      [...order, ...point.gemOrder].find((gem) => colorOfGem(gem) === color),
    );
    const mixes = [];
    for (const main of order.slice(0, 2)) {
      const otherColors = bestOfColor.filter((gem) => colorOfGem(gem) !== colorOfGem(main));
      for (const count of [1, 2, 3])
        for (const others of combinations(otherColors, count)) {
          const gems = [...others, ...allTheSame(main)].slice(0, GEM_COUNT);
          for (const other of DIAMONDS)
            if (count > 1 || other === DIAMONDS[0]) mixes.push(setOf(gems, other));
        }
    }
    for (const [a, b] of combinations(order.slice(0, 3), 2))
      mixes.push(setOf(allTheSame(a).map((gem, index) => (index % 2 ? b : gem))));
    const best = order.slice(0, 3).map((gem) => setOf(allTheSame(gem), DIAMONDS[0]));

    const options = onlyAllowed([current, ...best, ...mixes]).slice(1);
    progressSpan = [0.35, 0.7];
    const rough = options.length ? (await simAll([current, ...options], MIDDLE)).slice(1) : [];
    const ranked = options
      .map((set, index) => [rough[index][0] - now[0], set[GEMS]])
      .sort(highestFirst(([gain]) => gain));
    /* the double-check only looks at the first few, and it must know the simplest good choice */
    const isSimple = ([, gems]) => describeGems(gems).different === 1;
    const simplest = ranked.find(isSimple);
    const others = ranked.filter((entry) => entry !== simplest);
    point.ranking[GEMS] = [
      ...others.slice(0, DOUBLE_CHECK - 1),
      ...(simplest ? [simplest] : []),
      ...others.slice(DOUBLE_CHECK - 1),
    ];
    const finalists = point.ranking[GEMS].slice(0, DOUBLE_CHECK).map(([, gems]) =>
      change(current, { [GEMS]: gems }),
    );
    return pickBest(current, finalists, DOUBLE_CHECK, { span: [0.7, 1], from: MIDDLE });
  }

  /* Once, on the final set: another enchant on both rings, or on one of them. */
  function otherRingEnchants(set) {
    const usual = enchants.finger;
    const others = season.ring_enchants.filter((enchant) => enchant !== usual);
    return others
      .flatMap((enchant) => [ringEnchantsItem(enchant, enchant), ringEnchantsItem(usual, enchant)])
      .map((item) => change(set, { [RING_ENCHANTS]: item }));
  }

  /* Also once: another enchant on one of two weapons. */
  function otherWeaponEnchants(set) {
    if (!twoWeapons || !hasWeaponEnchants || isNothing(set.off_hand)) return [];
    const [main, off] = set[WEAPON_ENCHANT].options.id.split('/');
    return spec.weapon_enchants
      .flatMap((enchant) => [weaponEnchantItem(enchant, off), weaponEnchantItem(main, enchant)])
      .map((item) => change(set, { [WEAPON_ENCHANT]: item }));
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
      ...onePerList([flasks, weaponEnchants]).map(([flask, enchant]) =>
        change(current, { flask, [WEAPON_ENCHANT]: enchant }),
      ),
    ];
    current = await pickBest(current, withDrinks, 6, { from: MIDDLE });

    current = await tryGems(current, point);

    startStep(4);
    current = await pickBest(current, tierLayouts(current, ranking), 8);

    const bestFor = (slot, fits = () => true) => {
      const ranked = ranking[slot].map(([, item]) => item).filter(fits);
      return [...(fits(current[slot]) ? [current[slot]] : []), ...ranked].slice(0, 3);
    };
    const oneHanded = (item) => !choosesWeapons || (!isTwoHanded(item) && !isNothing(item));
    const weapons = bestFor('main_hand', oneHanded).flatMap((main) =>
      twoWeapons
        ? bestFor('off_hand', oneHanded).map((off) => ({ main_hand: main, off_hand: off }))
        : [{ main_hand: main }],
    );
    if (choosesWeapons)
      for (const main of bestFor('main_hand', isTwoHanded))
        weapons.push({ main_hand: main, off_hand: NOTHING });
    const trinkets = bestForPair(current, ranking, ['trinket1', 'trinket2'], 6);
    const withTrinkets = combinations(trinkets, 2).flatMap(([trinket1, trinket2]) =>
      weapons.map((weapon) => change(current, { trinket1, trinket2, ...weapon })),
    );
    startStep(5);
    current = await pickBest(current, withTrinkets, 6);

    const rings = bestForPair(current, ranking, ['finger1', 'finger2'], 8);
    const withRings = combinations(rings, 2).map(([finger1, finger2]) =>
      change(current, { finger1, finger2 }),
    );
    startStep(6);
    current = await pickBest(current, withRings, 8);

    current = await tryEmbellishments(current, ranking);

    const changed = !sameSet(current, point.set);
    point.set = current;
    return changed;
  }

  const weaponEnchants = hasWeaponEnchants ? candidates[WEAPON_ENCHANT] : [];
  const sameSet = (a, b) => SLOTS.every((slot) => sameItem(a[slot], b[slot]));

  /* the runes that are worn now, with each of the stat runes */
  const statRunesFor = (set) =>
    candidates[RUNES].filter((item) =>
      ['main', 'last'].every((choice) => runeIn(item, choice) === runeIn(set[RUNES], choice)),
    );

  /* One starting point for every flask, each with the potion, stat rune and weapon enchant that go best with it. */
  async function chooseStartingPoints(set) {
    const drinks = onePerList([candidates.flask, candidates.potion]).map(([flask, potion]) => ({
      flask,
      potion,
    }));
    const statRunes = onePerList([candidates.flask, statRunesFor(set)]).map(([flask, runes]) => ({
      flask,
      runes,
    }));
    const enchantChoices = onePerList([candidates.flask, weaponEnchants]).map(([flask, enchant]) => ({
      flask,
      [WEAPON_ENCHANT]: enchant,
    }));
    const changes = [...drinks, ...statRunes, ...enchantChoices];
    const results = await simAll(
      changes.map((changed) => change(set, changed)),
      MIDDLE,
    );
    const ranked = upTo(changes.length)
      .sort(highestFirst((index) => results[index][0]))
      .map((index) => changes[index]);
    return candidates.flask.map((flask) => {
      const bestWith = (slot) => ranked.find((changed) => changed.flask === flask && changed[slot])[slot];
      const start = {
        flask,
        potion: bestWith('potion'),
        runes: bestWith(RUNES),
        ...(hasWeaponEnchants && { [WEAPON_ENCHANT]: bestWith(WEAPON_ENCHANT) }),
      };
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
          .map((swaps) =>
            wearAll(
              point.set,
              swaps.map(({ slot, item }) => [slot, item]),
              point.ranking,
            ),
          ),
      );
      point.set = await pickBest(point.set, mixes, 8, { span: [0.7, 1], from: MIDDLE });
      if (sameSet(point.set, before)) return;
    }
  }

  /* every mix of gems that learn.js may propose: one kind, half and half, and one kind with one of other colors */
  function everyGemMix() {
    const mixes = new Map();
    const add = (diamond, gems) => {
      const item = gemsItem(diamond, gems.slice(0, GEM_COUNT));
      mixes.set(item.options.id, item);
    };
    for (const diamond of DIAMONDS) {
      for (const main of ALL_GEMS) {
        const otherColors = Object.keys(GEM_COLORS).filter((color) => color !== colorOfGem(main));
        for (const count of [0, 1, 2, 3])
          for (const colors of combinations(otherColors, count))
            for (const others of onePerList(colors.map((color) => GEM_COLORS[color])))
              add(diamond, [...others, ...allTheSame(main)]);
      }
      for (const [a, b] of combinations(ALL_GEMS, 2))
        add(
          diamond,
          allTheSame(a).map((gem, index) => (index % 2 ? b : gem)),
        );
    }
    return [...mixes.values()];
  }

  /* The same two rings or trinkets the other way around are the same set. */
  const nameOfSet = (set) => {
    const lines = simcLines(set);
    for (const [first, second] of PAIRS) {
      const both = [lines[first], lines[second]].map((line) => line.slice(line.indexOf('=')));
      [lines[first], lines[second]] = both.sort();
    }
    return Object.values(lines).join();
  };

  /* Learns from all sims so far, and sims the sets that should be the best. */
  let learningChoices = null;
  async function learnAndPropose(point) {
    if (!stats) return;
    learningChoices ??= {
      ...Object.fromEntries(
        SLOTS.filter((slot) => slot !== RING_ENCHANTS).map((slot) => [
          slot,
          [...candidates[slot], ...embellishedCandidates[slot]],
        ]),
      ),
      [GEMS]: everyGemMix(),
    };
    for (let turn = 0; turn < MAX_LEARNING; turn++) {
      startStep(null);
      learner.learn();
      const proposed = LEARN.proposeSets(learner, point.set, {
        choices: learningChoices,
        isAllowed,
        nameOf: nameOfSet,
        count: PROPOSED,
      });
      const sets = onlyAllowed([point.set, ...proposed]);
      if (sets.length === 1) return;
      progressSpan = [0, 0.5];
      const results = await simAll(sets, MIDDLE);
      const ranked = upTo(sets.length)
        .slice(1)
        .sort(highestFirst((index) => results[index][0]))
        .slice(0, PROPOSED_LAST);
      progressSpan = [0.5, 1];
      const finalists = [point.set, ...ranked.map((index) => sets[index])];
      const precise = await simAll(finalists, FINAL);
      const [winner] = upTo(finalists.length).sort(highestFirst((index) => precise[index][0]));
      /* Half the margin is enough here. It only decides which set the search goes on with. */
      const gain = precise[winner][0] - precise[0][0];
      if (winner === 0 || gain <= marginOf(precise[winner], precise[0]) / 2) return;
      point.set = finalists[winner];
      rememberBest(point.set, precise[winner][0]);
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

  async function search(plain) {
    /* The plain set is far from good. One round first makes the choice between the flasks much fairer: without it,
       good starting points were dropped too early. */
    isLearning = true;
    startPart('choose', 0, 0.1);
    const warmUp = { set: plain, rounds: 0, hopeless: new Set() };
    await playRound(warmUp, { keepFlask: false });
    startPart('choose', 0.1, 0.13);
    startStep(null);
    const points = await chooseStartingPoints(warmUp.set);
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
      startPart('round', ...piece(0.13, 0.48, index, points.length), { about: nameOf(point) });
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
      startPart('round', ...piece(0.48, 0.75, index, strong.length), { open: true, about: nameOf(point) });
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
      const [from, to] = piece(0.75, 0.84, index, different.length);
      const part = (number) => piece(from, to, number, 3);
      const about = nameOf(point);
      /* learning before the double-check, which then starts from a better set, and after it, with all that was learned */
      startPart('learn', ...part(0), { open: true, about });
      await learnAndPropose(point);
      startPart('check', ...part(1), { open: true, about });
      await doubleCheck(point);
      startPart('learn', ...part(2), { open: true, about });
      await learnAndPropose(point);
    }
    startPart('compare', 0.84, 0.88);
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

    isLearning = false;
    for (const point of different) point.checkedSet = { ...point.set };
    const main = different[winner];
    main.set = await settleTies(main);
    /* A tied set with another flask or potion is shown as a second set. Its pieces must not be mixed. */
    const usesOtherDrinks = (set) => CONSUMABLES.some((slot) => !sameItem(set[slot], main.set[slot]));
    const second = tied.map((index) => different[index]).find(({ set }) => usesOtherDrinks(set));
    if (second) second.set = await settleTies(second);
    for (const point of second ? [main, second] : [main]) {
      startStep(null);
      point.set = await pickBest(point.set, otherRingEnchants(point.set), 4, { from: MIDDLE });
      if (twoWeapons)
        point.set = await pickBest(point.set, otherWeaponEnchants(point.set), 4, { from: MIDDLE });
    }
    const shownPoints = [main, ...(second && usesOtherDrinks(second.set) ? [second] : [])];
    /* Stop during this last part does not make the result worse: only the options are missing. */
    let optionsStopped = false;
    try {
      for (const [index, point] of shownPoints.entries()) {
        startPart('options', ...piece(0.88, 0.97, index, shownPoints.length), { about: nameOf(point) });
        await tryEveryOption(point);
        await chooseSecondItems(point);
      }
    } catch (error) {
      if (!(error instanceof Stopped)) throw error;
      optionsStopped = true;
      clearStop();
    }
    const isReallyOther = second && usesOtherDrinks(second.set);

    const agree = finished.filter((point) =>
      tied.some((index) => sameSet(different[index].startedAs, point.startedAs)),
    ).length;
    return {
      main,
      second: isReallyOther ? second : null,
      optionsStopped,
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
    /* the fewest different gems, because that is the easiest to buy */
    if (slot === GEMS) {
      const { different, n, stats } = describe(slot, item);
      return [different, stats, n].join('|');
    }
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

  /* ----- every option on the final set ----- */

  /* Sims every item in every slot on this set. Fills point.options: { slot: [{ item, gain, margin, isRough, also }] },
     best first. "also" is a second slot that has to change, to keep the 4-piece bonus. If something turns out
     to be better after all, the set gets it, and everything is simmed once more. */
  async function tryEveryOption(point) {
    for (let attempt = 0; attempt < 2; attempt++) {
      const { set } = point;
      startStep(null);
      const optionsFor = (slot) =>
        slot === RUNES ? statRunesFor(set) : [...candidates[slot], ...embellishedCandidates[slot]];
      const extras = hasWeaponEnchants ? [RUNES, WEAPON_ENCHANT] : [RUNES];
      const entries = [...GEAR_SLOTS, ...CONSUMABLES, ...extras].flatMap((slot) =>
        optionsFor(slot)
          .filter((item) => !sameItem(item, set[slot]))
          .map((item) => {
            const changed = wear(set, slot, item, point.ranking);
            const also = GEAR_SLOTS.find((other) => other !== slot && !sameItem(changed[other], set[other]));
            return { slot, item, set: changed, also };
          })
          .filter((entry) => isAllowed(entry.set)),
      );

      const simEntries = async (list, precision, span, isRough) => {
        progressSpan = span;
        slotOfSet = [list[0]?.slot, ...list.map(({ slot }) => slot)];
        const [now, ...results] = await simAll([set, ...list.map((entry) => entry.set)], precision);
        list.forEach((entry, index) => {
          entry.gain = results[index][0] - now[0];
          entry.margin = marginOf(results[index], now);
          entry.isRough = isRough;
        });
        return now[0];
      };
      const dps = await simEntries(entries, MIDDLE, [0, 0.35], true);
      const near = entries.filter(({ gain }) => gain > -NEAR * dps);
      await simEntries(near, PRECISE, [0.35, 0.65], false);

      point.options = {};
      for (const entry of entries) (point.options[entry.slot] ||= []).push(entry);
      for (const list of Object.values(point.options)) list.sort(highestFirst(({ gain }) => gain));

      const [best] = near.filter(({ gain, margin }) => gain > margin).sort(highestFirst(({ gain }) => gain));
      if (!best || attempt === 1) return;
      const [now, better] = await simAll([set, best.set], FINAL);
      if (better[0] - now[0] <= marginOf(better, now)) return;
      point.set = best.set;
      rememberBest(best.set, better[0]);
    }
  }

  /* The place where an item comes from, for "one from the raid and one from a dungeon". */
  const groupOf = (item) => (lootOf(item) ? groupOfSource[lootOf(item).source] : 'Raid');

  /* Items that tie with the worn one, in the order in which they may be shown next to it: first the ones from the
     other one of raid and dungeons, and then by preference(). Never by the measured DPS. */
  function tiedItems(point, slot) {
    const { set } = point;
    const other = OTHER_OF_PAIR[slot];
    const best = new Map(); /* for a crafted item, only its best stats */
    for (const entry of point.options[slot] || []) {
      const { item, gain, margin, isRough, also } = entry;
      const isWorn = [slot, other].some(
        (place) => place && idOf(set[place]) === idOf(item) && lootOf(set[place]) === lootOf(item),
      );
      if (isRough || also || isWorn || gain < -margin) continue;
      const loot = lootOf(item);
      if (!best.has(loot)) best.set(loot, entry);
    }
    const place = ({ item }) => {
      const group = groupOf(item);
      const isOtherKind = ['Raid', 'Dungeons'].includes(group) && group !== groupOf(set[slot]);
      return (isOtherKind ? '0' : '1') + preference(slot, item);
    };
    return [...best.values()].sort((a, b) => (place(a) < place(b) ? -1 : 1));
  }

  /* Picks at most one more item for each slot, so that every mix of the shown items is fine.
     Fills point.seconds: { slot: item }, and point.mixes: { count, worst, margin }. */
  async function chooseSecondItems(point) {
    startStep(null);
    const { set } = point;
    let chosen = []; /* { slot, item, gain } */
    const waiting = Object.fromEntries(
      GEAR_SLOTS.filter((slot) => !keptSlots.includes(slot)).map((slot) => [slot, tiedItems(point, slot)]),
    );
    /* the precise sims can still be lucky: two tries for each slot, with the best sims */
    for (const span of [
      [0.65, 0.75],
      [0.75, 0.8],
    ]) {
      const tries = [];
      for (const slot of Object.keys(waiting)) {
        if (chosen.some((entry) => entry.slot === slot)) continue;
        /* the same ring or trinket cannot be in both slots */
        const inOtherSlot = [...chosen, ...tries].filter((entry) => entry.slot === OTHER_OF_PAIR[slot]);
        const index = waiting[slot].findIndex(
          ({ item }) => !inOtherSlot.some((entry) => idOf(entry.item) === idOf(item)),
        );
        if (index >= 0) tries.push(...waiting[slot].splice(index, 1));
      }
      if (!tries.length) break;
      progressSpan = span;
      const [now, ...results] = await simAll([set, ...tries.map((entry) => entry.set)], FINAL);
      tries.forEach((entry, index) => {
        entry.gain = results[index][0] - now[0];
        entry.margin = marginOf(results[index], now);
      });
      chosen.push(...tries.filter(({ gain, margin }) => gain >= -margin));
    }
    chosen = chosen.sort(highestFirst(({ gain }) => gain)).slice(0, MAX_SECOND_ITEMS);

    const mixOf = (entries) => change(set, Object.fromEntries(entries.map(({ slot, item }) => [slot, item])));
    const allMixes = (entries) => upTo(entries.length + 1).flatMap((count) => combinations(entries, count));
    /* two pieces that are fine alone can break a rule together, such as two crafted pieces in tier slots */
    let forbidden;
    while ((forbidden = allMixes(chosen).find((entries) => !isAllowed(mixOf(entries))))) {
      const last = forbidden.at(-1);
      chosen = chosen.filter((entry) => entry !== last);
    }

    progressSpan = [0.8, 0.95];
    let mixes = allMixes(chosen).map((entries) => ({ entries }));
    const results = await simAll(
      mixes.map(({ entries }) => mixOf(entries)),
      PRECISE,
    );
    mixes.forEach((mix, index) => (mix.result = results[index]));
    const mean = (list) => sum(list.map(({ result }) => result[0])) / list.length;
    const lossOf = (entry) =>
      mean(mixes.filter(({ entries }) => !entries.includes(entry))) -
      mean(mixes.filter(({ entries }) => entries.includes(entry)));
    let worst = [0, 0];
    while (chosen.length) {
      /* the worst of many is partly bad luck, so the 3 worst ones are simmed again */
      const lowest = [...mixes]
        .filter(({ entries }) => entries.length)
        .sort((a, b) => a.result[0] - b.result[0]);
      progressSpan = [0.95, 1];
      const [now, ...again] = await simAll(
        [set, ...lowest.slice(0, 3).map(({ entries }) => mixOf(entries))],
        FINAL,
      );
      const [lowestAgain] = again.sort((a, b) => a[0] - b[0]);
      worst = [now[0] - lowestAgain[0], marginOf(now, lowestAgain)];
      if (worst[0] <= MIX_LIMIT * now[0]) break;
      const [costly] = [...chosen].sort(highestFirst(lossOf));
      chosen = chosen.filter((entry) => entry !== costly);
      mixes = mixes.filter(({ entries }) => !entries.includes(costly));
      worst = [0, 0];
    }
    point.seconds = Object.fromEntries(chosen.map(({ slot, item }) => [slot, item]));
    point.mixes = { count: 2 ** chosen.length, worst: Math.max(0, worst[0]), margin: worst[1] };
  }

  /* what Raidbots can read */
  const pasteText = (set) =>
    [
      ...profileLines.filter((line) => line && !/^(#|actions)/.test(line)),
      ...Object.values(simcLines(set)).filter((line) => line !== 'off_hand=empty'),
    ].join('\n');

  /* ----- small tasks for the results page ----- */

  /* Makes a set again from the short names of its items, see keyFor(). */
  function setFromKeys(keys) {
    const find = (slot, list) => {
      const item = list.find((other) => keyFor(slot, other) === keys[slot]);
      if (!item) throw new Error('This item is not in the loot list any more. Please run a new search.');
      return item;
    };
    const set = {};
    for (const slot of GEAR_SLOTS)
      set[slot] = find(slot, [...candidates[slot], ...embellishedCandidates[slot], ...itemsNotTicked(slot)]);
    for (const slot of [...CONSUMABLES, RUNES]) set[slot] = find(slot, candidates[slot]);
    if (hasWeaponEnchants) {
      const pairs = onePerList([spec.weapon_enchants, spec.weapon_enchants]);
      set[WEAPON_ENCHANT] = find(
        WEAPON_ENCHANT,
        pairs.map(([main, off]) => weaponEnchantItem(main, off)),
      );
    }
    const [diamond, ...gems] = String(keys[GEMS]).split('/');
    const enchantIds = String(keys[RING_ENCHANTS]).split('/');
    const areKnown =
      DIAMONDS.includes(diamond) &&
      gems.length === GEM_COUNT &&
      gems.every((gem) => ALL_GEMS.includes(gem)) &&
      enchantIds.length === 2 &&
      enchantIds.every((enchant) => season.ring_enchants.includes(enchant));
    if (!areKnown) throw new Error('The gems or enchants are not known. Please run a new search.');
    set[GEMS] = gemsItem(diamond, gems);
    set[RING_ENCHANTS] = ringEnchantsItem(...enchantIds);
    if (!isAllowed(set)) throw new Error('This set breaks the rules of the game.');
    return set;
  }

  /* The gems, flask, potion, stat rune and weapon enchant were chosen for the best set. Another set can need others,
     and the wrong gems can cost thousands of DPS. So they are chosen again, until nothing changes. */
  async function tuneExtras(set) {
    let current = set;
    const point = { ranking: {} };
    for (const [from, middle, to] of [
      [0, 0.17, 0.4],
      [0.4, 0.52, 0.68],
      [0.68, 0.76, 0.86],
    ]) {
      const before = current;
      startPart('tune', from, middle);
      startStep(null);
      const options = [
        ...onePerList([candidates.flask, candidates.potion]).map(([flask, potion]) => ({ flask, potion })),
        ...onePerList([candidates.flask, statRunesFor(current)]).map(([flask, runes]) => ({ flask, runes })),
        ...onePerList([candidates.flask, weaponEnchants]).map(([flask, enchant]) => ({
          flask,
          [WEAPON_ENCHANT]: enchant,
        })),
      ];
      current = await pickBest(
        current,
        options.map((changed) => change(current, changed)),
        6,
        { from: MIDDLE },
      );
      startPart('tune', middle, to);
      current = await tryGems(current, point);
      if (sameSet(current, before)) break;
    }
    return current;
  }

  /* task: { type: 'text', mine }      only gives the text for Raidbots
           { type: 'mine', mine, best }   sims a set with the best gems, flask, potion and rune for it
           { type: 'compare', gear, best } sims gear that the visitor pasted, exactly as it is
           { type: 'versus', sets }       sims the best sets of several runs against each other
     "mine" and "best" are short names (see keyFor), "gear" comes from readGearText(). */
  async function runTask() {
    if (task.type === 'text') return { paste: pasteText(setFromKeys(task.mine)) };
    if (task.type === 'versus') {
      const sets = task.sets.map(setFromKeys);
      startPart('versus', 0, 1);
      startStep(null);
      return { results: (await simAll(sets, VERSUS)).map(([dps, err]) => ({ dps, err })) };
    }
    const bestSet = setFromKeys(task.best);
    let mine;
    if (task.type === 'mine') mine = await tuneExtras(setFromKeys(task.mine));
    else {
      mine = { ...bestSet };
      for (const slot of GEAR_SLOTS)
        mine[slot] = task.gear[slot] ? { name: slot, options: task.gear[slot], asItIs: true } : NOTHING;
    }
    startPart('final', task.type === 'mine' ? 0.86 : 0, 1);
    startStep(null);
    progressSpan = [0, 1];
    const [ofBest, ofMine] = await simAll([bestSet, mine], FINAL);
    return {
      dps: ofMine[0],
      err: ofMine[1],
      bestDps: ofBest[0],
      tie: Math.abs(ofBest[0] - ofMine[0]) <= marginOf(ofBest, ofMine),
      ...(task.type === 'mine' && { gear: describeSet(mine), paste: pasteText(mine) }),
    };
  }

  /* ----- run it ----- */

  baseline = plainSet();
  best.set = baseline;
  if (task) return runTask();
  if (!isAllowed(baseline)) throw new Error('The baseline gear breaks the rules.');
  let finalSet;
  let main = null; /* the starting points that ended on the best set, and on a set that ties with it */
  let second = null;
  let starts = null;
  let optionsStopped = false;
  let stoppedEarly = false;
  say({ type: 'begin', gear: describeSet(baseline) });
  try {
    const [[dps]] = await simAll([baseline], PRECISE);
    say({ type: 'baseline', baselineDps: dps, dps, gear: describeSet(baseline) });
    ({ main, second, starts, optionsStopped } = await search(baseline));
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
        for (const slots of [point.closeOnes, point.checkedSet, point.options, point.seconds])
          if (slots) [slots[a], slots[b]] = [slots[b], slots[a]];
      }
    }
    return ordered;
  }
  finalSet = inBaselineOrder(finalSet, main);
  const secondSet = second && inBaselineOrder(second.set, second);

  progressSpan = [0, 1];
  slotOfSet = null;
  say({ type: 'final-check' });
  const simcSet = stoppedEarly ? null : readySimcSet();
  const [[baselineDps], final, ...more] = await simAll(
    [baseline, finalSet, ...(secondSet ? [secondSet] : []), ...(simcSet ? [simcSet] : [])],
    stoppedEarly ? PRECISE : FINAL,
  );
  const [finalDps, finalError] = final;
  const secondResult = secondSet ? more[0] : null;
  if (simcSet) {
    const ofSimc = more.at(-1);
    if (ofSimc[0] - finalDps > marginOf(ofSimc, final))
      warnings.add(
        `CHECK THE SEARCH: SimC's own set does ${Math.round(ofSimc[0] - finalDps)} DPS more than this one, so the search missed something.`,
      );
  }

  /* Every other option for each slot, best first. Of a crafted item only its best stats are listed. When the
     search was stopped before every option was simmed, there are only the ones from the double-check. */
  function rivalsOf(set, point) {
    const rivals = {};
    for (const slot of SLOTS) {
      const fromCheck = (point?.closeOnes?.[slot] || []).map(([gain, item, margin]) => ({
        gain,
        item,
        margin,
      }));
      const list = point?.options?.[slot] || fromCheck;
      const nameOf = ({ n, stats }) => (slot === GEMS ? n + stats : n);
      const seen = new Set();
      rivals[slot] = [];
      for (const { gain, item, margin, isRough, also, set: changed } of [...list].sort(
        highestFirst((entry) => entry.gain),
      )) {
        const words = describe(slot, item, slot === GEMS ? set : undefined);
        if (seen.has(nameOf(words)) || sameItem(item, set[slot])) continue;
        seen.add(nameOf(words));
        const withSet = (other) => describe(other, changed[other]).n; /* the weapon that it was simmed with */
        rivals[slot].push({
          ...words,
          k: keyFor(slot, item),
          d: Math.round(gain),
          close: !isRough && gain >= -margin,
          ...(isRough && { rough: 1 }),
          ...(also && { also }),
          ...(also === 'off_hand' || also === 'main_hand' ? { with: withSet(also) } : {}),
        });
      }
    }
    return rivals;
  }
  /* the second item of each slot, and how much the worst mix of all shown items costs */
  function optionsOf(point) {
    if (!point?.mixes) return {};
    const { count, worst, margin } = point.mixes;
    const seconds = Object.entries(point.seconds).filter(([, item]) => item);
    return {
      seconds: Object.fromEntries(
        seconds.map(([slot, item]) => [slot, { ...describe(slot, item), k: keyFor(slot, item) }]),
      ),
      mixes: { count, worst: Math.round(worst), tie: worst <= margin },
    };
  }
  const noise = (PRECISE / 100) * finalDps * Math.SQRT2;
  const keptIn = (set) => keptSlots.filter((slot) => sameItem(set[slot], baseline[slot]));

  function tierCounts(set) {
    const pieces = TIER_SLOTS.filter((slot) => isTier(slot, set[slot]));
    const drops = pieces.filter((slot) => !lootOf(set[slot])).length;
    return { drops, catalyze: pieces.length - drops };
  }
  /* visitors have results in this form saved in their browser: add to it, but do not rename anything */
  return {
    format: 1,
    season: season.season,
    simc: simcVersion,
    spec: spec.id,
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
    plain: 1 /* the baseline is our own plain set. Before version 0.11 it was SimC's set. */,
    sims: setsSimmed,
    minutes: Math.round(clock() / 6) / 10,
    early: stoppedEarly,
    noise,
    gear: describeSet(finalSet),
    baseline: describeSet(baseline),
    alts: rivalsOf(finalSet, main),
    ...optionsOf(main),
    ...(optionsStopped && { optionsStopped: 1 }),
    rough: (MIDDLE / 100) * finalDps * Math.SQRT2,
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
        ...optionsOf(second),
        kept: keptIn(secondSet),
        tier: tierCounts(secondSet),
        paste: pasteText(secondSet),
      },
    }),
  };
}

/* lets the automatic tests use this file outside a browser */
if (typeof module !== 'undefined') module.exports = { findBest, racesOf, seasonFor, slotsOf, Stopped };
