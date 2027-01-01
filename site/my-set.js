/* What a visitor may change in "Good enough", and what that costs. Items are in the short form that the results have,
   see describe() in search.js: "cat" and "tok" mark tier pieces, "emb" has the embellishments. */

const MY_TIER_SLOTS = ['head', 'shoulders', 'chest', 'hands', 'legs'];
const MY_PAIRS = { finger1: 'finger2', finger2: 'finger1', trinket1: 'trinket2', trinket2: 'trinket1' };
const MAX_EMBELLISHED = 2;

const isTierPiece = (item) => Boolean(item.cat || item.tok);
const countEmbellishments = (item) => (item.emb ? item.emb.split(', ').length : 0);

/* Why this item cannot be worn in this slot together with the rest of "gear". Gives '' when it can. */
function whyNotWear(gear, slot, item) {
  if (MY_TIER_SLOTS.includes(slot) && !isTierPiece(item))
    if (MY_TIER_SLOTS.some((other) => other !== slot && !isTierPiece(gear[other])))
      return 'This would break your 4-piece bonus: another tier slot already has no tier piece.';
  const other = MY_PAIRS[slot];
  if (other && gear[other].id === item.id) return 'You already wear this one in the other slot.';
  /* "two" is a two-handed weapon, and "none" is an empty off hand. Only for a tank that can choose. */
  const main = slot === 'main_hand' ? item : gear.main_hand;
  const off = slot === 'off_hand' ? item : gear.off_hand;
  if (off && Boolean(main.two) !== Boolean(off.none))
    return 'This needs another weapon in the other hand too. "True BiS" shows what that costs.';
  const embellished = Object.entries(gear)
    .filter(([place]) => place !== slot)
    .reduce((total, [, worn]) => total + countEmbellishments(worn), countEmbellishments(item));
  if (embellished > MAX_EMBELLISHED) return 'You can only wear 2 embellished items.';
  return '';
}

/* What all swaps cost together, if every one costs as much as it does alone. A tie counts as nothing. */
const estimatedLoss = (picks) =>
  Object.values(picks).reduce((total, { d, close }) => total + (close ? 0 : Math.max(0, -d)), 0);

/* lets the automatic tests use this file outside a browser */
if (typeof module !== 'undefined') module.exports = { whyNotWear, estimatedLoss };
