#!/usr/bin/env python3
"""Сборка текстовых выжимок из выгрузок паттернов ДС.

Паттерны ДС описывают и дизайн, и текст. ux-writer нужен только текст, поэтому
скрипт вытаскивает из каждого паттерна текстовую часть и строит индекс.

Использование:
    python3 scripts/build_patterns.py <папка выгрузки АБ> <папка выгрузки АБМ>

Например: python3 scripts/build_patterns.py ~/patterns_ab/patterns ~/patterns_abm/patterns

Результат (перезаписывается целиком):
    patterns/ab/*.md   — текстовые правила и шаблоны паттернов Альфа-Бизнеса (веб)
    patterns/abm/*.md  — текстовые правила паттернов Альфа-Бизнес Мобайла
    patterns/index.md  — индекс: какой паттерн к каким компонентам относится

Как отбирается текст:
- АБ: у правил есть разметка appliesTo. Берём правила с appliesTo: text*,
  а также разделы «Структура текста» и «Шаблоны».
- АБМ: разметки нет. Берём правила, у которых ключ или тело говорят о тексте
  (см. TEXT_KEY / TEXT_BODY), и отбрасываем явно дизайнерские (DESIGN_KEY).
  Отбор эвристический — после пересборки стоит просмотреть patterns/abm/.
"""
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / 'patterns'

# --- АБМ: эвристики отбора ---------------------------------------------------
TEXT_KEY = re.compile(
    r'label|text|copy|writ|tone|spell|word|title|name|language|verb|abbrev|jargon|'
    r'gender|placeholder|hint|message|semantic|plain|caption|descr|blame|'
    r'question|answer|explain|status_names|personif|error|cta|wording|'
    r'currency|date_abbrev|number|punctu|quote|permission|learn_more|got_it|go_to', re.I)
DESIGN_KEY = re.compile(
    r'size|spacing|layout|placement|blur|background|color|green|red|haptic|'
    r'keyboard|icon|animation|radius|padding|margin|glass|grid|skeleton|shimmer|'
    r'height|width|position|fixed_button|scroll|gesture|typograph|align|stack|'
    r'chevron|configure|compensation|refraction|legibil|controls|weight|font|'
    r'_on_the_right|spotlight|illustration|skeleton|trigger|delay|dismissal|'
    r'sheet_size|when_to|where_to|loading_state|behavior|preset|fullscreen', re.I)
TEXT_BODY = re.compile(r'формулир|\bпиш[иеу]|называ[ейю]|глагол|в тексте|текст[а-я]*\s(кнопк|заголов|ошибк|подсказ)', re.I)

# --- АБМ: к каким компонентам относится паттерн (в выгрузке этого нет) -------
# Имена компонентов подобраны по названию паттерна — уточнить у дизайнеров.
ABM_COMPONENTS = {
    'p_abm_amount_formatting': ['Amount', 'сумма'],
    'p_abm_banners': ['Banner', 'баннер'],
    'p_abm_buttons': ['ButtonView', 'Button', 'кнопка'],
    'p_abm_disabled_states': ['Disabled', 'недоступное состояние'],
    'p_abm_empty_states': ['AlertView', 'Empty', 'пустое состояние'],
    'p_abm_faq': ['FAQ', 'вопросы и ответы'],
    'p_abm_filters': ['Filter', 'Chips', 'фильтр'],
    'p_abm_how_to_build_forms': ['Form', 'форма'],
    'p_abm_input_field_text': ['InputView', 'TextField', 'Input', 'поле ввода'],
    'p_abm_input_fields': ['InputView', 'TextField', 'Input', 'поле ввода'],
    'p_abm_landing_pages': ['Landing', 'лендинг'],
    'p_abm_link_usage': ['Link', 'ссылка'],
    'p_abm_navigation_rules': ['NavigationBar', 'навигация'],
    'p_abm_onboarding': ['Onboarding', 'онбординг'],
    'p_abm_popup_sheet_or_snackbar': ['PopupSheet', 'BottomSheet', 'Snackbar', 'шторка'],
    'p_abm_screen_loading': ['Skeleton', 'Loader', 'загрузка'],
    'p_abm_search': ['Search', 'поиск'],
    'p_abm_selection_components': ['Checkbox', 'Radio', 'Switch', 'Select', 'выбор'],
    'p_abm_status_model': ['Status', 'StatusBadge', 'статус'],
    'p_abm_stepper': ['Stepper', 'степпер'],
    'p_abm_uploading_downloading_and_adding': ['FileUpload', 'загрузка файлов'],
}


def ab_meta(text):
    meta = {}
    for line in text.split('\n')[:40]:
        m = re.match(r'^- (\w+):\s*(.*)$', line)
        if m:
            meta[m.group(1)] = m.group(2).strip()
    return meta


def abm_meta(text):
    meta = {}
    m = re.match(r'^---\n(.*?)\n---', text, re.S)
    if m:
        for line in m.group(1).split('\n'):
            mm = re.match(r'^(\w+):\s*(.*)$', line)
            if mm:
                meta[mm.group(1)] = mm.group(2).strip().strip('"')
    return meta


def split_blocks(text, header_rx):
    """Делит текст на блоки по заголовкам, подходящим под header_rx."""
    idx = [m.start() for m in re.finditer(header_rx, text, re.M)]
    return [text[a:b] for a, b in zip(idx, idx[1:] + [len(text)])]


def section(text, title):
    m = re.search(r'^## Section \d+: ' + re.escape(title) + r'\s*\n(.*?)(?=^## |\Z)',
                  text, re.S | re.M)
    return m.group(1).strip() if m else ''


def build_ab(src):
    rows = []
    for f in sorted(Path(src).glob('*.md')):
        text = f.read_text(encoding='utf-8')
        meta = ab_meta(text)
        rules = [b for b in split_blocks(text, r'^### Rule \d+')
                 if re.search(r'^- appliesTo:\s*text', b, re.M)]
        # обрезаем блок правила на следующем разделе «## Section»
        rules = [re.split(r'^## ', b, flags=re.M)[0].strip() for b in rules]
        structure = section(text, 'Структура текста')
        templates = section(text, 'Шаблоны')
        if not rules:
            continue   # паттерн без правил про текст — целиком про дизайн
        title = text.split('\n', 1)[0].lstrip('# ').strip()
        parts = [f'# {title} — текст\n',
                 f'Источник: выгрузка паттерна `{f.name}`, обновлён {meta.get("updatedAt", "?")}. '
                 'Только правила про текст; дизайн отброшен скриптом `build_patterns.py`.\n']
        if structure:
            parts.append('## Структура текста\n\n' + structure + '\n')
        if rules:
            parts.append('## Правила\n\n' + '\n\n'.join(rules) + '\n')
        if templates:
            parts.append('## Шаблоны\n\n' + templates + '\n')
        (OUT / 'ab' / f.name).write_text('\n'.join(parts), encoding='utf-8')
        comps = meta.get('components') or meta.get('component', '')
        rows.append(('АБ (веб)', title, comps.strip('[]').replace('"', ''),
                     meta.get('aliases', '').strip('[]').replace('"', ''),
                     f'patterns/ab/{f.name}', len(rules), 'да' if templates else '—'))
    return rows


def build_abm(src):
    rows = []
    for f in sorted(Path(src).glob('*.md')):
        text = f.read_text(encoding='utf-8')
        meta = abm_meta(text)
        kept = []
        for b in split_blocks(text, r'^### \[Rule\] '):
            b = re.split(r'^## ', b, flags=re.M)[0].strip()
            key = b.split('\n', 1)[0].replace('### [Rule]', '').strip()
            if DESIGN_KEY.search(key):
                continue
            if TEXT_KEY.search(key) or TEXT_BODY.search(b):
                kept.append(b)
        if not kept:
            continue
        title = meta.get('title', f.stem)
        parts = [f'# {title} (АБМ) — текст\n',
                 f'Источник: выгрузка паттерна `{f.name}`, версия {meta.get("version", "?")}, '
                 f'проверен {meta.get("lastReviewed", "?")}. Правила отобраны скриптом по признакам '
                 'текста — дизайнерские правила отброшены, но отбор эвристический.\n',
                 '## Правила\n\n' + '\n\n'.join(kept) + '\n']
        (OUT / 'abm' / f.name).write_text('\n'.join(parts), encoding='utf-8')
        comps = ', '.join(ABM_COMPONENTS.get(f.stem, []))
        rows.append(('АБМ (iOS, Android)', title, comps or '—', '—',
                     f'patterns/abm/{f.name}', len(kept), '—'))
    return rows


def main():
    if len(sys.argv) != 3:
        sys.exit(__doc__)
    for sub in ('ab', 'abm'):
        (OUT / sub).mkdir(parents=True, exist_ok=True)
        for old in (OUT / sub).glob('*.md'):
            old.unlink()
    rows = build_ab(sys.argv[1]) + build_abm(sys.argv[2])
    lines = [
        '# Индекс паттернов',
        '',
        'Собран скриптом `scripts/build_patterns.py` из выгрузок паттернов ДС. '
        'Руками не править — пересобрать скриптом.',
        '',
        'Как пользоваться: определи платформу экрана (АБ — веб, АБМ — мобильное приложение), '
        'затем найди строки, где компонент или синоним совпадает с компонентами на экране. '
        'Читай только найденные файлы.',
        '',
        '| Платформа | Паттерн | Компоненты | Синонимы | Файл | Текстовых правил | Шаблоны текста |',
        '|---|---|---|---|---|---|---|',
    ]
    for r in rows:
        lines.append('| ' + ' | '.join(str(c) for c in r) + ' |')
    lines += [
        '',
        '## Дополнительно, вне выгрузки ДС',
        '',
        '| Платформа | Паттерн | Компоненты | Файл |',
        '|---|---|---|---|',
        '| АБМ (iOS, Android) | AlertView — экраны статуса, ошибки, пустые состояния | '
        'AlertView, AlertViewV1, AlertViewV2 | patterns/editorial/alert-view-mobile.md |',
    ]
    (OUT / 'index.md').write_text('\n'.join(lines) + '\n', encoding='utf-8')
    print(f'Паттернов с текстовой частью: {len(rows)} '
          f'(АБ: {sum(r[0].startswith("АБ (") for r in rows)}, '
          f'АБМ: {sum(r[0].startswith("АБМ") for r in rows)})')


if __name__ == '__main__':
    main()
