// Отрисовка паспорта задачи фреймом в Figma. Выполняется через Figma:use_figma.
//
// ЕДИНСТВЕННОЕ, что этот код меняет в файле, — собственный фрейм паспорта:
// создаёт новый на странице слева от флоу или пересобирает содержимое фрейма,
// который создал раньше (опознаёт по служебной метке). Чужие узлы не трогает,
// флоу и экраны не двигает, внутрь секций и обёрток ничего не кладёт.
//
// Перед запуском замени PASSPORT данными паспорта.
// Результат: {"ok": true, "frameId": "…", "updated": false} или {"ok": false, "error": "…"}.
// При ok: false скилл выводит паспорт в CSV.

const PASSPORT = {
  flowIds: ["123:456"],                 // flowIds из collect_flow.js: выделенная секция или обёртка, выделенные экраны или узел из ссылки
  title: "Паспорт задачи",
  subtitle: "Переводы / На проверку · 19.11.2026",
  status: "Черновик: дизайнер дополняет и подтверждает",
  sections: [
    { name: "Контекст", rows: [
      { label: "Новая фича или доработка", source: "brief", value: "Доработка" }
    ]}
    // source: "brief" — из брифа, "layout" — из макета,
    //         "hypothesis" — гипотеза, "missing" — нужно заполнить, "none" — без пометки
  ]
};

const NS = "neuroredakciya";
const W = 760;
const C = {                              // палитра Альфы, как в Брифмэйкере
  ink: { r: 0, g: 0, b: 0 }, muted: hex("666666"), border: hex("E5E5E5"),
  paper: hex("FFFFFF"), surface: hex("F3F4F5"), red: hex("EF3124")
};
const BADGE = {
  brief:      { text: "из брифа",      bg: "EBF9F1", fg: "087A43" },
  layout:     { text: "из макета",     bg: "F3F4F5", fg: "666666" },
  hypothesis: { text: "гипотеза — подтвердите", bg: "FFF0CC", fg: "79550A" },
  missing:    { text: "нужно заполнить", bg: "FEEBEA", fg: "D91D0B" }
};

function hex(h) {
  return { r: parseInt(h.slice(0, 2), 16) / 255, g: parseInt(h.slice(2, 4), 16) / 255, b: parseInt(h.slice(4, 6), 16) / 255 };
}
function fill(c) { return [{ type: "SOLID", color: c }]; }

// Шрифты: фирменный Styrene, если он есть в файле; иначе Inter (есть всегда)
async function pickFont(families, style) {
  for (const family of families) {
    try { await figma.loadFontAsync({ family, style }); return { family, style }; } catch (e) {}
  }
  await figma.loadFontAsync({ family: "Inter", style: style === "Regular" ? "Regular" : "Medium" });
  return { family: "Inter", style: style === "Regular" ? "Regular" : "Medium" };
}

try {
  const nodes = [];
  for (const id of PASSPORT.flowIds) { const n = await figma.getNodeByIdAsync(id); if (n) nodes.push(n); }
  if (!nodes.length) throw new Error("flow nodes not found");
  let parent = nodes[0]; while (parent && parent.type !== "PAGE") parent = parent.parent;
  if (!parent) throw new Error("page not found");
  const flowKey = PASSPORT.flowIds.slice().sort().join(",");   // тот же флоу — тот же фрейм
  const flowName = nodes.length === 1 ? (nodes[0].name || "").trim() : nodes.length + " экранов";
  // Левый верхний угол флоу в координатах страницы
  const boxes = (nodes.length === 1 && nodes[0].type === "PAGE"
      ? nodes[0].children.filter(n => !(n.getSharedPluginData && n.getSharedPluginData(NS, "type")))
      : nodes)
    .map(n => n.absoluteBoundingBox).filter(Boolean);
  const fx = boxes.length ? Math.min(...boxes.map(b => b.x)) : 0;
  const fy = boxes.length ? Math.min(...boxes.map(b => b.y)) : 0;

  const fReg = await pickFont(["Styrene B LC", "Styrene B"], "Regular");
  const fMed = await pickFont(["Styrene B LC", "Styrene B"], "Medium");
  const fHead = await pickFont(["Styrene A LC", "Styrene A"], "Medium");

  function text(chars, font, size, color, width) {
    const t = figma.createText();
    t.fontName = font; t.fontSize = size; t.fills = fill(color);
    t.characters = chars || "";
    t.lineHeight = { unit: "PERCENT", value: 150 };
    if (width) { t.textAutoResize = "HEIGHT"; t.resize(width, t.height); }
    return t;
  }
  function stack(name, dir, gap) {
    const f = figma.createFrame();
    f.name = name; f.layoutMode = dir; f.itemSpacing = gap; f.fills = [];
    f.primaryAxisSizingMode = "AUTO"; f.counterAxisSizingMode = "AUTO";
    return f;
  }
  function badge(kind) {
    const b = BADGE[kind]; if (!b) return null;
    const f = stack("Пометка", "HORIZONTAL", 0);
    f.paddingLeft = f.paddingRight = 8; f.paddingTop = f.paddingBottom = 3;
    f.cornerRadius = 100; f.fills = fill(hex(b.bg));
    f.appendChild(text(b.text, fMed, 11, hex(b.fg)));
    return f;
  }
  function statusBadge(value) {
    if (!value) return null;
    const f = stack("Статус паспорта", "HORIZONTAL", 0);
    f.paddingLeft = f.paddingRight = 8; f.paddingTop = f.paddingBottom = 3;
    f.cornerRadius = 100; f.fills = fill(C.surface);
    f.appendChild(text(value, fMed, 11, C.muted));
    return f;
  }

  // Найти свой прежний фрейм для этой секции
  let frame = parent.children.find(n => {
    try { return n.getSharedPluginData(NS, "type") === "task-passport" && n.getSharedPluginData(NS, "flow") === flowKey; }
    catch (e) { return false; }
  });
  const updated = !!frame;
  if (frame) { for (const ch of [...frame.children]) ch.remove(); }   // только своё содержимое
  else {
    frame = figma.createFrame();
    parent.appendChild(frame);
    frame.x = fx - W - 200; frame.y = fy;
    frame.setSharedPluginData(NS, "type", "task-passport");
    frame.setSharedPluginData(NS, "flow", flowKey);
  }
  frame.name = "Паспорт задачи — " + flowName;
  frame.layoutMode = "VERTICAL"; frame.itemSpacing = 28;
  frame.paddingLeft = frame.paddingRight = 40; frame.paddingTop = frame.paddingBottom = 40;
  frame.primaryAxisSizingMode = "AUTO"; frame.counterAxisSizingMode = "FIXED";
  frame.resize(W, frame.height);
  frame.fills = fill(C.paper); frame.cornerRadius = 24;
  frame.strokes = fill(C.border); frame.strokeWeight = 1;

  const inner = W - 80;

  // Шапка
  const head = stack("Шапка", "VERTICAL", 8);
  const titleRow = stack("Заголовок", "HORIZONTAL", 12);
  titleRow.counterAxisAlignItems = "CENTER";
  titleRow.appendChild(text(PASSPORT.title, fHead, 32, C.ink));
  head.appendChild(titleRow);
  head.appendChild(text(PASSPORT.subtitle, fReg, 14, C.muted, inner));
  const status = statusBadge(PASSPORT.status);
  if (status) head.appendChild(status);
  frame.appendChild(head);

  // Разделы
  for (const sec of PASSPORT.sections) {
    const box = stack(sec.name, "VERTICAL", 0);
    box.counterAxisSizingMode = "FIXED"; box.resize(inner, box.height);
    box.appendChild(text(sec.name, fHead, 20, C.ink, inner));
    for (const row of sec.rows) {
      const r = stack(row.label, "VERTICAL", 6);
      r.counterAxisSizingMode = "FIXED"; r.resize(inner, r.height);
      r.paddingTop = r.paddingBottom = 14;
      r.strokes = fill(C.border); r.strokeTopWeight = 1; r.strokeBottomWeight = 0;
      r.strokeLeftWeight = 0; r.strokeRightWeight = 0;
      const top = stack("Пункт", "HORIZONTAL", 10);
      top.counterAxisAlignItems = "CENTER";
      top.appendChild(text(row.label, fMed, 13, C.muted));
      const b = badge(row.source); if (b) top.appendChild(b);
      r.appendChild(top);
      const isMissing = row.source === "missing";
      r.appendChild(text(row.value || "Нужно заполнить", fReg, 15, isMissing ? hex("D91D0B") : C.ink, inner));
      box.appendChild(r);
    }
    frame.appendChild(box);
  }

  return JSON.stringify({ ok: true, frameId: frame.id, updated });
} catch (e) {
  return JSON.stringify({ ok: false, error: String(e && e.message || e) });
}
