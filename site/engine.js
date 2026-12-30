/* Starts, pauses and stops the search, and keeps track of what the page shows. Everything happens in this tab. */
const Engine = (() => {
  let S = { phase: "idle" }, mem = null, SE, prof = {}, wasm, simcUrl, workerUrl, loading, starting = false, W = null, halt = null, stop = false, go = null, paint = () => {};
  const get = async (u, as) => { const r = await fetch(u); if (!r.ok) throw new Error('Could not load ' + u + ' (' + r.status + ')'); return r[as]() };
  const bump = k => { Object.assign(S, k); paint({ ...S, elapsed: elapsed() }) }, elapsed = () => S.t0 ? ((S.pause_at || performance.now()) - S.t0 - S.paused) / 1000 : 0;
  const blocked = () => !self.WebAssembly || !self.Worker || !self.DecompressionStream ? 'This browser is too old for this tool. Try a current Chrome, Edge or Firefox.'
    : !self.crossOriginIsolated || !self.SharedArrayBuffer ? 'This browser does not let the page use several CPU threads, so SimC cannot run here. Try a current Chrome, Edge or Firefox.' : '';
  /* SimC is stored compressed, because many hosts limit the size of one file */
  const compile = async () => {
    const r = await fetch('simc.bin');
    if (!r.ok) throw new Error('Could not load SimC (' + r.status + ')');
    const unzipped = r.body.pipeThrough(new DecompressionStream('gzip'));
    return WebAssembly.compileStreaming(new Response(unzipped, { headers: { 'Content-Type': 'application/wasm' } }));
  };
  const asUrl = (...parts) => URL.createObjectURL(new Blob(parts, { type: 'text/javascript' }));
  /* Loads everything once, at the first Start, and keeps it in memory. A search then needs no internet,
     and an update of the website cannot mix two versions in the middle of a search. */
  const load = () => loading ||= (async () => {
    const [compiled, simc, worker] = await Promise.all([compile(), get('simc.js', 'text'), get('worker.js', 'text')]);
    const newest = (await get('version.txt', 'text')).trim();
    const mine = document.querySelector('meta[name=version]').content;
    if (newest !== mine) throw new Error('This website was just updated. Refresh the page, then press Start again.');
    wasm = compiled;
    simcUrl = asUrl(simc);
    workerUrl = asUrl(simc, '\n', worker);
  })().catch(e => { loading = null; throw e });
  const cores = () => navigator.hardwareConcurrency || 4, threads = cpu => Math.max(1, Math.min(64, Math.floor(cores() / { quiet: 4, balanced: 2, full: 1 }[cpu])));
  /* one batch. Pausing ends SimC, and the same batch starts again after Resume */
  const batch = (input, n, tick) => new Promise((ok, no) => { const end = f => { W?.terminate(); W = null; halt = null; f() };
    W = new Worker(workerUrl); halt = () => end(() => ok(null)); W.onerror = e => end(() => no(new Error(e.message || 'SimC could not start in this browser.')));
    W.onmessage = ({ data: d }) => d.at ? tick(Math.min(d.at, n)) : d.error ? end(() => no(new Error(d.error))) : d.done && end(() => ok(d.done)); W.postMessage({ wasm, simcUrl, input, threads: threads(S.set.cpu) }) });
  const sim = async (input, n, tick) => { for (;;) { while (S.pause_at && !stop) await new Promise(r => go = r); if (stop) return null; const r = await batch(input, n, tick); if (r || stop) return r } };
  const RUNS = 'tank-bis-runs', runs = () => { try { return JSON.parse(localStorage.getItem(RUNS)) || [] } catch { return [] } };
  const keep = r => { let l = [r, ...runs()].slice(0, 20); for (; l.length; l = l.slice(0, -1)) try { localStorage.setItem(RUNS, JSON.stringify(l)); return } catch {} };
  const hear = m => { const t = m.t;
    if (t === 'begin') bump({ gear: m.gear }); else if (t === 'base') bump({ b0: m.b0, dps: m.dps, gear: m.gear, pts: [[elapsed(), m.dps]] });
    else if (t === 'round') bump({ round: m.n, step: 0, f: 0, steps: Array(7).fill(null) }); else if (t === 'step') bump({ step: m.i, f: 0, slot: null });
    else if (t === 'prog') bump({ f: Math.max(S.f, m.f), sims: Math.max(S.sims, m.sims), slot: m.slot }); else if (t === 'set') bump({ dps: S.dps + m.gain, gear: m.gear, pts: [...S.pts, [elapsed(), S.dps + m.gain]] });
    else if (t === 'done') { S.steps[m.i] = m.gain === null ? 'done' : m.gain; bump() } else if (t === 'final') bump({ phase: 'final', f: 0, slot: null }) };
  const busy = () => ['running', 'paused', 'stopping', 'final'].includes(S.phase);
  return {
    blocked, onchange: f => paint = f, run: id => runs().find(r => r.id === id), last: () => runs()[0]?.id,
    async setup() { SE = await get('season.json', 'json'); const n = {}; for (const i of [...SE.items, ...SE.crafted.map(c => ({ source: 'Crafted' }))]) n[i.source] = (n[i.source] || 0) + 1;
      const known = SE.source_groups.flatMap(g => g[1]), rest = Object.keys(n).filter(s => !known.includes(s)), groups = SE.source_groups.map(([g, l]) => [g, l.filter(s => n[s]).map(s => [s, n[s]])]); if (rest.length) groups.push(['More', rest.map(s => [s, n[s]])]);
      return { sources: groups.filter(g => g[1].length), off: SE.exclude_sources.filter(s => n[s]), last: this.last() } },
    async start(o) { if (busy() || starting) return { error: 'A search is already running.' }; const no = blocked(); if (no) return { error: no }; 
      starting = true;
      try { prof[o.build] ||= await get(SE.profiles[o.build], 'text'); await load() }
      catch (e) { return { error: e instanceof TypeError ? 'Could not load SimC. Check your internet connection, then press Start again.' : e.message } }
      finally { starting = false }
      const id = new Date().toISOString();
      S = { phase: 'running', id, set: o, t0: performance.now(), paused: 0, pause_at: null, round: 0, step: 0, f: 0, steps: Array(7).fill(null), sims: 0, slot: null, dps: null, b0: null, gear: null, pts: [] }; stop = false; bump();
      (async () => { const r = await findBest({ SE, profile: prof[o.build], o, say: hear, stopped: () => stop, clearStop: () => { stop = false }, clock: elapsed, sim }); r.id = id; r.date = new Date().toISOString(); keep(r); mem = r; bump({ phase: 'done' }) })().catch(e => bump({ phase: 'error', error: String(e && e.message || e) }));
      return {} },
    pause() { if (S.phase === 'running') { bump({ phase: 'paused', pause_at: performance.now() }); halt?.() } },
    resume() { if (S.phase === 'paused') { S.paused += performance.now() - S.pause_at; bump({ phase: 'running', pause_at: null }); go?.() } },
    stop() { if (!['running', 'paused'].includes(S.phase)) return; if (S.pause_at) S.paused += performance.now() - S.pause_at; stop = true; bump({ phase: 'stopping', pause_at: null }); halt?.(); go?.() },
    count: () => runs().length,
    clear() { try { localStorage.removeItem(RUNS) } catch { return false } return true },
    result(id) { return mem?.id === id ? mem : this.run(id) },
  };
})();

