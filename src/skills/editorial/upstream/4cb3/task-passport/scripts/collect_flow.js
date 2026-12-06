// Сбор флоу для Task Passport. Выполняется через Figma:use_figma (Plugin API).
// ТОЛЬКО ЧТЕНИЕ: никаких изменений узлов, никакого figma.currentPage =,
// никаких create/remove. page.loadAsync() только подгружает страницу для чтения.
//
// Что считать флоу, по порядку:
//   1. NODE_ID — узел из ссылки (сценарий Apollo, где выделения нет);
//   2. текущее выделение в Figma (сценарий плагина): одна секция, обёртка или
//      группа — экраны внутри неё; несколько фреймов — именно они;
//   3. секция SECTION_NAME, если нет ни ссылки, ни выделения.
// Собирает по экранам: видимые тексты, кнопки, степпер, прототипные связи,
// коннекторы-кандидаты и пометки на канве. Расположение задаёт только порядок
// просмотра макетов, не пользовательский сценарий.
// Если ответ обрезается по лимиту — передай в SCREEN_IDS часть экранов
// и запусти 2–3 раза (секцию и связи достаточно собрать в первом вызове).

const SECTION_NAME = "На проверку";
const NODE_ID = null;               // id из ссылки (node-id=12-345 → "12:345"); в плагине — null, берётся выделение
const SCREEN_IDS = null;            // null — все экраны секции; иначе массив id
const TEXT_LIMIT = 400;             // длина одного текста в символах

const norm = s => (s || "").trim().toLowerCase();

// Узел видим, только если видимы он и все родители до границы (не включая её)
function visibleUpTo(node, stopId) {
  let p = node;
  while (p && p.id !== stopId) {
    if (p.visible === false) return false;
    p = p.parent;
  }
  return true;
}

// 1. Найти флоу: ссылка → выделение → секция по имени
const found = [];
let selectedScreens = null;
const selection = (!NODE_ID && figma.currentPage) ? figma.currentPage.selection : [];
if (!NODE_ID && selection.length === 1) {
  found.push({ page: figma.currentPage, section: selection[0] });
} else if (!NODE_ID && selection.length > 1) {
  found.push({ page: figma.currentPage, section: figma.currentPage });
  selectedScreens = selection;
}
if (NODE_ID) {
  const s = await figma.getNodeByIdAsync(NODE_ID);
  let pg = s; while (pg && pg.type !== "PAGE") pg = pg.parent;
  if (pg) await pg.loadAsync();
  if (s && pg) found.push({ page: pg, section: s });
}
for (const page of (NODE_ID || selection.length ? [] : figma.root.children)) {
  await page.loadAsync();
  for (const s of page.findAll(n => n.type === "SECTION" && norm(n.name) === norm(SECTION_NAME))) {
    found.push({ page, section: s });
  }
}
if (found.length !== 1) {
  return JSON.stringify({
    error: found.length ? "sections: " + found.length : "section not found",
    sections: found.map(f => ({ page: f.page.name, id: f.section.id }))
  });
}
const { page, section } = found[0];

// 2. Экраны определяются по типу, иерархии, имени и размерам viewport.
//    Как только узел распознан экраном, его внутренние блоки не обходятся.
const SCREEN_TYPES = new Set(["FRAME", "COMPONENT", "INSTANCE"]);
const SCREEN_NAME_RE = /(screen|экран|page|страниц|artboard|mobile|iphone|android)/i;
const SCREEN_WRAPPER_RE = /(wrapper|container|group|section|flow|обёртк|оберт|контейнер|группа|секция|флоу)/i;
function screenEvidence(n) {
  if (!SCREEN_TYPES.has(n.type)) return null;
  const box = n.absoluteBoundingBox || { width: n.width || 0, height: n.height || 0 };
  const w = box.width || 0, h = box.height || 0, ratio = h ? w / h : 0;
  const viewport = w >= 280 && h >= 450 && w * h >= 140000 && ratio >= 0.24 && ratio <= 2.8;
  const name = n.name || "";
  if (SCREEN_WRAPPER_RE.test(name)) return null;
  const named = SCREEN_NAME_RE.test(name);
  if (n.type === "FRAME" && viewport) {
    const viewportChildren = ("children" in n ? n.children : []).filter(c => {
      if (c.visible === false || c.type !== "FRAME") return false;
      const cb = c.absoluteBoundingBox || { width: c.width || 0, height: c.height || 0 };
      const cw = cb.width || 0, ch = cb.height || 0, cr = ch ? cw / ch : 0;
      return cw >= 280 && ch >= 450 && cw * ch >= 140000 && cr >= 0.24 && cr <= 2.8;
    });
    // Несколько прямых viewport-детей указывают на контейнер с экранами;
    // это дополнительный признак, а не эвристика «2 любых фрейма = wrapper».
    if (viewportChildren.length >= 2) return null;
    if (viewportChildren.length === 1 && !named) {
      const cb = viewportChildren[0].absoluteBoundingBox || { width: viewportChildren[0].width || 0, height: viewportChildren[0].height || 0 };
      if ((cb.width || 0) * (cb.height || 0) <= w * h * 0.6) return null;
    }
    return { source: "figma-structure", confidence: "high", signals: ["frame", "viewport-dimensions"] };
  }
  if (named && w >= 240 && h >= 350) {
    return { source: "figma-structure", confidence: "medium", signals: [n.type.toLowerCase(), "screen-like-name"] };
  }
  return null;
}
function screensOf(container) {
  if (screenEvidence(container)) return [{ node: container, evidence: screenEvidence(container) }];
  if (!["PAGE", "SECTION", "GROUP", "FRAME", "COMPONENT", "INSTANCE"].includes(container.type) || !("children" in container)) return [];
  const out = [];
  for (const c of container.children) {
    if (c.visible === false) continue;
    const evidence = screenEvidence(c);
    if (evidence) out.push({ node: c, evidence });
    else if (["PAGE", "SECTION", "GROUP", "FRAME", "COMPONENT", "INSTANCE"].includes(c.type)) out.push(...screensOf(c));
  }
  return out;
}
const allFrames = selectedScreens
  ? selectedScreens.filter(n => n.visible !== false).flatMap(n => screensOf(n))
  : screensOf(section);
const frameEntries = SCREEN_IDS ? allFrames.filter(x => SCREEN_IDS.includes(x.node.id)) : allFrames;
const allFrameNodes = allFrames.map(x => x.node);
const frames = frameEntries.map(x => x.node);
const screenEvidenceById = new Map(allFrames.map(x => [x.node.id, x.evidence]));
const screenSet = new Set(allFrameNodes.map(f => f.id));   // связи считаем по всем экранам флоу

function screenOf(node) {
  let p = node;
  while (p) { if (screenSet.has(p.id)) return p.id; p = p.parent; }
  return null;
}
function firstText(node) {
  if (!node) return null;
  if (node.type === "TEXT") return node.characters.trim() || null;
  if (!("findAll" in node)) return null;
  const t = node.findAll(n => n.type === "TEXT" && n.characters.trim())
    .filter(n => visibleUpTo(n, node.parent ? node.parent.id : null))[0];
  return t ? t.characters.trim() : null;
}

// 3. Экраны: тексты в порядке чтения, кнопки, прототипные связи
const screens = [], edges = [];
for (const f of frames) {
  const texts = f.findAll(n => n.type === "TEXT")
    .filter(t => visibleUpTo(t, f.parent ? f.parent.id : null))
    .map(t => ({
      t: t.characters.replace(/\s+/g, " ").trim().slice(0, TEXT_LIMIT),
      size: t.fontSize === figma.mixed ? 0 : t.fontSize,
      layer: t.name,
      y: Math.round(t.absoluteTransform[1][2] - f.absoluteTransform[1][2]),
      x: Math.round(t.absoluteTransform[0][2] - f.absoluteTransform[0][2])
    }))
    .filter(x => x.t)
    .sort((a, b) => a.y - b.y || a.x - b.x);

  const buttons = f.findAll(n => ["INSTANCE", "COMPONENT", "FRAME"].includes(n.type)
      && /button|btn|кнопк|cta/i.test(n.name) && visibleUpTo(n, f.parent ? f.parent.id : null))
    .map(b => ({ text: firstText(b), layer: b.name }))
    .filter(b => b.text);

  for (const rn of [f, ...f.findAll(n => "reactions" in n && n.reactions && n.reactions.length)]) {
    for (const r of (rn.reactions || [])) {
      for (const a of (r.actions || (r.action ? [r.action] : []))) {
        if (a && a.type === "NODE") {
          if (!a.destinationId) {
            edges.push({ from: f.id, to: null, via: firstText(rn), source: "prototype", status: "unknown", reason: "prototype-target-missing" });
          } else if (screenSet.has(a.destinationId)) {
            edges.push({ from: f.id, to: a.destinationId, via: firstText(rn), source: "prototype", status: "confirmed" });
          } else {
            edges.push({ from: f.id, to: a.destinationId, via: firstText(rn), source: "prototype", status: "unknown", reason: "target-not-collected-or-not-a-screen" });
          }
        }
      }
    }
    if ("transitionNodeID" in rn && rn.transitionNodeID) {
      const target = rn.transitionNodeID;
      edges.push(screenSet.has(target)
        ? { from: f.id, to: target, via: firstText(rn), source: "prototype", status: "confirmed" }
        : { from: f.id, to: target, via: firstText(rn), source: "prototype", status: "unknown", reason: "target-not-collected-or-not-a-screen" });
    }
  }
  const box = f.absoluteBoundingBox || { x: f.x, y: f.y, width: f.width, height: f.height };
  const step = texts.map(x => x.t.match(/(?:[Шш]аг\s*)?(\d+)\s*(?:из|\/)\s*(\d+)/)).find(Boolean);
  screens.push({
    id: f.id, name: f.name, screenEvidence: screenEvidenceById.get(f.id),
    x: Math.round(box.x), y: Math.round(box.y), w: Math.round(box.width), h: Math.round(box.height),
    stepper: step ? step[0] : null,
    texts, buttons
  });
}

// Порядок просмотра макетов на канве; это не порядок пользовательского сценария.
function readingOrder(list) {
  const left = list.slice(), order = [];
  if (!left.length) return order;
  let cur = left.reduce((a, b) => (b.x + b.y < a.x + a.y ? b : a));
  order.push(cur); left.splice(left.indexOf(cur), 1);
  while (left.length) {
    const score = c => {
      const dx = c.x - cur.x, dy = c.y - cur.y;
      const back = dx < -cur.w / 2 && dy < cur.h / 2;
      return Math.hypot(dx, dy) + (back ? 100000 : 0);
    };
    cur = left.reduce((a, b) => (score(b) < score(a) ? b : a));
    order.push(cur); left.splice(left.indexOf(cur), 1);
  }
  return order;
}

// 4. Стрелки на канве (коннекторы могут лежать и вне секции — ищем по странице)
for (const c of page.findAll(n => n.type === "CONNECTOR")) {
  const sId = c.connectorStart && c.connectorStart.endpointNodeId;
  const eId = c.connectorEnd && c.connectorEnd.endpointNodeId;
  const sNode = sId ? await figma.getNodeByIdAsync(sId) : null;
  const eNode = eId ? await figma.getNodeByIdAsync(eId) : null;
  const a = sId && screenSet.has(sId) ? sId : null;
  const b = eId && screenSet.has(eId) ? eId : null;
  const label = c.text && c.text.characters ? c.text.characters.trim() : null;
  if (a && b && a !== b) edges.push({ from: a, to: b, via: label, source: "connector", status: "hypothesis" });
  else edges.push({
    from: a, to: b, via: label, source: "connector", status: "unknown",
    reason: "connector-does-not-join-two-distinct-screen-frames",
    start: sNode ? `${sNode.name} (${sNode.id})` : sId || "missing endpoint",
    end: eNode ? `${eNode.name} (${eNode.id})` : eId || "missing endpoint"
  });
}

// 5. Служебные пометки: тексты секции вне экранов
const notes = section.findAll(n => n.type === "TEXT" && !screenOf(n) && visibleUpTo(n, section.parent ? section.parent.id : null))
  .slice(0, 60)
  .map(n => ({ t: n.characters.replace(/\s+/g, " ").trim().slice(0, 80),
               x: Math.round(n.absoluteTransform[0][2]), y: Math.round(n.absoluteTransform[1][2]) }));

const knownOutgoing = new Set(edges.filter(e => e.status === "confirmed" || e.status === "hypothesis").map(e => e.from));
const screensWithoutOutgoing = screens.filter(s => !knownOutgoing.has(s.id)).map(s => ({ id: s.id, name: s.name }));
return JSON.stringify({
  page: page.name,
  section: { id: section.id, name: section.name },
  source: NODE_ID ? "link" : (selection.length ? "selection" : "section-name"),
  flowIds: selectedScreens ? selectedScreens.map(n => n.id) : [section.id],
  screens: readingOrder(screens), edges, notes,
  links: {
    confirmed: edges.filter(e => e.status === "confirmed").length,
    hypothesis: edges.filter(e => e.status === "hypothesis").length,
    unknown: edges.filter(e => e.status === "unknown").length
  },
  screensWithoutOutgoing
});
