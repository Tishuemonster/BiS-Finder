/* Starts, pauses and stops the search, and remembers what the page shows. Everything happens in this tab.

   The page gets a "run" on every change:
     phase         idle, running, paused, stopping, final (last check), done or error
     round, step   where the search is. "stepDone" is 0 to 1, "stepResults" has the DPS gained by each step
     sims, slot    how many sets were tried, and which slot is being tried
     dps, baselineDps, gear, history   the best set so far. "history" is a list of [seconds, dps] */

const Engine = (() => {
  const SAVED_RUNS =
    'tank-bis-runs'; /* visitors already have results under this name, so it must not change */
  const MAX_SAVED_RUNS = 20;
  const STEP_COUNT = 7;
  const CPU_SHARE = { quiet: 1 / 4, balanced: 1 / 2, full: 1 };
  const MAX_THREADS = 64;

  let run = { phase: 'idle' };
  let tellPage = () => {};
  let season;
  const profiles = {};
  let lastResult = null;

  /* ---------- can this browser run it? ---------- */

  function whyBlocked() {
    if (!self.WebAssembly || !self.Worker || !self.DecompressionStream)
      return 'This browser is too old for this tool. Try a current Chrome, Edge or Firefox.';
    if (!self.crossOriginIsolated || !self.SharedArrayBuffer)
      return 'This browser does not let the page use several CPU threads, so SimC cannot run here. Try a current Chrome, Edge or Firefox.';
    return '';
  }

  function threadsFor(cpu) {
    const available = navigator.hardwareConcurrency || 4;
    const wanted = Math.floor(available * CPU_SHARE[cpu]);
    return Math.max(1, Math.min(MAX_THREADS, wanted));
  }

  /* ---------- loading ---------- */

  async function getFile(name, as) {
    const response = await fetch(name);
    if (!response.ok) throw new Error(`Could not load ${name} (${response.status})`);
    return response[as]();
  }

  /* SimC is stored compressed, because many hosts limit the size of one file */
  async function compileSimc() {
    const response = await fetch('simc.bin');
    if (!response.ok) throw new Error(`Could not load SimC (${response.status})`);
    const unzipped = response.body.pipeThrough(new DecompressionStream('gzip'));
    const headers = { 'Content-Type': 'application/wasm' };
    return WebAssembly.compileStreaming(new Response(unzipped, { headers }));
  }

  const addressOf = (...code) => URL.createObjectURL(new Blob(code, { type: 'text/javascript' }));

  /* Loads everything once, at the first Start, and keeps it in memory. A search then needs no internet,
     and an update of the website cannot mix two versions in the middle of a search. */
  let simc = null; /* { wasm, simcUrl, workerUrl } */
  async function loadSimc() {
    if (simc) return;
    const [wasm, simcCode, workerCode] = await Promise.all([
      compileSimc(),
      getFile('simc.js', 'text'),
      getFile('worker.js', 'text'),
    ]);
    const newestVersion = (await getFile('version.txt', 'text')).trim();
    const pageVersion = document.querySelector('meta[name=version]').content;
    if (newestVersion !== pageVersion)
      throw new Error('This website was just updated. Refresh the page, then press Start again.');
    simc = { wasm, simcUrl: addressOf(simcCode), workerUrl: addressOf(simcCode, '\n', workerCode) };
  }

  /* ---------- running batches ---------- */

  let worker = null;
  let endBatch = null; /* ends the running batch without a result */
  let stopAsked = false;
  let wakeUp = null; /* ends a pause */

  const isRunning = () => ['running', 'paused', 'stopping', 'final'].includes(run.phase);

  function secondsElapsed() {
    if (!run.startedAt) return 0;
    const until = run.pausedAt || performance.now();
    return (until - run.startedAt - run.pausedTime) / 1000;
  }

  function update(changes = {}) {
    Object.assign(run, changes);
    tellPage({ ...run, elapsed: secondsElapsed() });
  }

  /* Gives SimC's answer, or null when the batch was ended by Pause or Stop. */
  function runBatch(input, count, onProgress) {
    return new Promise((resolve, reject) => {
      const finish = (report) => {
        worker?.terminate();
        worker = null;
        endBatch = null;
        report();
      };
      worker = new Worker(simc.workerUrl);
      endBatch = () => finish(() => resolve(null));
      worker.onerror = (event) =>
        finish(() => reject(new Error(event.message || 'SimC could not start in this browser.')));
      worker.onmessage = ({ data }) => {
        if (data.progress) onProgress(Math.min(data.progress, count));
        else if (data.error) finish(() => reject(new Error(data.error)));
        else if (data.done) finish(() => resolve(data.done));
      };
      worker.postMessage({
        wasm: simc.wasm,
        simcUrl: simc.simcUrl,
        input,
        threads: threadsFor(run.settings.cpu),
      });
    });
  }

  /* Pause ends SimC, because it cannot be frozen in a browser. After Resume the same batch starts again. */
  async function sim(input, count, onProgress) {
    for (;;) {
      while (run.pausedAt && !stopAsked) await new Promise((resolve) => (wakeUp = resolve));
      if (stopAsked) return null;
      const answer = await runBatch(input, count, onProgress);
      if (answer || stopAsked) return answer;
    }
  }

  /* ---------- progress messages from search.js ---------- */

  const onMessage = {
    begin: ({ gear }) => update({ gear }),
    baseline: ({ baselineDps, dps, gear }) =>
      update({ baselineDps, dps, gear, history: [[secondsElapsed(), dps]] }),
    round: ({ round }) => update({ round, step: 0, stepDone: 0, stepResults: Array(STEP_COUNT).fill(null) }),
    step: ({ step }) => update({ step, stepDone: 0, slot: null }),
    progress: ({ done, sims, slot }) =>
      /* a batch that starts again after a pause must not move the numbers back */
      update({ stepDone: Math.max(run.stepDone, done), sims: Math.max(run.sims, sims), slot }),
    'better-set': ({ gain, gear }) => {
      const dps = run.dps + gain;
      update({ dps, gear, history: [...run.history, [secondsElapsed(), dps]] });
    },
    'step-done': ({ step, gain }) => {
      run.stepResults[step] = gain === null ? 'done' : gain;
      update();
    },
    'final-check': () => update({ phase: 'final', stepDone: 0, slot: null }),
  };

  /* ---------- saved results ---------- */

  function savedRuns() {
    try {
      const runs = JSON.parse(localStorage.getItem(SAVED_RUNS));
      return Array.isArray(runs) ? runs : [];
    } catch {
      return [];
    }
  }

  /* Keeps the newest results. If the browser has too little room, older ones make way.
     Returns false when even the new one could not be saved. */
  function save(result) {
    const runs = [result, ...savedRuns()].slice(0, MAX_SAVED_RUNS);
    while (runs.length) {
      try {
        localStorage.setItem(SAVED_RUNS, JSON.stringify(runs));
        return true;
      } catch {
        runs.pop();
      }
    }
    return false;
  }

  /* ---------- loot sources, for the setup page ---------- */

  function sourcesForPage() {
    const counts = {};
    const all = [...season.items.map((item) => item.source), ...season.crafted.map(() => 'Crafted')];
    for (const source of all) counts[source] = (counts[source] || 0) + 1;
    const withCounts = (sources) =>
      sources.filter((source) => counts[source]).map((source) => [source, counts[source]]);

    const groups = season.source_groups.map(([name, sources]) => [name, withCounts(sources)]);
    const known = season.source_groups.flatMap(([, sources]) => sources);
    const others = Object.keys(counts).filter((source) => !known.includes(source));
    if (others.length) groups.push(['More', withCounts(others)]);
    return {
      sources: groups.filter(([, sources]) => sources.length),
      off: season.exclude_sources.filter((source) => counts[source]),
    };
  }

  /* ---------- what the page can use ---------- */

  let isStarting = false;

  async function runSearch(settings, id) {
    try {
      const result = await findBest({
        season,
        profile: profiles[settings.build],
        settings,
        sim,
        say: (message) => onMessage[message.type](message),
        stopped: () => stopAsked,
        clearStop: () => (stopAsked = false),
        clock: secondsElapsed,
      });
      result.id = id;
      result.date = new Date().toISOString();
      lastResult = result;
      update({ phase: 'done', saved: save(result) });
    } catch (error) {
      update({ phase: 'error', error: String(error?.message || error) });
    }
  }

  return {
    blocked: whyBlocked,

    onchange(listener) {
      tellPage = listener;
    },

    async setup() {
      season = await getFile('season.json', 'json');
      return { ...sourcesForPage(), last: this.last() };
    },

    /* gives { error } when it could not start */
    async start(settings) {
      if (isRunning() || isStarting) return { error: 'A search is already running.' };
      const blocked = whyBlocked();
      if (blocked) return { error: blocked };
      isStarting = true;
      try {
        profiles[settings.build] ||= await getFile(season.profiles[settings.build], 'text');
        await loadSimc();
      } catch (error) {
        /* browsers report a lost connection as a TypeError */
        const offline = 'Could not load SimC. Check your internet connection, then press Start again.';
        return { error: error instanceof TypeError ? offline : error.message };
      } finally {
        isStarting = false;
      }

      const id = new Date().toISOString();
      stopAsked = false;
      run = {
        phase: 'running',
        id,
        settings,
        startedAt: performance.now(),
        pausedTime: 0,
        pausedAt: null,
        round: 0,
        step: 0,
        stepDone: 0,
        stepResults: Array(STEP_COUNT).fill(null),
        sims: 0,
        slot: null,
        dps: null,
        baselineDps: null,
        gear: null,
        history: [],
      };
      update();
      runSearch(settings, id);
      return {};
    },

    pause() {
      if (run.phase !== 'running') return;
      update({ phase: 'paused', pausedAt: performance.now() });
      endBatch?.();
    },

    resume() {
      if (run.phase !== 'paused') return;
      run.pausedTime += performance.now() - run.pausedAt;
      update({ phase: 'running', pausedAt: null });
      wakeUp?.();
    },

    stop() {
      if (!['running', 'paused'].includes(run.phase)) return;
      if (run.pausedAt) run.pausedTime += performance.now() - run.pausedAt;
      stopAsked = true;
      update({ phase: 'stopping', pausedAt: null });
      endBatch?.();
      wakeUp?.();
    },

    last: () => savedRuns()[0]?.id,
    count: () => savedRuns().length,
    result: (id) => (lastResult?.id === id ? lastResult : savedRuns().find((saved) => saved.id === id)),

    deleteSaved() {
      try {
        localStorage.removeItem(SAVED_RUNS);
        return true;
      } catch {
        return false;
      }
    },
  };
})();
