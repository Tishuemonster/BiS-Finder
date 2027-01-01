/* Runs one batch of sims with SimC. Ending this worker ends SimC. After a finished batch it ends itself.
   engine.js puts SimC's own code (simc.js) in front of this file, so nothing is loaded from the website
   during a search. */

const MAX_LOG_LINES = 400;
const MAX_LINE_LENGTH = 4000;
const LINE_BREAKS = [10, 13];
const OPENING_BRACKET = 91;

/* SimC reports one letter at a time, and redraws its progress on a single line: "... 12/128 [====>".
   Returns a function that takes the letters, and the list of all other lines. */
function readOutput(onProgress) {
  const log = [];
  let line = '';
  let lastDone = 0;
  const isProgressBar = (text) => / \d+\/\d+ \[/.test(text);

  const onLetter = (code) => {
    if (code === null) return;
    if (LINE_BREAKS.includes(code)) {
      if (line.trim() && !isProgressBar(line)) log.push(line);
      /* keep the start and the end, the middle is the least useful */
      if (log.length > MAX_LOG_LINES) log.splice(100, 100);
      line = '';
      return;
    }
    line += String.fromCharCode(code & 255);
    if (code === OPENING_BRACKET) {
      const progress = / (\d+)\/(\d+) \[$/.exec(line);
      if (progress && Number(progress[1]) !== lastDone) {
        lastDone = Number(progress[1]);
        onProgress(lastDone);
      }
    }
    if (line.length > MAX_LINE_LENGTH) line = line.slice(-MAX_LINE_LENGTH / 2);
  };
  return { onLetter, log };
}

/* SimC ends with an exit code. The browser version reports that as an error, which is normal. */
function runSimc(simc, options) {
  try {
    return simc.callMain(options);
  } catch (error) {
    if (error?.name === 'ExitStatus') return error.status;
    throw error;
  }
}

function readResult(simc, exitCode) {
  try {
    return JSON.parse(simc.FS.readFile('/result.json', { encoding: 'utf8' }));
  } catch {
    throw new Error('SimC stopped (code ' + exitCode + ')');
  }
}

/* SimC's full answer is very large, and the page saves it after every batch. The search only needs this. */
function onlyWhatIsNeeded({ version, git_revision, sim }) {
  const { dps, buffed_stats } = sim.players[0].collected_data;
  const { mean, mean_std_dev } = dps;
  const { crit_rating, haste_rating, mastery_rating, versatility_rating } = buffed_stats.stats;
  const others = sim.profilesets?.results || [];
  const results = others.map((set) => ({
    name: set.name,
    mean: set.mean,
    mean_error: set.mean_error,
    mean_stddev: set.mean_stddev,
  }));
  return {
    version,
    git_revision,
    sim: {
      players: [
        {
          collected_data: {
            dps: { mean, mean_std_dev },
            buffed_stats: { stats: { crit_rating, haste_rating, mastery_rating, versatility_rating } },
          },
        },
      ],
      profilesets: { results },
    },
  };
}

/* SimC starts one worker for every CPU thread. When this worker was ended from outside, Chrome now and then left one
   of them behind, with about 80 MB each time. So after a batch they are closed here first, and a moment later this
   worker ends itself. The order matters: ending this one at the same time made it much worse. */
const TIME_TO_CLOSE = 500; /* milliseconds */
const threadWorkers = [];
self.Worker = class extends self.Worker {
  constructor(...options) {
    super(...options);
    threadWorkers.push(this);
  }
};
function closeThreads() {
  for (const worker of threadWorkers.splice(0)) worker.terminate();
}

onmessage = async ({ data: { wasm, simcUrl, input, threads } }) => {
  const { onLetter, log } = readOutput((done) => postMessage({ progress: done }));
  const fail = (error) => {
    closeThreads();
    postMessage({ error: `${error?.message || error}\n${log.slice(-15).join('\n')}` });
  };
  try {
    const simc = await createSimc({
      mainScriptUrlOrBlob: simcUrl,
      pool: threads + 2 /* SimC needs a little more than its sim threads */,
      stdout: onLetter,
      stderr: onLetter,
      /* the page already compiled SimC once, so it does not have to be done again for every batch */
      instantiateWasm: (imports, onReady) => {
        WebAssembly.instantiate(wasm, imports).then((instance) => onReady(instance, wasm), fail);
        return {};
      },
    });
    simc.FS.writeFile('/input.simc', input);
    const exitCode = runSimc(simc, ['/input.simc', 'threads=' + threads, 'json2=/result.json']);
    const answer = { json: onlyWhatIsNeeded(readResult(simc, exitCode)), log };
    closeThreads();
    postMessage({ done: answer });
    setTimeout(() => self.close(), TIME_TO_CLOSE);
  } catch (error) {
    fail(error);
  }
};
