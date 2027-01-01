/* Reads the text that the in-game SimC addon gives (the command is /simc). Only the worn gear is used. Name, realm,
   bags and every other line are left out, because SimC would run whatever stands in them. */

const GEAR_TEXT_SLOTS = [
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
/* other names that SimC accepts for the same slot */
const GEAR_TEXT_NAMES = { shoulder: 'shoulders', wrist: 'wrists' };
/* the parts of an item that SimC needs. Their values are only numbers. */
const GEAR_TEXT_OPTIONS = [
  'id',
  'ilevel',
  'bonus_id',
  'gem_id',
  'gem_bonus_id',
  'enchant_id',
  'crafted_stats',
  'crafting_quality',
  'redirected_base_stats',
  'drop_level',
  'context',
];
const GEAR_TEXT_CLASSES =
  'deathknight demonhunter druid evoker hunter mage monk paladin priest rogue shaman warlock warrior'.split(
    ' ',
  );
const MAX_GEAR_TEXT = 200000;

/* "slots" are the gear slots that the spec uses, and "specName" is SimC's name for it, such as "protection".
   "canBeEmpty" are the slots without which a set is complete too: the off hand, next to a two-handed weapon.
   Gives { gear: { head: { id: '1', ... }, ... } }, or { error } with the reason in plain words. */
function readGearText(text, { className, specName, slots, canBeEmpty = [] }) {
  if (!text.trim()) return { error: 'Paste the text from the SimC addon' };
  if (text.length > MAX_GEAR_TEXT) return { error: 'This text is too long' };
  const gear = {};
  for (const line of text.split(/\r?\n/)) {
    const match = /^\s*([a-z0-9_]+)\s*=(.*)$/.exec(line);
    if (!match) continue; /* also the items in the bags: those lines start with # */
    const [, word, value] = match;
    if (GEAR_TEXT_CLASSES.includes(word) && word !== className)
      return { error: 'This is the gear of another class' };
    if (word === 'spec' && value.trim() !== specName)
      return { error: 'This is the gear of another spec. Switch to this spec in the game and copy it again' };
    const slot = GEAR_TEXT_NAMES[word] || word;
    if (!GEAR_TEXT_SLOTS.includes(slot) || !slots.includes(slot)) continue;
    const options = {};
    for (const part of value.split(',').slice(1)) {
      const option = /^\s*([a-z_]+)=([0-9/:]+)\s*$/.exec(part);
      if (option && GEAR_TEXT_OPTIONS.includes(option[1])) options[option[1]] = option[2];
    }
    if (options.id) gear[slot] = options;
  }
  if (!Object.keys(gear).length)
    return { error: 'There is no gear in this text. Copy everything that /simc shows in the game' };
  const missing = slots.filter((slot) => !gear[slot] && !canBeEmpty.includes(slot));
  if (missing.length) return { error: 'Some slots are missing: ' + missing.join(', ') };
  return { gear };
}

/* lets the automatic tests use this file outside a browser */
if (typeof module !== 'undefined') module.exports = { readGearText };
