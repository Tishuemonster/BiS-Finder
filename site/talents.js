/* Reads a talent string, such as the one the game gives with "Share" or that Wowhead and Raidbots show.
   It only finds out whether the string is complete, for which spec it is, and which hero tree it uses.
   SimC checks the talents themselves.

   The string is a row of bits, 6 in each character:
     8 bits version, 16 bits spec, 128 bits to recognize the talent tree (often empty), and then for every
     talent: chosen? and if so: paid for? and if so: not all points? (6 bits: how many), a choice? (2 bits: which) */

const TALENT_CHARACTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const MAX_TALENT_LENGTH = 300;
const isTalentText = (text) => typeof text === 'string' && /^[A-Za-z0-9+/]{30,300}$/.test(text);

/* Gives { talents, build }, or { error } with the reason in plain words. */
function readTalents(pasted, { spec_id, count, hero_tree_position, hero_trees }) {
  const talents = pasted
    .trim()
    .replace(/^talents=/, '')
    .replace(/^"|"$/g, '');
  if (!talents) return { error: 'Paste your talent string' };
  if (talents.length > MAX_TALENT_LENGTH || !isTalentText(talents))
    return { error: 'This is not a talent string. Copy only the string itself' };

  const bitCount = talents.length * 6;
  let position = 0;
  const readNumber = (bits) => {
    let number = 0;
    for (let bit = 0; bit < bits; bit++, position++) {
      if (position >= bitCount) continue; /* missing bits count as 0, checked at the end */
      const character = TALENT_CHARACTERS.indexOf(talents[Math.floor(position / 6)]);
      number += ((character >> (position % 6)) & 1) * 2 ** bit;
    }
    return number;
  };

  const version = readNumber(8);
  const spec = readNumber(16);
  readNumber(128);
  if (version !== 2) return { error: 'This is not a talent string that SimC can read' };
  if (spec !== spec_id) return { error: 'These talents are for another spec. Only Blood works for now' };

  let build = null;
  for (let index = 0; index < count; index++) {
    const isChosen = readNumber(1);
    if (!isChosen) continue;
    const isPaidFor = readNumber(1);
    if (!isPaidFor) continue;
    if (readNumber(1)) readNumber(6);
    const choice = readNumber(1) ? readNumber(2) : 0;
    if (index === hero_tree_position) build = hero_trees[choice];
  }
  /* A string from another patch, or one with a piece missing, ends in the wrong place. */
  const left = bitCount - position;
  if (left < 0) return { error: 'This talent string is not complete. Copy it again' };
  if (left >= 6) return { error: 'This talent string is from another patch, or has too much text' };
  if (!build) return { error: 'These talents have no hero tree. Finish them in the game first' };
  return { talents, build };
}

/* lets the automatic tests use this file outside a browser */
if (typeof module !== 'undefined') module.exports = { readTalents };
