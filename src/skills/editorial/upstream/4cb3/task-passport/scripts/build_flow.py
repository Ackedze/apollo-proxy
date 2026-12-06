#!/usr/bin/env python3
"""
build_flow.py — сбор данных флоу для Task Passport без MCP.

Запасной путь, если в Apollo нет Figma:use_figma. Берёт JSON файла Figma
(из REST API или выгрузку целиком, например от плагина), находит секцию
«На проверку» и собирает по её экранам:
  - скелет экрана: заголовок, кнопки, лейблы полей, навигация, тип экрана;
  - видимые тексты экрана в порядке чтения (до 400 символов каждый) —
    нужны для описания механики и условий;
  - подтверждённые прототипом переходы и отдельные гипотезы по косвенным сигналам;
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

def prototype_edges(frame, screen_ids: set) -> tuple[list, list]:
    """Рёбра из прототипа: reactions -> NAVIGATE destinationId, transitionNodeID."""
    edges, unresolved = [], []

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
                if a.get("type") != "NODE":
                    continue
                d = a.get("destinationId")
                if d:
                    dest_ids.append(d)
                else:
                    unresolved.append({"from": frame["id"], "to": None, "via": via,
                                       "source": "prototype", "status": "unknown",
                                       "reason": "prototype-target-missing"})
        if n.get("transitionNodeID"):
            dest_ids.append(n["transitionNodeID"])

        for d in dest_ids:
            if d in screen_ids:
                edges.append({"from": frame["id"], "to": d, "via": via,
                              "source": "prototype", "status": "confirmed"})
            else:
                unresolved.append({"from": frame["id"], "to": d, "via": via,
                                   "source": "prototype", "status": "unknown",
                                   "reason": "target-not-collected-or-not-a-screen"})

    walk(frame, fn)
    # dedup
    seen, out = set(), []
    for e in edges:
        key = (e["from"], e["to"], e["via"])
        if key not in seen:
            seen.add(key)
            out.append(e)
    unresolved_out, seen_unknown = [], set()
    for issue in unresolved:
        key = (issue["from"], issue["to"], issue["via"])
        if key not in seen_unknown:
            seen_unknown.add(key)
            unresolved_out.append(issue)
    return out, unresolved_out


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
            # Коннектор считается межэкранной гипотезой только когда оба
            # endpoint сами являются собранными экранами. Не поднимай вложенный
            # ClickWrapper/HomeIndicator к экрану-предку.
            a = start if start in screen_ids else None
            b = end if end in screen_ids else None
            if a and b and a != b:
                label = ((n.get("characters") or "").strip() or None)
                edges.append({"from": a, "to": b, "via": label,
                              "source": "connector", "status": "hypothesis"})
            else:
                start_node, end_node = nodes.get(start), nodes.get(end)
                def endpoint_label(node_id, node):
                    if not node_id:
                        return "нет endpoint"
                    if node is None:
                        return f"узел {node_id} отсутствует в собранных данных"
                    return f"{node.get('name', node.get('type', 'узел'))} ({node_id})"
                notes.append({
                    "t": "⚠ коннектор не образует связь между двумя отдельными экранами",
                    "connector": n.get("id"), "source": "connector", "status": "unknown",
                    "start": endpoint_label(start, start_node),
                    "end": endpoint_label(end, end_node),
                })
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
    """Порядок просмотра макетов на канве; не является порядком сценария."""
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
    """Только гипотезы по содержанию, нумерации и степперам; геометрия связи не создаёт."""
    have = {(e["from"], e["to"]) for e in existing}
    has_confirmed_out = {e["from"] for e in existing if e.get("status") == "confirmed"}
    edges = []

    def add(a, b, source, conf, via=None):
        if a["id"] == b["id"] or (a["id"], b["id"]) in have:
            return
        have.add((a["id"], b["id"]))
        edges.append({"from": a["id"], "to": b["id"], "via": via,
                      "source": source, "status": "hypothesis", "confidence": conf})

    # 1. Нумерация имён фреймов: 1.1 → 1.2 → 2.1
    def parse_num(name):
        m = NUM_RE.match((name or "").strip())
        return tuple(int(p) for p in m.group(1).split(".")) if m else None
    numbered = sorted([(parse_num(s["name"]), s) for s in screens if parse_num(s["name"])],
                      key=lambda x: x[0])
    for (_, a), (_, b) in zip(numbered, numbered[1:]):
        if a["id"] not in has_confirmed_out:
            add(a, b, "heuristic:naming", "high")

    # 2. Степпер «Шаг 2 из 4»
    stepped = []
    for s in screens:
        m = STEP_RE.search(s["nav"].get("stepper") or "")
        if m:
            stepped.append((int(m.group(1)), s))
    stepped.sort(key=lambda x: x[0])
    for (n1, a), (n2, b) in zip(stepped, stepped[1:]):
        if n2 == n1 + 1 and a["id"] not in has_confirmed_out:
            add(a, b, "heuristic:stepper", "high")

    # 3. CTA ↔ семантически совпадающий заголовок экрана. Уникальное совпадение
    #    создаёт только гипотезу; геометрический порядок не участвует.
    for a in screens:
        for cta in a["ctas"]:
            cw = {stem(w) for w in WORD_RE.findall(cta["text"] or "")}
            if not cw:
                continue
            hits = [b for b in screens
                    if b["id"] != a["id"] and b["title"]
                    and cw & {stem(w) for w in WORD_RE.findall(b["title"])}]
            if len(hits) == 1:
                add(a, hits[0], "heuristic:content", "medium", via=cta["text"])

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


SCREEN_TYPES = {"FRAME", "COMPONENT", "INSTANCE"}
SCREEN_NAME_RE = re.compile(r"(screen|экран|page|страниц|artboard|mobile|iphone|android)", re.I)
SCREEN_WRAPPER_RE = re.compile(r"(wrapper|container|group|section|flow|обёртк|оберт|контейнер|группа|секция|флоу)", re.I)


def screen_evidence(node):
    """Оценить тип, имя, геометрию viewport и вложенные viewport-кандидаты."""
    kind = node.get("type")
    if kind not in SCREEN_TYPES:
        return None
    box = node.get("absoluteBoundingBox") or {}
    width = box.get("width", node.get("width", 0)) or 0
    height = box.get("height", node.get("height", 0)) or 0
    ratio = width / height if height else 0
    viewport = (width >= 280 and height >= 450 and width * height >= 140000
                and 0.24 <= ratio <= 2.8)
    name = node.get("name", "")
    if SCREEN_WRAPPER_RE.search(name):
        return None
    named = bool(SCREEN_NAME_RE.search(name))
    if kind == "FRAME" and viewport:
        viewport_children = []
        for child in node.get("children", []) or []:
            if not is_visible(child) or child.get("type") != "FRAME":
                continue
            child_box = child.get("absoluteBoundingBox") or {}
            cw = child_box.get("width", child.get("width", 0)) or 0
            ch = child_box.get("height", child.get("height", 0)) or 0
            cr = cw / ch if ch else 0
            if cw >= 280 and ch >= 450 and cw * ch >= 140000 and 0.24 <= cr <= 2.8:
                viewport_children.append(cw * ch)
        # Несколько прямых viewport-детей указывают на контейнер с экранами;
        # это дополнительный признак, а не эвристика «2 любых фрейма = wrapper».
        if len(viewport_children) >= 2:
            return None
        if (len(viewport_children) == 1 and not named
                and viewport_children[0] <= width * height * 0.6):
            return None
        return {"source": "figma-structure", "confidence": "high",
                "signals": ["frame", "viewport-dimensions"]}
    if named and width >= 240 and height >= 350:
        return {"source": "figma-structure", "confidence": "medium",
                "signals": [kind.lower(), "screen-like-name"]}
    return None


def screens_of(container):
    """Найти внешние фреймы-экраны по типу, иерархии, имени и размеру.

    Когда фрейм распознан как экран, его содержимое не обходится как набор
    отдельных экранов. Нераспознанные SECTION/GROUP/FRAME служат контейнерами.
    """
    if screen_evidence(container):
        return [(container, screen_evidence(container))]
    out = []
    if container.get("type") not in {"PAGE", "SECTION", "GROUP", "FRAME", "COMPONENT", "INSTANCE"}:
        return out
    for child in container.get("children", []) or []:
        if not is_visible(child):
            continue
        evidence = screen_evidence(child)
        if evidence:
            out.append((child, evidence))
        elif child.get("type") in {"PAGE", "SECTION", "GROUP", "FRAME", "COMPONENT", "INSTANCE"}:
            out.extend(screens_of(child))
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

    screen_candidates = screens_of(section)
    frames = [frame for frame, _ in screen_candidates]
    evidence_by_id = {frame.get("id"): evidence for frame, evidence in screen_candidates}
    screens, unreadable = [], []
    for f in frames:
        try:
            screen = extract_skeleton(f)
            screen["screenEvidence"] = evidence_by_id.get(f.get("id"))
            screens.append(screen)
        except Exception as e:  # noqa: BLE001 — фрейм не должен ронять весь сбор
            unreadable.append({"id": f.get("id"), "name": f.get("name"), "error": str(e)})

    ids = {s["id"] for s in screens}
    edges, unresolved = [], []
    for f in frames:
        found_edges, found_unresolved = prototype_edges(f, ids)
        edges += found_edges
        unresolved += found_unresolved
    c_edges, notes = connector_edges_and_notes(page, ids, section_ids_of(section))
    edges += c_edges
    notes += unresolved
    edges += heuristic_edges(screens, edges)

    outgoing_known = {e["from"] for e in edges if e.get("status") in {"confirmed", "hypothesis"}}
    screens_without_outgoing = [
        {"id": s["id"], "name": s["name"]} for s in screens if s["id"] not in outgoing_known
    ]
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
            "confirmed": sum(e.get("status") == "confirmed" for e in edges),
            "hypothesis": sum(e.get("status") == "hypothesis" for e in edges),
            "unknown": sum(n.get("status") == "unknown" for n in notes),
        },
        "screensWithoutOutgoing": screens_without_outgoing,
        "unreadable": unreadable,
    }
    with open(args.out, "w", encoding="utf-8") as fp:
        json.dump(result, fp, ensure_ascii=False, indent=2)
    print(f"Секция «{section.get('name')}»: экранов {len(screens)}, "
          f"переходов подтверждено прототипом: {result['links']['confirmed']}, "
          f"гипотез: {result['links']['hypothesis']}, неизвестных связей: {result['links']['unknown']}, "
          f"экранов без установленного исходящего перехода: {len(screens_without_outgoing)}, "
          f"не прочитано: {len(unreadable)} → {args.out}")


if __name__ == "__main__":
    main()
