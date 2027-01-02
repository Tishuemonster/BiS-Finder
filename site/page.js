/* Everything the visitor sees and clicks. The search itself is in search.js, and engine.js runs it.
   Anything that comes from a file, from SimC or from storage goes through safe() before it is put on the page. */
{
  const byId = (id) => document.getElementById(id);
  const safe = (text) => String(text).replace(/[&<>"']/g, (character) => `&#${character.charCodeAt()};`);
  const whole = (number) => Math.round(number).toLocaleString('en-US');
  const minutesSeconds = (seconds) =>
    `${Math.floor(seconds / 60)}:${String(Math.round(seconds % 60)).padStart(2, '0')}`;
  const plural = (count, one, many) => (count === 1 ? one : many);

  /* ---------- names ---------- */

  const SLOT_NAMES = {
    head: 'Head',
    neck: 'Neck',
    shoulders: 'Shoulders',
    back: 'Back',
    chest: 'Chest',
    wrists: 'Wrists',
    hands: 'Hands',
    waist: 'Waist',
    legs: 'Legs',
    feet: 'Feet',
    finger1: 'Ring 1',
    finger2: 'Ring 2',
    trinket1: 'Trinket 1',
    trinket2: 'Trinket 2',
    main_hand: 'Weapon',
    off_hand: 'Off hand',
    flask: 'Flask',
    potion: 'Potion',
    runes: 'Stat rune',
    weapon_enchant: 'Weapon enchant',
    gems: 'Gems',
  };
  /* The sides are like the character sheet in the game, with the weapons at the bottom left. A spec without an
     off hand has no "off_hand" in its gear, and then the page does not show that slot. */
  const LEFT_SLOTS = ['head', 'neck', 'shoulders', 'back', 'chest', 'wrists', 'main_hand', 'off_hand'];
  const RIGHT_SLOTS = ['hands', 'waist', 'legs', 'feet', 'finger1', 'finger2', 'trinket1', 'trinket2'];
  /* these are not gear, so they are below it */
  const EXTRA_SLOTS = ['flask', 'potion', 'runes', 'weapon_enchant', 'gems'];
  const ALL_SLOTS = [...LEFT_SLOTS, ...RIGHT_SLOTS, ...EXTRA_SLOTS];

  /* A result, or the settings of a search. Everything from before version 0.14 is Blood. */
  const specOf = ({ spec }) => setup.specs[spec] || setup.specs.blood;
  const buildName = (spec, build, isOwn) =>
    (spec.builds.find(({ id }) => id === build)?.name || '') + (isOwn ? ' with your talents' : '');
  const raceName = (id) => setup.races.find((race) => race.id === id)?.name || '';
  /* results from before version 0.9 only have the race of SimC's profile, in the text for Raidbots */
  const raceOfResult = ({ race, paste }) => raceName(race || /^race=(\w+)/m.exec(paste)?.[1]);
  const fightName = (enemies) => (enemies === 1 ? 'Single target' : enemies + ' enemies');

  /* ---------- our own drawings (no game pictures) ---------- */

  const drawing = (shapes) => `<svg viewBox="0 0 24 24">${shapes}</svg>`;
  const lineDrawing = (path) =>
    `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="${path}"/></svg>`;
  const SHIELD = 'M12 2 20.500 5v6.500c0 5-3.500 8.500-8.500 10.500-5-2-8.500-5.500-8.500-10.500V5Z';

  const CONSUMABLE_DRAWINGS = {
    flask: lineDrawing('M9 3h6M10 3v6L5 19q-1 2 2 2h10q3 0 2-2L14 9V3M8 15h8'),
    potion: lineDrawing('M10 3h4v5a7 7 0 1 1-4 0zM6 15h12'),
    weapon_enchant: lineDrawing('M5 21l3-3M6 15l3 3M8 16 19 5V3h-2L6 14M18 12v4M16 14h4M8 4v4M6 6h4'),
    runes: lineDrawing('M12 2 20 8v8l-8 6-8-6V8zM12 7v10M12 7l4 4M12 12l-4 4'),
    gems: lineDrawing('M7 4h10l4 6-9 11L3 10zM3 10h18M12 21 8 10l4-6 4 6z'),
  };
  const TANK_DRAWINGS = {
    drop: drawing(
      '<path d="M12 1.500C9.500 6 5 10.800 5 15.500a7 7 0 0 0 14 0C19 10.800 14.500 6 12 1.500Z"/>' +
        '<path d="M8.300 15.500a3.700 3.700 0 0 0 3.200 3.700" fill="none" stroke="#7d1226" stroke-width="1.600" stroke-linecap="round"/>',
    ),
    blades: drawing(
      '<path d="M3 2c-1.500 8 1.500 15.500 7.800 20C7.500 15 7 9 9.500 3.500 7 5 4.800 4.500 3 2Z"/>' +
        '<path d="M21 2c1.500 8-1.500 15.500-7.800 20C16.500 15 17 9 14.500 3.500 17 5 19.200 4.500 21 2Z"/>',
    ),
    paw: drawing(
      '<path d="M12 11c3.500 0 6.500 3.300 6.500 6.600 0 2.200-1.600 3.400-3.400 3.400-1.200 0-2-.6-3.100-.6s-1.900.6-3.100.6c-1.800 0-3.400-1.200-3.400-3.400C5.500 14.300 8.500 11 12 11Z"/>' +
        '<ellipse cx="4" cy="10.500" rx="2" ry="2.900"/><ellipse cx="9" cy="6" rx="2.100" ry="3.200"/>' +
        '<ellipse cx="15" cy="6" rx="2.100" ry="3.200"/><ellipse cx="20" cy="10.500" rx="2" ry="2.900"/>',
    ),
    mug: drawing(
      '<path d="M4 9h12v11a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2Z"/>' +
        '<path d="M16 11.500h2a2.500 2.500 0 0 1 2.500 2.500v2.500A2.500 2.500 0 0 1 18 19h-2" fill="none" stroke="var(--c)" stroke-width="2"/>' +
        '<path d="M3 8a3 3 0 0 1 3-4 4 4 0 0 1 7-.5A3 3 0 0 1 17 8Z"/>',
    ),
    star: drawing(
      `<path fill-rule="evenodd" d="${SHIELD}M12 6l1.500 4 4 1.500-4 1.500-1.500 4-1.500-4-4-1.500 4-1.500Z"/>`,
    ),
    split: drawing(
      `<path fill-rule="evenodd" d="${SHIELD}M12 4.300v15.500c-3.900-1.800-6.500-4.400-6.500-8.300v-5Z"/>`,
    ),
  };

  /* items without a drawing show the first letters of their name */
  function initials(name) {
    const words = name.split(/\s+/).filter((word) => /^[A-Z]/.test(word));
    return words
      .slice(0, 2)
      .map((word) => word[0])
      .join('');
  }
  const icon = (name, picture) =>
    `<span class="ic" aria-hidden="true">${picture || safe(initials(name))}</span>`;

  /* ---------- the row of tanks ---------- */

  const TANKS = [
    { id: 'blood', name: 'Blood Death Knight', picture: 'drop', color: '#ff5c74' },
    { id: 'vengeance', name: 'Vengeance Demon Hunter', picture: 'blades', color: '#c46be0' },
    { id: 'guardian', name: 'Guardian Druid', picture: 'paw', color: '#ff7c0a' },
    { id: 'brewmaster', name: 'Brewmaster Monk', picture: 'mug', color: '#00ff98' },
    { id: 'protection_paladin', name: 'Protection Paladin', picture: 'star', color: '#f48cba' },
    { id: 'protection_warrior', name: 'Protection Warrior', picture: 'split', color: '#c69b6d' },
  ];

  /* The tank that the page is about: the one of the search or result on the page, or else the chosen one. */
  function shownTank() {
    if (view === 'run') return run.settings.spec;
    if (view === 'res' || view === 'batch') return TANKS.find(({ id }) => id === result.spec)?.id || 'blood';
    return choices.spec;
  }

  /* The colors of the page follow the tank, see style.css. */
  function drawTanks() {
    const shownId = shownTank();
    if (shownId) document.documentElement.dataset.tank = shownId;
    else delete document.documentElement.dataset.tank;
    const isLocked = Boolean(isBusy());
    const isChoosing = !shownId && view === 'setup';
    byId('tanks').classList.toggle('choosing', isChoosing);
    const title = isChoosing ? '<h1>Pick your tank</h1>' : '';
    const buttons = TANKS.map(({ id, name, picture, color }) => {
      const drawn = icon(name, TANK_DRAWINGS[picture]);
      if (id === shownId)
        return `<button class="on" data-tank="${id}" aria-pressed="true" ${isLocked ? 'aria-disabled="true"' : ''}>${drawn}<span>${name}</span></button>`;
      const isReady = Boolean(setup.specs[id]);
      const note = isReady ? (isLocked ? 'Wait for the search' : 'Ready') : 'Coming later';
      return `<button class="off${isReady ? ' ready' : ''}" data-tank="${id}" data-color="${color}" aria-pressed="false" ${isReady && !isLocked ? '' : 'aria-disabled="true"'}>${drawn}<span><b>${name}</b><span>${note}</span></span></button>`;
    });
    byId('tanks').innerHTML = title + buttons.join('');
    /* the security settings do not allow styles inside the text, so the colors are set here */
    for (const button of document.querySelectorAll('#tanks [data-color]'))
      button.style.setProperty('--c', button.dataset.color);
  }

  /* Another tank keeps the fight and the loot sources. Race and talents may not fit it, so those are cleared. */
  function pickTank(id) {
    if (!setup.specs[id] || choices.spec === id) return;
    if (!choices.spec) choices.off = new Set(setup.specs[id].off);
    Object.assign(choices, {
      spec: id,
      race: null,
      build: setup.specs[id].builds.find(({ isInSimc }) => isInSimc).id,
    });
    byId('own-t').value = '';
    readOwnTalents();
    drawPickers();
    drawSources();
    prepareRaces();
    drawRaceNote();
  }

  function onTankClick(event) {
    const button = event.target.closest('button');
    if (!button || button.getAttribute('aria-disabled')) return;
    const { tank } = button.dataset;
    Engine.cancelTask();
    pickTank(tank);
    show('setup');
    /* drawing the buttons again loses the keyboard position, so put it back */
    byId('tanks').querySelector(`[data-tank=${tank}]`).focus({ preventScroll: true });
  }

  /* ---------- setup ---------- */

  let setup = { specs: {}, races: [], last: null }; /* filled in by Engine.setup() */
  const NO_SPEC = { name: '', builds: [], sources: [], races: [], unusedRacials: {}, talents: {} };
  const chosenSpec = () => setup.specs[choices.spec] || NO_SPEC;
  const choices = { spec: null, race: null, build: null, prec: 'quick', cpu: 'balanced', off: new Set() };
  const fight = { enemies: 1, seconds: 300 };
  const isValid = { enemies: true, seconds: true, runs: true };
  let runCount = 1;
  let own = { error: 'Paste your talent string' }; /* what readTalents() says about the pasted talents */
  const usesOwn = () => choices.build === 'mine';

  /* A row of buttons where one is chosen. Options with a "group" get its name above them. */
  function drawPicker(id, choice, options) {
    const draw = () => {
      const button = ({ value, title, text, missing }) =>
        `<button class="btn pick${missing ? ' missing' : ''}" data-value="${value}" ${missing ? 'disabled' : ''} aria-pressed="${choices[choice] === value}">${title}<small class="m">${text}</small></button>`;
      const groups = Map.groupBy(options, ({ group = '' }) => group);
      byId(id).innerHTML = [...groups]
        .map(([group, list]) => {
          const buttons = list.map(button).join('');
          return group
            ? `<div class="pick-g" role="group" aria-label="${group}" data-count="${list.length}"><h3>${group}</h3><div>${buttons}</div></div>`
            : buttons;
        })
        .join('');
    };
    draw();
    byId(id).onclick = (event) => {
      const button = event.target.closest('button');
      if (!button || button.disabled) return;
      choices[choice] = button.dataset.value;
      draw();
      /* drawing the buttons again loses the keyboard position, so put it back */
      byId(id).querySelector('[aria-pressed=true]').focus();
      drawSummary();
    };
  }

  /* "5" means 5 minutes, "4:30" means 4 minutes and 30 seconds */
  function readLength(text) {
    if (/^\s*\d+\s*$/.test(text)) return Number(text) * 60;
    const parts = /^\s*(\d+):(\d\d)\s*$/.exec(text);
    return parts ? Number(parts[1]) * 60 + Number(parts[2]) : null;
  }

  const allSources = () => chosenSpec().sources.flatMap(([, sources]) => sources);

  function whyNotReady() {
    if (!choices.spec) return 'Pick your tank to start';
    if (usesOwn() && own.error) return own.error;
    if (!isValid.enemies) return 'Enter 1 to 20 enemies';
    if (!isValid.seconds) return 'Enter a fight length from 0:30 to 30:00';
    if (!isValid.runs) return `Enter 1 to ${MAX_RUNS} runs`;
    if (!allSources().some(([source]) => !choices.off.has(source))) return 'Pick at least one loot source';
    if (!choices.race) return 'Pick your race to start';
    return '';
  }

  function drawSummary() {
    byId('own').hidden = !usesOwn();
    const problem = whyNotReady();
    const start = byId('start');
    start.disabled = Boolean(problem);
    start.style.opacity = problem ? 0.4 : 1;
    start.style.cursor = problem ? 'not-allowed' : '';
    byId('f-t').setAttribute('aria-invalid', !isValid.enemies);
    byId('f-l').setAttribute('aria-invalid', !isValid.seconds);
    byId('many').setAttribute('aria-invalid', !isValid.runs);
    drawManyRuns();
    if (problem) showInBar(problem);
    else
      byId('sum').innerHTML =
        `<b>${safe(raceName(choices.race))}</b>, <b>${safe(buildName(chosenSpec(), usesOwn() ? own.build : choices.build, usesOwn()))}</b>, <b>${fightName(fight.enemies)}</b>, <b>${minutesSeconds(fight.seconds)}</b>. ${choices.prec === 'quick' ? 'Quick' : 'Full'} search${runCount > 1 ? `, <b>${runCount} runs</b>` : ''}`;
  }

  /* A Full search takes about this many times as long as a Quick one. Quick minutes that are not known for a tank
     are guessed from the others. */
  const FULL_TAKES = 3.5;
  const GUESSED_MINUTES = 110;
  const MAX_SAVED = 20;
  function drawManyRuns() {
    const box = byId('many-w');
    box.hidden = !isValid.runs || runCount < 2;
    if (box.hidden) return;
    const { quickMinutes, quickGuess } = chosenSpec();
    const each =
      Number(quickMinutes || quickGuess || GUESSED_MINUTES) * (choices.prec === 'quick' ? 1 : FULL_TAKES);
    const hours = Math.round((each * runCount) / 60);
    const isGuess = !quickMinutes || choices.prec !== 'quick';
    const { results: saved, kept } = Engine.saved();
    const lost = Math.min(saved - kept, saved - kept + runCount - MAX_SAVED);
    box.innerHTML =
      `<b>${runCount} runs take about ${hours} hours on a fast desktop PC, and longer on others.</b> ` +
      (isGuess ? 'This is a guess, because it was not measured for this choice. ' : '') +
      'Keep your PC on and awake, and this page open. A Windows update can restart your PC in the middle.' +
      (lost > 0
        ? ` <b>Past runs keeps the newest ${MAX_SAVED}, so ${plural(lost, 'your oldest one', `your ${lost} oldest ones`)} will be deleted.</b> Mark the ones you want with "Keep" first.`
        : '');
  }
  const showInBar = (problem) => {
    byId('sum').innerHTML = `<b class="your">${safe(problem)}</b>`;
  };

  function drawSources() {
    byId('srcs').innerHTML = chosenSpec()
      .sources.map(([group, sources]) => {
        const boxes = sources.map(([source, count]) => {
          const hint = source === 'Delves' ? ' <span class="s m">(usually too low)</span>' : '';
          const checked = choices.off.has(source) ? '' : 'checked';
          return `<label><input type="checkbox" data-source="${safe(source)}" ${checked}><span>${safe(source)}${hint}</span><span class="n">${count}</span></label>`;
        });
        return `<div class="sg"><h3>${safe(group)}</h3><div class="src">${boxes.join('')}</div></div>`;
      })
      .join('');
    drawItemCount();
  }

  function drawItemCount() {
    const counts = allSources().map(([source, count]) => (choices.off.has(source) ? 0 : count));
    byId('pool').textContent = counts.reduce((total, count) => total + count, 0);
  }

  /* "begin" starts a new search or continues an old one */
  async function startWith(begin) {
    byId('start').disabled = true;
    byId('cont-y').disabled = true;
    byId('sum').textContent = 'Loading SimC. This takes a moment the first time.';
    const { error } = await begin();
    byId('cont-y').disabled = false;
    if (!error) return;
    drawSummary();
    showInBar(error);
  }
  const startSearch = () =>
    startWith(() =>
      Engine.start(
        {
          ...(usesOwn() ? { build: own.build, talents: own.talents } : { build: choices.build }),
          spec: choices.spec,
          race: choices.race,
          prec: choices.prec,
          cpu: choices.cpu,
          targets: fight.enemies,
          length: fight.seconds,
          off: [...choices.off],
        },
        runCount,
      ),
    );

  /* offers to continue a search that was running when the tab was closed */
  async function drawUnfinished() {
    byId('cont').hidden = true;
    byId('cont-old').hidden = true;
    const search = await Engine.unfinished();
    if (!search) return;
    if (search.outdated) {
      byId('cont-old').hidden = false;
      return;
    }
    const { spec, race, build, talents, targets, length, prec } = search.settings;
    const { batch } = search;
    const place = !batch
      ? ''
      : batch.nr > batch.count
        ? `All ${batch.count} runs are done, only comparing them is left. `
        : `Run ${batch.nr} of ${batch.count}. `;
    const kind = prec === 'quick' ? 'Quick' : 'Full';
    byId('cont-t').textContent =
      `${place}${specOf({ spec }).name}, ${raceName(race)}, ${buildName(specOf({ spec }), build, talents)}, ${fightName(targets)}, ${minutesSeconds(length)}. ${kind} search. ` +
      `About ${whole(search.sims)} gear sets tried in ${duration(search.elapsed)}, last saved ${dateAndTime(search.savedAt)}. ` +
      `If you start a new search, this one is deleted.`;
    byId('cont').hidden = false;
  }

  /* SimC never uses some races' damage ability, so their DPS is too low */
  function drawRaceNote() {
    const racial = chosenSpec().unusedRacials[choices.race];
    byId('race-n').hidden = !racial;
    byId('race-n').innerHTML = racial
      ? `<b>${safe(raceName(choices.race))} may come out a little too low.</b> SimC never uses the damage racial, ${safe(racial)}, in its rotation for ${safe(chosenSpec().name)}.`
      : '';
  }

  function prepareRaces() {
    makeRaceList({
      box: byId('race'),
      list: byId('race-list'),
      races: chosenSpec().races,
      onPick: (id) => {
        choices.race = id;
        drawRaceNote();
        drawSummary();
      },
    });
  }

  /* how long a Quick search takes. It is only known for tanks that were tried on a real PC. */
  function quickTime() {
    const { quickMinutes, quickGuess } = chosenSpec();
    return quickMinutes
      ? `About ${Number(quickMinutes)} minutes on a fast desktop PC. Varies a lot by processor`
      : `Probably about ${Number(quickGuess || GUESSED_MINUTES)} minutes on a fast desktop PC. Not measured for this tank yet`;
  }

  function drawPickers() {
    const { name, builds, profileSeason } = chosenSpec();
    const madeBy = profileSeason
      ? `Made by SimC for Season ${Number(profileSeason)}. It has none for this season yet`
      : 'Made by SimC';
    drawPicker('builds', 'build', [
      ...builds.map((build) => ({
        group: 'SimC&#39;s default builds',
        value: build.id,
        title: safe(build.name),
        text: build.isInSimc ? madeBy : 'SimC has no default build. Paste your own',
        missing: !build.isInSimc,
      })),
      { group: 'Your build', value: 'mine', title: 'Paste my own', text: `Any ${safe(name)} build` },
    ]);
    drawPicker('prec', 'prec', [
      {
        value: 'quick',
        title: 'Quick',
        text: quickTime(),
      },
      { value: 'full', title: 'Full', text: 'About 3 to 4 times as long, with a smaller margin of error' },
    ]);
    drawPicker('cpu', 'cpu', [
      { value: 'quiet', title: 'Quiet', text: 'About a quarter of your CPU' },
      { value: 'balanced', title: 'Balanced', text: 'About half of your CPU' },
      { value: 'full', title: 'Full', text: 'All of it. PC may feel slow' },
    ]);
  }

  function readOwnTalents() {
    const text = byId('own-t').value;
    own = readTalents(text, chosenSpec().talents);
    const isWrong = Boolean(own.error && text.trim());
    byId('own-t').setAttribute('aria-invalid', isWrong);
    byId('own-s').className = isWrong ? 's your' : 's m';
    byId('own-s').textContent = own.error
      ? isWrong
        ? own.error + '.'
        : ''
      : `${buildName(chosenSpec(), own.build)} talents.`;
  }

  function prepareSetup() {
    byId('tanks').onclick = onTankClick;
    byId('own-t').oninput = () => {
      readOwnTalents();
      drawSummary();
    };
    byId('f-t').value = fight.enemies;
    byId('f-l').value = minutesSeconds(fight.seconds);
    byId('f-t').oninput = (event) => {
      const enemies = Number(event.target.value);
      isValid.enemies = Number.isInteger(enemies) && enemies >= 1 && enemies <= 20;
      if (isValid.enemies) fight.enemies = enemies;
      drawSummary();
    };
    byId('f-l').oninput = (event) => {
      const seconds = readLength(event.target.value);
      isValid.seconds = seconds >= 30 && seconds <= 1800;
      if (isValid.seconds) fight.seconds = seconds;
      drawSummary();
    };
    byId('f-l').onchange = (event) => {
      if (isValid.seconds) event.target.value = minutesSeconds(fight.seconds);
    };
    byId('many').oninput = (event) => {
      const count = Number(event.target.value);
      isValid.runs = Number.isInteger(count) && count >= 1 && count <= MAX_RUNS;
      runCount = isValid.runs ? count : 1;
      drawSummary();
    };
    byId('srcs').onchange = (event) => {
      const { source } = event.target.dataset;
      if (event.target.checked) choices.off.delete(source);
      else choices.off.add(source);
      drawItemCount();
      drawSummary();
    };
    byId('start').onclick = startSearch;
    byId('cont-y').onclick = () => startWith(Engine.continueUnfinished);
  }

  /* ---------- the gear board (used while searching and for the result) ----------
     The short names of an item (n, il, src and so on) are explained in search.js, describe(). */

  function boardSlot(slot, item, withDetails, { showChanged, second, level, pick }) {
    const picture = CONSUMABLE_DRAWINGS[slot];
    const state = item.kept ? ' kept' : item.changed && showChanged ? ' new' : '';
    const marker = level ? `<span class="mk ${level}"></span>` : '';
    const facts = [
      marker + SLOT_NAMES[slot],
      item.il && Number(item.il),
      item.stats && safe(item.stats),
      item.cat && '<i class="cat">catalyze</i>',
      item.kept && 'baseline kept',
      pick && `<span class="your">${pick.close ? 'tie' : rounded(-pick.d) + ' lower'}</span>`,
    ].filter(Boolean);

    const extra = (text, title = text) => `<span class="ge" title="${safe(title)}">${safe(text)}</span>`;
    const extras = [];
    if (item.emb) extras.push(extra(item.emb));
    if (withDetails && item.gems) {
      for (const gem of new Set(item.gems)) {
        const count = item.gems.filter((other) => other === gem).length;
        extras.push(extra((count > 1 ? count + 'x ' : '') + gem.replace(/^Flawless | Eversong/g, ''), gem));
      }
    }
    if (withDetails && item.enchant && !item.choice) extras.push(extra(item.enchant));

    /* an item that is just as good looks just as important */
    const isTwo = Boolean(second);
    const secondFacts = isTwo
      ? [second.src, second.stats, second.emb].filter(Boolean).map(safe).join(', ') +
        (second.cat ? ', <i class="cat">catalyze</i>' : '')
      : '';
    const secondItem = isTwo
      ? `<span class="or">or</span>${icon(second.n)}<span class="also"><span class="nm">${safe(second.n)}</span><small>${secondFacts}</small></span>`
      : '';

    return `<button class="sl${picture ? ' con' : ''}${state}${isTwo ? ' twin' : ''}${pick ? ' mine' : ''}" data-slot="${slot}">${icon(item.n, picture)}<span><b>${safe(item.n)}</b><small>${facts.join(', ')}</small>${extras.join('')}</span>${secondItem}</button>`;
  }

  const ORB = `<div class="orb"><div class="fill"><svg viewBox="0 0 200 8" preserveAspectRatio="none"><path d="M0 8V4Q12.500 0 25 4T50 4T75 4T100 4T125 4T150 4T175 4T200 4V8Z"/></svg></div><div><strong class="n"></strong><span class="o1"></span><span class="o2 s"></span></div></div>`;

  function drawBoard(
    board,
    gear,
    withDetails,
    { showChanged = true, seconds = {}, levels = {}, mine = {}, below = '' } = {},
  ) {
    /* results from before version 0.10 have no runes */
    const column = (slots) =>
      slots
        .filter((slot) => gear[slot])
        .map((slot) =>
          boardSlot(slot, gear[slot], withDetails, {
            showChanged,
            second: seconds[slot],
            level: levels[slot],
            pick: mine[slot],
          }),
        )
        .join('');
    board.innerHTML =
      `<div class="col">${column(LEFT_SLOTS)}</div>` +
      `<div class="mid">${ORB}${below}</div>` +
      `<div class="col rt">${column(RIGHT_SLOTS)}</div>` +
      `<div class="extras" role="group" aria-label="Flask, potion, runes, enchant and gems">${column(EXTRA_SLOTS)}</div>`;
  }

  /* While a search runs, the orb never looks quite full: above this the moving wave could not be seen any more.
     The last part takes long and changes little, so the orb glows then, to show that it still works. */
  const FULL_WHILE_BUSY = 0.93;
  const isLastPart = () => isFinishing() || run.part?.name === 'options';

  function fillOrb(board, { filled, dps, label, note, isLast = false }) {
    board.querySelector('.fill').style.transform = `translateY(${100 - filled * 100}%)`;
    board.querySelector('.orb').classList.toggle('last', isLast);
    board.querySelector('strong').textContent = dps == null ? '…' : whole(dps);
    board.querySelector('.o1').textContent = label;
    board.querySelector('.o2').textContent = note;
  }

  /* results from before version 0.11 were compared with SimC's own set */
  const comparedWith = (dps, baselineDps, isPlain = true) => {
    const percent = Math.abs((dps / baselineDps - 1) * 100).toFixed(2);
    return `${dps < baselineDps ? '−' : '+'}${percent}% vs ${isPlain ? 'a plain set' : "SimC's set"}`;
  };

  /* ---------- while searching ---------- */

  const STEPS = [
    { name: 'Every item' } /* one slot at a time, so the engine says which */,
    { name: 'Best swaps together' },
    { name: 'Flask, potion and runes', slots: ['flask', 'potion', 'runes', 'weapon_enchant'] },
    { name: 'Gems', slots: ['gems'] },
    { name: 'Tier layouts', slots: ['head', 'shoulders', 'chest', 'hands', 'legs'] },
    { name: 'Trinkets and weapons', slots: ['trinket1', 'trinket2', 'main_hand', 'off_hand'] },
    { name: 'Ring pairs', slots: ['finger1', 'finger2'] },
    { name: 'Embellishments', slots: ['wrists', 'waist', 'feet', 'finger1', 'finger2'] },
  ];

  let run = null; /* the newest state from the engine */
  let runReceived = 0; /* when it came in */
  let view = ''; /* setup, run or res */
  let handledRun = null; /* the finished run that was already shown */
  let drawnBoard = ''; /* the gear on the board now, so it is not drawn again without a reason */

  const isBusy = () => run && ['running', 'paused', 'stopping', 'final'].includes(run.phase);
  const isFinishing = () => run.phase === 'stopping' || run.phase === 'final';

  function duration(seconds) {
    if (seconds < 60) return Math.floor(seconds) + ' sec';
    if (seconds < 3600) return Math.floor(seconds / 60) + ' min';
    return `${Math.floor(seconds / 3600)} h ${Math.floor((seconds % 3600) / 60)} min`;
  }
  const elapsedNow = () => run.elapsed + (run.phase === 'paused' ? 0 : (Date.now() - runReceived) / 1000);

  function drawClock() {
    if (!isBusy() || view !== 'run') return;
    byId('r-s').textContent = run.batch?.isComparing
      ? 'Every run is finished. Their sets are simmed against each other now, to find the best one.'
      : `${duration(elapsedNow())} elapsed${run.batch ? ' in this run' : ''}. ${whole(run.sims)} gear sets tried.`;
  }

  function runTitle() {
    const { batch } = run;
    const title = runState();
    if (batch?.isComparing) return run.phase === 'paused' ? 'Paused' : 'Comparing the runs';
    return batch ? `Run ${batch.nr} of ${batch.count}: ${title.toLowerCase()}` : title;
  }
  function runState() {
    if (run.phase === 'paused') return 'Paused';
    if (run.phase === 'stopping') return 'Stopping';
    if (run.phase === 'final') return 'Final check';
    return run.baselineDps ? 'Searching' : 'Starting';
  }

  function slotsBeingTried() {
    if (run.phase !== 'running') return [];
    if (!run.step) return [run.slot]; /* one slot at a time */
    return STEPS[run.step].slots || [];
  }

  function drawRunBoard() {
    const board = byId('d-run');
    if (!run.gear) {
      const isComparing = run.batch?.isComparing;
      board.innerHTML = `<p class="m loading">${isComparing ? `Comparing, ${Math.round(run.overall * 100)}% done.` : 'Loading the baseline gear.'}</p>`;
      drawnBoard = '';
      return;
    }
    const wanted = run.id + JSON.stringify(run.gear);
    if (wanted !== drawnBoard) {
      drawBoard(board, run.gear);
      drawnBoard = wanted;
    }
    const hasDps = run.dps != null;
    fillOrb(board, {
      filled: run.overall * FULL_WHILE_BUSY,
      isLast: isLastPart(),
      dps: run.dps,
      label: hasDps ? 'DPS so far' : 'Simming the baseline',
      note: hasDps ? comparedWith(run.dps, run.baselineDps) : '',
    });
    const tried = slotsBeingTried();
    for (const button of board.querySelectorAll('.sl'))
      button.classList.toggle('test', tried.includes(button.dataset.slot));
  }

  const POINT_STATES = {
    now: 'Working on it',
    waiting: 'Waiting',
    dropped: 'Dropped, behind the others',
    done: 'Done',
  };
  function drawPoints() {
    byId('starts').hidden = !run.points.length;
    byId('starts').innerHTML = run.points
      .map(({ name, state, dps }) => {
        const result = dps ? `, ${whole(dps)}` : '';
        return `<div class="${state === 'now' ? 'on' : ''}"><b>${safe(name)}</b>${POINT_STATES[state]}${result}</div>`;
      })
      .join('');
  }

  function partTitle() {
    if (isFinishing()) return 'Final check against the baseline';
    const { name, about } = run.part || {};
    if (name === 'round') return `${about}: round ${run.round}`;
    if (name === 'learn') return `${about}: trying sets that look promising from all sims so far`;
    if (name === 'check') return `${about}: double-checking the best items`;
    if (name === 'compare') return 'Comparing the best sets';
    if (name === 'options') return `${about}: checking every option`;
    if (name === 'choose') return 'Choosing starting points';
    return 'Getting ready';
  }

  function drawSteps() {
    byId('steps').hidden = run.part?.name !== 'round';
    byId('steps').innerHTML = STEPS.map(({ name }, index) => {
      const result = run.stepResults[index];
      const isNow = !isFinishing() && index === run.step && result == null;
      let text = '';
      if (isNow) text = Math.round(run.stepDone * 100) + '%';
      else if (result === 'done') text = 'done';
      else if (result != null) text = result ? '+' + whole(result) : 'no gain';
      const state = isNow ? 'now' : result != null ? 'ok' : '';
      return `<li class="${state}"><span>${name}</span><span class="n ${text[0] === '+' ? 'g' : ''}">${text}</span></li>`;
    }).join('');
  }

  let drawnRun = ''; /* its id */
  function drawRun() {
    /* the question "Stop now?" is about one run, so it goes away when the next one starts */
    if (drawnRun !== run.id) byId('stopq').hidden = true;
    drawnRun = run.id;
    const paused = run.phase === 'paused';
    byId('r-h').textContent = runTitle();
    drawRunBoard();
    byId('d-run').classList.toggle('pz', paused);
    byId('pause').textContent = paused ? 'Resume' : 'Pause';
    byId('r-close').textContent = run.canContinue
      ? 'If you close this page, the search stops, but you can continue it later.'
      : 'Closing this page stops the search, and this one cannot be continued later.';
    byId('pause').hidden = isFinishing();
    byId('stop').hidden = isFinishing();
    if (isFinishing()) byId('stopq').hidden = true;
    byId('r-r').textContent = partTitle();
    drawPoints();
    drawSteps();
    drawClock();
    drawChart();
  }

  /* a line that goes up with every better set, above a dashed line for the baseline */
  function drawChart() {
    const chart = byId('ch');
    if (!run.history.length) {
      chart.innerHTML = '';
      return;
    }
    const { baselineDps, history } = run;
    const width = chart.clientWidth || 320;
    const lastSecond = Math.max(elapsedNow(), history.at(-1)[0] + 1);
    const values = [baselineDps, ...history.map(([, dps]) => dps)];
    const lowest = Math.min(...values);
    const highest = Math.max(...values, lowest + baselineDps * 0.005);
    const x = (seconds) => 4 + ((width - 66) * seconds) / lastSecond;
    const y = (dps) => 150 - ((dps - lowest) / (highest - lowest)) * 118;

    const [[, firstDps], ...later] = history;
    const steps = later.map(([seconds, dps]) => `H${x(seconds)}V${y(dps)}`).join('');
    const line = `M${x(0)} ${y(firstDps)}${steps}H${x(lastSecond)}`;
    const now = history.at(-1)[1];
    chart.innerHTML =
      `<line x1="4" x2="${width - 4}" y1="${y(baselineDps)}" y2="${y(baselineDps)}" stroke="#8d7b80" stroke-dasharray="4 4"/>` +
      `<text x="4" y="${y(baselineDps) + 18}" fill="#bba9ab" font-size="13">Baseline ${whole(baselineDps)}</text>` +
      `<path d="${line}" class="line" fill="none" stroke-width="3"/>` +
      `<circle cx="${x(lastSecond)}" cy="${y(now)}" r="5" fill="#f3eae7"/>` +
      `<text x="${width - 4}" y="${y(now) - 11}" text-anchor="end" fill="#f3eae7" font-size="14" font-weight="600">${whole(now)}</text>`;
  }

  function prepareRun() {
    byId('pause').onclick = () => (run.phase === 'paused' ? Engine.resume() : Engine.pause());
    byId('stop').onclick = () => {
      const isMany = Boolean(run.batch) && !run.batch.isComparing;
      byId('stopall').hidden = !isMany;
      byId('stopy').textContent = isMany ? 'Stop only this run' : 'Stop and show results';
      byId('stop-t').textContent = run.batch?.isComparing
        ? 'Your runs are saved. You can compare them later.'
        : isMany
          ? 'You keep the best set of this run so far, and every run that is finished. "Stop only this run" goes on with the next one.'
          : 'You keep the best set found so far, but better gear may still be out there.';
      byId('stopq').hidden = false;
      byId('stopy').focus();
    };
    byId('stopn').onclick = () => {
      byId('stopq').hidden = true;
    };
    byId('stopy').onclick = () => {
      byId('stopq').hidden = true;
      Engine.stop();
    };
    byId('stopall').onclick = () => {
      byId('stopq').hidden = true;
      Engine.stop({ all: true });
    };
    /* the browser asks before a running search is closed by accident */
    addEventListener('beforeunload', (event) => {
      if (isBusy()) event.preventDefault();
    });
    setInterval(drawClock, 1000);
  }

  /* ---------- results ---------- */

  let result = null; /* everything that was saved */
  let shown = null; /* the set on the page: the result itself, or its second set when two sets tie */
  let chosenSlot = 'main_hand';

  /* "Good enough": what the visitor changed. Nothing of this is saved. */
  let mode = 'best'; /* or 'mine' */
  let picks = {}; /* { slot: the option from shown.alts } */
  let mySim = null; /* the answer of "Sim my set", until something changes */
  let taskRunning = null; /* { type, done } while "Sim my set" or "Compare with my gear" runs */

  const GEAR_ONLY = [...LEFT_SLOTS, ...RIGHT_SLOTS];
  const hasOptions = () => Boolean(shown.mixes && shown.gear.gems?.k); /* results from version 0.13 on */
  const keysOf = (gear) => Object.fromEntries(Object.entries(gear).map(([slot, item]) => [slot, item.k]));
  const myKeys = () => ({
    ...keysOf(shown.gear),
    ...Object.fromEntries(Object.entries(picks).map(([slot, item]) => [slot, item.k])),
  });

  /* the set on the board in "Good enough". The gems of a swapped neck are not known before it is simmed,
     because necks have 1 or 2 sockets. */
  function myGear() {
    if (mySim?.gear) return mySim.gear;
    const swapped = Object.entries(picks).map(([slot, item]) => {
      const { gems, enchant, choice, enchant_note } = shown.gear[slot];
      return [slot, { ...item, ...(slot !== 'neck' && { gems }), enchant, choice, enchant_note }];
    });
    return { ...shown.gear, ...Object.fromEntries(swapped) };
  }
  function forgetMySet() {
    Engine.cancelTask();
    mode = 'best';
    picks = {};
    mySim = null;
    byId('cmp-out').hidden = true;
  }

  /* what "Sim my set" chooses for a set */
  const tunedInWords = () =>
    shown.gear.weapon_enchant
      ? 'gems, flask, potion, stat rune and weapon enchant'
      : 'gems, flask, potion and stat rune';
  const rounded = (dps) => whole(Math.round(dps / 100) * 100);
  const percentOf = (dps) => ((dps / shown.dps) * 100).toFixed(1) + '%';

  /* how much the next best item costs: a tie, minor (under 1%), or it matters */
  function nextBest(slot) {
    const [option] = shown.alts[slot] || [];
    if (!option || !shown.mixes || shown.gear[slot]?.kept) return null;
    const loss = option.close ? 0 : Math.max(0, -option.d);
    const level = !loss ? 'tie-c' : loss < shown.dps * 0.01 ? 'minor' : 'matters';
    return { option, loss, level };
  }

  const dateAndTime = (date) =>
    new Date(date).toLocaleString('en-US', {
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
    });

  /* The two margins of error together. Anything closer than that is a tie, never a gain. */
  const isTieWithBaseline = () => Math.abs(shown.dps - shown.base_dps) <= shown.err * 1.41;

  function openResult(id, saved = true) {
    const found = Engine.result(id);
    if (!found) return;
    result = found;
    shown = result;
    if (!shown.gear[chosenSlot]) chosenSlot = 'main_hand'; /* another tank can have fewer slots */
    forgetMySet();
    drawResult();
    byId('unsaved').hidden = saved;
    show('res');
  }

  const wowheadLink = (item, text) =>
    item.id
      ? `<a href="https://www.wowhead.com/item=${Number(item.id)}" target="_blank" rel="noopener">${text}</a>`
      : text;

  function rivalRow(rival, slot) {
    const facts = [rival.src, rival.stats, rival.emb].filter(Boolean).map(safe).join(', ');
    const warning = rival.miss
      ? '<br><span class="s your">SimC cannot sim its effect. It may be better than shown.</span>'
      : '';
    const also = rival.with
      ? `<br><span class="s your">${rival.with === 'Nothing' ? 'With nothing in the off hand' : `Together with ${safe(rival.with)} in the ${rival.also === 'off_hand' ? 'off' : 'main'} hand`}.</span>`
      : rival.also
        ? `<br><span class="s your">Only with a tier piece in the ${safe(SLOT_NAMES[rival.also] || '').toLowerCase()} slot, to keep the 4-piece bonus.</span>`
        : '';
    const isSecond = shown.seconds?.[slot] && shown.seconds[slot].n === rival.n && !rival.also;
    const loss = rival.close
      ? `<span class="tie">${isSecond ? 'Also BiS' : 'Tie'}</span>`
      : `<span class="n">${rival.rough ? '~' : ''}${whole(Math.max(100, Math.round(-rival.d / 100) * 100))} lower</span>`;
    return `<div class="alt"><span>${wowheadLink(rival, safe(rival.n))}<br><span class="s m">${facts}</span>${warning}${also}</span>${loss}</div>`;
  }

  function rivalList(slot) {
    const rivals = shown.alts[slot] || [];
    if (rivals.length) {
      const hasRough = rivals.some(({ rough }) => rough);
      const roughNote = hasRough ? ` Numbers with ~ can be off by about ${whole(result.rough)}.` : '';
      const stopped = result.optionsStopped
        ? ' You stopped the search before every option was checked, so some can be missing.'
        : '';
      return (
        `<p class="s m riv-s">DPS compared with the item you see here, with the rest of the set unchanged. It can be off by about ${whole(result.noise)}.${roughNote}${stopped}</p>` +
        rivals.map((rival) => rivalRow(rival, slot)).join('')
      );
    }
    const reason = result.early
      ? 'Not available, because the search was stopped early.'
      : 'Your loot sources have no other item for this slot.';
    return `<p class="m s">${reason}</p>`;
  }

  /* the panel on the right, for the slot that was clicked */
  /* the list to pick from, in "Good enough" */
  function drawPicks(slot) {
    if (!GEAR_ONLY.includes(slot)) {
      const { n } = myGear()[slot];
      byId('det').innerHTML =
        `<h3>${SLOT_NAMES[slot]}</h3><p class="gap"><b>${safe(n)}</b></p><p class="m s gap">"Sim my set" picks the best ${tunedInWords()} for your set, so you cannot change them here.</p>`;
      return;
    }
    const gear = myGear();
    const best = shown.gear[slot];
    const chosen = picks[slot]?.k ?? best.k;
    const row = (option) => {
      const reason = option.k === chosen ? '' : whyNotWear(gear, slot, option);
      const facts = [option.src, option.stats, option.emb].filter(Boolean).map(safe).join(', ');
      const cost =
        option === best
          ? '<span class="tie best">Best</span>'
          : option.close
            ? '<span class="tie">Tie</span>'
            : `<span class="n">${option.rough ? '~' : ''}${rounded(Math.max(100, -option.d))} lower</span>`;
      return `<label class="alt"><input type="radio" name="my-pick" value="${safe(option.k)}" ${option.k === chosen ? 'checked' : ''} ${reason || taskRunning ? 'disabled' : ''}><span>${safe(option.n)}<br><span class="s m">${facts}</span>${reason ? `<br><span class="s your">${reason}</span>` : ''}</span>${cost}</label>`;
    };
    byId('det').innerHTML =
      `<h3>${SLOT_NAMES[slot]}</h3><p class="s m riv-s gap">Pick the one you want to wear. The cost is for this swap alone, and can be off by about ${whole(result.noise)} DPS.</p>` +
      [best, ...(shown.alts[slot] || [])].map(row).join('');
  }

  function onPick(event) {
    const { name, value } = event.target;
    if (name !== 'my-pick') return;
    const option = shown.alts[chosenSlot].find(({ k }) => k === value);
    if (option) picks[chosenSlot] = option;
    else delete picks[chosenSlot]; /* the best one again */
    mySim = null;
    drawResult();
    /* drawing the list again loses the keyboard position, so put it back */
    byId('det').querySelector('input:checked')?.focus();
  }

  /* ---------- "Sim my set" and "Compare with my gear" ---------- */

  async function runTask(task, onDone) {
    const ofResult = result;
    taskRunning = { type: task.type, done: 0 };
    drawResult();
    const answer = await Engine.task({ ...task, best: keysOf(shown.gear) }, result, choices.cpu, (done) => {
      if (!taskRunning) return;
      taskRunning.done = done;
      for (const id of ['my-progress', 'cmp-s']) if (byId(id)) byId(id).textContent = PROGRESS();
    });
    taskRunning = null;
    /* not when the visitor opened another result in the meantime */
    if (result === ofResult && !answer.cancelled) onDone(answer);
    drawResult();
  }
  function drawCompareButton() {
    const comparing = taskRunning?.type === 'compare';
    byId('cmp-go').textContent = comparing ? 'Cancel' : 'Sim my gear';
    byId('cmp-go').disabled = taskRunning?.type === 'mine';
    byId('cmp-s').textContent = comparing ? PROGRESS() : 'Same race, talents and fight as this run.';
  }

  function onMySetClick(what) {
    if (what === 'cancel') return Engine.cancelTask();
    if (what === 'undo') {
      picks = {};
      mySim = null;
      return drawResult();
    }
    return runTask({ type: 'mine', mine: myKeys() }, (answer) => (mySim = answer));
  }

  function compareGear() {
    if (taskRunning) return Engine.cancelTask();
    const out = byId('cmp-out');
    const showProblem = (problem) => {
      out.hidden = false;
      out.innerHTML = `<p class="your">${safe(problem)}.</p>`;
    };
    const { gear, error } = readGearText(byId('cmp-t').value, {
      className: specOf(result).className,
      specName: specOf(result).simcSpec,
      slots: specOf(result).slots,
      canBeEmpty: specOf(result).canBeEmpty,
    });
    if (error) return showProblem(error);
    out.hidden = true;
    return runTask({ type: 'compare', gear }, (answer) => {
      if (answer.error) return showProblem(answer.error.replace(/\.$/, ''));
      const difference = answer.bestDps - answer.dps;
      const percent = ((Math.abs(difference) / answer.dps) * 100).toFixed(1);
      const words = answer.tie
        ? 'This is a tie with the best set.'
        : difference > 0
          ? `The best set does ${whole(difference)} more (${percent}%).`
          : `That is ${whole(-difference)} more than the best set (${percent}%).`;
      out.hidden = false;
      out.innerHTML =
        `<p><b>Your gear: ${whole(answer.dps)} DPS</b> <span class="m">± ${whole(answer.err)}</span></p><p>${words}</p>` +
        '<p class="s m">This compares your gear today with a full set of perfect drops. It does not say what to upgrade first. Flask, potion and runes are the ones of the best set.</p>';
    });
  }

  function drawDetails(slot) {
    chosenSlot = slot;
    if (mode === 'mine') {
      for (const button of document.querySelectorAll('#d-res .sl'))
        button.setAttribute('aria-pressed', button.dataset.slot === slot);
      return drawPicks(slot);
    }
    const item = shown.gear[slot];
    for (const button of document.querySelectorAll('#d-res .sl'))
      button.setAttribute('aria-pressed', button.dataset.slot === slot);

    const facts = [
      SLOT_NAMES[slot],
      item.il && 'item level ' + item.il,
      item.src,
      !['runes', 'gems'].includes(slot) && item.stats,
    ];
    const extras = [];
    if (item.emb) extras.push(['Extra', safe(item.emb)]);
    if (item.gems) extras.push([item.gems.length > 1 ? 'Gems' : 'Gem', item.gems.map(safe).join('<br>')]);
    if (item.enchant)
      extras.push([
        'Enchant',
        item.choice
          ? 'Your choice of speed, leech or avoidance. They add no DPS, so they are not tested.'
          : safe(item.enchant),
      ]);
    if (item.everyone) {
      extras.push(['With', safe(item.stats)], ['Always', item.everyone.map(safe).join('<br>')]);
      extras.push(['Defense', 'Your choice. This rune adds no damage, so it is not tested.']);
    }
    if (slot === 'gems') extras.push(['Diamond', safe(item.stats)]);
    const notes = [];
    if (item.enchant_note) notes.push(safe(item.enchant_note));
    if (slot === 'gems')
      notes.push(
        'When mixes of gems tie, this is the one with the fewest different gems, because it is the easiest to buy.',
      );
    if (item.kept)
      notes.push(
        'None of your loot sources has an item for this slot, so the baseline item stays. It is not from a source you ticked.',
      );
    if (item.miss) notes.push("SimC cannot sim this item's special effect. It may be better than shown.");

    byId('det').innerHTML = [
      `<div class="dh">${icon(item.n, CONSUMABLE_DRAWINGS[slot])}<div><h3>${safe(item.n)}</h3><p class="s m">${facts.filter(Boolean).map(safe).join(', ')}</p></div></div>`,
      item.id ? wowheadLink(item, 'Open on Wowhead') : '',
      item.cat
        ? '<p class="cat s gap">Needs the Catalyst to become tier. It keeps these stats and effects.</p>'
        : '',
      `<dl class="gd">${extras.map(([name, text]) => `<dt>${name}</dt><dd>${text}</dd>`).join('')}</dl>`,
      ...notes.map((note) => `<p class="keepn">${note}</p>`),
      `<p class="riv">${shown.mixes ? 'Every other option' : 'Closest rivals'}</p>`,
      rivalList(slot),
    ].join('');
  }

  function startsInWords(starts) {
    if (!starts)
      return 'This search used one starting point, so another run can end on a slightly different set.';
    const { count, finished, agree } = starts;
    return `${finished} of ${count} starting points were strong enough to finish, and ${agree} of those ended on a set this good.`;
  }

  function drawResultHeader() {
    const { early } = result;
    const time = result.minutes < 1 ? 'under a minute' : Math.round(result.minutes) + ' min';
    const kind = result.quick ? 'Quick' : 'Full';
    byId('s-h').textContent = early ? 'Stopped early: best so far' : 'Best gear found';
    byId('s-s').textContent =
      `${dateAndTime(result.date)}. ${settingsInWords(result)}. ` +
      `${kind} search, ${whole(result.sims)} sets in ${time}. SimC ${result.simc}.`;
    const { batch } = result;
    byId('s-batch').hidden = !batch;
    if (batch)
      byId('s-batch').textContent =
        `Run ${Number(batch.nr)} of ${Number(batch.count)}. Compare it with the others`;
    byId('s-a').textContent = early
      ? 'The search did not finish, so better gear may still be out there.'
      : startsInWords(result.starts);

    const kept = shown.kept.map((slot) => SLOT_NAMES[slot]);
    byId('keepb').hidden = !kept.length;
    byId('keepb').innerHTML =
      `<b>Baseline item kept: ${kept.join(', ')}.</b> The loot sources you ticked have nothing for ${plural(kept.length, 'this slot', 'these slots')}.`;
  }

  /* how free the visitor is to swap in the second items */
  function drawMixNote() {
    const { mixes, seconds } = shown;
    const box = byId('mix');
    if (mode === 'mine') {
      const swaps = Object.keys(picks).length;
      box.hidden = !swaps;
      box.innerHTML = `<b>${swaps} ${plural(swaps, 'swap', 'swaps')}.</b> The yellow slots are the ones you changed. Your set is not saved when you leave this page, so copy it first.`;
      return;
    }
    const count = Object.keys(seconds || {}).length;
    box.hidden = !mixes;
    if (!mixes) return;
    const percent = ((mixes.worst / shown.dps) * 100).toFixed(1);
    const cost = mixes.tie
      ? 'Even the worst combination is too close to call.'
      : `The worst combination costs about ${whole(mixes.worst)} DPS (${percent}%).`;
    box.innerHTML = count
      ? `<b>${count} ${plural(count, 'slot has', 'slots have')} a second item that is just as good.</b> They are in the green boxes. Mix these freely. ${cost}`
      : '<b>No slot has a second item that is just as good.</b> Click a slot to see what every other option costs.';
  }

  function drawTierNote() {
    const drops = Number(shown.tier.drops);
    const marked = Number(shown.tier.catalyze);
    const needed = Math.max(0, 4 - drops);
    const pieces = needed < marked ? `any ${needed} of the ${marked}` : `all ${marked}`;
    const text = needed
      ? `<span class="cat">Catalyze ${pieces} marked pieces</span> to get it. They keep their stats and special effects.`
      : 'You already have enough tier drops.';
    byId('ord').innerHTML =
      `<div><h3>Tier set</h3><p class="m ord-t">Your 4-piece bonus is always counted. ${text}</p></div>` +
      `<div><h3>On-use trinkets</h3><p class="m ord-t">They follow SimC's default timing, the same as in Raidbots. A trinket that needs special timing may be better than shown.</p></div>`;
  }

  const BASELINE_WORDS = {
    plain:
      'Your baseline is a plain set: the 4-piece tier bonus plus the highest item level piece in every other slot. It is a starting point, not a recommendation.',
    simc: "The baseline of this older run is SimC's own set.",
  };

  function drawChanges() {
    byId('base-t').textContent = BASELINE_WORDS[result.plain ? 'plain' : 'simc'];
    const changed = ALL_SLOTS.filter((slot) => shown.gear[slot]?.changed);
    const fullName = (item) =>
      safe(item.n) + (item.stats ? ` <span class="m">(${safe(item.stats)})</span>` : '');
    byId('chg').innerHTML = changed.length
      ? changed
          .map(
            (slot) =>
              `<li><span><span class="m">${SLOT_NAMES[slot]}:</span> ${fullName(shown.gear[slot])}</span><s>instead of ${fullName(result.baseline[slot])}</s></li>`,
          )
          .join('')
      : '<li>None. The baseline is still the best set found.</li>';

    const baseline = whole(result.base_dps);
    const difference = shown.dps - result.base_dps;
    const amount = whole(Math.abs(difference));
    let summary = '';
    if (changed.length && isTieWithBaseline())
      summary = `Together these are a tie with the baseline (${baseline} DPS).`;
    else if (changed.length)
      summary = `Together: ${amount} DPS ${difference < 0 ? 'less' : 'more'} than the baseline's ${baseline}. They were tested together, so there is no fair number for each one.`;
    byId('chn').textContent = summary;
  }

  function drawWarnings() {
    const { warnings } = result;
    const box = byId('wrn');
    box.hidden = !warnings.length;
    box.open = warnings.some((warning) => warning.startsWith('CHECK'));
    const list = warnings.map((warning) => `<li>${safe(warning)}</li>`).join('');
    box.innerHTML = `<summary>Notes from SimC (${warnings.length})</summary><ul class="s m">${list}</ul>`;
  }

  /* two whole sets that tie, with another flask or potion */
  function drawSetPicker() {
    const { second } = result;
    byId('two').hidden = !second;
    if (!second) return;
    const drinks = ({ gear }) => `${gear.flask.n} and ${gear.potion.n}`;
    byId('two-t').textContent =
      `Set 1 uses ${drinks(result)}. Set 2 uses ${drinks(second)}. ` +
      `Pick one and use all of it. Mixing pieces of the two can cost a lot of DPS.`;
    for (const button of byId('pick-set').children)
      button.setAttribute('aria-pressed', (button.dataset.set === '2') === (shown !== result));
  }

  const PROGRESS = () => `Simming, ${Math.round((taskRunning?.done || 0) * 100)}%`;

  /* the buttons below the circle in "Good enough" */
  function mySetButtons() {
    if (mode !== 'mine') return '';
    const count = Object.keys(picks).length;
    if (taskRunning?.type === 'mine')
      return `<div class="est"><p role="status" id="my-progress">${PROGRESS()}</p><button class="btn" data-my="cancel">Cancel</button></div>`;
    const text = !count
      ? 'Click a slot and pick another item.'
      : mySim?.gear
        ? `Simmed with the best ${tunedInWords()} for your set.`
        : `Changes can cost more together than they do one by one. Sim your set to see its real value. This takes about 2 minutes on a fast desktop PC, because it also finds the best ${tunedInWords()} for it.`;
    const error = mySim?.error ? `<p class="your" role="alert">${safe(mySim.error)}</p>` : '';
    return `<div class="est"><button class="btn go" data-my="sim" ${!count || mySim?.gear ? 'disabled' : ''}>Sim my set</button><p>${text}</p>${error}<button class="btn" data-my="undo" ${count ? '' : 'disabled'}>Undo all swaps</button></div>`;
  }

  /* what the circle says in "Good enough" */
  function myOrb() {
    if (!Object.keys(picks).length)
      return {
        filled: 1,
        dps: shown.dps,
        label: 'DPS, ± ' + whole(shown.err),
        note: 'the best set, no swaps yet',
      };
    if (mySim?.gear) {
      const loss = mySim.bestDps - mySim.dps;
      const note = mySim.tie
        ? 'a tie with True BiS'
        : `${whole(Math.abs(loss))} ${loss > 0 ? 'below' : 'above'} True BiS (${percentOf(Math.abs(loss))})`;
      return { filled: 1, dps: mySim.dps, label: 'DPS, ± ' + whole(mySim.err), note };
    }
    const loss = estimatedLoss(picks);
    const note = loss
      ? `about ${rounded(loss)} below True BiS (${percentOf(loss)})`
      : 'about the same as True BiS';
    return { filled: 1, dps: Math.round((shown.dps - loss) / 100) * 100, label: 'estimate', note };
  }

  function drawResult() {
    const isMine = mode === 'mine';
    const seconds = Object.fromEntries(
      Object.entries(shown.seconds || {}).filter(([slot]) => !isMine || !picks[slot]),
    );
    const levels = Object.fromEntries(GEAR_ONLY.map((slot) => [slot, nextBest(slot)?.level]));
    drawResultHeader();
    drawSetPicker();
    drawMode();
    /* almost everything differs from a plain set, so marking that would say nothing */
    drawBoard(byId('d-res'), isMine ? myGear() : shown.gear, true, {
      showChanged: !result.plain && !isMine,
      seconds,
      levels,
      mine: isMine ? picks : {},
      below: mySetButtons(),
    });
    fillOrb(
      byId('d-res'),
      isMine
        ? myOrb()
        : {
            filled: 1,
            dps: shown.dps,
            label: 'DPS, ± ' + whole(shown.err),
            note: isTieWithBaseline()
              ? 'tie with the baseline'
              : comparedWith(shown.dps, result.base_dps, Boolean(result.plain)),
          },
    );
    byId('d-res')
      .querySelector('.orb')
      .classList.toggle('guess', isMine && Object.keys(picks).length > 0 && !mySim?.gear);
    drawMixNote();
    drawTierNote();
    drawBars();
    drawChanges();
    drawWarnings();
    drawDetails(chosenSlot);
  }

  function drawMode() {
    const isMine = mode === 'mine';
    for (const button of byId('mode').children)
      button.setAttribute('aria-pressed', button.dataset.mode === mode);
    byId('mode-mine').disabled = !hasOptions();
    byId('mode-t').textContent = isMine
      ? 'Swap any piece for one you already have or can get more easily, and see what it costs.'
      : 'The best set this search found. Several sets can be almost equally good, so small stat changes and crit luck can swap a few pieces between runs.' +
        (hasOptions() ? '' : ' "Good enough" needs a finished search from version 0.13 or newer.');
    byId('copy').textContent = copyLabel();
    byId('cmp').hidden = !hasOptions();
    drawCompareButton();
  }
  const copyLabel = () => (mode === 'mine' ? 'Copy my set' : 'Copy for Raidbots');

  /* one bar for each slot, the biggest loss first */
  function drawBars() {
    const rows = GEAR_ONLY.map((slot) => ({ slot, ...nextBest(slot) }))
      .filter(({ option }) => option)
      .sort((a, b) => b.loss - a.loss);
    byId('bars').hidden = !rows.length;
    if (!rows.length) return;
    const largest = Math.max(...rows.map(({ loss }) => loss), shown.dps * 0.01);
    byId('bars-l').innerHTML = rows
      .map(({ slot, option, loss, level }) => {
        const cost = loss
          ? `${option.rough ? '~' : ''}${rounded(Math.max(loss, 100))} lower <span class="m">(${percentOf(loss)})</span>`
          : 'Tie';
        return `<button data-slot="${slot}" data-part="${loss / largest}"><span>${SLOT_NAMES[slot]}</span><span class="track"><i class="${level}"></i><span>${safe(option.n)}${option.stats ? ` (${safe(option.stats)})` : ''}</span></span><span class="n">${cost}</span></button>`;
      })
      .join('');
    /* the security settings do not allow styles inside the text, so the widths are set here */
    for (const row of byId('bars-l').children)
      row.querySelector('i').style.width = Math.max(1, row.dataset.part * 100) + '%';
  }

  /* the second way is for browsers that do not let a page use the clipboard directly */
  async function copyText(text) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      const box = document.createElement('textarea');
      box.value = text;
      document.body.append(box);
      box.select();
      const copied = document.execCommand('copy');
      box.remove();
      return copied;
    }
  }

  function prepareResults() {
    byId('d-res').onclick = (event) => {
      const mine = event.target.closest('[data-my]');
      if (mine) return onMySetClick(mine.dataset.my);
      const button = event.target.closest('.sl');
      if (button) drawDetails(button.dataset.slot);
    };
    byId('det').onchange = onPick;
    byId('bars-l').onclick = (event) => {
      const row = event.target.closest('[data-slot]');
      if (!row) return;
      drawDetails(row.dataset.slot);
      byId('det').scrollIntoView({ block: 'nearest' });
    };
    byId('mode').onclick = (event) => {
      const button = event.target.closest('[data-mode]');
      if (!button || button.disabled) return;
      mode = button.dataset.mode;
      drawResult();
    };
    byId('cmp-go').onclick = compareGear;
    byId('copy').onclick = async () => {
      let text = shown.paste;
      let problem = '';
      if (mode === 'mine' && Object.keys(picks).length) {
        const answer = mySim?.paste
          ? mySim
          : await Engine.task({ type: 'text', mine: myKeys() }, result, choices.cpu, () => {});
        text = answer.paste;
        problem = answer.error;
      }
      const copied = !problem && (await copyText(text));
      byId('copy').textContent = copied ? 'Copied' : problem ? 'Not possible' : 'Copy blocked here';
      setTimeout(() => (byId('copy').textContent = copyLabel()), 1800);
    };
    byId('pick-set').onclick = (event) => {
      const { set } = event.target.dataset;
      if (!set) return;
      /* the second set can have fewer parts than the first, so do not mix them up */
      shown = set === '2' ? { ...result, seconds: undefined, mixes: undefined, ...result.second } : result;
      forgetMySet();
      drawResult();
    };
    byId('again').onclick = () => {
      Engine.cancelTask();
      pickTank(shownTank());
      show('setup');
    };
    byId('last').onclick = () => setup.last && openResult(setup.last);
  }

  /* ---------- the summary of several runs ---------- */

  let shownBatch = null; /* its id */
  let resultPage = 'res'; /* or 'batch': what the Results tab goes back to */
  let comparing = null; /* how far "Compare the sets" is, from 0 to 1 */

  function openBatch(id) {
    if (!Engine.batch(id).length) return;
    shownBatch = id;
    comparing = null;
    result = Engine.batch(id)[0]; /* for the colors, and the Results tab */
    shown = result;
    drawBatch();
    show('batch');
  }

  function drawBatch(problem = '') {
    const runs = Engine.batch(shownBatch);
    const { count } = runs[0].batch;
    const { rows, best, isCompared, allSame, slots } = summarize(runs);
    const finished = rows.filter(({ run: { early } }) => !early);
    byId('b-h').textContent =
      `${finished.length} of ${Number(count)} ${plural(Number(count), 'run', 'runs')} finished`;
    byId('b-s').textContent =
      `${settingsInWords(runs[0])}. ${runs[0].quick ? 'Quick' : 'Full'} search. SimC ${runs[0].simc}.`;

    const nr = ({ run: { batch } }) => Number(batch.nr);
    const list = (some) => some.map(nr).join(some.length === 2 ? ' and ' : ', ');
    const ties = finished.filter((row) => row.isTie && !row.isSame);
    const same = finished.filter((row) => row.isSame);
    const box = byId('b-best');
    if (!best) box.innerHTML = '<h2>No run finished</h2><p>They were all stopped early.</p>';
    else if (finished.length === 1)
      box.innerHTML = `<h2>Run ${nr(best)}: ${whole(best.dps)} DPS</h2><p>Only one run finished, so there is nothing to compare.</p>`;
    else if (allSame)
      box.innerHTML = `<h2>Every run found the same set</h2><p>That is a good sign that this is the best one: ${whole(best.dps)} DPS, ± ${whole(best.err)}.</p>`;
    else
      box.innerHTML =
        `<h2>Best: run ${nr(best)}, ${whole(best.dps)} DPS</h2>` +
        `<p>${same.length ? `${plural(same.length, 'Run', 'Runs')} ${list(same)} found the same set. ` : ''}` +
        `${ties.length ? `${plural(ties.length, 'Run', 'Runs')} ${list(ties)} ${plural(ties.length, 'ties', 'tie')} with it, so ${plural(ties.length, 'that set is', 'those sets are')} just as good. ` : ''}` +
        `${isCompared ? 'All sets were simmed against each other at the end, so these numbers can be compared.' : ''}</p>`;
    byId('b-note').hidden = isCompared || allSame || finished.length < 2;
    byId('b-note').innerHTML =
      '<b>The sets were not simmed against each other yet.</b> The DPS of a run is partly luck, so the best one can still change.';
    byId('b-cmp').hidden = byId('b-note').hidden;
    byId('b-go').textContent = comparing === null ? 'Compare the sets' : 'Cancel';
    byId('b-go-t').textContent =
      comparing === null
        ? problem || 'This takes a few minutes.'
        : `Simming, ${Math.round(comparing * 100)}%`;

    byId('b-runs').innerHTML = rows
      .map((row) => {
        const { run: one, dps, err, behind, isTie, isSame } = row;
        const place = one.early
          ? 'Stopped early'
          : row === best
            ? 'Best'
            : isSame
              ? 'Same set'
              : isTie
                ? 'Tie'
                : `${whole(behind)} lower (${((behind / best.dps) * 100).toFixed(1)}%)`;
        const agree = one.starts
          ? `, ${Number(one.starts.agree)} of ${Number(one.starts.finished)} starting points agreed`
          : '';
        const own = isCompared && !one.early ? `, ${whole(one.dps)} DPS in the run itself` : '';
        return `<li class="${row === best ? 'best' : ''}"><button data-run="${safe(one.id)}"><b>Run ${nr(row)}</b><small>${whole(one.sims)} sets in ${duration(one.minutes * 60)}${agree}${own}</small></button><span class="b-place">${place}</span><span><b class="n">${whole(dps)}</b> <span class="m s">± ${whole(err)}</span></span></li>`;
      })
      .join('');

    byId('b-diff').hidden = !slots.length;
    byId('b-diff-t').textContent =
      `Everything that is not in this list is the same in all of them: ${GEAR_ONLY.filter((slot) => runs[0].gear[slot] && !slots.includes(slot)).length} of ${GEAR_ONLY.filter((slot) => runs[0].gear[slot]).length} gear slots.`;
    const inOrder = new Map(finished.map((row) => [row, inFixedOrder(row.run.gear)]));
    const words = (item) =>
      safe(item.n) +
      ([item.stats, item.emb].filter(Boolean).length
        ? `<br><span class="s m">${[item.stats, item.emb].filter(Boolean).map(safe).join(', ')}</span>`
        : '');
    byId('b-table').innerHTML =
      `<thead><tr><th scope="col">Slot</th>${finished.map((row) => `<th scope="col">Run ${nr(row)}${row === best ? ', best' : ''}</th>`).join('')}</tr></thead><tbody>` +
      slots
        .filter((slot) => SLOT_NAMES[slot])
        .map(
          (slot) =>
            `<tr><th scope="row">${SLOT_NAMES[slot]}</th>${finished.map((row) => `<td class="${inOrder.get(row)[slot].k === inOrder.get(best)[slot].k ? 'as-best' : ''}">${words(inOrder.get(row)[slot])}</td>`).join('')}</tr>`,
        )
        .join('') +
      '</tbody>';
  }

  async function compareBatch() {
    if (comparing !== null) return Engine.cancelTask();
    const id = shownBatch;
    comparing = 0;
    drawBatch();
    const answer = await Engine.compareBatch(id, choices.cpu, (done) => {
      comparing = done;
      byId('b-go-t').textContent = `Simming, ${Math.round(done * 100)}%`;
    });
    comparing = null;
    if (Engine.batch(id).length && view === 'batch' && shownBatch === id) drawBatch(answer?.error);
  }

  function prepareBatch() {
    byId('b-runs').onclick = (event) => {
      const button = event.target.closest('[data-run]');
      if (button) openResult(button.dataset.run);
    };
    byId('b-go').onclick = compareBatch;
    byId('b-again').onclick = () => byId('again').onclick();
    byId('b-copy').onclick = async () => {
      const runs = Engine.batch(shownBatch);
      const copied = await copyText(
        batchText(runs, `${settingsInWords(runs[0])}. ${runs[0].quick ? 'Quick' : 'Full'} search.`),
      );
      byId('b-copy').textContent = copied ? 'Copied' : 'Copy blocked here';
      setTimeout(() => (byId('b-copy').textContent = 'Copy all results'), 1800);
    };
    byId('s-batch').onclick = () => openBatch(result.batch.id);
  }

  /* ---------- past runs ---------- */

  const MAX_NAME_LENGTH = 60;
  let openRow = null; /* the run that is being renamed or deleted: { id, action } */

  const settingsInWords = (past) =>
    [
      specOf(past).name,
      raceOfResult(past),
      buildName(specOf(past), past.hero, past.own),
      fightName(past.targets),
      minutesSeconds(past.length),
    ]
      .filter(Boolean)
      .join(', ');

  function pastRow(past) {
    const action = openRow?.id === past.id ? openRow.action : '';
    const name = past.name || settingsInWords(past);
    const facts = [
      past.batch && `Run ${Number(past.batch.nr)} of ${Number(past.batch.count)}`,
      dateAndTime(past.date),
      past.name && settingsInWords(past),
      past.early ? 'Stopped early' : past.quick ? 'Quick search' : 'Full search',
      `${whole(past.sims)} sets`,
      'SimC ' + past.simc,
    ].filter(Boolean);
    const button = (what, text, style = '') =>
      `<button class="btn ${style}" data-action="${what}" aria-label="${safe(text)}: ${safe(name)}">${text}</button>`;

    const main = `<button class="open" data-action="open"><b>${safe(name)}</b><small>${facts.map(safe).join(', ')}</small></button><p class="dps"><b class="n">${whole(past.dps)}</b> <span class="m s">DPS, ± ${whole(past.err)}</span></p>`;
    let buttons = `${past.batch ? button('batch', 'All runs') : ''}<button class="btn pick" data-action="keep" aria-pressed="${Boolean(past.keep)}" aria-label="Keep: ${safe(name)}">Keep</button>${button('rename', 'Rename')}${button('delete', 'Delete')}`;
    if (action === 'rename')
      buttons = `<label class="name">Name<input maxlength="${MAX_NAME_LENGTH}" value="${safe(past.name || '')}" placeholder="${safe(settingsInWords(past))}"></label>${button('rename-yes', 'Save name', 'go')}${button('close', 'Cancel')}`;
    if (action === 'delete')
      buttons = `<p><b>Delete this run?</b> This cannot be undone.</p>${button('delete-yes', 'Delete', 'go')}${button('close', 'Cancel')}`;
    return `<li data-run="${safe(past.id)}">${main}<div class="acts">${buttons}</div></li>`;
  }

  function drawPast() {
    const runs = Engine.pastRuns();
    byId('past-none').hidden = runs.length > 0;
    byId('runs').innerHTML = runs.map(pastRow).join('');
  }

  /* drawing the list again loses the keyboard position: put it on this button of this run */
  function focusInRow(id, action) {
    const row = [...byId('runs').children].find((item) => item.dataset.run === id);
    row?.querySelector(action === 'rename' ? 'input' : `[data-action="${action}"]`)?.focus();
  }

  function onPastClick(event) {
    const button = event.target.closest('[data-action]');
    if (!button) return;
    const row = button.closest('li');
    const id = row.dataset.run;
    const { action } = button.dataset;
    if (action === 'open') return openResult(id);
    if (action === 'batch') return openBatch(Engine.result(id).batch.id);

    let worked = true;
    let focus = action;
    let openNext = null;
    if (action === 'keep') {
      const { keep } = Engine.pastRuns().find((past) => past.id === id);
      worked = Engine.changeRun(id, { keep: !keep });
    }
    if (action === 'rename') openNext = { id, action };
    if (action === 'delete') {
      openNext = { id, action };
      focus = 'close';
    }
    if (action === 'close') focus = openRow.action === 'delete' ? 'delete' : 'keep';
    if (action === 'rename-yes') {
      const name = row.querySelector('input').value.trim().slice(0, MAX_NAME_LENGTH);
      worked = Engine.changeRun(id, { name });
      focus = 'open';
    }
    if (action === 'delete-yes') {
      worked = Engine.deleteRun(id);
      setup.last = Engine.last();
    }
    openRow = openNext;
    byId('past-err').hidden = worked;
    drawPast();
    if (action === 'delete-yes') byId('past-new').focus();
    else focusInRow(id, focus);
  }

  function preparePast() {
    byId('runs').onclick = onPastClick;
    byId('runs').onkeydown = (event) => {
      if (event.target.tagName !== 'INPUT') return;
      const press = (action) => event.target.closest('li').querySelector(`[data-action="${action}"]`).click();
      const action = { Enter: 'rename-yes', Escape: 'close' }[event.key];
      if (!action) return;
      event.preventDefault(); /* otherwise the same key press also opens the run */
      press(action);
    };
    byId('past-new').onclick = () => show('setup');
    byId('topast').onclick = () => show('past');
    byId('tab-past').onclick = () => show('past');
    byId('tab-res').onclick = () => show(resultPage);
  }

  /* ---------- delete saved results ---------- */

  function prepareDelete() {
    const said = byId('del-said');
    const ask = (open) => {
      byId('del-ask').hidden = !open;
      byId('del').hidden = open;
      byId(open ? 'del-no' : 'del').focus();
    };
    byId('del').onclick = () => {
      const { results: count, kept, unfinished } = Engine.saved();
      const what = [
        count && plural(count, 'the 1 saved result', `all ${count} saved results`),
        kept && 'also the ones you marked with "Keep"',
        unfinished && 'the unfinished search',
      ].filter(Boolean);
      said.textContent = what.length ? '' : 'There are no saved results in this browser.';
      if (!what.length) return;
      byId('del-q').textContent = `Delete ${what.join(', ')}? This cannot be undone.`;
      ask(true);
    };
    byId('del-no').onclick = () => ask(false);
    byId('del-yes').onclick = () => {
      const deleted = Engine.deleteSaved();
      if (deleted) {
        setup.last = null;
        byId('last').hidden = true;
        byId('topast').hidden = true;
        byId('cont').hidden = true;
        openRow = null;
        if (view === 'past') drawPast();
      }
      ask(false);
      said.textContent = deleted ? 'Deleted.' : 'This browser did not allow deleting them.';
    };
  }

  /* ---------- moving between pages ---------- */

  function show(name) {
    view = name;
    if (['res', 'batch'].includes(name)) resultPage = name;
    for (const page of ['setup', 'run', 'res', 'batch', 'past']) byId(page).hidden = page !== name;
    byId('tabs').hidden = !['res', 'batch', 'past'].includes(name);
    byId('tab-res').disabled = !result;
    byId('tab-res').setAttribute('aria-current', name === 'res' || name === 'batch');
    byId('tab-past').setAttribute('aria-current', name === 'past');
    drawTanks();
    if (name === 'setup') {
      byId('s-title').hidden = !choices.spec;
      for (const part of document.querySelectorAll('[data-needs-tank]')) part.hidden = !choices.spec;
      byId('last').hidden = !setup.last;
      byId('topast').hidden = !setup.last;
      drawSummary();
      drawUnfinished();
    }
    if (name === 'run') drawRun();
    if (name === 'past') {
      openRow = null;
      byId('past-err').hidden = true;
      drawPast();
    }
    scrollTo(0, 0);
  }

  function showError(text) {
    byId('err').hidden = !text;
    byId('errt').textContent = text;
  }

  /* the engine calls this on every change */
  function onEngineChange(newRun) {
    run = newRun;
    runReceived = Date.now();
    if (isBusy()) {
      handledRun = null; /* a continued search has the same id as before */
      showError('');
      if (view === 'run') return drawRun();
      drawnBoard = '';
      byId('stopq').hidden = true;
      return show('run');
    }
    if (handledRun === run.id) return;
    handledRun = run.id;
    if (run.phase === 'done') {
      if (run.saved) setup.last = Engine.last();
      if (run.batch) openBatch(run.batch.id);
      else openResult(run.id, run.saved);
    }
    if (run.phase === 'error') {
      show('setup');
      showError(run.error);
    }
  }

  /* ---------- begin ---------- */

  async function begin() {
    drawTanks();
    prepareSetup();
    prepareRun();
    prepareResults();
    prepareBatch();
    preparePast();
    prepareDelete();
    byId('errx').onclick = () => showError('');

    const blocked = Engine.blocked();
    if (blocked) showBlocked(blocked);
    try {
      setup = await Engine.setup();
    } catch (error) {
      return showBlocked(`The loot list could not be loaded. Refresh the page. (${error.message})`);
    }
    Engine.onchange(onEngineChange);
    show('setup');
    /* holding a lock asks the browser not to put this tab to sleep while it is in the background */
    navigator.locks?.request('tank-bis-page', { mode: 'shared' }, () => new Promise(() => {}));
  }

  function showBlocked(reason) {
    byId('dead').hidden = false;
    byId('deadt').innerHTML = `<b>This tool cannot run here.</b> ${safe(reason)}`;
  }

  begin();
}
