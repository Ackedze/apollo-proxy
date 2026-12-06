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
  textOnlyReadiness: "mixed",             // text-only | mixed | requires-design-product
  coverage: { reviewed: 1, total: 2, label: "partial", limitations: ["Экран 2: часть условий мелкая и нечитабельна"] },
  requirements: [
    { requirement: "Условие комиссии", status: "не проверено", screenId: "1:2", screen: "2. Комиссия", evidence: "Текст на экране не читается" }
  ],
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
    { id: "1:1", name: "3. Подтверждение", status: "checked-issues", recs: [
      { signal: "red", check: "Понятность", criterion: "CTA перед списанием называет действие и сумму", source: "Текст на экране: «Далее» перед списанием 5 000 ₽", confidence: "высокая", action: "исправить текстом", original: "Далее", how: "text", repeat: true,
        issue: "Неясно, что произойдёт после нажатия; критерий: CTA перед списанием называет действие и сумму", variant: "Перевести 5 000 ₽" }
    ]},
    { id: "1:2", name: "2. Комиссия", status: "not-checked", recs: [] }
    // signal: "red" | "yellow" | "green" | "info"; how: "text" | "design"
    // repeat: true — то же замечание было в прошлый запуск и не исправлено
  ],
  state: {}                              // JSON для следующего запуска (см. SKILL.md, шаг 9)
};

const NS = "neuroredakciya";
const W = 600;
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
  "classic":    { text: "Редакторская проверка",               bg: "FEEBEA", fg: "D91D0B" },
  "stopped":    { text: "Остановлено",                         bg: "F3F4F5", fg: "666666" }
};
const COVERAGE_LABEL = { complete: "полное", partial: "частичное", none: "нет" };
const VLABEL = { "fast-track": "fast-track", "classic": "классический" };

function hex(h) {
  return { r: parseInt(h.slice(0, 2), 16) / 255, g: parseInt(h.slice(2, 4), 16) / 255, b: parseInt(h.slice(4, 6), 16) / 255 };
}
function fill(c) { return [{ type: "SOLID", color: c }]; }

const CSV_HEADER = ["Тип записи","ID экрана","Имя экрана","Проверка","Критерий","Исходный текст или требование","Наблюдение / основание","Уверенность","Следующее действие","Вариант замены","Статус","Повтор"];
const CSV_ESC = value => {
  const text = String(value == null ? "" : value);
  const safe = /^[\t\r\n]|^\s*[=+\-@]/u.test(text) ? "'" + text : text;
  return '"' + safe.replace(/"/g, '""') + '"';
};
const CSV_TEXT = value => value == null ? "" : (typeof value === "string" ? value : String(value));

function reviewCsv(review) {
  const rows = [CSV_HEADER];
  const add = row => rows.push(CSV_HEADER.map((_, i) => CSV_TEXT(row[i])));
  const screens = Array.isArray(review?.screens) ? review.screens : [];
  const byId = new Map(screens.filter(s => s && typeof s.id === "string").map(s => [s.id, s.name || ""]));
  const coverage = review?.coverage || {};
  add(["Сводка", "", "", "Маршрут", review?.textOnlyReadiness, review?.flowName, `Запуск: ${CSV_TEXT(review?.run)}; дата: ${CSV_TEXT(review?.date)}; причина: ${CSV_TEXT(review?.reason)}`, "", "", "", review?.verdict]);
  add(["Покрытие", "", "", "Общее", "", "", "Проверено экранов: " + CSV_TEXT(coverage.reviewed) + " из " + CSV_TEXT(coverage.total), "", "", "", COVERAGE_LABEL[coverage.label] || coverage.label, ""]);
  for (const limit of Array.isArray(coverage.limitations) ? coverage.limitations : []) add(["Ограничение покрытия", "", "", "", "", "", limit, "", "", "", "не проверено", ""]);
  for (const q of Array.isArray(review?.requirements) ? review.requirements : []) {
    const id = typeof q?.screenId === "string" ? q.screenId : "";
    add(["Требование паспорта", id, q?.screenName || byId.get(id) || "", "Покрытие требования", "", q?.requirement, q?.evidence, "", "", "", q?.status, ""]);
  }
  for (const s of screens) {
    if (!s) continue;
    add(["Статус экрана", s.id, s.name, "", "", "", "", "", "", "", s.status, ""]);
    for (const r of Array.isArray(s.recs) ? s.recs : []) add(["Замечание", s.id, s.name, r?.check, r?.criterion, r?.original, [r?.issue, r?.source && "Основание: " + r.source].filter(Boolean).join(" · "), r?.confidence, r?.action || r?.how, r?.variant, r?.signal, r?.repeat ? "Да" : ""]);
  }
  for (const r of Array.isArray(review?.flowRecs) ? review.flowRecs : []) {
    const id = typeof r?.screenId === "string" ? r.screenId : "";
    const name = id ? (r?.screenName || byId.get(id) || "") : "";
    add([id ? "Наблюдение по флоу" : "Наблюдение по флоу без экрана", id, name, r?.check, r?.criterion, r?.original, [r?.issue, r?.source && "Основание: " + r.source].filter(Boolean).join(" · "), r?.confidence, r?.action || r?.how, r?.variant, r?.signal, r?.repeat ? "Да" : ""]);
  }
  for (const step of Array.isArray(review?.toFastTrack) ? review.toFastTrack : []) add(["До fast-track", "", "", "Следующий шаг", "", "", step, "", "", "", "требуется", ""]);
  if (review?.sinceLast) {
    const s = review.sinceLast;
    add(["С прошлого запуска", "", "", "Итоги", "", "", `По рекомендации: ${CSV_TEXT(s.asRecommended)}; по-своему: ${CSV_TEXT(s.ownWay)}; не исправлено: ${CSV_TEXT(s.notFixed)}; новых: ${CSV_TEXT(s.newItems)}`, "", "", "", "", ""]);
    for (const x of Array.isArray(s.notFixedList) ? s.notFixedList : []) add(["С прошлого запуска", "", "", "Не исправлено", "", "", x, "", "", "", "открыто", ""]);
  }
  if (review?.agentStats) add(["Статистика рекомендаций", "", "", "Накопительно", "", "", `Всего: ${CSV_TEXT(review.agentStats.given)}; по рекомендации: ${CSV_TEXT(review.agentStats.asRecommended)}; по-своему: ${CSV_TEXT(review.agentStats.ownWay)}; не исправлено: ${CSV_TEXT(review.agentStats.notFixed)}`, "", "", "", "", ""]);
  for (const h of Array.isArray(review?.history) ? review.history : []) add(["История запуска", "", "", `Запуск ${CSV_TEXT(h?.run)}`, "", "", `Дата: ${CSV_TEXT(h?.date)}; красных: ${CSV_TEXT(h?.red)}; жёлтых: ${CSV_TEXT(h?.yellow)}; не текстом: ${CSV_TEXT(h?.nonText)}`, "", "", "", h?.verdict, ""]);
  return rows.map(row => row.map(CSV_ESC).join(",")).join("\r\n");
}

function validateReview(review) {
  const fail = message => { throw new Error("Некорректный REVIEW: " + message); };
  const isText = value => typeof value === "string" && value.trim().length > 0;
  const isCount = value => Number.isInteger(value) && value >= 0;
  const verdicts = ["fast-track", "classic", "stopped"];
  const readiness = ["text-only", "mixed", "requires-design/product"];
  const screenStatuses = ["checked-issues", "checked-clean", "checked-partial", "not-checked"];
  const requirementStatuses = ["выполнено", "частично", "не найдено", "не проверено"];
  const signals = ["red", "yellow", "green", "info"];
  const howValues = ["text", "design", "question"];
  const actionToHow = { "исправить текстом":"text", "нужно решение команды/дизайнера":"design", "задать вопрос":"question" };
  if (!review || typeof review !== "object" || Array.isArray(review)) fail("ожидался объект.");
  if (!Array.isArray(review.screenIds) || !review.screenIds.length || !review.screenIds.every(isText) || new Set(review.screenIds).size !== review.screenIds.length) fail("screenIds должен содержать уникальные ID экранов.");
  if (!isText(review.flowName) || !isText(review.date) || !Number.isInteger(review.run) || review.run < 1) fail("нужны flowName, date и положительный номер run.");
  if (!verdicts.includes(review.verdict) || !readiness.includes(review.textOnlyReadiness) || !isText(review.reason)) fail("verdict, textOnlyReadiness или reason отсутствует либо недопустим.");
  if (!Array.isArray(review.screens) || review.screens.length !== review.screenIds.length) fail("screens должны соответствовать screenIds.");
  const ids = new Set();
  for (const s of review.screens) {
    if (!s || !isText(s.id) || !isText(s.name) || !screenStatuses.includes(s.status) || !Array.isArray(s.recs)) fail("у каждого экрана нужны id, name, status и массив recs.");
    if (!review.screenIds.includes(s.id) || ids.has(s.id)) fail("ID экранов в screens должны совпадать с screenIds и не повторяться.");
    ids.add(s.id);
    if (s.status === "checked-clean" && s.recs.length) fail(`экран «${s.name}» помечен checked-clean, но содержит замечания.`);
    if (s.status === "checked-issues" && !s.recs.length) fail(`экран «${s.name}» помечен checked-issues без замечаний.`);
    if (s.status === "not-checked" && s.recs.length) fail(`экран «${s.name}» не проверен, но содержит замечания.`);
    for (const r of s.recs) {
      if (!r || !isText(r.check) || !isText(r.criterion) || !isText(r.issue) || !isText(r.source) || !isText(r.confidence) || !signals.includes(r.signal) || !howValues.includes(r.how) || !isText(r.action) || actionToHow[r.action] !== r.how || typeof r.repeat !== "boolean") fail(`замечание экрана «${s.name}» имеет неполные или недопустимые поля.`);
      if (r.original != null && typeof r.original !== "string") fail(`исходный текст замечания экрана «${s.name}» должен быть строкой.`);
      if (r.variant != null && typeof r.variant !== "string") fail(`variant замечания экрана «${s.name}» должен быть строкой.`);
      if (r.how === "text" && !isText(r.variant)) fail(`для текстовой правки экрана «${s.name}» нужен вариант замены.`);
      if (r.how !== "text" && r.variant != null && r.variant !== "") fail(`для замечания без текстовой правки экрана «${s.name}» variant должен быть пустым.`);
    }
  }
  if (!review.screenIds.every((id, i) => ids.has(id) && review.screens[i]?.id === id)) fail("screenIds и screens должны содержать одинаковый порядок экранов.");
  if (!Array.isArray(review.requirements)) fail("requirements должен быть массивом.");
  for (const q of review.requirements) {
    if (!q || !isText(q.requirement) || !requirementStatuses.includes(q.status) || !isText(q.evidence) ||
        q.screenId != null && !ids.has(q.screenId) || q.screenName != null && typeof q.screenName !== "string") fail("требование паспорта имеет неполные поля или неизвестный screenId.");
  }
  const c = review.coverage;
  if (!c || !isCount(c.reviewed) || !isCount(c.total) || !Array.isArray(c.limitations) || !c.limitations.every(x => typeof x === "string")) fail("coverage должен содержать reviewed, total и limitations.");
  const reviewed = review.screens.filter(s => s.status !== "not-checked").length;
  const partial = review.screens.some(s => s.status === "checked-partial");
  const expectedLabel = reviewed === 0 ? "none" : reviewed < review.screens.length || partial ? "partial" : "complete";
  if (c.total !== review.screens.length || c.reviewed !== reviewed || c.label !== expectedLabel) fail("счётчики или label coverage не соответствуют статусам экранов.");
  if (!Array.isArray(review.toFastTrack) || !review.toFastTrack.every(isText) || !Array.isArray(review.history) || !review.history.every(h => h && Number.isInteger(h.run) && h.run > 0 && isText(h.date) && verdicts.includes(h.verdict) && isCount(h.red) && isCount(h.yellow) && isCount(h.nonText))) fail("toFastTrack или history имеют неверную структуру.");
  if (!review.agentStats || !["given","asRecommended","ownWay","notFixed"].every(k => isCount(review.agentStats[k]))) fail("agentStats должен содержать числовые счётчики.");
  if (review.sinceLast !== null && (!review.sinceLast || !["asRecommended","ownWay","notFixed","newItems"].every(k => isCount(review.sinceLast[k])) || !Array.isArray(review.sinceLast.notFixedList) || !review.sinceLast.notFixedList.every(isText))) fail("sinceLast должен быть null или содержать счётчики и notFixedList.");
  if (review.flowRecs != null && (!Array.isArray(review.flowRecs) || review.flowRecs.some(r => !r || r.screenId != null && !ids.has(r.screenId) || r.screenName != null && typeof r.screenName !== "string" || !isText(r.check) || !isText(r.criterion) || !isText(r.issue) || !isText(r.source) || !isText(r.confidence) || !signals.includes(r.signal) || !howValues.includes(r.how) || !isText(r.action) || actionToHow[r.action] !== r.how || typeof r.repeat !== "boolean" || r.original != null && typeof r.original !== "string" || r.variant != null && typeof r.variant !== "string" || r.how === "text" && !isText(r.variant) || r.how !== "text" && r.variant != null && r.variant !== ""))) fail("flowRecs имеют неверную структуру.");
  if (!review.state || typeof review.state !== "object" || Array.isArray(review.state)) fail("state должен быть объектом для следующего запуска.");
  try { if (typeof JSON.stringify(review.state) !== "string") fail("state не сериализуется в JSON."); } catch (e) { if (String(e.message).startsWith("Некорректный REVIEW:")) throw e; fail("state не сериализуется в JSON."); }
}

async function pickFont(families, style) {
  for (const family of families) {
    try { await figma.loadFontAsync({ family, style }); return { family, style }; } catch (e) {}
  }
  await figma.loadFontAsync({ family: "Inter", style: style === "Regular" ? "Regular" : "Medium" });
  return { family: "Inter", style: style === "Regular" ? "Regular" : "Medium" };
}

try {
  validateReview(REVIEW);
  const nodes = {};
  for (const id of REVIEW.screenIds) { const n = await figma.getNodeByIdAsync(id); if (n) nodes[id] = n; }
  const list = Object.values(nodes);
  if (list.length !== REVIEW.screenIds.length) throw new Error("Не все экраны из REVIEW доступны в Figma.");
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
  head.appendChild(text(REVIEW.flowName + " · запуск " + REVIEW.run + " · " + REVIEW.date + " · проверено экранов: " + ((REVIEW.coverage && REVIEW.coverage.reviewed) || 0), fReg, 14, C.muted, inner));
  head.appendChild(pill(VERDICT[REVIEW.verdict] || VERDICT.classic, 15));
  head.appendChild(text(REVIEW.reason, fReg, 15, C.ink, inner));
  head.appendChild(text("Готовность исправить найденное текстом: " + REVIEW.textOnlyReadiness, fMed, 14, C.ink, inner));
  if (REVIEW.coverage) head.appendChild(text("Покрытие: " + COVERAGE_LABEL[REVIEW.coverage.label] + " · проверено " + REVIEW.coverage.reviewed + " из " + REVIEW.coverage.total + " экранов", fMed, 14, C.ink, inner));
  if (REVIEW.coverage && REVIEW.coverage.limitations) for (const limit of REVIEW.coverage.limitations) head.appendChild(text("Ограничение: " + limit, fReg, 13, C.muted, inner));
  summary.appendChild(head);

  if (REVIEW.requirements.length) section(summary, "Покрытие требований паспорта", REVIEW.requirements.map(x => x.status + " · " + (x.screenName || (x.screenId && nodes[x.screenId] && nodes[x.screenId].name) || "экран не определён") + " · " + x.requirement + " · " + x.evidence), inner);
  if (REVIEW.flowRecs && REVIEW.flowRecs.length) section(summary, "Наблюдения по флоу", REVIEW.flowRecs.map(r => [r.screenId ? (r.screenName || nodes[r.screenId].name) : "весь флоу", r.check, r.criterion, r.original, r.issue, r.source, r.confidence, r.action, r.variant].filter(Boolean).join(" · ")), inner);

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
  if (REVIEW.agentStats) {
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
    section(summary, "История запусков", REVIEW.history.slice(-8).map(h =>
      h.run + ". " + h.date + " — " + (VLABEL[h.verdict] || h.verdict) +
      " · 🔴 " + h.red + " · 🟡 " + h.yellow + " · нужен дизайнер: " + h.nonText), inner);
  }
  summary.setSharedPluginData(NS, "state", JSON.stringify(REVIEW.state || {}));

  // ---------- Рекомендации под экранами ----------
  let screenFrames = 0;
  const allBottom = Math.max(...list.map(n => n.absoluteBoundingBox.y + n.absoluteBoundingBox.height));
  let reviewY = Math.max(allBottom, summary.y + summary.height) + 120;
  for (const s of REVIEW.screens) {
    const scr = nodes[s.id]; if (!scr) continue;
    let f = findOwn("text-review-screen", "screen", s.id);
    if (!s.recs.length && !f && s.status === "checked-clean") continue;
    if (!f) {
      f = figma.createFrame(); page.appendChild(f);
      f.setSharedPluginData(NS, "type", "text-review-screen");
      f.setSharedPluginData(NS, "screen", s.id);
    }
    f.x = rx + 200; f.y = reviewY;
    const fw = 560;
    card(f, "Рекомендации — " + s.name, fw);
    const iw = fw - 64;
    const top = stack("Заголовок", "HORIZONTAL", 8);
    top.counterAxisAlignItems = "CENTER";
    top.appendChild(text("Рекомендации · " + s.id + " · запуск " + REVIEW.run, fHead, 18, C.ink));
    if (!s.recs.length && s.status === "checked-clean") top.appendChild(pill(BADGE.clean));
    else if (!s.recs.length) top.appendChild(pill({text:({"checked-partial":"проверен частично","checked-issues":"проверен с замечаниями","not-checked":"не проверен"}[s.status] || "не проверен"), bg:"FFF0CC", fg:"79550A"}));
    else top.appendChild(pill({text:s.status === "checked-partial" ? "проверен частично" : "проверен с замечаниями", bg:"FFF0CC", fg:"79550A"}));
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
      for (const [label, value] of [["Исходный текст",r.original],["Основание",r.source],["Уверенность",r.confidence],["Следующее действие",r.action],["Вопрос/критерий",r.criterion]]) if (value) row.appendChild(text(label + ": " + value, fReg, 13, C.muted, iw));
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
    reviewY = f.y + f.height + 24;
  }

  return JSON.stringify({ ok: true, summaryId: summary.id, screenFrames, updated });
} catch (e) {
  return JSON.stringify({ ok: false, error: String(e && e.message || e), csv: reviewCsv(REVIEW) });
}
