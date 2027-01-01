# BiS Finder

Finds the highest-DPS gear set for a World of Warcraft spec. SimulationCraft runs inside the web page, on your own CPU. Nothing is installed, and closing the page stops everything.

> ### Designed by Tishuemonster. Coded by AI (Claude).
> The ideas and the design are mine. All of the code was written by Claude, Anthropic's AI.

**Early version.** Blood Death Knight, Vengeance Demon Hunter, Protection Paladin and Protection Warrior, Midnight Season 2. The other tanks come later.

**It only sims damage. It does not measure survival.**

## Good to know
- A Quick search takes about 1 to 2 hours on a fast desktop PC, depending on the tank, and longer on others. You can minimize the page while it runs, and continue later if you close it.
- Results have a margin of error, and two runs can end on slightly different sets.
- Results are saved in your own browser and are not sent anywhere. You can delete them at the bottom of the page.
- Works in current versions of Chrome, Edge and Firefox. Safari has not been tested.

## Run it from this folder (Windows)
You need Python 3.8 or newer. Click **Code > Download ZIP**, unzip it, and double-click `Start BiS Finder.bat`.

## What is in here
| | |
|---|---|
| `site/` | the page itself |
| `site/index.html`, `style.css`, `page.js` | what you see |
| `site/search.js`, `learn.js`, `engine.js`, `worker.js`, `storage.js`, `talents.js`, `race-list.js`, `my-set.js`, `gear-text.js`, `batch.js` | the search, the part that learns from its own sims, what is kept in the browser, reading a talent string, the list of races, your own swaps and pasted gear, several runs in a row, and what runs SimulationCraft |
| `site/_headers` | the security settings the website sends |
| `site/season.json` | loot, item levels, runes, races and other data for the season |
| `site/simc.js`, `site/simc.bin` | SimulationCraft, compiled for browsers |
| `site/licenses.txt` | every license notice. `tools/make_licenses.py` writes it |
| `tools/` | helpers for a new season, and the script that builds SimulationCraft for browsers |
| `tests/` | the automatic tests |
| `serve.py`, `Start BiS Finder.bat` | run the page on your own PC |

## Tests
They run by themselves before every publish. If one fails, the website keeps its old version. To run them yourself you need [Node.js](https://nodejs.org) 22 and Chrome:

| | |
|---|---|
| `npm ci` | installs the two test tools (once) |
| `npm test` | the search with a stand-in for SimulationCraft, and the files of the website |
| `npm run test:simc` | small batches for every tank, the runes, races, weapons and weapon enchants with the real SimulationCraft |
| `npm run test:browser` | clicks through the page in Chrome |
| `npm run record` | records the search again, only after changing it on purpose |

## Credits and licenses
- [SimulationCraft](https://github.com/simulationcraft/simc) does all the simulating. This uses commit `9b6f5f75dcd17aace4447b3a1ef0d7d838d23352`, with its source code unchanged. The `.simc` profiles are also from there.
- This project is licensed under the GNU General Public License, version 3, the same as SimulationCraft. See `LICENSE`.
- Fonts: Barlow and Grenze, SIL Open Font License. See `licenses/`.
- Notices for the libraries inside SimulationCraft and its browser build are in `site/licenses.txt`.
- The drawings on the page are our own. No game artwork is used.
- This is an unofficial fan project, not made or endorsed by Blizzard Entertainment, and not connected to Wowhead or SimulationCraft. World of Warcraft and Blizzard Entertainment are trademarks or registered trademarks of Blizzard Entertainment, Inc., in the U.S. and/or other countries.
