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

HERO_TREE_CHOICE = 3    # the kind of talent where you pick a hero tree
# For every spec in season.json: SimC's numbers for the class, the spec and its hero trees, and our names for the builds
SPECS = {
    'blood': (6, 250, {31: 'sanlayn', 33: 'deathbringer'}),
    'vengeance': (12, 581, {35: 'aldrachi_reaver', 124: 'annihilator'}),
    'guardian': (11, 104, {21: 'druid_of_the_claw', 24: 'elunes_chosen'}),
    'brewmaster': (10, 268, {65: 'shado_pan', 66: 'master_of_harmony'}),
    'protection_paladin': (2, 66, {48: 'templar', 49: 'lightsmith'}),
    'protection_warrior': (1, 73, {61: 'mountain_thane', 62: 'colossus'}),
}

# tree, class, entry, node, ..., { the specs it belongs to }, { ... }, hero tree, kind
TALENT_LINE = re.compile(
    r'\s*\{\s*\d+,\s*(\d+),\s*\d+,\s*(\d+),.*?"[^"]*", \{([^}]*)\}, \{[^}]*\},\s*(\d+), (\d+) \}')


def read_talents(path, class_number):
    """Every talent of a class: { number: [(specs, hero tree, kind), ...] }"""
    talents = {}
    with open(path, encoding='utf8') as file:
        for line in file:
            match = TALENT_LINE.match(line)
            if match and int(match[1]) == class_number:
                specs = [int(spec) for spec in match[3].split(',')]
                talents.setdefault(int(match[2]), []).append((specs, int(match[4]), int(match[5])))
    return talents


def find_hero_trees(data_path, class_number, spec_number, names):
    talents = read_talents(data_path, class_number)
    order = sorted(talents)
    hero = [number for number in order
            if any(kind == HERO_TREE_CHOICE and spec_number in specs for specs, _, kind in talents[number])]
    if len(hero) != 1:
        sys.exit('Found %d places to choose a hero tree instead of 1. The format may have changed.' % len(hero))
    trees = [names.get(tree) for _, tree, _ in talents[hero[0]]]
    if sorted(filter(None, trees)) != sorted(names.values()):
        sys.exit('The hero trees have changed: %s' % talents[hero[0]])
    return {
        'spec_id': spec_number,
        'count': len(order),
        'hero_tree_position': order.index(hero[0]),
        'hero_trees': trees,
    }


def main():
    if len(sys.argv) != 3:
        sys.exit(__doc__)
    season_path, data_path = sys.argv[1:]
    with open(season_path, encoding='utf8') as file:
        season = json.load(file)
    for name, spec in season['specs'].items():
        if name not in SPECS:
            sys.exit('Add %s to SPECS in this script first.' % name)
        spec['talents'] = find_hero_trees(data_path, *SPECS[name])
        print(name, spec['talents'])
    with open(season_path, 'w', encoding='utf8', newline='\n') as file:
        file.write(json.dumps(season, indent=1, ensure_ascii=False) + '\n')


if __name__ == '__main__':
    main()
