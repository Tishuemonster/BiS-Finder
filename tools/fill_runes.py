#!/usr/bin/env python3
"""Fills in the Omnium runes: how many a full folio has, which ones everybody gets, and what there is to choose.

Source: SimulationCraft's own talent data (engine/dbc/generated/trait_data.inc in its source code).
   python fill_runes.py season.json trait_data.inc
Run it for a new season and after any patch that adds runes.
"""
import json
import re
import sys

# tree, class, entry, place, ranks, ..., spell, two more numbers, row, column, order, "name"
RUNE_LINE = re.compile(
    r'\s*\{\s*6,\s*\d+,\s*(\d+),\s*(\d+),(?:\s*\d+,){6}\s*(\d+),\s*\d+,\s*\d+,\s*"(Rune of [^"]+)"')
# the rows of the folio where you choose one rune, and our names for them
CHOICE_ROWS = {1: 'main', 2: 'defense', 4: 'stat', 5: 'last'}


def simc_name(name):
    """"Rune of Critical Mass" is written as rune_of_critical_mass"""
    without_dashes = name.lower().replace('-', '')
    return re.sub(r'[^a-z0-9 ]', '', without_dashes).replace(' ', '_')


def read_runes(path):
    """Every place in the folio, with the runes that fit there: { place: [(entry, row, name), ...] }"""
    places = {}
    with open(path, encoding='utf8') as file:
        for line in file:
            match = RUNE_LINE.match(line)
            if match:
                entry, place, row, name = match.groups()
                places.setdefault(place, []).append((int(entry), int(row), name))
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
    with_choice = {runes[0][1]: runes for runes in places.values() if len(runes) > 1}
    if sorted(with_choice) != sorted(CHOICE_ROWS):
        sys.exit('The folio has choices in rows %s instead of %s. Look at it before changing this script.'
                 % (sorted(with_choice), sorted(CHOICE_ROWS)))
    runes = {
        'count': len(places),
        'everyone': {simc_name(name): entry for entry, _, name in without_choice},
        'choices': {CHOICE_ROWS[row]: {simc_name(name): entry for entry, _, name in with_choice[row]}
                    for row in sorted(with_choice)},
    }

    with open(season_path, encoding='utf8') as file:
        season = json.load(file)
    season['omnium_runes'] = runes
    season['names']['runes'] = {simc_name(name): name for place in places.values() for _, _, name in place}
    with open(season_path, 'w', encoding='utf8', newline='\n') as file:
        file.write(json.dumps(season, indent=1, ensure_ascii=False) + '\n')
    print('Done. A full folio has %d runes. Everyone has: %s' % (runes['count'], ', '.join(runes['everyone'])))
    for choice, options in runes['choices'].items():
        print('Choice "%s": %s' % (choice, ', '.join(options)))


if __name__ == '__main__':
    main()
