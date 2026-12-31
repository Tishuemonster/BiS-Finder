/* The searches that are compared with a recording (see record.js). They use the frozen copies in "fixtures",
   so a new season does not change them. */
const fs = require('node:fs');
const path = require('node:path');
const { findBest, seasonFor } = require('../site/search.js');
const { standIn, hash } = require('./stand-in.js');

const FIXTURES = path.join(__dirname, 'fixtures');
const season = seasonFor(JSON.parse(fs.readFileSync(path.join(FIXTURES, 'season.json'), 'utf8')), 'blood');
const allSources = [...new Set([...season.items.map((item) => item.source), 'Crafted'])];
const allExcept = (...keep) => allSources.filter((source) => !keep.includes(source));

const SEARCHES = {
  "San'layn, quick": {
    build: 'sanlayn',
    race: 'mechagnome',
    prec: 'quick',
    off: ['Delves'],
    targets: 1,
    length: 300,
  },
  'Deathbringer, quick, 3 enemies': {
    build: 'deathbringer',
    race: 'troll',
    prec: 'quick',
    off: ['Delves'],
    targets: 3,
    length: 420,
  },
  "San'layn, full, every source": {
    build: 'sanlayn',
    race: 'mechagnome',
    prec: 'full',
    off: [],
    targets: 1,
    length: 300,
  },
  'dungeons only': {
    build: 'sanlayn',
    race: 'mechagnome',
    prec: 'quick',
    off: ['Delves', 'Crafted', 'The Venomous Abyss'],
    targets: 1,
    length: 300,
  },
  'one dungeon': {
    build: 'deathbringer',
    race: 'troll',
    prec: 'quick',
    off: allExcept('Ruby Life Pools'),
    targets: 1,
    length: 300,
  },
};

async function runSearch(settings) {
  const { sim, inputs, problems, used } = standIn(season);
  const profile = fs.readFileSync(path.join(FIXTURES, season.profiles[settings.build]), 'utf8');
  const result = await findBest({ season, profile, settings, sim, say: () => {} });
  return { result, problems, used, batches: inputs.length, inputs: hash(inputs.join('\n')) };
}

module.exports = { SEARCHES, runSearch, season };
