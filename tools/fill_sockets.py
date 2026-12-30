#!/usr/bin/env python3
"""Fills in how many sockets each item is built with, so nobody has to type it.
Source: SimulationCraft's own item data (engine/dbc/generated/item_data.inc in its source code).
   python fill_sockets.py season.json item_data.inc
Only needed when the loot list changes, for example a new season."""
import json, re, sys
season, data = sys.argv[1], sys.argv[2]
raw = open(season, encoding='utf8').read(); SE = json.loads(raw)
want = {i['id'] for i in SE['items'] + SE['crafted']}; found = {}
for line in open(data, encoding='utf8'):
    m = re.match(r'\s*\{ ".*?",\s*(\d+),.*?\{ (\d+), (\d+), (\d+) \}', line)
    if m and int(m[1]) in want: found[int(m[1])] = sum(int(x) > 0 for x in m.groups()[1:])
gone = [i['name'] for i in SE['items'] + SE['crafted'] if i['id'] not in found]
if gone: sys.exit('Not in SimC\'s item data: ' + ', '.join(gone))
for i in SE['items'] + SE['crafted']:
    if i['slot'] in SE['add_socket']: i['built_in_sockets'] = found[i['id']]
open(season, 'w', encoding='utf8').write(json.dumps(SE, indent=1, ensure_ascii=False) + '\n')
print('Done. Built-in sockets: ' + ', '.join('%s %d' % (i['name'], i['built_in_sockets']) for i in SE['items'] + SE['crafted'] if i.get('built_in_sockets')))
