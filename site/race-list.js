/* The list to pick a race from: Alliance on the left, Horde on the right, and races of both sides below.
   A normal browser list cannot have two columns. This one works the same way with a keyboard and a screen reader:
   the focus stays on the box, and "aria-activedescendant" says which race is marked. */
function makeRaceList({ box, list, races, onPick }) {
  const SIDES = ['Alliance', 'Horde', 'Both'];
  const TYPING_PAUSE = 800; /* letters typed faster than this, in milliseconds, belong together */
  const columns = SIDES.map((side) => races.filter((race) => race.side === side));
  const ordered = columns.flat();
  const optionId = (race) => 'race-' + race.id;
  let marked = 0; /* its place in "ordered" */
  let chosen = null;
  let typed = '';
  let typedAt = 0;

  function make(tag, properties, ...children) {
    const element = Object.assign(document.createElement(tag), properties);
    element.append(...children);
    return element;
  }

  function drawOptions() {
    const groups = columns.map((column, index) => {
      if (!column.length) return '';
      const title = make('h3', { id: 'races-' + index, textContent: SIDES[index] });
      title.setAttribute('role', 'presentation');
      const options = column.map((race) => {
        const option = make('div', { id: optionId(race), className: 'race-o', textContent: race.name });
        option.setAttribute('role', 'option');
        option.dataset.race = race.id;
        return option;
      });
      const group = make('div', { className: 'race-g' }, title, ...options);
      group.setAttribute('role', 'group');
      group.setAttribute('aria-labelledby', title.id);
      return group;
    });
    list.replaceChildren(...groups);
  }

  const isOpen = () => !list.hidden;

  function mark(place) {
    marked = Math.max(0, Math.min(ordered.length - 1, place));
    const id = optionId(ordered[marked]);
    for (const option of list.querySelectorAll('[role=option]')) {
      option.classList.toggle('on', option.id === id);
      option.setAttribute('aria-selected', option.dataset.race === chosen);
    }
    box.setAttribute('aria-activedescendant', id);
    byIdIn(id).scrollIntoView({ block: 'nearest' });
  }
  const byIdIn = (id) => list.querySelector('#' + id);

  function open() {
    list.hidden = false;
    box.setAttribute('aria-expanded', 'true');
    mark(ordered.findIndex((race) => race.id === chosen));
  }

  function close() {
    list.hidden = true;
    typed = '';
    box.setAttribute('aria-expanded', 'false');
    box.removeAttribute('aria-activedescendant');
  }

  function pick(id) {
    const race = ordered.find((other) => other.id === id);
    chosen = race.id;
    box.textContent = race.name;
    box.classList.remove('need');
    close();
    onPick(race.id);
  }

  /* the race in the same row of the other column */
  function sideways(to) {
    const [alliance, horde] = columns;
    const from = to === 1 ? alliance : horde;
    const row = from.indexOf(ordered[marked]);
    if (row < 0 || !columns[to].length) return marked;
    return ordered.indexOf(columns[to][Math.min(row, columns[to].length - 1)]);
  }

  /* Typing "v" goes to the next race that starts with it, and typing "vu" goes to Vulpera. When the list was
     just opened, the marked race itself counts too, so "skip" is 0. */
  function findTyped(letter, skip = 1) {
    const now = Date.now();
    typed = now - typedAt < TYPING_PAUSE ? typed + letter : letter;
    typedAt = now;
    const sameLetter = [...typed].every((other) => other === typed[0]);
    const text = sameLetter ? typed[0] : typed;
    const first = sameLetter ? marked + skip : marked;
    const places = ordered.map((race, index) => (first + index) % ordered.length);
    return places.find((place) => ordered[place].name.toLowerCase().startsWith(text)) ?? marked;
  }

  function onKey(event) {
    const { key } = event;
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const isTyping = typed && Date.now() - typedAt < TYPING_PAUSE;
    const isLetter = /^[a-z']$/i.test(key) || (key === ' ' && isTyping);
    if (!isOpen()) {
      if (!isLetter && !['Enter', ' ', 'ArrowDown', 'ArrowUp'].includes(key)) return;
      event.preventDefault();
      open();
      if (isLetter) mark(findTyped(key.toLowerCase(), 0));
      return;
    }
    if (key === 'Tab') return; /* leaving the box closes the list */
    const moves = {
      ArrowDown: () => mark(marked + 1),
      ArrowUp: () => mark(marked - 1),
      ArrowLeft: () => mark(sideways(0)),
      ArrowRight: () => mark(sideways(1)),
      Home: () => mark(0),
      End: () => mark(ordered.length - 1),
      Escape: close,
      Enter: () => pick(ordered[marked].id),
      ' ': () => pick(ordered[marked].id),
    };
    if (!isLetter && !moves[key]) return;
    event.preventDefault();
    if (isLetter) mark(findTyped(key.toLowerCase()));
    else moves[key]();
  }

  drawOptions();
  close();
  box.textContent = 'Pick your race';
  box.classList.add('need');
  box.onclick = () => (isOpen() ? close() : open());
  box.onkeydown = onKey;
  box.onblur = close;
  list.onpointerdown = (event) => event.preventDefault(); /* keeps the focus on the box */
  list.onmousedown = (event) => event.preventDefault();
  list.onclick = (event) => {
    const option = event.target.closest('[data-race]');
    if (option) pick(option.dataset.race);
  };
}
