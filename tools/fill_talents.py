#!/usr/bin/env python3
"""Fills in what the page needs to read a pasted talent string, so nobody has to type it.

Source: SimulationCraft's own talent data (engine/dbc/generated/trait_data.inc in its source code).
   python fill_talents.py season.json trait_data.inc
Run it for a new season and after any patch that changes talents.

A talent string is a list of yes/no answers for every talent of the class, sorted by number. The page only needs
to know how many there are, and which one is the choice of the hero tree.
"""
import json
import re
import sys

DEATH_KNIGHT = 6
BLOOD = 250
HERO_TREE_CHOICE = 3    # the kind of talent where you pick a hero tree
HERO_TREES = {31: 'sanlayn', 33: 'deathbringer'}    # SimC's numbers, and our names for the builds

# tree, class, entry, node, ..., { the specs it belongs to }, { ... }, hero tree, kind
TALENT_LINE = re.compile(
    r'\s*\{\s*\d+,\s*(\d+),\s*\d+,\s*(\d+),.*?"[^"]*", \{([^}]*)\}, \{[^}]*\},\s*(\d+), (\d+) \}')


def read_talents(path):
    """Every Death Knight talent: { number: [(specs, hero tree, kind), ...] }"""
    talents = {}
    with open(path, encoding='utf8') as file:
        for line in file:
            match = TALENT_LINE.match(line)
            if match and int(match[1]) == DEATH_KNIGHT:
                specs = [int(spec) for spec in match[3].split(',')]
                talents.setdefault(int(match[2]), []).append((specs, int(match[4]), int(match[5])))
    return talents


def main():
    if len(sys.argv) != 3:
        sys.exit(__doc__)
    season_path, data_path = sys.argv[1:]
    talents = read_talents(data_path)
    order = sorted(talents)
    hero = [number for number in order
            if any(kind == HERO_TREE_CHOICE and BLOOD in specs for specs, _, kind in talents[number])]
    if len(hero) != 1:
        sys.exit('Found %d places to choose a hero tree instead of 1. The format may have changed.' % len(hero))

    trees = [HERO_TREES.get(tree) for _, tree, _ in talents[hero[0]]]
    if sorted(filter(None, trees)) != sorted(HERO_TREES.values()):
        sys.exit('The hero trees have changed: %s' % talents[hero[0]])
    with open(season_path, encoding='utf8') as file:
        season = json.load(file)
    season['talents'] = {
        'spec_id': BLOOD,
        'count': len(order),
        'hero_tree_position': order.index(hero[0]),
        'hero_trees': trees,
    }
    with open(season_path, 'w', encoding='utf8', newline='\n') as file:
        file.write(json.dumps(season, indent=1, ensure_ascii=False) + '\n')
    print('Done.', season['talents'])


if __name__ == '__main__':
    main()
