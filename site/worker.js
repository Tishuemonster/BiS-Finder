/* Runs one batch of sims with SimulationCraft, inside the browser tab. Ending this worker ends SimC. */
/* engine.js puts SimC's own code (simc.js) in front of this file, so nothing is loaded from the website during a search. */
onmessage = async ({ data: { wasm, simcUrl, input, threads } }) => {
  const log = []; let line = '', last = 0;
  const put = c => {                          /* SimC redraws its progress on one line, so read it letter by letter */
    if (c === null) return; if (c === 10 || c === 13) { if (line.trim() && !/ \d+\/\d+ \[/.test(line)) { log.push(line); if (log.length > 400) log.splice(100, 100) } line = ''; return }
    line += String.fromCharCode(c & 255); if (c === 91) { const m = / (\d+)\/(\d+) \[$/.exec(line); if (m && +m[1] !== last) { last = +m[1]; postMessage({ at: last }) } } if (line.length > 4000) line = line.slice(-2000) };
  try {
    const M = await createSimc({ mainScriptUrlOrBlob: simcUrl, pool: threads + 2, stdout: put, stderr: put,
      instantiateWasm: (imports, ok) => { WebAssembly.instantiate(wasm, imports).then(i => ok(i, wasm), e => postMessage({ error: String(e) })); return {} } });
    M.FS.writeFile('/in.simc', input); let code = 0;
    try { code = M.callMain(['/in.simc', 'threads=' + threads, 'json2=/o.json']) } catch (x) { if (x && x.name === 'ExitStatus') code = x.status; else throw x }
    let json; try { json = JSON.parse(M.FS.readFile('/o.json', { encoding: 'utf8' })) } catch { throw new Error('SimC stopped (code ' + code + ')') }
    postMessage({ done: { json: { version: json.version, git_revision: json.git_revision, sim: { players: [{ collected_data: { dps: json.sim.players[0].collected_data.dps } }], profilesets: { results: json.sim.profilesets?.results || [] } } }, log } });
  } catch (x) { postMessage({ error: String(x && x.message || x) + '\n' + log.slice(-15).join('\n') }) }
};
