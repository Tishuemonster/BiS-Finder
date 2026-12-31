/* Everything that is kept in the visitor's own browser: finished results, and one unfinished search.
   Nothing here is sent anywhere. What comes back from storage is checked, because it could have been changed. */

const Saved = (() => {
  /* visitors already have results under this name, so it must not change */
  const RESULTS = 'tank-bis-runs';
  const UNFINISHED = 'bis-finder-unfinished';
  const MAX_RESULTS = 20;

  function read(name) {
    try {
      return JSON.parse(localStorage.getItem(name));
    } catch {
      return null;
    }
  }

  function write(name, value) {
    try {
      localStorage.setItem(name, JSON.stringify(value));
      return true;
    } catch {
      return false; /* no room, or the browser does not allow it */
    }
  }

  function remove(name) {
    try {
      localStorage.removeItem(name);
      return true;
    } catch {
      return false;
    }
  }

  /* ---------- finished results ----------
     Newest first. The visitor can give a result a "name", and mark it with "keep". */

  const looksLikeResult = (result) =>
    Boolean(result?.gear && result.baseline && result.alts && result.tier) &&
    typeof result.id === 'string' &&
    Number.isFinite(result.dps) &&
    Array.isArray(result.kept) &&
    Array.isArray(result.warnings);

  function results() {
    const list = read(RESULTS);
    return Array.isArray(list) ? list.filter(looksLikeResult) : [];
  }

  /* takes away the oldest result that the visitor did not mark. Gives false when there is none. */
  function dropOldest(list) {
    const oldest = list.findLastIndex((result) => !result.keep);
    if (oldest < 0) return false;
    list.splice(oldest, 1);
    return true;
  }

  /* Adds a result. If there are too many, or the browser has too little room, the oldest ones make way.
     Returns false when the new one could not be saved. */
  function addResult(result) {
    const list = [result, ...results()];
    while (list.filter(({ keep }) => !keep).length > MAX_RESULTS) dropOldest(list);
    while (list.includes(result)) {
      if (write(RESULTS, list)) return true;
      dropOldest(list);
    }
    return false;
  }

  /* "changes" is a new name or a new "keep". Returns false when it could not be saved. */
  const changeResult = (id, changes) =>
    write(
      RESULTS,
      results().map((result) => (result.id === id ? { ...result, ...changes } : result)),
    );
  const deleteResult = (id) =>
    write(
      RESULTS,
      results().filter((result) => result.id !== id),
    );

  /* ---------- the unfinished search ----------
     { version, id, settings, elapsed, savedAt, answers, batch }
     "answers" has SimC's answer to every finished batch, in order. The search always asks the same questions
     when it gets the same answers, so giving it these again brings it back to where it was. */

  const isNumber = (value) => typeof value === 'number' && Number.isFinite(value);
  const isText = (value) => typeof value === 'string';
  const isNumberOrNothing = (value) => value == null || isNumber(value);

  function isGoodAnswer(answer) {
    const { json, log, question, elapsed } = answer;
    const { dps } = json.sim.players[0].collected_data;
    return (
      isText(question) &&
      isNumber(elapsed) &&
      isNumber(dps.mean) &&
      isNumberOrNothing(dps.mean_std_dev) &&
      log.every(isText) &&
      json.sim.profilesets.results.every(
        (set) =>
          isText(set.name) &&
          isNumber(set.mean) &&
          isNumberOrNothing(set.mean_error) &&
          isNumberOrNothing(set.mean_stddev),
      )
    );
  }

  /* a short name such as "protection_paladin". Whether it exists is checked by the engine. */
  const isId = (value) => isText(value) && /^[a-z_]{1,40}$/.test(value);

  function isGoodSettings({ spec, build, race, prec, cpu, targets, length, off, talents }) {
    return (
      /* searches from before version 0.9 have no race. The visitor is told that they cannot be continued. */
      (race === undefined || isId(race)) &&
      (talents === undefined || isTalentText(talents)) &&
      /* searches from before version 0.14 have no spec. They cannot be continued either. */
      (spec === undefined || isId(spec)) &&
      isId(build) &&
      ['quick', 'full'].includes(prec) &&
      ['quiet', 'balanced', 'full'].includes(cpu) &&
      Number.isInteger(targets) &&
      targets >= 1 &&
      targets <= 20 &&
      Number.isInteger(length) &&
      length >= 30 &&
      length <= 1800 &&
      off.every(isText)
    );
  }

  /* { id, count, done, failed }, see engine.js */
  const isCount = (value) => Number.isInteger(value) && value >= 0 && value <= MAX_RUNS;
  const isGoodBatch = ({ id, count, done, failed }) =>
    isText(id) && isCount(count) && isCount(failed) && done.length + failed <= count && done.every(isText);

  function unfinished() {
    const search = read(UNFINISHED);
    if (!search) return null;
    try {
      const good =
        isText(search.version) &&
        isText(search.id) &&
        isNumber(search.savedAt) &&
        isNumber(search.elapsed) &&
        isGoodSettings(search.settings) &&
        (search.batch === undefined || isGoodBatch(search.batch)) &&
        /* between two runs of a batch there are no answers yet */
        (search.answers.length > 0 || search.batch?.done.length > 0) &&
        search.answers.every(isGoodAnswer);
      if (good) return search;
    } catch {
      /* something is missing: handled below */
    }
    remove(UNFINISHED);
    return null;
  }

  return {
    isGoodSettings,
    results,
    addResult,
    changeResult,
    deleteResult,
    unfinished,
    saveUnfinished: (search) => write(UNFINISHED, search),
    deleteUnfinished: () => remove(UNFINISHED),
    deleteResults: () => remove(RESULTS),
  };
})();
