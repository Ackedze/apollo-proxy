// Сбор флоу для Task Passport. Выполняется через Figma:use_figma (Plugin API).
// ТОЛЬКО ЧТЕНИЕ: никаких изменений узлов, никакого figma.currentPage =,
// никаких create/remove. page.loadAsync() только подгружает страницу для чтения.
//
// Что считать флоу, по порядку:
//   1. NODE_ID — узел из ссылки (сценарий Apollo, где выделения нет);
//   2. текущее выделение в Figma (сценарий плагина): одна секция, обёртка или
//      группа — экраны внутри неё; несколько фреймов — именно они;
//   3. секция SECTION_NAME, если нет ни ссылки, ни выделения.
// Собирает по экранам: видимые тексты, кнопки, степпер, связи (стрелки на канве
// и прототип, если есть), пометки на канве. Экраны отдаёт в порядке чтения:
// общее движение из левого верхнего угла в правый нижний.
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

// 2. Экраны: фреймы внутри контейнера. Секции, группы и фреймы-обёртки
//    (внутри которых 2+ фрейма) разворачиваем; ссылка на один экран — он сам.
const SCREEN_TYPES = ["FRAME", "COMPONENT", "INSTANCE"];
function isWrapper(n) {
  return "children" in n && n.children.filter(c => c.visible !== false && SCREEN_TYPES.includes(c.type)).length >= 2;
}
function screensOf(sec) {
  if (SCREEN_TYPES.includes(sec.type) && !isWrapper(sec)) return [sec];
  let out = [];
  for (const c of sec.children) {
    if (c.visible === false) continue;
    if (c.type === "SECTION" || c.type === "GROUP" || (c.type === "FRAME" && isWrapper(c))) out = out.concat(screensOf(c));
    else if (SCREEN_TYPES.includes(c.type)) out.push(c);
  }
  return out;
}
const allFrames = selectedScreens
  ? selectedScreens.filter(n => n.visible !== false).flatMap(n => screensOf(n))
  : screensOf(section);
const frames = SCREEN_IDS ? allFrames.filter(f => SCREEN_IDS.includes(f.id)) : allFrames;
const screenSet = new Set(allFrames.map(f => f.id));   // связи считаем по всем экранам флоу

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
        if (a && a.type === "NODE" && a.destinationId && screenSet.has(a.destinationId)) {
          edges.push({ from: f.id, to: a.destinationId, via: firstText(rn), source: "prototype" });
        }
      }
    }
  }
  const box = f.absoluteBoundingBox || { x: f.x, y: f.y, width: f.width, height: f.height };
  const step = texts.map(x => x.t.match(/(?:[Шш]аг\s*)?(\d+)\s*(?:из|\/)\s*(\d+)/)).find(Boolean);
  screens.push({
    id: f.id, name: f.name,
    x: Math.round(box.x), y: Math.round(box.y), w: Math.round(box.width), h: Math.round(box.height),
    stepper: step ? step[0] : null,
    texts, buttons
  });
}

// Порядок чтения: из левого верхнего угла в правый нижний. От текущего экрана —
// к ближайшему правее или ниже; шаг назад (левее и выше) сильно штрафуется.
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
  const a = sNode ? screenOf(sNode) : null, b = eNode ? screenOf(eNode) : null;
  const label = c.text && c.text.characters ? c.text.characters.trim() : null;
  if (a && b && a !== b) edges.push({ from: a, to: b, via: label || firstText(sNode), source: "connector" });
  else if (a || b) edges.push({ from: a, to: b, via: label, source: "connector-broken" });
}

// 5. Служебные пометки: тексты секции вне экранов
const notes = section.findAll(n => n.type === "TEXT" && !screenOf(n) && visibleUpTo(n, section.parent ? section.parent.id : null))
  .slice(0, 60)
  .map(n => ({ t: n.characters.replace(/\s+/g, " ").trim().slice(0, 80),
               x: Math.round(n.absoluteTransform[0][2]), y: Math.round(n.absoluteTransform[1][2]) }));

return JSON.stringify({
  page: page.name,
  section: { id: section.id, name: section.name },
  source: NODE_ID ? "link" : (selection.length ? "selection" : "section-name"),
  flowIds: selectedScreens ? selectedScreens.map(n => n.id) : [section.id],
  screens: readingOrder(screens), edges, notes
});
