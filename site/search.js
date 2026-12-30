/* The gear search. Same steps and rules as the first version (bis.py), now in the browser.
   It knows nothing about the page or about how SimC runs:
     sim(input, count, onProgress) runs one batch and returns SimC's result
     say(message) reports progress */
class Stopped extends Error {}
async function findBest({ SE, profile, o, sim: runSim, say, stopped = () => false, clearStop = () => {}, chunk = 128, clock = () => 0 }) {
  const GEAR = 'head neck shoulders back chest wrists hands waist legs feet finger1 finger2 trinket1 trinket2 main_hand'.split(' '), USE = ['flask', 'potion'], SLOTS = [...GEAR, ...USE];
  const CRAFT_STATS = ['32/36', '32/40', '32/49', '36/40', '36/49', '40/49'], STAT = { 32: 'Crit', 36: 'Haste', 40: 'Vers', 49: 'Mastery' };
  const EMB_SLOTS = { gemstone_bandolier: ['wrists'], focusing_iris: ['finger1', 'finger2'], arcanoweave: ['wrists', 'waist', 'feet'], adorned_fang: ['wrists'] };
  const [ROUGH, MID, FINE] = o.prec === 'quick' ? [.7, .35, .15] : [.3, .12, .05];
  const title = s => s.replace(/_/g, ' ').toLowerCase().replace(/(^|[^a-z])([a-z])/g, (m, a, b) => a + b.toUpperCase()), sum = a => a.reduce((x, y) => x + y, 0);
  const has = (x, k) => Object.prototype.hasOwnProperty.call(x, k), fromSlot = new RegExp('^(' + SLOTS.join('|') + '|off_hand)=');

  /* ---- the baseline profile ---- */
  const lines = profile.replace(/\r?\n$/, '').split(/\r?\n/);
  const parse = l => { const i = l.indexOf('='), p = l.trim().slice(i + 1).split(','), kv = {}; p.slice(1).forEach(x => { const j = x.indexOf('='); kv[x.slice(0, j)] = x.slice(j + 1) }); return [l.slice(0, i), { name: title(p[0]), kv }] };
  const start = {}; for (const l of lines) if (new RegExp('^(' + GEAR.join('|') + ')=').test(l)) { const [s, it] = parse(l); start[s] = it }
  for (const u of USE) { const v = lines.find(l => l.startsWith(u + '=')).slice(u.length + 1).trim(); start[u] = { name: v, kv: { id: v } } }
  let base = lines.filter(l => !fromSlot.test(l)).map(l => l.startsWith('food=') ? 'food=' + SE.consumables.food : l);
  const OM = SE.omnium_runes, ro = base.find(l => l.startsWith('omnium_talents=')), RUNES = ro ? ro.slice(15).trim().split('/') : [];
  for (const [n, i] of Object.entries(OM.everyone)) if (!RUNES.includes(n) && !RUNES.some(x => x.split(':')[0] === String(i))) RUNES.push(n);
  base = base.filter(l => !l.startsWith('omnium_talents=')); base.splice(1 + base.findIndex(l => l.startsWith('talents=')), 0, 'omnium_talents=' + RUNES.join('/'));
  const lack = SLOTS.filter(s => !start[s]); if (lack.length) throw new Error('The profile is missing: ' + lack.join(', '));

  /* ---- loot ---- */
  const crafted = SE.crafted.map(c => ({ ...c, source: 'Crafted' })), NAME = {}; for (const i of [...SE.items, ...crafted]) NAME[i.id] = i;
  const OFF = o.off, TIER = {}; for (const [s, i] of Object.entries(SE.tier)) TIER[s] = String(i);
  if (new Set(Object.values(NAME).map(i => i.source)).size <= OFF.length) throw new Error('Every loot source is turned off. Leave at least one on.');
  const origin = it => NAME[it.kv.redirected_base_stats ?? it.kv.id], bon = it => (it.kv.bonus_id || '').split('/').filter(Boolean), slot0 = s => s.replace(/[12]$/, '');
  for (const s of GEAR) { const it = start[s], h = bon(it), add = (origin(it)?.bonus || []).map(String).filter(b => !h.includes(b)); if (add.length) it.kv.bonus_id = [...h, ...add].join('/') }
  const ADD = {}; for (const [s, b] of Object.entries(SE.add_socket)) ADD[s] = String(b);
  const DECO = {}; for (const s of SLOTS) { DECO[s] = {}; for (const x of ['gem_id', 'enchant_id', 'enchant']) if (has(start[s].kv, x)) DECO[s][x] = start[s].kv[x] }
  const sockets = (s, i) => {               /* [number of sockets, add-a-socket code]. Dropped: built-in + 1 added. Crafted: 1 in total. */
    if (!has(ADD, slot0(s))) return [0, null];
    if (i && i.built_in_sockets == null) throw new Error('season.json does not say how many sockets ' + i.name + ' has.');
    const n = i ? i.built_in_sockets : 0; return n && i.source === 'Crafted' ? [n, null] : [n + 1, ADD[slot0(s)]] };
  for (const s of GEAR) {                   /* SimC's profiles are not all written the same way: use one set of codes */
    const k = start[s].kv; let h = bon(start[s]); const nm = k.embellishment; delete k.embellishment;
    if (nm) { const c = Object.entries(SE.embellishments).filter(([n]) => nm.includes(n)); if (c.length !== 1) throw new Error('Unknown embellishment in the baseline profile: ' + nm); h.push('8960', String(c[0][1])) }
    const [, code] = sockets(s, origin(start[s])); if (code && !h.includes(code)) h.unshift(code); if (h.length) k.bonus_id = h.join('/') }
  const mk = (s, name, id, il, bonus = [], i = null, extra = {}) => {
    const [n, code] = sockets(s, i), b = [...(code ? [code] : []), ...bonus.map(String)], kv = { id: String(id), ilevel: String(il) };
    for (const [k, v] of Object.entries(extra)) kv[k] = String(v); Object.assign(kv, DECO[s]);
    if (has(kv, 'gem_id')) kv.gem_id = Array(n).fill(kv.gem_id.split('/')[0]).join('/'); if (b.length) kv.bonus_id = b.join('/'); return { name, kv } };
  const text = (s, it) => USE.includes(s) ? s + '=' + it.kv.id : s + '=,' + Object.entries(it.kv).map(([k, v]) => k + '=' + v).join(',');
  const keys = new WeakMap, key = it => { let k = keys.get(it); if (k == null) { k = Object.entries(it.kv).map(([a, v]) => a + '=' + (a === 'bonus_id' ? v.split('/').sort().join('/') : v)).sort().join(); keys.set(it, k) } return k };
  const ids = it => it.kv.id, emb = it => Object.entries(SE.embellishments).filter(([, b]) => bon(it).includes(String(b))).map(([n]) => n), istier = (s, it) => has(TIER, s) && ids(it) === TIER[s];
  const legal = g => sum(Object.keys(TIER).map(s => +!istier(s, g[s]))) <= 1 /* the 4-piece bonus is always on */
    && ids(g.finger1) !== ids(g.finger2) && ids(g.trinket1) !== ids(g.trinket2) && sum(SLOTS.map(s => emb(g[s]).length)) <= 2;

  const CAND = {}, CRAFT = {}; for (const s of SLOTS) { CAND[s] = []; CRAFT[s] = [] }
  for (const u of USE) CAND[u] = SE.consumables[u].map(v => ({ name: v, kv: { id: v } }));
  const places = i => ['finger', 'trinket'].includes(i.slot) ? [i.slot + '1', i.slot + '2'] : [i.slot];
  for (const i of SE.items) if (!OFF.includes(i.source)) for (const s of places(i))  /* the Catalyst keeps stats, sockets and effects, so in a tier slot every drop is simmed as tier */
    CAND[s].push(has(TIER, s) ? mk(s, i.name + ' (catalyze)', TIER[s], i.ilevel, i.bonus, i, { redirected_base_stats: i.id }) : mk(s, i.name, i.id, i.ilevel, i.bonus, i));
  for (const s of Object.keys(TIER)) CAND[s].push(mk(s, 'Tier drop', TIER[s], SE.tier_token_ilevel));
  if (!OFF.includes('Crafted')) for (const c of crafted) for (const s of places(c)) for (const st of CRAFT_STATS) {
    const lab = `${c.name} [${st.split('/').map(x => STAT[x]).join('/')}]`;
    for (const [e, ok] of Object.entries(EMB_SLOTS)) if (ok.includes(s)) CRAFT[s].push(mk(s, lab + ' + ' + e, c.id, c.ilevel, ['8960', SE.embellishments[e]], c, { crafted_stats: st }));
    CAND[s].push(mk(s, lab, c.id, c.ilevel, [], c, { crafted_stats: st })) }

  /* the baseline wears gear from every source: take off what comes from a source that is turned off */
  const begin = { ...start }, KEPT = [], twin = { finger1: 'finger2', finger2: 'finger1', trinket1: 'trinket2', trinket2: 'trinket1' };
  for (const s of GEAR) { const i = origin(start[s]); if (!i || !OFF.includes(i.source)) continue;
    const can = CAND[s].filter(c => (!has(TIER, s) || istier(s, c)) && !(twin[s] && ids(c) === ids(begin[twin[s]])));
    if (can.length) begin[s] = can.reduce((a, c) => +c.kv.ilevel > +a.kv.ilevel ? c : a); else KEPT.push(s) }

  /* ---- running sims ---- */
  const WARN = new Set; let SIMS = 0, VERSION = '?', SPAN = [0, 1], WHERE = null, STEP = 0, BEST = begin;
  if (RUNES.length !== OM.count) WARN.add(`CHECK THE RUNES: this search used ${RUNES.length} Omnium runes, but a full folio has ${OM.count}. The DPS is not right.`);
  const sim = async (sets, err) => {        /* the first set is the reference. Returns [dps, error] for each */
    const out = [], ref = sets[0], total = sets.length;
    for (let i = 1; i === 1 || i < total; i += chunk) {
      const part = sets.slice(i, i + chunk), L = [...base, ...SLOTS.map(s => text(s, ref[s])), 'target_error=' + err, 'iterations=200000', 'max_time=' + o.length, 'vary_combat_length=0.2', 'desired_targets=' + o.targets];
      part.forEach((g, n) => { const d = SLOTS.filter(s => key(g[s]) !== key(ref[s])); for (const s of d.length ? d : ['head']) L.push(`profileset."c${n + 1}"+=${text(s, g[s])}`) });
      if (stopped()) throw new Stopped;
      const r = await runSim(L.join('\n') + '\n', part.length + 1, n => { const k = i - 1 + n, [a, z] = SPAN; say({ t: 'prog', f: a + (z - a) * (k - 1) / total, sims: SIMS + n, slot: WHERE ? WHERE[Math.min(k - 1, WHERE.length - 1)] : null }) });
      if (stopped()) throw new Stopped;
      for (const l of r.log) if (/unknown|unsupported|not implemented|ignoring|invalid/i.test(l)) WARN.add(l.trim().replace(/\d{2}:\d{2}:\d{2}\S*/g, '').slice(0, 200));
      VERSION = `${r.json.version} git ${r.json.git_revision ?? '?'}`; const d = r.json.sim.players[0].collected_data.dps, got = {};
      for (const x of r.json.sim.profilesets?.results || []) got[x.name] = x;
      if (i === 1) out.push([d.mean, (d.mean_std_dev || 0) * 1.96]);
      part.forEach((g, n) => { const x = got['c' + (n + 1)]; if (!x) throw new Error('SimC did not return a result for every set.'); out.push([x.mean, x.mean_error ?? (x.mean_stddev || 0) * 1.96]) });
      SIMS += part.length + (i === 1) }
    return out };

  /* ---- items in words, for the page ---- */
  const NM = SE.names;
  const info = (s, it) => { const changed = key(it) !== key(start[s]), k = it.kv;
    if (USE.includes(s)) { const d = { n: NM.consumables[k.id] ?? title(it.name), changed }, i = SE.consumable_item_ids[k.id]; if (i) d.id = d.icon = i; return d }
    const i = origin(it), tier = istier(s, it), d = { il: +k.ilevel, changed };
    if (i) Object.assign(d, { n: i.name, id: i.id, src: i.source }); else Object.assign(d, { n: tier ? 'Tier drop' : it.name, id: +k.id, src: 'Raid' });
    d.icon = +k.id; if (tier) d[i ? 'cat' : 'tok'] = 1; if (k.crafted_stats) d.stats = k.crafted_stats.split('/').map(x => STAT[x]).join('/');
    const e = emb(it); if (e.length) d.emb = e.map(x => NM.embellishments[x] ?? x).join(', '); if (k.gem_id) d.gems = k.gem_id.split('/').map(g => NM.gems[g] ?? 'Gem ' + g);
    const en = k.enchant_id ?? k.enchant; if (en) { d.enchant = NM.enchants[en] ?? en; d.choice = SE.your_choice_enchants.includes(en) }
    if (KEPT.includes(s) && !changed) d.kept = 1; if (i?.effect === 'missing') d.miss = 1; return d };
  const board = g => Object.fromEntries(SLOTS.map(s => [s, info(s, g[s])]));

  /* ---- the search ---- */
  const swap = (g, c) => ({ ...g, ...c }), desc = f => (a, b) => f(b) - f(a), range = n => [...Array(n).keys()];
  const combos = (a, n) => n === 0 ? [[]] : a.flatMap((x, i) => combos(a.slice(i + 1), n - 1).map(c => [x, ...c])), product = L => L.reduce((o, l) => o.flatMap(p => l.map(x => [...p, x])), [[]]);
  const uniq = sets => { const seen = new Set; return sets.filter(g => { const k = SLOTS.map(s => key(g[s])).join('|'); if (seen.has(k) || !legal(g)) return false; seen.add(k); return true }) };
  const step = (i, where = null, span = [0, 1]) => { STEP = i; SPAN = span; WHERE = where; say({ t: 'step', i }) };
  const best = async (cur, sets, keep, span = [0, 1]) => {   /* rough sim everything, re-sim the best few precisely, change only if clearly ahead */
    WHERE = null; const at = (a, z) => [span[0] + (span[1] - span[0]) * a, span[0] + (span[1] - span[0]) * z]; sets = uniq([cur, ...sets]);
    if (sets.length === 1) { say({ t: 'done', i: STEP, gain: 0 }); return cur }
    SPAN = at(0, .6); const r = await sim(sets, ROUGH); let ord = range(sets.length).slice(1).sort(desc(i => r[i][0])).slice(0, keep * 3);
    if (ord.length > keep) { SPAN = at(.6, .8); const m = await sim([cur, ...ord.map(i => sets[i])], MID); ord = range(m.length).slice(1).sort(desc(i => m[i][0])).slice(0, keep).map(i => ord[i - 1]) }
    SPAN = at(.8, 1); const fin = [cur, ...ord.map(i => sets[i])], q = await sim(fin, FINE); let b = 0; q.forEach((x, i) => { if (x[0] > q[b][0]) b = i });
    const gain = q[b][0] - q[0][0], ok = b && gain > Math.hypot(q[b][1], q[0][1]);
    if (ok) { BEST = fin[b]; say({ t: 'set', gain, gear: board(BEST) }) } say({ t: 'done', i: STEP, gain: ok ? Math.round(gain) : 0 }); return ok ? fin[b] : cur };
  const search = async cur => { let top;
    for (let rnd = 1; rnd < 9; rnd++) { const before = cur; say({ t: 'round', n: rnd });
      /* 1. every item in every slot, one at a time */
      const S = SLOTS.flatMap(s => [...CAND[s], ...CRAFT[s]].map(c => [s, swap(cur, { [s]: c })])).filter(([, g]) => legal(g)); step(0, [S[0][0], ...S.map(x => x[0])]);
      const r = await sim([cur, ...S.map(x => x[1])], ROUGH), b0 = r[0][0]; say({ t: 'done', i: 0, gain: null }); top = {}; for (const s of SLOTS) top[s] = [];
      S.forEach(([s, g], i) => top[s].push([r[i + 1][0] - b0, g[s]])); for (const s of SLOTS) top[s] = top[s].sort(desc(x => x[0])).filter(x => key(x[1]) !== key(cur[s]));
      /* 2. the best few swaps, in every mix, with every flask */
      const good = SLOTS.flatMap(s => top[s].slice(0, 2).filter(x => x[0] > -.001 * b0).map(([d, it]) => [d, s, it])).sort(desc(x => x[0])).slice(0, 9);
      let mixes = [1, 2, 3, 4, 5].flatMap(n => combos(good, n).filter(c => new Set(c.map(x => x[1])).size === n).map(c => swap(cur, Object.fromEntries(c.map(([, s, it]) => [s, it])))));
      mixes = [cur, ...mixes].flatMap(m => CAND.flask.map(f => swap(m, { flask: f }))); step(1); cur = await best(cur, mixes, 8);
      step(2); cur = await best(cur, CAND.flask.flatMap(f => CAND.potion.map(p => swap(cur, { flask: f, potion: p }))), 6);
      /* 3. tier layout: which one slot is not tier */
      const c3 = cur, pick = (s, t) => [...top[s].map(x => x[1]).filter(it => istier(s, it) === t).slice(0, 3), ...(istier(s, c3[s]) === t ? [c3[s]] : [])], T5 = Object.keys(TIER);
      const lay = [null, ...T5].flatMap(off => product(T5.map(s => pick(s, s !== off).slice(0, s !== off ? 1 : 3).map(it => [s, it]))).map(c => swap(c3, Object.fromEntries(c)))); step(3); cur = await best(cur, lay, 8);
      /* 4. trinket pairs with weapons, then ring pairs */
      const pool = (a, b, n) => { const seen = new Set, out = []; for (const it of [cur[a], cur[b], ...[...top[a].slice(0, n * 2), ...top[b].slice(0, n * 2)].sort(desc(x => x[0])).map(x => x[1])]) { const k = ids(it) + (it.kv.crafted_stats || ''); if (!seen.has(k)) { seen.add(k); out.push(it) } } return out.slice(0, n) };
      const W = [cur.main_hand, ...top.main_hand.slice(0, 2).map(x => x[1])], T = pool('trinket1', 'trinket2', 8); step(4); const c4 = cur; cur = await best(cur, combos(T, 2).flatMap(([a, b]) => W.map(w => swap(c4, { trinket1: a, trinket2: b, main_hand: w }))), 8);
      const R = pool('finger1', 'finger2', 8), c5 = cur; step(5); cur = await best(cur, combos(R, 2).map(([a, b]) => swap(c5, { finger1: a, finger2: b })), 8);
      /* 5. embellishments: take them all off, then try every legal pair of placements */
      step(6, null, [0, .3]); const bare = { ...cur };
      for (const s of SLOTS) if (emb(cur[s]).length) { const alt = top[s].map(x => x[1]).find(i => !emb(i).length && SLOTS.every(z => z === s || ids(i) !== ids(cur[z]))); if (alt) bare[s] = alt }
      const solo = SLOTS.flatMap(s => CRAFT[s].map(c => [s, c])), q = await sim([bare, ...solo.map(([s, c]) => swap(bare, { [s]: c }))], ROUGH), perf = new Map;
      solo.forEach(([s, c], i) => { const k = s + '|' + emb(c)[0]; if (!perf.has(k)) perf.set(k, []); perf.get(k).push([q[i + 1][0], s, c]) });
      const opts = [...perf.values()].flatMap(v => v.sort(desc(x => x[0])).slice(0, 2).map(x => [x[1], x[2]]));
      cur = await best(cur, [bare, ...opts.map(([s, c]) => swap(bare, { [s]: c })), ...combos(opts, 2).filter(([a, b]) => a[0] !== b[0]).map(([a, b]) => swap(bare, { [a[0]]: a[1], [b[0]]: b[1] }))], 8, [.3, 1]);
      if (SLOTS.every(s => key(cur[s]) === key(before[s]))) break }
    return [cur, top] };

  if (!legal(begin)) throw new Error('The baseline gear breaks the rules.');
  let final, top = null, early = false; say({ t: 'begin', gear: board(begin) });
  try { const a = await sim([start, begin], FINE); say({ t: 'base', b0: a[0][0], dps: a[1][0], gear: board(begin) }); [final, top] = await search(begin) }
  catch (e) { if (!(e instanceof Stopped)) throw e; early = true; final = BEST; clearStop() }
  for (const [a, b] of [['finger1', 'finger2'], ['trinket1', 'trinket2']])      /* the same two items in the other order is not a change */
    if (key(final[a]) !== key(start[a]) && (key(final[a]) === key(start[b]) || key(final[b]) === key(start[a]))) { final = swap(final, { [a]: final[b], [b]: final[a] }); if (top) [top[a], top[b]] = [top[b], top[a]] }
  SPAN = [0, 1]; WHERE = null; say({ t: 'final' }); const [[b0], [b1, e1]] = await sim([start, final], FINE);
  const noise = ROUGH / 100 * b1 * 1.4, alts = {};
  for (const s of SLOTS) { const seen = new Set([info(s, final[s]).n]); alts[s] = []; for (const [n, x] of top ? top[s] : []) { const v = info(s, x); if (!seen.has(v.n) && alts[s].length < 3) { seen.add(v.n); alts[s].push({ ...v, d: Math.round(n), close: n > -noise }) } } }
  const T5 = Object.keys(TIER), tok = sum(T5.map(s => +(istier(s, final[s]) && !origin(final[s])))), cat = sum(T5.map(s => +istier(s, final[s]))) - tok;
  return { format: 1, season: SE.season, simc: VERSION, spec: 'blood', hero: o.build, talents: base.find(l => l.startsWith('talents=')).slice(8), runes: RUNES, targets: o.targets, length: o.length, quick: o.prec === 'quick', off: OFF,
    dps: b1, err: e1, base_dps: b0, sims: SIMS, minutes: Math.round(clock() / 6) / 10, early, noise, gear: board(final), baseline: board(start), alts, kept: KEPT.filter(s => key(final[s]) === key(start[s])), tier: { drops: tok, catalyze: cat },
    warnings: [...WARN].sort().slice(0, 20), paste: [...base.filter(l => l && !/^(#|actions)/.test(l)), ...SLOTS.map(s => text(s, final[s]))].join('\n') };
}
if (typeof module !== 'undefined') module.exports = { findBest, Stopped };
