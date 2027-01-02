/* A stand-in for SimC. It reads the same input and answers in a split second with made-up DPS.
   The same item always gives the same DPS, so a search with the same settings always ends the same way.
   It also checks every gear set it is given against the rules of the game. */
const crypto = require('node:crypto');

const GEAR_LINE =
  /^(?:profileset\."(\w+)"\+=)?(head|neck|shoulders|back|chest|wrists|hands|waist|legs|feet|finger1|finger2|trinket1|trinket2|main_hand|off_hand|flask|potion|omnium_talents)=(.*)$/;
const ENCHANTED = ['head', 'shoulders', 'chest', 'legs', 'feet', 'finger1', 'finger2', 'main_hand'];

const hash = (text) => crypto.createHash('sha256').update(text).digest('hex');
const withoutNumber = (slot) => slot.replace(/[12]$/, '');

function readItem(value) {
  const options = value.split(',').slice(1);
  return Object.fromEntries(
    options.map((option) => [option.slice(0, option.indexOf('=')), option.slice(option.indexOf('=') + 1)]),
  );
}

/* Splits the input into the first gear set and the others. The others only list what differs. */
function readSets(input) {
  const reference = {};
  const others = new Map();
  for (const line of input.split('\n')) {
    const match = GEAR_LINE.exec(line);
    if (!match) continue;
    const [, name, slot, value] = match;
    if (!name) reference[slot] = value;
    else others.set(name, { ...others.get(name), [slot]: value });
  }
  return { reference, others: [...others].map(([name, changes]) => [name, { ...reference, ...changes }]) };
}

function madeUpDps(set) {
  let dps = 120000;
  for (const [slot, value] of Object.entries(set)) {
    const parts = value.includes('=') ? value.split(',').sort().join() : value;
    dps += (parseInt(hash(withoutNumber(slot) + parts).slice(0, 4), 16) / 65535) * 900;
  }
  return dps;
}

function brokenRules(set, season) {
  const problems = [];
  const items = new Map();
  for (const item of season.items) items.set(String(item.id), item);
  for (const item of season.crafted) items.set(String(item.id), { ...item, source: 'Crafted' });
  let withoutTier = 0;
  let embellished = 0;
  const choosesWeapons = String(season.spec?.weapons) === 'two_hand,one_hand,one_hand';
  const nothing = set.off_hand === 'empty';
  const twoWeapons = (String(season.spec?.weapons) === 'one_hand,one_hand' || choosesWeapons) && !nothing;
  const enchanted = twoWeapons ? [...ENCHANTED, 'off_hand'] : ENCHANTED;
  const embellishments = Object.values(season.embellishments).map(String);

  for (const [slot, value] of Object.entries(set)) {
    if (slot === 'flask' || slot === 'potion' || (slot === 'off_hand' && nothing)) continue;
    if (slot === 'omnium_talents') {
      const runes = value.split('/');
      if (runes.length !== season.omnium_runes.count) problems.push('not a full folio of runes');
      for (const [choice, options] of Object.entries(season.omnium_runes.choices))
        if (runes.filter((rune) => rune in options).length !== 1) problems.push(`not one ${choice} rune`);
      continue;
    }
    const options = readItem(value);
    const codes = (options.bonus_id || '').split('/');
    const item = items.get(options.redirected_base_stats ?? options.id);
    if (season.tier[slot] && options.id !== String(season.tier[slot])) withoutTier++;
    if (embellishments.some((code) => codes.includes(code)) || item?.embellished) embellished++;

    const addSocketCode = season.add_socket[withoutNumber(slot)];
    const gems = options.gem_id ? options.gem_id.split('/').length : 0;
    const builtIn = item?.built_in_sockets ?? 0;
    const craftedSocket = item?.source === 'Crafted' && builtIn > 0;
    const expected = !addSocketCode ? 0 : craftedSocket ? builtIn : builtIn + 1;
    for (const gem of (options.gem_id || '').split('/').filter(Boolean)) {
      const isDiamond = season.gems.diamonds.includes(gem);
      if (isDiamond !== (slot === 'head')) problems.push(`${slot}: wrong place for gem ${gem}`);
      if (!isDiamond && !Object.values(season.gems.colors).flat().includes(gem))
        problems.push(`${slot}: unknown gem ${gem}`);
    }
    if (gems !== expected) problems.push(`${slot}: ${gems} gems instead of ${expected}`);
    if (addSocketCode && codes.includes(String(addSocketCode)) === craftedSocket)
      problems.push(`${slot}: wrong socket code`);
    if (enchanted.includes(slot) && !options.enchant_id && !options.enchant)
      problems.push(`${slot}: no enchant`);
  }
  if (withoutTier > 1) problems.push('the 4-piece bonus is broken');
  if (embellished > 2) problems.push('more than 2 embellishments');
  /* only for season data of one spec: the right kind of weapon in every hand */
  const kindOf = (value) => value && items.get(readItem(value).id)?.type;
  const kinds = [set.main_hand, !nothing && set.off_hand].filter(Boolean).map(kindOf);
  const setups = choosesWeapons ? ['two_hand', 'one_hand,one_hand'] : [String(season.spec?.weapons)];
  if (season.spec && !setups.includes(String(kinds))) problems.push(`wrong weapons: ${kinds}`);
  if (items.get(readItem(set.off_hand || '').id)?.hand === 'main') problems.push('not an off hand weapon');
  for (const [a, b] of [
    ['finger1', 'finger2'],
    ['trinket1', 'trinket2'],
  ])
    if (readItem(set[a]).id === readItem(set[b]).id) problems.push(`${a} and ${b} are the same item`);
  return problems;
}

/* Makes a "sim" for findBest. Everything it was asked is kept in "inputs", every broken rule in "problems". */
function standIn(season) {
  const inputs = [];
  const problems = new Set();
  const used = [];
  const sim = async (input, count, onProgress) => {
    inputs.push(input);
    const { reference, others } = readSets(input);
    for (const [, set] of [['reference', reference], ...others]) {
      used.push(set);
      for (const problem of brokenRules(set, season)) problems.add(problem);
    }
    onProgress(count);
    return {
      log: [],
      json: {
        version: 'stand-in',
        git_revision: 'none',
        sim: {
          players: [{ collected_data: { dps: { mean: madeUpDps(reference), mean_std_dev: 2 } } }],
          profilesets: {
            results: others.map(([name, set]) => ({ name, mean: madeUpDps(set), mean_error: 5 })),
          },
        },
      },
    };
  };
  return { sim, inputs, problems, used };
}

module.exports = { standIn, hash, readItem, readSets, madeUpDps };
