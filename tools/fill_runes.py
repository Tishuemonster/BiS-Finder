#!/usr/bin/env python3
"""Fills in how many Omnium runes a full folio has, and which ones everybody gets, so nobody has to type it.

Source: SimulationCraft's own talent data (engine/dbc/generated/trait_data.inc in its source code).
   python fill_runes.py season.json trait_data.inc
Run it for a new season and after any patch that adds runes.
"""
import json
import re
import sys

RUNE_LINE = re.compile(r'\s*\{\s*6,\s*\d+,\s*(\d+),\s*(\d+),.*?"(Rune of [^"]+)"')


def simc_name(name):
    """"Rune of Critical Mass" is written as rune_of_critical_mass"""
    without_dashes = name.lower().replace('-', '')
    return re.sub(r'[^a-z0-9 ]', '', without_dashes).replace(' ', '_')


def read_runes(path):
    """Every place in the folio, with the runes that fit there."""
    places = {}
    with open(path, encoding='utf8') as file:
        for line in file:
            match = RUNE_LINE.match(line)
            if match:
                entry, place, name = match.groups()
                places.setdefault(place, []).append((int(entry), simc_name(name)))
    return places


def main():
    if len(sys.argv) != 3:
        sys.exit(__doc__)
    season_path, data_path = sys.argv[1:]
    places = read_runes(data_path)
    if not places:
        sys.exit('No runes found in that file. The format may have changed.')

    # a place with only one rune is not a choice: everybody has it
    without_choice = sorted(runes[0] for runes in places.values() if len(runes) == 1)
    runes = {'count': len(places), 'everyone': {name: entry for entry, name in without_choice}}

    with open(season_path, encoding='utf8') as file:
        season = json.load(file)
    season['omnium_runes'] = runes
    with open(season_path, 'w', encoding='utf8', newline='\n') as file:
        file.write(json.dumps(season, indent=1, ensure_ascii=False) + '\n')
    print('Done. A full folio has %d runes. Everyone has: %s' % (runes['count'], ', '.join(runes['everyone'])))


if __name__ == '__main__':
    main()
