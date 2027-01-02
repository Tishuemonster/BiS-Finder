/* Starts, pauses and stops the search, and remembers what the page shows. Everything happens in this tab.

   The page gets a "run" on every change:
     phase         idle, running, paused, stopping, final (last check), done or error
     part, round, step   where the search is. "stepDone" is 0 to 1, "stepResults" has the DPS gained by each step
     points        the starting points: { name, state, dps }, and "overall" is how far the whole search is
     sims, slot    how many sets were tried, and which slot is being tried
     dps, baselineDps, gear, history   the best set so far. "history" is a list of [seconds, dps]
     canContinue   false when this search cannot be continued after the tab is closed */

const Engine = (() => {
  const SAVED_RUNS =
    'tank-bis-runs'; /* visitors already have results under this name, so it must not change */
  const MAX_SAVED_RUNS = 20;
  const PAGE_VERSION = document.querySelector('meta[name=version]').content;
  const STEP_COUNT = 8;
  const CPU_SHARE = { quiet: 1 / 4, balanced: 1 / 2, full: 1 };
  const MAX_THREADS = 64;

  let run = { phase: 'idle' };
  let tellPage = () => {};
  let season; /* season.json, for all specs */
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

  const hasOwn = (object, name) => Object.prototype.hasOwnProperty.call(object, name);
  /* the spec and build can come from storage, and storage can have been changed */
  function isKnown({ spec, build, talents }) {
    if (!hasOwn(season.specs, spec)) return false;
    const { build_names: names, profiles: files } = season.specs[spec];
    /* SimC does not have a build for every hero tree. Then the visitor's own talents are needed. */
    return hasOwn(names, build) && (hasOwn(files, build) || Boolean(talents));
  }
  /* A hero tree without a build in SimC gets the profile of the other one: its rotation knows both. */
  async function getProfile({ spec, build }) {
    const { profiles: files } = season.specs[spec];
    const name = hasOwn(files, build) ? files[build] : Object.values(files)[0];
    return (profiles[name] ||= await getFile(name, 'text'));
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
    if (newestVersion !== PAGE_VERSION)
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
    if (replayedUntil !== null) return replayedUntil;
    if (!run.startedAt) return 0;
    const until = run.pausedAt || performance.now();
    return (until - run.startedAt - run.pausedTime) / 1000;
  }

  function update(changes = {}) {
    Object.assign(run, changes);
    if (isRunning()) run.overall = Math.max(run.overall, overallProgress());
    if (replayedUntil !== null) return; /* the page only sees where it ends */
    tellPage({ ...run, elapsed: secondsElapsed() });
  }

  /* Gives SimC's answer, or null when the batch was ended by Pause or Stop. */
  function runBatch(input, count, onProgress, cpu = run.settings.cpu) {
    return new Promise((resolve, reject) => {
      const finish = (report, { endsItself = false } = {}) => {
        if (!endsItself) worker?.terminate();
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
        else if (data.done) finish(() => resolve(data.done), { endsItself: true });
      };
      worker.postMessage({
        wasm: simc.wasm,
        simcUrl: simc.simcUrl,
        input,
        threads: threadsFor(cpu),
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
    part: ({ part, from, to, open, about }) =>
      update({ part: { name: part, from, to, open, about }, roundInPart: 0, step: null, stepDone: 0 }),
    points: ({ points }) => update({ points }),
    round: ({ round }) =>
      update({
        round,
        roundInPart: run.roundInPart + 1,
        step: null,
        stepDone: 0,
        stepResults: Array(STEP_COUNT).fill(null),
      }),
    step: ({ step }) => update({ step, stepDone: 0, slot: null }),
    progress: ({ done, sims, slot }) => {
      /* a batch that starts again after a pause must not move the numbers back */
      run.stepDone = Math.max(run.stepDone, done);
      update({ sims: Math.max(run.sims, sims), slot });
    },
    'better-set': ({ dps, gear }) =>
      update({ dps, gear, history: [...run.history, [secondsElapsed(), dps]] }),
    'step-done': ({ step, gain }) => {
      run.stepResults[step] = gain === null ? 'done' : gain;
      update();
    },
    'final-check': () =>
      update({
        phase: 'final',
        part: { name: 'final', from: 0.97, to: 1 },
        step: null,
        stepDone: 0,
        slot: null,
      }),
  };

  /* How far the whole search is, from 0 to 1. Nobody knows how many rounds an open part will take, so every
     round fills half of what is left of it. */
  function overallProgress() {
    if (!run.part) return 0;
    const { from, to, open } = run.part;
    const inRound = run.step === null ? run.stepDone : (run.step + run.stepDone) / STEP_COUNT;
    const inPart = open ? 1 - Math.pow(0.5, Math.max(0, run.roundInPart - 1) + inRound) : inRound;
    return from + (to - from) * inPart;
  }

  /* ---------- the unfinished search ----------
     After every batch SimC's answer is saved, so a closed tab does not lose the search (see storage.js).
     Only one tab at a time may do that. It holds a lock, which the browser takes away when the tab closes. */

  const LOCK = 'bis-finder-search';
  let releaseLock = null;
  let unfinished = null; /* what is saved for the search that runs now, or null when it is not being saved */
  let oldAnswers = []; /* answers from before the tab was closed, still to be given again */
  let replayedUntil = null; /* the time of the last of those, while they are given again */

  /* Gives true when this tab got the lock. */
  function takeLock() {
    if (!navigator.locks) return Promise.resolve(true);
    return new Promise((resolve) => {
      navigator.locks.request(LOCK, { ifAvailable: true }, (lock) => {
        resolve(Boolean(lock));
        if (lock) return new Promise((release) => (releaseLock = release));
      });
    });
  }
  /* After a refresh or an error it takes a moment until the lock is free, so look a few times. */
  async function isLockTaken() {
    if (!navigator.locks) return false;
    for (let attempt = 0; attempt < 5; attempt++) {
      const { held } = await navigator.locks.query();
      if (!held.some(({ name }) => name === LOCK)) return false;
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
    return true;
  }
  function stopSaving() {
    unfinished = null;
    oldAnswers = [];
    replayedUntil = null;
    releaseLock?.();
    releaseLock = null;
  }

  async function fingerprint(text) {
    const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
    return [...new Uint8Array(bytes)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
  }

  function saveAnswer(question, answer) {
    if (!unfinished) return;
    const elapsed = secondsElapsed();
    const log = answer.log.filter(isWarning); /* the rest is not used, and takes a lot of room */
    unfinished.answers.push({ question, elapsed, json: answer.json, log });
    unfinished.elapsed = elapsed;
    unfinished.savedAt = Date.now();
    if (Saved.saveUnfinished(unfinished)) return;
    /* no room: say so on the page, and do not leave an old part behind */
    Saved.deleteUnfinished();
    unfinished = null;
    update({ canContinue: false });
  }

  /* Like sim(), but first gives the saved answers again. */
  async function simOrReplay(input, count, onProgress) {
    const question = await fingerprint(input);
    const [old] = oldAnswers;
    if (old?.question === question) {
      oldAnswers.shift();
      replayedUntil = old.elapsed;
      onProgress(count);
      return old;
    }
    if (replayedUntil !== null) {
      /* This is where the tab was closed. From here on everything is new. */
      unfinished?.answers.splice(unfinished.answers.length - oldAnswers.length);
      oldAnswers = [];
      replayedUntil = null;
      run.startedAt = performance.now();
      update();
    }
    const answer = await sim(input, count, onProgress);
    if (answer) saveAnswer(question, answer);
    return answer;
  }

  /* ---------- what the setup page needs to know about one spec ---------- */

  function specForPage(id) {
    const own = seasonFor(season, id);
    const counts = {};
    const all = [...own.items.map((item) => item.source), ...own.crafted.map(() => 'Crafted')];
    for (const source of all) counts[source] = (counts[source] || 0) + 1;
    const withCounts = (sources) =>
      sources.filter((source) => counts[source]).map((source) => [source, counts[source]]);

    const groups = season.source_groups.map(([name, sources]) => [name, withCounts(sources)]);
    const known = season.source_groups.flatMap(([, sources]) => sources);
    const others = Object.keys(counts).filter((source) => !known.includes(source));
    if (others.length) groups.push(['More', withCounts(others)]);
    return {
      name: own.spec.name,
      className: own.spec.class,
      simcSpec: own.spec.simc_spec,
      slots: slotsOf(own.spec).gear,
      canBeEmpty: canChooseWeapons(own.spec) ? ['off_hand'] : [],
      quickMinutes: own.spec.quick_minutes,
      /* only there when SimC's build is from an older season */
      profileSeason: own.spec.profile_season,
      quickGuess: own.spec.quick_guess,
      builds: Object.entries(own.spec.build_names).map(([build, name]) => ({
        id: build,
        name,
        isInSimc: hasOwn(own.spec.profiles, build),
      })),
      sources: groups.filter(([, sources]) => sources.length),
      off: season.exclude_sources.filter((source) => counts[source]),
      talents: own.talents,
      races: racesOf(season, own.spec.class),
      unusedRacials: own.spec.unused_racials,
    };
  }

  /* ---------- what the page can use ---------- */

  let isStarting = false;

  /* A string from an older patch looks fine, but SimC refuses talents that are not in the game any more. */
  const inPlainWords = (problem) =>
    /Hash '[^']*'/.test(problem)
      ? "SimC does not accept these talents. They are probably from an older patch. Copy them again from the game.\n\nSimC's message: " +
        problem
      : problem;

  /* Runs one search. Gives { result, saved }, or { error }. */
  async function runSearch(settings, id) {
    try {
      const result = await findBest({
        season: seasonFor(season, settings.spec),
        profile: await getProfile(settings),
        settings,
        sim: simOrReplay,
        say: (message) => onMessage[message.type](message),
        stopped: () => stopAsked,
        clearStop: () => (stopAsked = false),
        clock: secondsElapsed,
      });
      result.id = id;
      result.date = new Date().toISOString();
      if (batch) result.batch = { id: batch.id, nr: run.batch.nr, count: batch.count };
      lastResult = result;
      return { result, saved: Saved.addResult(result) };
    } catch (error) {
      return { error: inPlainWords(String(error?.message || error)) };
    }
  }

  /* ---------- several runs, one after the other ----------
     batch     { id, count, done, failed }: how many were asked for, the results of the finished ones, and how many
               failed. It is saved with the unfinished search, so all of them can be continued. null for a single run.
     Two failures in a row end it, because the next ones would most likely fail too. */

  const MAX_FAILURES = 2;
  let batch = null;
  let batchResults = []; /* also here, for a browser that does not save them */
  let stopAll = false;

  const runsOfBatch = (id) => {
    const inMemory = batchResults.filter((result) => result.batch.id === id);
    const saved = Saved.results().filter((result) => result.batch?.id === id);
    const others = inMemory.filter((result) => !saved.some((other) => other.id === result.id));
    return [...saved, ...others].sort((a, b) => a.batch.nr - b.batch.nr);
  };

  /* Sims the different sets of a batch against each other. "simVersus" runs the task and gives its answer. */
  async function compareRuns(id, simVersus) {
    const runs = runsOfBatch(id);
    const different = differentRuns(runs);
    if (different.length < 2) return null;
    const sets = different.map(({ gear }) =>
      Object.fromEntries(Object.entries(gear).map(([slot, item]) => [slot, item.k])),
    );
    const answer = await simVersus({ type: 'versus', sets }, different[0]);
    if (!answer.results) return answer;
    for (const result of runs) {
      if (result.early) continue;
      const place = different.findIndex((other) => isSameGear(other.gear, result.gear));
      const numbers = { batch: { ...result.batch, ...answer.results[place] } };
      Saved.changeResult(result.id, numbers);
      const inMemory = batchResults.find((other) => other.id === result.id);
      if (inMemory) Object.assign(inMemory, numbers);
    }
    return answer;
  }

  async function runBatchOf(settings, earlier) {
    let next = earlier;
    let failures = 0;
    let lastError = '';
    let saved = true;
    while (batch.done.length + batch.failed < batch.count && !stopAll && failures < MAX_FAILURES) {
      beginRun(settings, next);
      next = null;
      const answer = await runSearch(settings, run.id);
      if (answer.error) {
        failures += 1;
        batch.failed += 1;
        lastError = answer.error;
        continue;
      }
      failures = 0;
      saved &&= answer.saved;
      batch.done.push(answer.result.id);
      batchResults.push(answer.result);
    }
    if (!batch.done.length) {
      Saved.deleteUnfinished();
      stopSaving();
      return update({ phase: 'error', error: lastError });
    }
    if (!stopAll) {
      beginRun(settings, null, { isComparing: true });
      try {
        await compareRuns(batch.id, async (task) =>
          findBest({
            season: seasonFor(season, settings.spec),
            profile: await getProfile(settings),
            settings,
            task,
            sim,
            say: (message) => onMessage[message.type]?.(message),
            stopped: () => stopAsked,
          }),
        );
      } catch {
        /* stopped, or SimC failed: the runs are there, and the page offers to compare them again */
      }
    }
    if (unfinished) Saved.deleteUnfinished();
    stopSaving();
    return update({ phase: 'done', saved });
  }

  async function runOnce(settings, earlier) {
    beginRun(settings, earlier);
    const { error, saved } = await runSearch(settings, run.id);
    if (error) {
      /* the saved answers stay, so the visitor can try to continue */
      stopSaving();
      return update({ phase: 'error', error });
    }
    if (unfinished) Saved.deleteUnfinished();
    stopSaving();
    return update({ phase: 'done', saved });
  }

  /* "earlier" is the unfinished search to continue, or null for a new one */
  async function begin(settings, earlier, count = 1) {
    if (isRunning() || isStarting) return { error: 'A search is already running.' };
    await cancelTask();
    const blocked = whyBlocked();
    if (blocked) return { error: blocked };
    if (!isKnown(settings)) return { error: 'Pick a tank first.' };
    isStarting = true;
    try {
      await getProfile(settings);
      await loadSimc();
      hasLock = await takeLock();
    } catch (error) {
      /* browsers report a lost connection as a TypeError */
      const offline = 'Could not load SimC. Check your internet connection, then press Start again.';
      return { error: error instanceof TypeError ? offline : error.message };
    } finally {
      isStarting = false;
    }

    if (earlier && !hasLock) return { error: 'This search is already running in another tab.' };
    const isNewBatch = !earlier && count > 1;
    batch = isNewBatch
      ? { id: new Date().toISOString(), count, done: [], failed: 0 }
      : earlier?.batch || null;
    batchResults = [];
    stopAll = false;
    if (batch) runBatchOf(settings, earlier);
    else runOnce(settings, earlier);
    return {};
  }

  /* Gets everything ready for one search. "isComparing" is for the end of a batch, when no search is left. */
  let hasLock = false;
  function beginRun(settings, earlier, { isComparing = false } = {}) {
    const id = earlier?.id || new Date().toISOString();
    unfinished = hasLock
      ? { version: PAGE_VERSION, id, settings, elapsed: 0, savedAt: 0, answers: [], ...(batch && { batch }) }
      : null;
    oldAnswers = [];
    replayedUntil = null;
    if (earlier) {
      unfinished.answers = earlier.answers;
      oldAnswers = [...earlier.answers];
    }
    /* between two runs of a batch nothing is saved yet, but the finished ones must not be forgotten */
    if (unfinished && batch?.done.length && !earlier)
      Saved.saveUnfinished({ ...unfinished, savedAt: Date.now() });
    stopAsked = false;
    run = {
      phase: 'running',
      id,
      settings,
      ...(batch && {
        batch: {
          id: batch.id,
          count: batch.count,
          nr: Math.min(batch.count, batch.done.length + batch.failed + 1),
          isComparing,
        },
      }),
      startedAt: performance.now(),
      pausedTime: -1000 * (earlier?.elapsed || 0) /* the time from before counts too */,
      pausedAt: null,
      part: null,
      points: [],
      overall: 0,
      round: 0,
      roundInPart: 0,
      step: null,
      stepDone: 0,
      stepResults: Array(STEP_COUNT).fill(null),
      sims: 0,
      slot: null,
      dps: null,
      baselineDps: null,
      gear: null,
      history: [],
      canContinue: hasLock,
    };
    update();
  }

  /* ---------- small tasks on the results page ----------
     "Sim my set" and "Compare with my gear", see runTask() in search.js. They are not saved. */

  let runningTask = null; /* { cancelled, ended } */

  function cancelTask() {
    if (!runningTask) return Promise.resolve();
    runningTask.cancelled = true;
    endBatch?.();
    return runningTask.ended;
  }

  /* Gives what runTask() gives, { error }, or { cancelled }. onProgress gets a number from 0 to 1. */
  async function doTask(task, result, cpu, onProgress) {
    if (isRunning() || isStarting) return { error: 'A search is running.' };
    await cancelTask();
    const settings = {
      spec: result.spec,
      build: result.hero,
      race: result.race,
      prec: result.quick ? 'quick' : 'full',
      cpu,
      targets: result.targets,
      length: result.length,
      off: result.off,
      ...(result.own && { talents: result.talents }),
    };
    /* the result comes from storage, and these end up in the text for SimC */
    let isGood = false;
    try {
      isGood = Saved.isGoodSettings(settings) && isKnown(settings);
    } catch {
      /* something is missing */
    }
    if (!isGood) return { error: 'The settings of this result cannot be read. Please run a new search.' };

    let end;
    const mine = { cancelled: false, ended: new Promise((resolve) => (end = resolve)) };
    runningTask = mine;
    let part = { from: 0, to: 1 };
    let shownProgress = 0;
    try {
      const profile = await getProfile(settings);
      if (task.type !== 'text') await loadSimc();
      return await findBest({
        season: seasonFor(season, settings.spec),
        profile,
        settings,
        task,
        sim: (input, count, report) => runBatch(input, count, report, cpu),
        say: (message) => {
          if (message.type === 'part') part = message;
          if (message.type !== 'progress') return;
          shownProgress = Math.max(shownProgress, part.from + (part.to - part.from) * message.done);
          onProgress(shownProgress);
        },
        stopped: () => mine.cancelled,
      });
    } catch (error) {
      if (mine.cancelled) return { cancelled: true };
      const offline = 'Could not load SimC. Check your internet connection and try again.';
      return { error: error instanceof TypeError && !simc ? offline : String(error?.message || error) };
    } finally {
      if (runningTask === mine) runningTask = null;
      end();
    }
  }

  return {
    blocked: whyBlocked,
    task: doTask,
    cancelTask,

    onchange(listener) {
      tellPage = listener;
    },

    async setup() {
      season = await getFile('season.json', 'json');
      const specs = Object.fromEntries(Object.keys(season.specs).map((id) => [id, specForPage(id)]));
      return { specs, races: season.races, last: this.last() };
    },

    /* Gives the search that was running when the tab was closed, { outdated } when the website was updated
       since then, or null. SimC and the loot list can be different after an update, and old and new numbers
       must never be mixed. */
    async unfinished() {
      if (await isLockTaken()) return null; /* it is running in another tab */
      const search = Saved.unfinished();
      if (!search) return null;
      if (search.version !== PAGE_VERSION) {
        Saved.deleteUnfinished();
        return { outdated: true };
      }
      if (!isKnown(search.settings)) {
        Saved.deleteUnfinished();
        return null;
      }
      const sims = search.answers.reduce((total, { json }) => total + json.sim.profilesets.results.length, 0);
      const { batch: runs } = search;
      const batchPlace = runs && { count: runs.count, nr: runs.done.length + runs.failed + 1 };
      return {
        batch: batchPlace,
        settings: search.settings,
        elapsed: search.elapsed,
        savedAt: search.savedAt,
        sims,
      };
    },

    /* gives { error } when it could not start */
    start: (settings, count) => begin(settings, null, count),
    async continueUnfinished() {
      const search = Saved.unfinished();
      if (search?.version !== PAGE_VERSION) return { error: 'The unfinished search is no longer there.' };
      return begin(search.settings, search);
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

    /* "all" also ends the other runs of a batch */
    stop({ all = false } = {}) {
      if (!['running', 'paused'].includes(run.phase)) return;
      if (all) stopAll = true;
      if (run.pausedAt) run.pausedTime += performance.now() - run.pausedAt;
      stopAsked = true;
      update({ phase: 'stopping', pausedAt: null });
      endBatch?.();
      wakeUp?.();
    },

    last: () => Saved.results()[0]?.id,
    pastRuns: () => Saved.results(),
    batch: runsOfBatch,
    /* for a batch that ended without it. Gives null, { error }, { cancelled } or the numbers. */
    compareBatch: (id, cpu, onProgress) =>
      compareRuns(id, (task, result) => doTask(task, result, cpu, onProgress)),
    changeRun: Saved.changeResult,
    deleteRun: Saved.deleteResult,
    saved: () => ({
      results: Saved.results().length,
      kept: Saved.results().filter(({ keep }) => keep).length,
      unfinished: !isRunning() && Boolean(Saved.unfinished()),
    }),
    result: (id) => (lastResult?.id === id ? lastResult : Saved.results().find((saved) => saved.id === id)),

    /* the search that runs now is not deleted */
    deleteSaved() {
      if (!isRunning()) Saved.deleteUnfinished();
      return Saved.deleteResults();
    },
  };
})();
