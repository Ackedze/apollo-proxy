#!/usr/bin/env python3
"""Детерминированный проход ux-writer: глоссарий, правила гайда по текстам
в интерфейсе, гигиена макета. Дизайн (цвета, шрифты, размеры) не проверяется.

Вход: JSON
{
  "platform": "ab" | "abm",
  "texts": [
    {"screen": "Имя экрана", "node": "12:34", "layer": "Button/Primary",
     "component": "ButtonView", "role": "button", "text": "Подключить",
     "opacity": 1}
  ]
}
Роль — по references/layer-roles.md. Скрытые слои в JSON не передавать вообще.

Выход: JSON
{
  "findings": [...],          # готовые замечания: перенести в таблицу как есть
  "model_candidates": [...],  # код нашёл вхождение, контекст подтверждает модель
  "hygiene": [...],           # гигиена макета: заглушки, роли, прозрачные слои
  "stats": {...}
}

Правила, которые можно исправить механически (пробелы, знаки, тире), собираются
в ОДНО замечание на слой — rule «гайд/автоисправления» — с полем fixed_text:
полный текст слоя со всеми такими исправлениями сразу. Остальные правила дают
отдельные замечания без fixed_text.

Запуск: python3 scripts/check.py input.json
"""
import csv
import json
import re
import sys
import unicodedata
from pathlib import Path

HERE = Path(__file__).parent
NBSP = '\u00a0'     # неразрывный пробел
NNBSP = '\u202f'    # узкий неразрывный пробел
NBH = '\u2011'      # неразрывный дефис
SP = r'[ \u00a0\u202f]'   # любой пробел внутри строки

SKIP_ROLES = {'product_name', 'stub'}
KNOWN_ROLES = {'title', 'subtitle', 'description', 'button', 'link', 'label',
               'placeholder', 'hint', 'error', 'caption', 'tooltip', 'plate',
               'amount', 'status', 'tab', 'stepper', 'navigation', 'product_name',
               'stub'}
# Роли, где по гайду точка в конце не ставится никогда
NO_DOT_ROLES = {'title', 'subtitle', 'button', 'link', 'tab', 'status', 'label',
                'placeholder', 'stepper', 'navigation'}
# Роли — самостоятельные строки: начинаются с заглавной
CAPITAL_ROLES = {'title', 'subtitle', 'description', 'button', 'label', 'hint',
                 'error', 'tooltip', 'tab'}

STUB_RX = re.compile(r'^\s*(text|title|subtitle|label|lorem ipsum.*|заголовок|'
                     r'подзаголовок|текст|описание|кнопка|button)\s*$', re.I)

# --- Переносы (гайд: «Что переносим на следующую строку») ------------------
# Предлоги и союзы до 3 букв, личные местоимения, частицы «не» и «ни».
# «ли», «же», «бы» относятся к предыдущему слову — их не трогаем.
GLUE_WORDS = set('''
в во на с со к ко у о об обо от ото до за из изо по под над для без при про меж
и а но да или ни что как чем
не
я ты он она оно мы вы они
меня мне тебя тебе его него ему нему ей ней её неё ее нее им ним ими ними их них
нас нам нами вас вам вами
'''.split())
GLUE_RX = re.compile(r'(?<![\w\-\u2011])([А-Яа-яЁё]{1,4})' + r'[ ]+' + r'(?=\S)')

CURRENCY_CODES = r'(?:RUB|USD|EUR|CNY|GBP|CHF|JPY|AED|KZT|BYN|AMD|KGS|TRY|HKD|BTC|ETH|USDT|pt\.)'
MONTHS_SHORT = r'(?:янв|фев|мар|апр|авг|сен|окт|ноя|дек)'
DAYS_SHORT = r'(?:пн|вт|ср|чт|пт|сб|вс)'
VAGUE_LINKS = {'здесь', 'тут', 'документ', 'файл', 'ссылка', 'сайт', 'по ссылке',
               'перейдите по ссылке', 'нажмите здесь', 'подробнее тут'}
EMOJI_RX = re.compile('[\U0001F300-\U0001FAFF\U00002600-\U000027BF\U0001F000-\U0001F2FF'
                      '\U0001F900-\U0001F9FF⭐⭕✅❌❗‼⁉]')


def norm(s):
    return unicodedata.normalize('NFC', s).replace(NBH, '-')


def item(t, **kw):
    base = {'screen': t.get('screen'), 'node': t.get('node'),
            'layer': t.get('layer'), 'role': t.get('role'), 'text': t['text']}
    base.update(kw)
    return base


# ============================================================================
# Глоссарий
# ============================================================================

def load_glossary():
    with open(HERE / 'glossary.csv', encoding='utf-8') as f:
        return list(csv.DictReader(f))


def word_re(variant):
    v = norm(variant)
    v = re.sub(r'\s*\[[^\]]*\]\s*', '〔〕', v)
    esc = re.escape(v).replace('〔〕', r'\s+[а-яё][^.!?\n]*')
    esc = esc.replace(r'\ ', SP)
    return re.compile(r'(?<![\w-])' + esc + r'(?![\w-])')


def case_mode(write, avoid):
    if norm(write).lower() == norm(avoid).lower():
        return True
    return avoid[1:] != avoid[1:].lower()


SECTION_ROLES = {'кнопки': {'button'}, 'заголовки': {'title', 'subtitle'}}


def check_glossary(texts, glossary):
    findings, candidates = [], []
    for row in glossary:
        cs = case_mode(row['write'], row['avoid'])
        rx = word_re(row['avoid'])
        if not cs:
            rx = re.compile(rx.pattern, re.IGNORECASE)
        for t in texts:
            m = rx.search(norm(t['text']))
            if not m:
                continue
            need = SECTION_ROLES.get(row['section'])
            role = t.get('role') or ''
            r = row
            if need:
                if role in KNOWN_ROLES and role not in need:
                    continue
                if role not in KNOWN_ROLES:
                    r = dict(row, needs_confirmation='yes',
                             context=(row['context'] + '; ' if row['context'] else '')
                             + f"роль слоя не распознана — подтвердить, что это "
                               f"{row['section'][:-1]}а")
            f = item(t, type='Редполитика' if row['section'] in
                     ('бюрократизмы', 'эмоциональная нейтральность') else 'Глоссарий',
                     rule=f"глоссарий/{row['section']}", severity=row['severity'],
                     found=m.group(0), write=row['write'], context=r['context'])
            (candidates if r['needs_confirmation'] == 'yes' else findings).append(f)
    return findings, candidates


# ============================================================================
# Гайд: механические исправления — одно замечание на слой с fixed_text
# ============================================================================

def autofix(text, role):
    """Возвращает (исправленный текст, список описаний правок)."""
    notes, s = [], text

    def sub(rx, repl, note, flags=0):
        nonlocal s
        new, n = re.subn(rx, repl, s, flags=flags)
        if n and new != s:
            s = new
            notes.append(note)

    # Двойные пробелы
    sub(r'(?<=\S) {2,}(?=\S)', ' ', 'двойной пробел')
    # Прямые кавычки → «ёлочки»
    sub(r'"([^"\n]+)"', '«\\1»', 'прямые кавычки → «ёлочки»')
    # Месяцы и дни недели: сокращения без точки
    sub(r'\b(' + MONTHS_SHORT + r')\.', r'\1', 'точка после сокращения месяца', re.I)
    sub(r'\b(' + DAYS_SHORT + r')\.(?=\s|$)', r'\1', 'точка после сокращения дня недели', re.I)
    # млн., млрд., трлн. — без точки
    sub(r'\b(млн|млрд|трлн)\.', r'\1', 'точка после «млн», «млрд», «трлн»')
    # Ноль перед числом с названием месяца
    sub(r'\b0(\d)(?=' + SP + r'+(?:янв|фев|мар|апр|ма[яй]|июн|июл|авг|сен|окт|ноя|дек))',
        r'\1', 'ноль перед числом месяца')
    # Дробная часть через точку перед ₽, %, млн
    sub(r'\b(\d+)\.(\d+)(?=' + SP + r'*(?:₽|%|млн|млрд|трлн))', r'\1,\2',
        'дробная часть — через запятую')
    # Ссылки без https:// и www
    sub(r'https?://(?:www\.)?', '', 'адрес сайта без https:// и www')
    sub(r'(?<![\w/])www\.', '', 'адрес сайта без www')
    # Среднее тире в составном слове → дефис
    sub(r'(?<=[А-Яа-яЁёA-Za-z])–(?=[А-Яа-яЁёA-Za-z])', '-', 'среднее тире в составном слове → дефис')
    # Дефис вместо минуса перед суммой со знаком валюты
    sub(r'(?:(?<=\s)|^)-' + SP + r'?(?=\d[\d \u00a0\u202f]*(?:,\d+)?' + SP + r'*(?:₽|' + CURRENCY_CODES + r'))',
        '−', 'дефис вместо минуса')
    # Минус и плюс у суммы — слитно
    sub(r'(?:(?<=\s)|^)([−+])' + SP + r'+(?=\d[\d \u00a0\u202f]*(?:,\d+)?' + SP + r'*(?:₽|' + CURRENCY_CODES + r'))',
        r'\1', 'минус или плюс у суммы — слитно с числом')
    # Телефон в приложении — неразрывные пробелы (до разрядов, чтобы телефон не приняли за число)
    def phone(m):
        return m.group(0).replace(' ', NBSP)
    new = re.sub(r'(?:\+7|8)(?: \d{3} \d{3} \d{2} \d{2})', phone, s)
    if new != s:
        s = new
        notes.append('номер телефона — неразрывные пробелы')
    # Разряды: от пяти знаков — узкий неразрывный пробел
    def regroup(m):
        num, tail = m.group(1), m.group(2)
        digits = re.sub(r'\D', '', num)
        if len(digits) < 5:
            return m.group(0)
        return '{:,}'.format(int(digits)).replace(',', NNBSP) + tail
    # 1) суммы, проценты и валюты — в том числе ещё не разбитые
    new = re.sub(r'(?<![\d,.№])(\d{1,3}(?:[ \u00a0\u202f]\d{3})+|\d{5,})(' + SP +
                 r'*(?:₽|%|' + CURRENCY_CODES + r'|млн|млрд|руб))', regroup, s)
    # 2) числа, уже разбитые на разряды обычным пробелом (телефоны выше стали неразрывными)
    new = re.sub(r'(?<![\d,.\u00a0])(\d{1,3}(?:[ \u202f]\d{3})+)(?![\d\u00a0])()', regroup, new)
    # 3) в роли «сумма» — любые пятизначные и больше
    if role == 'amount':
        new = re.sub(r'(?<![\d,.])(\d{5,})(?![\d])()', regroup, new)
    if new != s:
        s = new
        notes.append('разряды — узким неразрывным пробелом')
    # Знак ₽ и коды валют: после числа через узкий неразрывный пробел
    sub(r'(?<=\d)[ \u00a0]*(?=₽)', NNBSP, 'перед ₽ — узкий неразрывный пробел')
    sub(r'(?<=млн|лрд|рлн)[ \u00a0]+(?=₽)', NNBSP, 'перед ₽ — узкий неразрывный пробел')
    sub(r'(?<=\d)[ \u00a0]+(?=' + CURRENCY_CODES + r'\b)', NNBSP, 'перед кодом валюты — узкий неразрывный пробел')
    # Число и млн/млрд/трлн — обычный неразрывный пробел
    sub(r'(?<=\d) +(?=(?:млн|млрд|трлн)\b)', NBSP, 'перед «млн», «млрд», «трлн» — неразрывный пробел')
    # Процент слитно с числом
    sub(r'(?<=\d)' + SP + r'+%', '%', 'знак % — слитно с числом')
    # Номер: № и число через узкий неразрывный пробел
    sub(r'№[ \u00a0]*(?=\d)', '№' + NNBSP, 'между № и числом — узкий неразрывный пробел')
    # Тильда слитно с числом
    sub(r'~' + SP + r'+(?=\d)', '~', 'тильда — слитно с числом')
    # Среднее тире в диапазонах чисел и времени: узкие неразрывные пробелы с двух сторон
    sub(r'(?<=[\d%₽:])' + SP + r'*–' + SP + r'*(?=[\d−])', NNBSP + '–' + NNBSP,
        'среднее тире в диапазоне — узкие неразрывные пробелы')
    # Длинное тире — прибиваем к предыдущему слову
    sub(r'(?<=\S) +—', NBSP + '—', 'перед тире — неразрывный пробел')
    # Короткие слова — к следующему
    glued = []

    def glue(m):
        w = m.group(1)
        if w.lower() in GLUE_WORDS:
            glued.append(w)
            return w + NBSP
        return m.group(0)
    s = GLUE_RX.sub(glue, s)
    if glued:
        uniq = list(dict.fromkeys(glued))
        notes.append('неразрывный пробел после ' + ', '.join(f'«{w}»' for w in uniq))
    # Строка с большой буквы
    if role in CAPITAL_ROLES and re.match(r'^\s*[а-яё]', s):
        i = len(s) - len(s.lstrip())
        s = s[:i] + s[i].upper() + s[i + 1:]
        notes.append('строка — с большой буквы')
    # Точка в конце — роли, где её не ставим никогда
    if role in NO_DOT_ROLES and re.search(r'(?<!\.)\.\s*$', s) and not re.search(r'\b(?:т\.\s?д|т\.\s?п|др|руб|г|ул|д)\.\s*$', s):
        s = re.sub(r'\.\s*$', '', s)
        notes.append('точка в конце не нужна')
    return s, list(dict.fromkeys(notes))


def check_autofix(texts):
    findings, fixed_map = [], {}
    for t in texts:
        fixed, notes = autofix(t['text'], t.get('role'))
        fixed_map[id(t)] = fixed
        if not notes or fixed == t['text']:
            continue
        findings.append(item(t, type='Типографика', rule='гайд/автоисправления',
                             severity='🟡', found='; '.join(notes),
                             write='; '.join(notes).capitalize(), fixed_text=fixed,
                             context=''))
    return findings, fixed_map


# ============================================================================
# Гайд: правила без механического исправления
# ============================================================================

CHECKS = [
    # (имя, регэксп, приоритет, что пишем, нужно подтверждение, роли или None)
    ('год двумя цифрами', r'\b\d{1,2}\.\d{2}\.(\d{2})\b(?!\.\d)', '🟡',
     'Год в дате — полностью: 15.09.2026', False, None),
    ('ноль в дате ДД.ММ.ГГГГ', r'(?<![\d.])0\d\.\d{2}\.\d{4}', '🟡',
     'Без нуля: 9.01.2025. Исключение — таблицы, где дата в столбике', True, None),
    ('слово «года» после года', r'\b\d{4}' + SP + r'+года\b', '🟡',
     'Слово «года» не добавляем: 9 января 2025. Исключение — где год важен, например график платежей', True, None),
    ('наращение', r'\b\d+-(?:е|го|й|я|ю|ое|ая|ой|ого|ому|ом|ым|ых|ую|ий|ух|ти|ми|х)\b', '🟡',
     'Наращения не пишем: 31 декабря, с 1 по 10 число. Если без наращения смысл неясен — числительное словом. Исключение — адреса: 3-я ул. Строителей', True, None),
    ('«тыс.» в сумме', r'\d' + SP + r'*тыс\.?', '🟡',
     'Суммы меньше миллиона — полностью цифрами: 20 000 ₽, не 20 тыс.', False, None),
    ('разряды не разделены', r'\b\d{5,}(?:[.,]\d+)?\b', '🟡',
     'От пяти знаков — разряды через узкий неразрывный пробел: 10 200. Не относится к годам, номерам счетов, телефонам, кодам', True, None),
    ('дефис в диапазоне', r'\b\d+' + SP + r'*-' + SP + r'*\d', '🟡',
     'В диапазонах и интервалах — среднее тире с узкими неразрывными пробелами: 10 – 20, 9:00 – 21:00', True, None),
    ('знак валюты перед числом', r'(?:[₽$€£¥]' + SP + r'*\d)|(?:\b(?:RUB|USD|EUR|CNY)' + SP + r'*\d)', '🟡',
     'Знак или код валюты — после числа: 500 ₽, 15 USD', False, None),
    ('знак 元', r'元', '🟡', 'Юань — знак ¥ или код CNY, не 元', False, None),
    ('слэш между словами', r'[А-Яа-яЁё]' + SP + r'*/' + SP + r'*[А-Яа-яЁё]|₽' + SP + r'*/', '🟡',
     'Слэш заменяем предлогом или союзом: 100 ₽ в месяц, по номеру телефона или карты', False, None),
    ('дефис с пробелами между словами', r'[А-Яа-яЁё,]' + r' - ' + r'[А-Яа-яЁё]', '🟡',
     'Если это тире — длинное «—»; если составное слово — дефис без пробелов', True, None),
    ('среднее тире между словами', r'[а-яё]' + SP + r'–' + SP + r'[а-яё]', '🟡',
     'Между словами в предложении — длинное тире «—». Среднее — только в диапазонах и интервалах (2 октября – 2 ноября, пн – ср)', True, None),
    ('двойной восклицательный знак', r'!{2,}|[!?]{3,}', '🟡',
     'Восклицательный знак не дублируем', False, None),
    ('эмодзи', EMOJI_RX.pattern, '🟡',
     'Эмодзи в тексте не используем — только в пуш-уведомлениях', False, None),
    ('знак вопроса в кнопке или поле', r'\?', '🟡',
     'В кнопках и полях ввода знак вопроса не ставим', False, {'button', 'label', 'placeholder'}),
    ('точка после одного абзаца', r'(?<![.\s])\.\s*$', '🟡',
     'Текст в один абзац — без точки в конце. Точки ставим в FAQ, инструкциях, аккордеонах и если абзацев два и больше', True, {'description', 'hint', 'caption', 'plate', 'tooltip', 'error'}),
    ('телефон со скобками или дефисами', r'(?:\+7|8)' + SP + r'?\(\d{3}\)|(?:\+7|8)-\d{3}-', '🟡',
     'Телефон в приложении — через пробелы: +7 495 755 58 58, 8 800 200 00 00', False, None),
    ('элемент интерфейса в кавычках',
     r'(?<![Нн]ажимая)(?<![Нн]ажав)\b(?:[Нн]ажм\w*|[Вв]ыбер\w*|[Вв]ключ\w*|[Оо]ткро\w*|[Пп]ерейд\w*)' + SP +
     r'+(?:на' + SP + r'+|в' + SP + r'+)?«[^»]+»', '🟡',
     'Элемент интерфейса в тексте — без кавычек, жирным, с заглавной: нажмите **Подключить**. Кавычки — только в юридических подсказках: Нажимая «Подписать»…', True, None),
    ('маска номера', r'[*•●]{2,}' + SP + r'*\d{4}', '🟡',
     'Маскируем буллитами «··», слитно с числом: ··1234', True, None),
]


def check_rules(texts, fixed_map):
    """Проверяет текст ПОСЛЕ автоисправлений, чтобы не дублировать уже исправленное."""
    findings, candidates = [], []
    for t in texts:
        role = t.get('role') or ''
        txt = norm(fixed_map.get(id(t), t['text']))
        for name, rx, sev, msg, confirm, roles in CHECKS:
            if roles is not None and role not in roles:
                continue
            if name == 'точка после одного абзаца' and re.search(r'\n\s*\n', txt):
                continue                       # два абзаца и больше — точки нужны
            for m in re.finditer(rx, txt):
                f = item(t, type='Типографика', rule=f'гайд/{name}', severity=sev,
                         found=m.group(0), write=msg, context='')
                (candidates if confirm else findings).append(f)
                break                          # одно замечание правила на слой
        if role == 'plate':
            m = re.match(r'^\s*([а-яё])', txt)
            if m:
                candidates.append(item(t, type='Типографика', rule='гайд/строчная в начале строки',
                                       severity='🟡', found=txt[:20],
                                       write='Строка — с большой буквы. Исключение — короткие фрагменты вроде «до 10%», если так написаны все плашки блока',
                                       context=''))
        # Кнопка: заглавные внутри — Title Case
        if role == 'button':
            words = re.findall(r'[А-ЯЁA-Za-zа-яё][\w-]*', txt)
            caps = [w for w in words[1:] if w[0].isupper()]
            if caps:
                candidates.append(item(t, type='Типографика', rule='гайд/заглавные в кнопке',
                                       severity='🟡', found=', '.join(caps),
                                       write='В кнопке с заглавной только первое слово, если дальше не название продукта или раздела',
                                       context='проверить, не название ли это'))
        # Ссылка: непонятный текст и знаки препинания
        if role == 'link':
            low = txt.strip().lower().rstrip('.,;:')
            if low in VAGUE_LINKS:
                findings.append(item(t, type='Редполитика', rule='гайд/непонятная ссылка',
                                     severity='🔴', found=txt,
                                     write='По ссылке должно быть понятно, куда она ведёт: «на сайте Альфа-Банка», а не «здесь» или «по ссылке»',
                                     context=''))
            if re.search(r'[.,;:]\s*$', txt):
                findings.append(item(t, type='Типографика', rule='гайд/знак препинания в ссылке',
                                     severity='🟡', found=txt[-1],
                                     write='Знаки препинания в ссылку не включаем', context=''))
            if len(re.findall(r'\S+', txt)) > 4:
                candidates.append(item(t, type='Редполитика', rule='гайд/длинная ссылка',
                                       severity='🟡', found=txt,
                                       write='Ссылка — не длиннее 3–4 слов', context=''))
    return findings, candidates


# ============================================================================
# Гигиена макета
# ============================================================================

def check_hygiene(texts):
    out = []
    for t in texts:
        role = t.get('role') or ''
        if role == 'stub' or STUB_RX.match(t['text']):
            out.append(item(t, type='Гигиена макета', rule='гигиена/заглушка',
                            severity='ℹ️', found=t['text'],
                            write='Заглушка вместо текста — не проверялась'))
        elif role not in KNOWN_ROLES:
            out.append(item(t, type='Гигиена макета', rule='гигиена/роль',
                            severity='ℹ️', found=t.get('layer') or '',
                            write='Роль слоя не распознана по имени слоя и компонента — '
                                  'назвать слой по таблице ролей'))
        if t.get('opacity') is not None and t['opacity'] == 0:
            out.append(item(t, type='Гигиена макета', rule='гигиена/прозрачный слой',
                            severity='ℹ️', found='opacity 0',
                            write='Слой видимый, но полностью прозрачный — скрыть '
                                  'или удалить, если он не нужен'))
    return out


def run(payload):
    texts = [t for t in payload.get('texts', []) if (t.get('text') or '').strip()]
    hygiene = check_hygiene(texts)
    stub_nodes = {h['node'] for h in hygiene if h['rule'] == 'гигиена/заглушка'}
    checkable = [t for t in texts
                 if t.get('role') not in SKIP_ROLES and t.get('node') not in stub_nodes]
    glossary = load_glossary()
    gf, gc = check_glossary(checkable, glossary)
    af, fixed_map = check_autofix(checkable)
    rf, rc = check_rules(checkable, fixed_map)
    findings, cands = gf + af + rf, gc + rc
    return {'findings': findings, 'model_candidates': cands, 'hygiene': hygiene,
            'stats': {'texts': len(texts), 'checked': len(checkable),
                      'glossary_pairs': len(glossary), 'findings': len(findings),
                      'model_candidates': len(cands), 'hygiene': len(hygiene)}}


if __name__ == '__main__':
    src = open(sys.argv[1], encoding='utf-8') if len(sys.argv) > 1 else sys.stdin
    print(json.dumps(run(json.load(src)), ensure_ascii=False, indent=1))
