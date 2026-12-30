#!/usr/bin/env python3
"""Fills in how many Omnium runes a full folio has, and which ones everybody gets, so nobody has to type it.
Source: SimulationCraft's own talent data (engine/dbc/generated/trait_data.inc in its source code).
   python fill_runes.py season.json trait_data.inc
Run it for a new season and after any patch that adds runes."""
import json, re, sys
season, data = sys.argv[1], sys.argv[2]
raw = open(season, encoding='utf8').read(); SE = json.loads(raw); spots = {}
for line in open(data, encoding='utf8'):
    m = re.match(r'\s*\{\s*6,\s*\d+,\s*(\d+),\s*(\d+),.*?"(Rune of [^"]+)"', line)
    if m: spots.setdefault(m[2], []).append((int(m[1]), re.sub(r'[^a-z0-9 ]', '', m[3].lower().replace('-', '')).replace(' ', '_')))
if not spots: sys.exit('No runes found in that file. The format may have changed.')
new = dict(count=len(spots), everyone={n: i for (i, n), in sorted(v for v in spots.values() if len(v) == 1)})
text = ' "omnium_runes": %s,\n' % json.dumps(new, indent=1).replace('\n', '\n ')
if 'omnium_runes' in SE: raw = re.sub(r' "omnium_runes": \{.*?\n \},\n', lambda m: text, raw, count=1, flags=re.S)
else: raw = raw.replace(' "consumables": {\n  "food"', text + ' "consumables": {\n  "food"', 1)
assert json.loads(raw)['omnium_runes'] == new
open(season, 'w', encoding='utf8').write(raw)
print('Done. A full folio has %d runes. Everyone has: %s' % (new['count'], ', '.join(new['everyone'])))
