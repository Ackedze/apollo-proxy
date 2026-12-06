// Отрисовка ревью в Figma: резюме + рекомендации под каждым экраном.
// Выполняется через Figma:use_figma.
//
// Что код меняет в файле — только собственные фреймы:
//   – резюме «Ревью текстов — …» справа от экранов (одно на набор экранов);
//   – «Рекомендации — <экран>» под каждым экраном, где есть рекомендации
//     или где они были в прошлый раз (тогда — «Замечаний нет»).
// Свои фреймы опознаёт по служебной метке и пересобирает при повторном запуске.
// Экраны, паспорт и чужие узлы не трогает и не двигает.
//
// В метке резюме хранится state — рекомендации и история запусков. Следующий
// запуск читает его через collect_review.js (поле previous) и сравнивает.
//
// Перед запуском замени REVIEW данными ревью.
// Результат: {"ok": true, "summaryId": "…", "screenFrames": N, "updated": bool}
//         или {"ok": false, "error": "…"}. При ok: false — вывод в CSV.

const REVIEW = {
  screenIds: ["1:1", "1:2"],             // все просмотренные экраны
  flowName: "Переводы",
  date: "24.11.2026",
  run: 2,                                // номер запуска на этих экранах
  verdict: "classic",                    // "fast-track" | "classic"
  reason: "На экране ошибки нет следующего шага",
  toFastTrack: [                         // только для classic: что исправить, коротко
    "Экран 4б «Ошибка»: добавить кнопку «Повторить» — нужен дизайнер"
  ],
  sinceLast: {                           // null при первом запуске
    asRecommended: 3, ownWay: 1, notFixed: 1, newItems: 2,
    notFixedList: ["3. Подтверждение: «Далее» перед списанием"]
  },
  agentStats: { given: 9, asRecommended: 3, ownWay: 1, notFixed: 1 },   // за все запуски
  history: [
    { run: 1, date: "24.11.2026", verdict: "classic", red: 2, yellow: 3, nonText: 2 },
    { run: 2, date: "25.11.2026", verdict: "classic", red: 1, yellow: 2, nonText: 1 }
  ],
  screens: [
    { id: "1:1", name: "3. Подтверждение", recs: [
      { signal: "red", check: "Понятность", how: "text", repeat: true,
        issue: "«Далее» перед списанием — непонятно, что произойдёт", variant: "Перевести 5 000 ₽" }
    ]},
    { id: "1:2", name: "1. Сумма", recs: [] }
    // signal: "red" | "yellow" | "green" | "info"; how: "text" | "design"
    // repeat: true — то же замечание было в прошлый запуск и не исправлено
  ],
  state: {}                              // JSON для следующего запуска (см. SKILL.md, шаг 9)
};

const NS = "neuroredakciya";
const W = 760;
const C = {
  ink: { r: 0, g: 0, b: 0 }, muted: hex("666666"), border: hex("E5E5E5"),
  paper: hex("FFFFFF"), surface: hex("F3F4F5")
};
const BADGE = {
  red:    { text: "🔴 переделать",  bg: "FEEBEA", fg: "D91D0B" },
  yellow: { text: "🟡 поправить",   bg: "FFF0CC", fg: "79550A" },
  green:  { text: "🟢 удачно",      bg: "EBF9F1", fg: "087A43" },
  info:   { text: "ℹ️ уточнить",     bg: "F3F4F5", fg: "666666" },
  text:   { text: "закрыть текстом", bg: "F3F4F5", fg: "000000" },
  design: { text: "нужен дизайнер",  bg: "F3F4F5", fg: "000000" },
  repeat: { text: "не исправлено с прошлого раза", bg: "FEEBEA", fg: "D91D0B" },
  clean:  { text: "Замечаний нет",   bg: "EBF9F1", fg: "087A43" }
};
const VERDICT = {
  "fast-track": { text: "Fast-track: можно закрыть текстами", bg: "EBF9F1", fg: "087A43" },
  "classic":    { text: "Классический процесс",               bg: "FEEBEA", fg: "D91D0B" }
};
const VLABEL = { "fast-track": "fast-track", "classic": "классический" };

function hex(h) {
  return { r: parseInt(h.slice(0, 2), 16) / 255, g: parseInt(h.slice(2, 4), 16) / 255, b: parseInt(h.slice(4, 6), 16) / 255 };
}
function fill(c) { return [{ type: "SOLID", color: c }]; }

async function pickFont(families, style) {
  for (const family of families) {
    try { await figma.loadFontAsync({ family, style }); return { family, style }; } catch (e) {}
  }
  await figma.loadFontAsync({ family: "Inter", style: style === "Regular" ? "Regular" : "Medium" });
  return { family: "Inter", style: style === "Regular" ? "Regular" : "Medium" };
}

try {
  const nodes = {};
  for (const id of REVIEW.screenIds) { const n = await figma.getNodeByIdAsync(id); if (n) nodes[id] = n; }
  const list = Object.values(nodes);
  if (!list.length) throw new Error("screens not found");
  let page = list[0]; while (page && page.type !== "PAGE") page = page.parent;
  if (!page) throw new Error("page not found");
  const key = REVIEW.screenIds.slice().sort().join(",");
  const boxes = list.map(n => n.absoluteBoundingBox).filter(Boolean);
  const rx = Math.max(...boxes.map(b => b.x + b.width));
  const ty = Math.min(...boxes.map(b => b.y));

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
  function stack(name, dir, gap, width) {
    const f = figma.createFrame();
    f.name = name; f.layoutMode = dir; f.itemSpacing = gap; f.fills = [];
    f.primaryAxisSizingMode = "AUTO"; f.counterAxisSizingMode = width ? "FIXED" : "AUTO";
    if (width) f.resize(width, f.height);
    return f;
  }
  function pill(spec, size) {
    const f = stack("Пометка", "HORIZONTAL", 0);
    f.paddingLeft = f.paddingRight = 8; f.paddingTop = f.paddingBottom = 3;
    f.cornerRadius = 100; f.fills = fill(hex(spec.bg));
    f.appendChild(text(spec.text, fMed, size || 11, hex(spec.fg)));
    return f;
  }
  function card(frame, name, width) {
    for (const ch of [...frame.children]) ch.remove();            // только своё содержимое
    frame.name = name;
    frame.layoutMode = "VERTICAL"; frame.itemSpacing = 20;
    frame.paddingLeft = frame.paddingRight = 32; frame.paddingTop = frame.paddingBottom = 32;
    frame.primaryAxisSizingMode = "AUTO"; frame.counterAxisSizingMode = "FIXED";
    frame.resize(width, frame.height);
    frame.fills = fill(C.paper); frame.cornerRadius = 24;
    frame.strokes = fill(C.border); frame.strokeWeight = 1;
  }
  function findOwn(type, field, value) {
    return page.children.find(n => {
      try { return n.getSharedPluginData(NS, "type") === type && n.getSharedPluginData(NS, field) === value; }
      catch (e) { return false; }
    });
  }
  function section(parent, title, lines, inner) {
    const box = stack(title, "VERTICAL", 6, inner);
    box.appendChild(text(title, fHead, 18, C.ink, inner));
    for (const l of lines) box.appendChild(text(l, fReg, 14, C.ink, inner));
    parent.appendChild(box);
  }

  // ---------- Резюме ----------
  let summary = findOwn("text-review-summary", "screens", key);
  const updated = !!summary;
  if (!summary) {
    summary = figma.createFrame(); page.appendChild(summary);
    summary.x = rx + 200; summary.y = ty;
    summary.setSharedPluginData(NS, "type", "text-review-summary");
    summary.setSharedPluginData(NS, "screens", key);
  }
  card(summary, "Ревью текстов — " + REVIEW.flowName, W);
  const inner = W - 64;
  const head = stack("Шапка", "VERTICAL", 10, inner);
  head.appendChild(text("Ревью текстов", fHead, 28, C.ink));
  head.appendChild(text(REVIEW.flowName + " · запуск " + REVIEW.run + " · " + REVIEW.date + " · экранов: " + REVIEW.screenIds.length, fReg, 14, C.muted, inner));
  head.appendChild(pill(VERDICT[REVIEW.verdict] || VERDICT.classic, 15));
  head.appendChild(text(REVIEW.reason, fReg, 15, C.ink, inner));
  summary.appendChild(head);

  if (REVIEW.verdict !== "fast-track" && REVIEW.toFastTrack && REVIEW.toFastTrack.length) {
    section(summary, "Чтобы задача стала fast-track", REVIEW.toFastTrack.map(s => "– " + s), inner);
  }
  if (REVIEW.sinceLast) {
    const s = REVIEW.sinceLast;
    const lines = [
      "Исправлено по рекомендации: " + s.asRecommended,
      "Исправлено по-своему: " + s.ownWay,
      "Не исправлено: " + s.notFixed,
      "Новых замечаний: " + s.newItems
    ].concat((s.notFixedList || []).map(x => "– " + x));
    section(summary, "С прошлого запуска", lines, inner);
  }
  if (REVIEW.agentStats && REVIEW.agentStats.given) {
    const a = REVIEW.agentStats;
    const closed = a.asRecommended + a.ownWay + a.notFixed;
    const pct = closed ? Math.round(a.asRecommended * 100 / closed) : 0;
    section(summary, "Как работают рекомендации", [
      "Всего рекомендаций: " + a.given,
      "Приняты как есть: " + a.asRecommended + (closed ? " (" + pct + "% от проверенных)" : ""),
      "Исправлены по-своему: " + a.ownWay,
      "Не исправлены: " + a.notFixed
    ], inner);
  }
  if (REVIEW.history && REVIEW.history.length > 1) {
    section(summary, "История запусков", REVIEW.history.map(h =>
      h.run + ". " + h.date + " — " + (VLABEL[h.verdict] || h.verdict) +
      " · 🔴 " + h.red + " · 🟡 " + h.yellow + " · нужен дизайнер: " + h.nonText), inner);
  }
  summary.setSharedPluginData(NS, "state", JSON.stringify(REVIEW.state || {}));

  // ---------- Рекомендации под экранами ----------
  let screenFrames = 0;
  for (const s of REVIEW.screens) {
    const scr = nodes[s.id]; if (!scr) continue;
    let f = findOwn("text-review-screen", "screen", s.id);
    if (!s.recs.length && !f) continue;                           // не было и нет — не создаём
    if (!f) {
      f = figma.createFrame(); page.appendChild(f);
      const b = scr.absoluteBoundingBox;
      f.x = b.x; f.y = b.y + b.height + 80;
      f.setSharedPluginData(NS, "type", "text-review-screen");
      f.setSharedPluginData(NS, "screen", s.id);
    }
    const fw = Math.max(Math.round(scr.width || 375), 375);
    card(f, "Рекомендации — " + s.name, fw);
    const iw = fw - 64;
    const top = stack("Заголовок", "HORIZONTAL", 8);
    top.counterAxisAlignItems = "CENTER";
    top.appendChild(text("Рекомендации · запуск " + REVIEW.run, fHead, 18, C.ink));
    if (!s.recs.length) top.appendChild(pill(BADGE.clean));
    f.appendChild(top);
    for (const r of s.recs) {
      const row = stack("Рекомендация", "VERTICAL", 6, iw);
      row.paddingTop = 12; row.strokes = fill(C.border);
      row.strokeTopWeight = 1; row.strokeBottomWeight = 0; row.strokeLeftWeight = 0; row.strokeRightWeight = 0;
      const tags = stack("Пометки", "HORIZONTAL", 6);
      tags.counterAxisAlignItems = "CENTER";
      if (BADGE[r.signal]) tags.appendChild(pill(BADGE[r.signal]));
      if (BADGE[r.how]) tags.appendChild(pill(BADGE[r.how]));
      if (r.repeat) tags.appendChild(pill(BADGE.repeat));
      tags.appendChild(text(r.check || "", fMed, 12, C.muted));
      row.appendChild(tags);
      row.appendChild(text(r.issue || "", fReg, 14, C.ink, iw));
      if (r.variant) {
        const vb = stack("Вариант", "VERTICAL", 4, iw);
        vb.paddingLeft = vb.paddingRight = 12; vb.paddingTop = vb.paddingBottom = 10;
        vb.cornerRadius = 12; vb.fills = fill(C.surface);
        vb.appendChild(text("Вариант", fMed, 12, C.muted));
        vb.appendChild(text(r.variant, fReg, 14, C.ink, iw - 24));
        row.appendChild(vb);
      }
      f.appendChild(row);
    }
    screenFrames++;
  }

  return JSON.stringify({ ok: true, summaryId: summary.id, screenFrames, updated });
} catch (e) {
  return JSON.stringify({ ok: false, error: String(e && e.message || e) });
}
