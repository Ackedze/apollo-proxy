#!/usr/bin/env python3
"""Пересборка scripts/glossary.csv из references/deterministic.md.
Единый источник пар «пишем / не пишем» — markdown; после любой правки таблиц запустить скрипт.
Использование (из корня скилла): python3 scripts/build_data.py references/"""
import re, csv, json, sys
from pathlib import Path

REF = Path(sys.argv[1]) if len(sys.argv) > 1 else Path('.')
R = (REF / 'deterministic.md').read_text(encoding='utf-8')

rows = []
def harvest(text, section, severity, swap=False):
    for line in text.split('\n'):
        if not line.startswith('|') or set(line) <= set('|-— '): continue
        cells = [c.strip() for c in line.strip('|').split('|')]
        if len(cells) < 2 or cells[0] in ('Пишем', 'Негативная коннотация', '⛔'): continue
        write, avoid = (cells[1], cells[0]) if swap else (cells[0], cells[1])
        ctx = cells[2] if len(cells) > 2 else ''
        if ctx in ('—', '-'): ctx = ''
        if avoid in ('—', '-', ''): continue
        for v in [x.strip() for x in re.split(r',\s(?![сС]пасибо)', avoid) if x.strip()]:
            m = re.match(r'^(.*?)\s*\((.+)\)$', v)
            if m: v, ctx = m.group(1), (ctx + '; ' if ctx else '') + m.group(2)
            rows.append({'section': section, 'write': write, 'avoid': v, 'context': ctx,
                         'severity': severity, 'needs_confirmation': 'yes' if ctx else 'no'})

def grab(header):
    m = re.search(re.escape(header) + r'(.*?)(?=\n### |\n## |\Z)', R, re.S)
    return m.group(1) if m else ''

harvest(grab('### Термины'), 'термины', '🟡')
harvest(grab('### Продукты и сервисы'), 'продукты', '🟡')
harvest(grab('### Кнопки'), 'кнопки', '🟡')
harvest(grab('### Заголовки'), 'заголовки', '🟡')
harvest(grab('### Навигация'), 'навигация', '🟡')
harvest(grab('| Негативная коннотация | Нейтральная альтернатива |'),
        'эмоциональная нейтральность', 'ℹ️', swap=True)
harvest(grab('| ⛔ | ✅ |'), 'бюрократизмы', '🟡', swap=True)
for r in rows:
    if r['section'] == 'эмоциональная нейтральность': r['needs_confirmation'] = 'yes'

with open(Path(__file__).parent / 'glossary.csv', 'w', newline='', encoding='utf-8') as f:
    w = csv.DictWriter(f, fieldnames=['section','write','avoid','context','severity','needs_confirmation'])
    w.writeheader(); w.writerows(rows)

print(f'glossary.csv: {len(rows)} пар')
