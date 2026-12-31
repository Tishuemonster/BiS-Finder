/* Several runs of the same search, one after the other ("Number of runs"). Each run can end on another set, so here is
   what they have in common, what is different, and which one is best. The runs are results as search.js makes them.
   After the last one the different sets are simmed against each other: each run then has "batch.dps" and "batch.err".
   The DPS of a run itself is partly luck, so it is only used while those are missing. */

const MAX_RUNS = 10;
const BATCH_PAIRS = [
  ['finger1', 'finger2'],
  ['trinket1', 'trinket2'],
];

/* { slot: item }, with rings and trinkets in a fixed order: two runs can have the same two the other way around */
function inFixedOrder(gear) {
  const ordered = { ...gear };
  for (const [a, b] of BATCH_PAIRS) if (gear[a].k > gear[b].k) [ordered[a], ordered[b]] = [gear[b], gear[a]];
  return ordered;
}
const sameChoice = (a, b, slot) => a[slot]?.k === b[slot]?.k;
const isSameGear = (a, b) => {
  const [one, other] = [inFixedOrder(a), inFixedOrder(b)];
  return Object.keys(one).every((slot) => sameChoice(one, other, slot));
};

/* the runs that finished, one for each different set */
const finishedRuns = (runs) => runs.filter((run) => !run.early);
const differentRuns = (runs) =>
  finishedRuns(runs).filter(
    (run, index, all) => all.findIndex((other) => isSameGear(other.gear, run.gear)) === index,
  );

const hasNumbers = ({ batch }) => Number.isFinite(batch?.dps) && Number.isFinite(batch?.err);

/* Gives { rows, best, isCompared, allSame, slots }:
     rows     every run, first to last: { run, dps, err, behind, isTie }. "behind" is the DPS it is behind the best one
     best     the row of the best run, or null when none finished
     slots    the slots where the finished runs differ */
function summarize(runs) {
  const finished = finishedRuns(runs);
  const different = differentRuns(runs);
  const allSame = finished.length > 0 && different.length === 1;
  const isCompared = !allSame && finished.length > 0 && finished.every(hasNumbers);
  const rows = runs.map((run) => {
    const { dps, err } = isCompared && !run.early ? run.batch : run;
    return { run, dps, err };
  });
  const [best = null] = rows.filter(({ run }) => !run.early).sort((a, b) => b.dps - a.dps);
  for (const row of rows) {
    if (row.run.early || !best) continue;
    row.behind = allSame ? 0 : Math.max(0, best.dps - row.dps);
    row.isTie = row !== best && row.behind <= Math.hypot(row.err, best.err);
    row.isSame = row !== best && isSameGear(row.run.gear, best.run.gear);
  }
  const ordered = finished.map(({ gear }) => inFixedOrder(gear));
  const slots = finished.length
    ? Object.keys(ordered[0]).filter((slot) => ordered.some((gear) => !sameChoice(gear, ordered[0], slot)))
    : [];
  return { rows, best, isCompared, allSame, slots };
}

/* everything about the runs as plain text, to paste somewhere else */
function batchText(runs, settings) {
  const { rows, best, isCompared, allSame } = summarize(runs);
  const whole = (number) => Math.round(number).toLocaleString('en-US');
  const nameOf = ({ n, stats, emb }) =>
    [n, stats && `(${stats})`, emb && `+ ${emb}`].filter(Boolean).join(' ');
  const lines = [
    `BiS Finder: ${runs.length} runs`,
    settings,
    `SimC ${runs[0].simc}. Damage only, it does not measure survival.`,
    allSame
      ? 'Every finished run ended on the same set.'
      : isCompared
        ? 'The sets were simmed against each other at the end.'
        : 'The sets were NOT simmed against each other, so small differences can be luck.',
  ];
  for (const { run, dps, err, behind, isTie, isSame } of rows) {
    const place = run.early
      ? 'stopped early'
      : best?.run === run
        ? 'BEST'
        : isSame
          ? 'same set as the best'
          : isTie
            ? 'tie with the best'
            : `${whole(behind)} behind the best`;
    lines.push(
      '',
      `Run ${Number(run.batch.nr)}: ${whole(run.dps)} +/- ${whole(run.err)} DPS, ${whole(run.sims)} sets, ${Math.round(run.minutes)} min`,
      `  ${place}${isCompared && !run.early ? `, ${whole(dps)} +/- ${whole(err)} in the comparison` : ''}`,
    );
    if (run.starts) lines.push(`  ${run.starts.agree} of ${run.starts.finished} starting points agreed`);
    for (const [slot, item] of Object.entries(run.gear)) lines.push(`  ${slot}: ${nameOf(item)} [${item.k}]`);
    for (const warning of run.warnings.filter((text) => text.startsWith('CHECK'))) lines.push(`  ${warning}`);
  }
  return lines.join('\n');
}

/* lets the automatic tests use this file outside a browser */
if (typeof module !== 'undefined')
  module.exports = { MAX_RUNS, differentRuns, isSameGear, summarize, batchText };
