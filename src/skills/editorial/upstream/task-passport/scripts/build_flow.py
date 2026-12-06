#!/usr/bin/env python3
"""
build_flow.py — сбор данных флоу для Task Passport без MCP.

Запасной путь, если в Apollo нет Figma:use_figma. Берёт JSON файла Figma
(из REST API или выгрузку целиком, например от плагина), находит секцию
«На проверку» и собирает по её экранам:
  - скелет экрана: заголовок, кнопки, лейблы полей, навигация, тип экрана;
  - видимые тексты экрана в порядке чтения (до 400 символов каждый) —
    нужны для описания механики и условий;
  - связи между экранами: стрелки на канве (connector), прототип (prototype),
    реконструкция по нумерации и расположению (heuristic:*);
  - служебные пометки внутри секции: штампы, заголовки групп состояний;
  - сводку по состояниям: сколько экранов основного сценария и сколько
    ошибок, пустых состояний, загрузок.

Использование:
  export FIGMA_TOKEN=figd_...
  python3 build_flow.py <file_key> [--section "На проверку"] [-o flow.json]
  python3 build_flow.py --from-json file.json [--section "На проверку"] [-o flow.json]

Скрытые слои (скрыт сам слой или любой родитель) не попадают в результат.
"""

import argparse
import json
import os
import re
import sys
import urllib.request

API = "https://api.figma.com/v1"

# ---------- REST ----------

def fetch_file(file_key: str, token: str) -> dict:
    req = urllib.request.Request(
        f"{API}/files/{file_key}",
        headers={"X-Figma-Token": token},
    )
    with urllib.request.urlopen(req, timeout=120) as r:
        return json.load(r)

# ---------- обход дерева ----------

def walk(node, fn, depth=0):
    """Обход только видимых узлов: скрытый узел пропускается вместе с детьми."""
    if not is_visible(node):
        return
    fn(node, depth)
    for child in node.get("children", []) or []:
        walk(child, fn, depth + 1)


def walk_all(node, fn, depth=0):
    """Обход всех узлов, включая скрытые — только для индекса родителей."""
    fn(node, depth)
    for child in node.get("children", []) or []:
        walk_all(child, fn, depth + 1)


def is_visible(node) -> bool:
    return node.get("visible", True) is not False


def collect_texts(frame):
    """Все видимые текстовые узлы фрейма: (text, node_id, font_size, name, y)."""
    out = []

    def fn(n, _):
        if n.get("type") == "TEXT" and is_visible(n):
            size = (n.get("style") or {}).get("fontSize", 0)
            y = (n.get("absoluteBoundingBox") or {}).get("y", 0)
            out.append({
                "text": (n.get("characters") or "").strip(),
                "node": n.get("id"),
                "size": size,
                "layer": n.get("name", ""),
                "y": y,
            })

    walk(frame, fn)
    return [t for t in out if t["text"]]

# ---------- эвристики извлечения скелета ----------

BUTTON_HINTS = ("button", "btn", "кнопка", "cta")
INPUT_HINTS = ("input", "field", "поле", "select", "textfield")
LABEL_HINTS = ("label", "лейбл", "заголовок поля")
STEPPER_RE = re.compile(r"шаг\s*\d+\s*из\s*\d+", re.IGNORECASE)
NAV_BACK_HINTS = ("back", "arrow", "назад", "chevron-left")
NAV_CLOSE_HINTS = ("close", "cross", "крестик", "x-mark")

PATTERN_RULES = [
    ("status-success", ("success", "успех", "готово", "успешно")),
    ("status-error", ("error", "ошибка", "не получилось", "упс")),
    ("loading", ("loading", "загрузка", "skeleton", "shimmer")),
    ("empty", ("empty", "пусто", "ничего не найдено")),
    ("confirmation", ("confirm", "подтвержд", "проверьте")),
    ("bottom-sheet", ("bottom sheet", "bottomsheet", "шторка")),
    ("modal", ("modal", "модалка", "popup", "alert")),
]


def name_matches(name: str, hints) -> bool:
    low = (name or "").lower()
    return any(h in low for h in hints)


def extract_skeleton(frame) -> dict:
    box = frame.get("absoluteBoundingBox") or {}
    texts = collect_texts(frame)

    # Заголовок: самый крупный текст в верхней трети экрана
    title = None
    if texts:
        top = [t for t in texts if box.get("height") and t["y"] - box.get("y", 0) < box["height"] / 3]
        pool = top or texts
        title = max(pool, key=lambda t: t["size"])["text"]

    ctas, input_labels = [], []
    nav = {"back": False, "close": False, "stepper": None}

    def fn(n, _):
        if not is_visible(n):
            return
        nm = n.get("name", "")
        if n.get("type") in ("INSTANCE", "COMPONENT", "FRAME", "GROUP"):
            if name_matches(nm, BUTTON_HINTS):
                inner = collect_texts(n)
                if inner:
                    kind = "primary" if "primary" in nm.lower() else (
                        "secondary" if "secondary" in nm.lower() else "unknown")
                    ctas.append({"text": inner[0]["text"], "kind": kind, "node": n.get("id")})
            if name_matches(nm, INPUT_HINTS):
                inner = collect_texts(n)
                label = next((t["text"] for t in inner
                              if name_matches(t["layer"], LABEL_HINTS)), None)
                if not label and inner:
                    label = inner[0]["text"]
                if label:
                    input_labels.append(label)
            if name_matches(nm, NAV_BACK_HINTS):
                nav["back"] = True
            if name_matches(nm, NAV_CLOSE_HINTS):
                nav["close"] = True
        if n.get("type") == "TEXT":
            m = STEPPER_RE.search(n.get("characters") or "")
            if m:
                nav["stepper"] = m.group(0)

    walk(frame, fn)

    # Тип-паттерн: по имени фрейма и заголовку
    pattern = None
    probe = f"{frame.get('name','')} {title or ''}".lower()
    for pat, hints in PATTERN_RULES:
        if any(h in probe for h in hints):
            pattern = pat
            break
    if pattern is None and input_labels:
        pattern = "form"

    return {
        "id": frame.get("id"),
        "name": frame.get("name"),
        "x": box.get("x", 0),
        "y": box.get("y", 0),
        "w": box.get("width", 375),
        "h": box.get("height", 800),
        "title": title,
        "ctas": ctas,
        "input_labels": input_labels,
        "nav": nav,
        "pattern": pattern,
        "texts": [t["text"][:400] for t in sorted(texts, key=lambda t: t["y"])],
    }

# ---------- рёбра ----------

def prototype_edges(frame, screen_ids: set) -> list:
    """Рёбра из прототипа: reactions -> NAVIGATE destinationId, transitionNodeID."""
    edges = []

    def fn(n, _):
        via = None
        if n.get("type") == "TEXT":
            via = (n.get("characters") or "").strip() or None
        elif name_matches(n.get("name", ""), BUTTON_HINTS):
            inner = collect_texts(n)
            via = inner[0]["text"] if inner else n.get("name")

        dest_ids = []
        for reaction in n.get("reactions", []) or []:
            action = reaction.get("action") or {}
            actions = [action] if action else (reaction.get("actions") or [])
            for a in actions:
                d = a.get("destinationId")
                if d:
                    dest_ids.append(d)
        if n.get("transitionNodeID"):
            dest_ids.append(n["transitionNodeID"])

        for d in dest_ids:
            if d in screen_ids:
                edges.append({"from": frame["id"], "to": d,
                              "via": via, "source": "prototype"})

    walk(frame, fn)
    # dedup
    seen, out = set(), []
    for e in edges:
        key = (e["from"], e["to"], e["via"])
        if key not in seen:
            seen.add(key)
            out.append(e)
    return out


def ancestor_screen(node_id: str, parents: dict, screen_ids: set):
    """Поднять произвольный узел до ближайшего экрана-предка."""
    cur = node_id
    while cur is not None:
        if cur in screen_ids:
            return cur
        cur = parents.get(cur)
    return None


def connector_edges_and_notes(page, screen_ids: set, section_ids: set):
    """Рёбра из CONNECTOR-узлов + служебные пометки канвы."""
    parents = {}

    nodes = {}

    def index_all(n, parent_id=None):
        parents[n.get("id")] = parent_id
        nodes[n.get("id")] = n
        for ch in n.get("children", []) or []:
            index_all(ch, n.get("id"))

    index_all(page)

    edges, notes = [], []

    def fn(n, _):
        if n.get("type") == "CONNECTOR":
            start = ((n.get("connectorStart") or {}).get("endpointNodeId"))
            end = ((n.get("connectorEnd") or {}).get("endpointNodeId"))
            a = ancestor_screen(start, parents, screen_ids) if start else None
            b = ancestor_screen(end, parents, screen_ids) if end else None
            if a and b and a != b:
                label = ((n.get("characters") or "").strip() or None)
                if not label and start in nodes:
                    inner = collect_texts(nodes[start])
                    label = inner[0]["text"] if inner else None
                edges.append({"from": a, "to": b, "via": label, "source": "connector"})
            elif a or b:
                notes.append({"t": "⚠ стрелка без цели или внутри одного экрана",
                              "connector": n.get("id")})
        if n.get("type") == "TEXT" and parents.get(n.get("id")) in section_ids:
            box = n.get("absoluteBoundingBox") or {}
            notes.append({"t": (n.get("characters") or "").strip()[:60],
                          "x": box.get("x"), "y": box.get("y")})

    walk(page, fn)
    return edges, notes


NUM_RE = re.compile(r"^(\d+(?:\.\d+)*)")
STEP_RE = re.compile(r"(\d+)\s*(?:из|/)\s*(\d+)")
WORD_RE = re.compile(r"[а-яёa-z]{4,}", re.I)
TERMINAL = {"status-success"}


def stem(w):
    return w.lower()[:5]


def reading_order(screens):
    """Порядок чтения для свободной раскладки: общее движение из левого верхнего
    угла в правый нижний. Жадно: от текущего экрана — к ближайшему, который лежит
    правее или ниже; шаг назад (левее и выше) сильно штрафуется."""
    if not screens:
        return []
    left = list(screens)
    cur = min(left, key=lambda s: s["x"] + s["y"])
    order = [cur]
    left.remove(cur)
    while left:
        def score(c):
            dx, dy = c["x"] - cur["x"], c["y"] - cur["y"]
            dist = (dx * dx + dy * dy) ** 0.5
            backwards = dx < -cur["w"] / 2 and dy < cur["h"] / 2
            return dist + (100000 if backwards else 0)
        cur = min(left, key=score)
        order.append(cur)
        left.remove(cur)
    return order


def heuristic_edges(screens, existing) -> list:
    """Кандидаты в связи там, где нет стрелок и прототипа. Каждая связь с уровнем
    уверенности: high — нумерация имён и степпер, medium — кнопка ведёт на экран
    с созвучным заголовком, low — только расположение. Модель сводит кандидатов
    по правилам SKILL.md и низкую уверенность выносит в вопросы дизайнеру."""
    have = {(e["from"], e["to"]) for e in existing}
    has_out = {e["from"] for e in existing}
    edges = []

    def add(a, b, source, conf, via=None):
        if a["id"] == b["id"] or (a["id"], b["id"]) in have:
            return
        have.add((a["id"], b["id"]))
        edges.append({"from": a["id"], "to": b["id"], "via": via,
                      "source": source, "confidence": conf})

    # 1. Нумерация имён фреймов: 1.1 → 1.2 → 2.1
    def parse_num(name):
        m = NUM_RE.match((name or "").strip())
        return tuple(int(p) for p in m.group(1).split(".")) if m else None
    numbered = sorted([(parse_num(s["name"]), s) for s in screens if parse_num(s["name"])],
                      key=lambda x: x[0])
    for (_, a), (_, b) in zip(numbered, numbered[1:]):
        if a["id"] not in has_out:
            add(a, b, "heuristic:naming", "high")

    # 2. Степпер «Шаг 2 из 4»
    stepped = []
    for s in screens:
        m = STEP_RE.search(s["nav"].get("stepper") or "")
        if m:
            stepped.append((int(m.group(1)), s))
    stepped.sort(key=lambda x: x[0])
    for (n1, a), (n2, b) in zip(stepped, stepped[1:]):
        if n2 == n1 + 1 and a["id"] not in has_out:
            add(a, b, "heuristic:stepper", "high")

    # 3. Кнопка ↔ заголовок следующего экрана. Только вперёд по порядку чтения
    #    и только если совпадение однозначное — иначе это догадка, а не связь.
    pos = {s["id"]: i for i, s in enumerate(reading_order(screens))}
    for a in screens:
        for cta in a["ctas"]:
            cw = {stem(w) for w in WORD_RE.findall(cta["text"] or "")}
            if not cw:
                continue
            hits = [b for b in screens
                    if b["id"] != a["id"] and b["title"] and pos[b["id"]] > pos[a["id"]]
                    and cw & {stem(w) for w in WORD_RE.findall(b["title"])}]
            if len(hits) == 1:
                add(a, hits[0], "heuristic:content", "medium", via=cta["text"])

    # 4. Расположение: порядок чтения из левого верхнего в правый нижний.
    #    Корнер-кейсы — ветка от ближайшего «основного» экрана выше или левее.
    out_now = has_out | {e["from"] for e in edges}
    main = [s for s in screens if s["pattern"] not in CORNER_PATTERNS]
    order = reading_order(main)
    for a, b in zip(order, order[1:]):
        if a["id"] not in out_now and a["pattern"] not in TERMINAL:
            add(a, b, "heuristic:geometry", "low")
    for c in screens:
        if c["pattern"] not in CORNER_PATTERNS:
            continue
        if any(e["to"] == c["id"] for e in existing + edges):
            continue
        before = [m for m in main if m["x"] <= c["x"] + c["w"] / 2 and m["y"] <= c["y"] + c["h"] / 2]
        if before:
            src = min(before, key=lambda m: ((c["x"] - m["x"]) ** 2 + (c["y"] - m["y"]) ** 2) ** 0.5)
            add(src, c, "heuristic:geometry-branch", "low")
    return edges


# ---------- main ----------

CORNER_PATTERNS = {"status-error", "empty", "loading"}


def find_sections(doc, name, page_name=None):
    """Все видимые секции с нужным именем (без учёта регистра и пробелов по краям)."""
    want = name.strip().lower()
    found = []
    for page in doc.get("children", []):
        if page_name and page.get("name") != page_name:
            continue

        def fn(n, _):
            if n.get("type") == "SECTION" and (n.get("name") or "").strip().lower() == want:
                found.append((page, n))
        walk(page, fn)
    return found


def find_node(doc, node_id):
    """Найти узел по id; вернуть (страница, узел)."""
    for page in doc.get("children", []):
        hit = []

        def fn(n, _):
            if n.get("id") == node_id:
                hit.append(n)
        walk_all(page, fn)
        if hit:
            return page, hit[0]
    return None, None


SCREEN_TYPES = ("FRAME", "COMPONENT", "INSTANCE")


def looks_like_wrapper(node):
    """Фрейм-обёртка: внутри него лежат другие фреймы-экраны."""
    kids = [c for c in node.get("children", []) or [] if is_visible(c)]
    return sum(c.get("type") in SCREEN_TYPES for c in kids) >= 2


def screens_of(container):
    """Экраны внутри секции, страницы или фрейма-обёртки. Вложенные секции,
    группы и обёртки разворачиваем; если ссылка — на один экран, это он сам."""
    if container.get("type") in SCREEN_TYPES and not looks_like_wrapper(container):
        return [container]
    out = []
    for c in container.get("children", []) or []:
        if not is_visible(c):
            continue
        if c.get("type") in ("SECTION", "GROUP") or (
                c.get("type") == "FRAME" and looks_like_wrapper(c)):
            out += screens_of(c)
        elif c.get("type") in SCREEN_TYPES:
            out.append(c)
    return out


def section_ids_of(section):
    ids = []

    def fn(n, _):
        if n.get("type") == "SECTION":
            ids.append(n.get("id"))
    walk(section, fn)
    return set(ids) | {section.get("id")}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("file_key", nargs="?")
    ap.add_argument("--from-json", help="Готовый JSON файла Figma вместо запроса к API")
    ap.add_argument("--node-id", default=None,
                    help="id узла со флоу из ссылки дизайнера: секция, фрейм-обёртка или страница")
    ap.add_argument("--section", default="На проверку", help="Имя секции, если ссылки нет")
    ap.add_argument("--page", default=None, help="Искать секцию только на этой странице")
    ap.add_argument("-o", "--out", default="flow.json")
    args = ap.parse_args()

    if args.from_json:
        with open(args.from_json, encoding="utf-8") as fp:
            data = json.load(fp)
    else:
        token = os.environ.get("FIGMA_TOKEN")
        if not args.file_key or not token:
            sys.exit("Нужен file_key и FIGMA_TOKEN или --from-json")
        data = fetch_file(args.file_key, token)
    doc = data.get("document", data)

    if args.node_id:
        page, section = find_node(doc, args.node_id.replace("-", ":"))
        if not section:
            sys.exit(f"Узел {args.node_id} не найден")
    else:
        found = find_sections(doc, args.section, args.page)
        if not found:
            sys.exit(f"Секция «{args.section}» не найдена — передайте --node-id из ссылки")
        if len(found) > 1:
            sys.exit("Секций «{}» несколько: {}".format(
                args.section, "; ".join(f"{p.get('name')} / {s.get('id')}" for p, s in found)))
        page, section = found[0]

    frames = screens_of(section)
    screens, unreadable = [], []
    for f in frames:
        try:
            screens.append(extract_skeleton(f))
        except Exception as e:  # noqa: BLE001 — фрейм не должен ронять весь сбор
            unreadable.append({"id": f.get("id"), "name": f.get("name"), "error": str(e)})

    ids = {s["id"] for s in screens}
    edges = []
    for f in frames:
        edges += prototype_edges(f, ids)
    c_edges, notes = connector_edges_and_notes(page, ids, section_ids_of(section))
    edges += c_edges
    edges += heuristic_edges(screens, edges)

    corner = [s for s in screens if s["pattern"] in CORNER_PATTERNS]
    result = {
        "page": page.get("name"),
        "section": {"id": section.get("id"), "name": section.get("name")},
        "screens": reading_order(screens),
        "edges": edges,
        "notes": notes,
        "states": {
            "main_flow": len(screens) - len(corner),
            "error": sum(s["pattern"] == "status-error" for s in screens),
            "empty": sum(s["pattern"] == "empty" for s in screens),
            "loading": sum(s["pattern"] == "loading" for s in screens),
        },
        "links": {
            "connector": sum(e["source"] == "connector" for e in edges),
            "prototype": sum(e["source"] == "prototype" for e in edges),
            "heuristic": sum(e["source"].startswith("heuristic") for e in edges),
            "low_confidence": sum(e.get("confidence") == "low" for e in edges),
        },
        "unreadable": unreadable,
    }
    with open(args.out, "w", encoding="utf-8") as fp:
        json.dump(result, fp, ensure_ascii=False, indent=2)
    print(f"Секция «{section.get('name')}»: экранов {len(screens)}, связей {len(edges)} "
          f"(стрелки: {result['links']['connector']}, прототип: {result['links']['prototype']}, "
          f"реконструкция: {result['links']['heuristic']}), не прочитано: {len(unreadable)} → {args.out}")


if __name__ == "__main__":
    main()
