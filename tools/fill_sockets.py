#!/usr/bin/env python3
"""Fills in how many sockets each item is built with, so nobody has to type it.

Source: SimulationCraft's own item data (engine/dbc/generated/item_data.inc in its source code).
   python fill_sockets.py season.json item_data.inc
Only needed when the loot list changes, for example a new season.
"""
import json
import re
import sys

ITEM_LINE = re.compile(r'\s*\{ ".*?",\s*(\d+),.*?\{ (\d+), (\d+), (\d+) \}')


def read_sockets(path, wanted):
    """The number of built-in sockets for every wanted item number."""
    sockets = {}
    with open(path, encoding='utf8') as file:
        for line in file:
            match = ITEM_LINE.match(line)
            if match and int(match[1]) in wanted:
                sockets[int(match[1])] = sum(int(color) > 0 for color in match.groups()[1:])
    return sockets


def main():
    if len(sys.argv) != 3:
        sys.exit(__doc__)
    season_path, data_path = sys.argv[1:]
    with open(season_path, encoding='utf8') as file:
        season = json.load(file)
    items = season['items'] + season['crafted']
    sockets = read_sockets(data_path, {item['id'] for item in items})
    missing = [item['name'] for item in items if item['id'] not in sockets]
    if missing:
        sys.exit("Not in SimC's item data: " + ', '.join(missing))

    for item in items:
        if item['slot'] in season['add_socket']:
            item['built_in_sockets'] = sockets[item['id']]
    with open(season_path, 'w', encoding='utf8', newline='\n') as file:
        file.write(json.dumps(season, indent=1, ensure_ascii=False) + '\n')
    with_sockets = ['%s %d' % (item['name'], item['built_in_sockets']) for item in items if item.get('built_in_sockets')]
    print('Done. Built-in sockets: ' + ', '.join(with_sockets))


if __name__ == '__main__':
    main()
