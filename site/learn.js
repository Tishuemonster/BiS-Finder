/* Learns from the sims of a search, and proposes whole sets that are worth a sim.

   Why: the best set often sits right at an edge. Potion of Recklessness, for example, raises the highest stat, and a
   set for which that suddenly is another stat loses 2%. To get closer to such an edge two pieces have to change
   together. One of them alone looks terrible, so a search that changes one thing at a time never finds the pair.

   How: every sim says how much DPS one set does. From thousands of them this file works out what each stat, item,
   flask and so on adds, and for every potion what it costs when another stat is the highest. Then it looks for sets
   that should be better. These are only guesses. SimC decides, and no guessed number is ever shown to the visitor.

   A set is described by:
     ratings  [Crit, Haste, Mastery, Versatility]
     effects  names of everything else it has, for example "trinket:270173" or "potion:liquid_luster_2" */

/* Stats are worth a little less the more there is of them. Only the shape of this curve matters, so one number, about
   the rating for 100%, is good enough for all four stats. */
const RATING_FOR_ALL = 4700;
const worthOf = (rating) => Math.log(1 + Math.max(0, rating) / RATING_FOR_ALL);

/* How far from zero an effect usually is, in DPS. An effect that was simmed rarely is pulled towards zero, so that a
   few lucky sims do not make it look great. */
const STRONG_EFFECTS = /^(trinket|main_hand|off_hand|neck|embellishment|potion|rune|weapon_enchant|highest):/;
const usualSize = (effect) => (STRONG_EFFECTS.test(effect) ? 1500 : 400);
const ANY_SIZE = 400000; /* for the stats themselves, which are simmed all the time */

/* Items also influence each other in ways that this simple sum does not know. In DPS. */
const NOT_KNOWN = 250;
/* A set far behind the best one says less about the sets we look for. */
const LESS_FOR_BAD_SETS = 0.12;

/* Every changed piece makes a guess less sure. In DPS. */
const COST_OF_A_CHANGE = 100;
/* Sets that are this much behind the best guess are not proposed. In DPS. */
const WORTH_A_SIM = 400;
/* so many of the best swaps of one slot are also tried in pairs */
const PAIR_WITH = 10;
const PAIR_GEMS_WITH = 40;
const MAX_STEPS = 25;

/* On a tie SimC takes Haste before Crit. The other ties are rare, and not checked. */
function highestStat([crit, haste, mastery, versatility]) {
  const highest = Math.max(crit, haste, mastery, versatility);
  if (haste === highest) return 'haste';
  if (crit === highest) return 'crit';
  return mastery === highest ? 'mastery' : 'versatility';
}

/* Solves "matrix x = vector". Only the lower half of the matrix is used. It is symmetric, and both are overwritten. */
function solve(matrix, vector) {
  const size = vector.length;
  for (let row = 0; row < size; row++)
    for (let column = 0; column <= row; column++) {
      let value = matrix[row][column];
      for (let k = 0; k < column; k++) value -= matrix[row][k] * matrix[column][k];
      matrix[row][column] = row === column ? Math.sqrt(value) : value / matrix[column][column];
    }
  for (let row = 0; row < size; row++) {
    for (let k = 0; k < row; k++) vector[row] -= matrix[row][k] * vector[k];
    vector[row] /= matrix[row][row];
  }
  for (let row = size - 1; row >= 0; row--) {
    for (let k = row + 1; k < size; k++) vector[row] -= matrix[k][row] * vector[k];
    vector[row] /= matrix[row][row];
  }
  return vector;
}

/* "describe" gives { ratings, effects } for a set, or null when something about it is not known. */
function makeLearner(describe) {
  const sims = [];
  let worth = null; /* what the last learn() found: { start, stats, effects } */

  function remember(set, dps, error) {
    sims.push({ set, dps, error });
  }

  /* Finds the numbers that fit all sims best (a "ridge regression"). */
  function learn() {
    const best = Math.max(...sims.map(({ dps }) => dps));
    const STATS = 5; /* the first columns: the starting value and the four stats */
    const columnOf = new Map();
    const rows = [];
    for (const { set, dps, error } of sims) {
      const about = describe(set);
      if (!about) continue;
      const effects = about.effects.map((effect) => {
        if (!columnOf.has(effect)) columnOf.set(effect, STATS + columnOf.size);
        return columnOf.get(effect);
      });
      /* error is a 95% margin, so divided by 1.96 it is the usual standard error */
      const spread = Math.hypot(error / 1.96, NOT_KNOWN, LESS_FOR_BAD_SETS * (best - dps));
      rows.push({
        columns: [0, 1, 2, 3, 4, ...effects],
        values: [1, ...about.ratings.map(worthOf), ...effects.map(() => 1)],
        /* effects are percentages, so they add up in logarithms. Times "best" makes it DPS again. */
        gain: Math.log(dps / best) * best,
        weight: 1 / spread ** 2,
      });
    }

    const size = STATS + columnOf.size;
    const sizes = [...Array(STATS).fill(ANY_SIZE), ...[...columnOf.keys()].map(usualSize)];
    const matrix = sizes.map((usual, index) => {
      const row = new Float64Array(index + 1);
      row[index] = 1 / usual ** 2;
      return row;
    });
    const vector = new Float64Array(size);
    for (const { columns, values, gain, weight } of rows)
      for (let i = 0; i < columns.length; i++) {
        vector[columns[i]] += weight * values[i] * gain;
        for (let j = 0; j < columns.length; j++)
          if (columns[j] <= columns[i]) matrix[columns[i]][columns[j]] += weight * values[i] * values[j];
      }
    solve(matrix, vector);
    worth = {
      start: vector[0],
      stats: [...vector.slice(1, STATS)],
      effects: new Map([...columnOf].map(([effect, column]) => [effect, vector[column]])),
    };
  }

  /* Only good for comparing sets with each other. Nothing is known about an effect that was never simmed. */
  function guess(set) {
    const { ratings, effects } = describe(set);
    let total = worth.start;
    for (let i = 0; i < ratings.length; i++) total += worth.stats[i] * worthOf(ratings[i]);
    for (const effect of effects) total += worth.effects.get(effect) || 0;
    return total;
  }

  return { remember, learn, guess };
}

/* The sets near "start" that should be the best, best first. It walks from set to set: the best single swap as long
   as one helps, then the best pair of swaps.
     choices    { slot: [every item for it] }
     isAllowed  does this set follow the rules of the game?
     nameOf     a text that is the same for two sets that are really the same */
function proposeSets(learner, start, { choices, isAllowed, nameOf, count }) {
  const slots = Object.keys(choices);
  const guess = (set) =>
    learner.guess(set) - COST_OF_A_CHANGE * slots.filter((slot) => set[slot] !== start[slot]).length;
  const seen = new Map();
  let current = start;
  let value = guess(start);

  for (let step = 0; step < MAX_STEPS; step++) {
    let next = null;
    let nextValue = value + 1;
    const look = (set, itsValue) => {
      seen.set(set, itsValue);
      if (itsValue <= nextValue) return;
      next = set;
      nextValue = itsValue;
    };

    const swaps = [];
    for (const slot of slots) {
      const ofSlot = [];
      for (const item of choices[slot]) {
        if (item === current[slot]) continue;
        const set = { ...current, [slot]: item };
        const itsValue = guess(set);
        ofSlot.push({ slot, item, value: itsValue });
        if (itsValue > value - WORTH_A_SIM && isAllowed(set)) look(set, itsValue);
      }
      /* a swap that is not allowed alone can be allowed together with another one */
      ofSlot.sort((a, b) => b.value - a.value);
      swaps.push(...ofSlot.slice(0, slot === 'gems' ? PAIR_GEMS_WITH : PAIR_WITH));
    }

    if (!next)
      for (let i = 0; i < swaps.length; i++)
        for (let j = i + 1; j < swaps.length; j++) {
          if (swaps[i].slot === swaps[j].slot) continue;
          const set = { ...current, [swaps[i].slot]: swaps[i].item, [swaps[j].slot]: swaps[j].item };
          const itsValue = guess(set);
          if (itsValue > value - WORTH_A_SIM && isAllowed(set)) look(set, itsValue);
        }
    if (!next) break;
    current = next;
    value = nextValue;
  }

  const proposed = new Map();
  for (const [set] of [...seen].sort(([, a], [, b]) => b - a)) {
    const name = nameOf(set);
    if (!proposed.has(name)) proposed.set(name, set);
    if (proposed.size === count) break;
  }
  return [...proposed.values()];
}

/* lets the automatic tests use this file outside a browser */
if (typeof module !== 'undefined') module.exports = { makeLearner, proposeSets, highestStat };
