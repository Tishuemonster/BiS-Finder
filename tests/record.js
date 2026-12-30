/* Records what the search does now, so the tests notice every later change.
   Run "npm run record" only after changing the search ON PURPOSE, and check the differences before uploading. */
const fs = require('node:fs');
const path = require('node:path');
const { SEARCHES, runSearch } = require('./searches.js');

(async () => {
  const recording = {};
  for (const [name, settings] of Object.entries(SEARCHES)) {
    const { result, batches, inputs } = await runSearch(settings);
    recording[name] = { batches, inputs, result };
    console.log(`${name}: ${batches} batches, ${result.sims} sets`);
  }
  fs.writeFileSync(path.join(__dirname, 'recording.json'), JSON.stringify(recording, null, 1) + '\n');
})();
