#!/usr/bin/env python3
"""Compares the races in season.json with the ones SimulationCraft knows. It changes nothing.

Source: SimulationCraft's source code (engine/sc_enums.hpp).
   python check_races.py season.json sc_enums.hpp
Run it whenever SimC is updated. It finds a new race, but not a class that can be a race it could not be before:
SimC does not know that, so check those by hand in the game.
"""
import json
import re
import sys


def simc_races(path):
    """Every player race in SimC. Races of both sides are listed there once for each side."""
    with open(path, encoding='utf8') as file:
        text = file.read()
    match = re.search(r'// Player Races(.*?)RACE_UNKNOWN', text, re.S)
    if not match:
        sys.exit('The list of races was not found. The format may have changed.')
    names = re.findall(r'RACE_([A-Z_]+)', match[1])
    return {'undead'} | {re.sub(r'_(alliance|horde)$', '', name.lower()) for name in names}


def main():
    if len(sys.argv) != 3:
        sys.exit(__doc__)
    season_path, enums_path = sys.argv[1:]
    with open(season_path, encoding='utf8') as file:
        ours = {race['id'] for race in json.load(file)['races']}
    simc = simc_races(enums_path)
    if ours != simc:
        sys.exit('Different. Only in SimC: %s. Only in season.json: %s.'
                 % (sorted(simc - ours) or 'none', sorted(ours - simc) or 'none'))
    print('Done. The same %d races.' % len(ours))


if __name__ == '__main__':
    main()
