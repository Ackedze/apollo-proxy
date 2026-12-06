# Локальный редакторский комплект: контракт второго этапа

Состояние: HTTP mounts проверены с подставными providers и оригинальным Python;
финальная поставка и запуск — следующий этап. Оригиналы Passport 0.7@6fbc72a, Reviewer 0.5@4cb3f68,
UX Writer 2.0.10@9d1799f остаются независимыми signed v7 профилями.

## Passport 0.7

Те же `/skills/task-passport/status` и `/skills/task-passport/runs`, заголовок
`X-Apollo-Task-Passport-Key`. Новая negotiated версия `apollo.task-passport.v4`.
Оригинальный 0.6 продолжает использовать v3 со своим прежним пакетом.

Capability в `originals[]`: `schemaVersion`, `skillVersion: "0.7.0"`,
`originalRevision: "6fbc72aaa2c5d774c0656d3308db91a0d50918cf"`,
`collectorSha256: "b1937a22167a1545cc2dc29c32865b587ca60de72a55d35494793cb449e1b17d"`,
`rendererSha256: "f83bc67fe31b3bc2182930c56ac1090fe0d2caa62094c180a08960c3b5659153"`.

POST сохраняет поля v3: `schemaVersion`, `originalRevision`, `collectorSha256`,
`brief`, `capture`, `images`. Значение schemaVersion — v4. `capture` — результат
оригинального collector; `source` сохраняет selection/link/section-name.
Images остаются привязанными к каждому captured screen с прежними receipts.

Успешный run имеет `schemaVersion: "apollo.task-passport.v4"` и прежние
`status/id/skillVersion/provider/editorialDiagnostics/result`.
`result`: `{status, passport, questions, links, csv, captureEvidence}`.
`status: "draft"` содержит исходный PASSPORT: `{flowIds,title,subtitle,status,sections}`.
Section `{name,rows}`, row `{label,source,value}`; source включает `none`.
Разделы в исходном порядке, но могут отсутствовать; число строк не фиксировано.
Нет раздела оценки готовности или сводного readiness/primary gate.
CSV — те же две колонки. Подтверждения/гипотезы/неизвестные связи сохраняют тип
источника; исходные native facts целиком остаются в captureEvidence.

Непонятный предмет задачи: `status: "clarification_required"`, `passport/csv: null`,
`questions` с конкретным вопросом, `links: []`. Это вопрос исходного навыка,
не оценка пригодности. При отсутствии флоу остаётся `flow_not_found`.
Короткий понятный бриф допускается; формальные placeholder/spam/70% guards
берутся из нового references/brief.md, минимального числа слов нет. Для 70%
токен без букв не считается поддержанным; все буквы остальных токенов должны
быть кириллицей/латиницей. `API2` и `ISO20022` допускаются. Сравнение целыми:
`supportedWords * 10 >= words * 7`. Семь слов + три числовых токена допускаются,
шесть + четыре — нет. clarification_required содержит ровно один вопрос.

## Reviewer 0.5

Прежний v3 REVIEW и pending editorDecision. Сохранение истории использует
`review.state.apolloReviewV3.run` и сохраняет legacy state/unviewed screens;
повторная запись одного и того же результата не увеличивает номер запуска.
Readonly TEXT_IDS использует общий обмен ниже.

## Общий readonly native обмен (точные поля)

Версия: `apollo.editorial-native-read.v1`. `/health` объявляет
`editorialNativeReadVersion`; Reviewer `/status` — `nativeReadVersion`.
Для нового запуска клиент явно передаёт заголовок
`X-Apollo-Editorial-Native-Read: apollo.editorial-native-read.v1`.
Без заголовка поведение прежнее, отсутствующие факты остаются ограничением покрытия.
Новый run возвращает `nativeReadVersion`; во время ожидания GET того же run
возвращает optional `nativeRead: {id,kind,screenIds}`. id непрозрачный и одноразовый,
это корреляция, а не доказательство Figma. kind — `reviewer-texts` или
`ux-screen-images`. Только подмножество исходных captured/exportable scope IDs.

Ответ отправляется **POST на тот же конкретный run resource**:
Reviewer `/skills/text-reviewer/runs/:id`, header `X-Apollo-Text-Reviewer-Key`;
UX `/v1/analyze/codex/runs/:runId`, header `X-Apollo-Input-Key`.
Тело `{id,kind,results}`. Для Reviewer results содержат
`{screenId,status:"available",texts}` с точными исходными collector rows
`{t,size,layer,x,y}`, или `{screenId,status:"unavailable",reason}`.
Для UX — `{scopeNodeId,status:"available",image}` (PNG data URI) либо
`{scopeNodeId,status:"unavailable",reason}`. Каждый запрошенный экран ровно один
раз. Неизвестные/повторные IDs, иная kind/форма и неверный PNG не принимаются.

Native использует тот же retained capture, file/page/session и исходные text/scene
fingerprints до и после чтения. При изменении: `{id,kind,status:"stale"}`;
при отмене: `{id,kind,status:"cancelled"}`. Это альтернативы results.
stale завершает run с `EDITORIAL_NATIVE_READ_STALE`; cancelled отменяет run.
Unavailable конкретного экрана передаётся дальше как ограничение, без выдуманного
прочтения. Повтор/неизвестный id — HTTP409 `EDITORIAL_NATIVE_READ_UNAVAILABLE`,
плохой payload — HTTP400 `EDITORIAL_NATIVE_READ_INVALID`, чужой ключ — HTTP404.
Принятый ответ — HTTP202 с текущим обычным run envelope; nativeRead очищается.
После терминального состояния новых чтений нет. Согласие и доступ provider к PNG
сохраняются; OpenRouter без существующего допуска PNG не получает снимки.
PNG только в transport/памяти текущего run; в скачиваемую диагностику не попадают.
UX может отменить своё активное выполнение POST того же run с `{status:"cancelled"}`
и тем же ключом, даже если nativeRead ещё не появился. Старые запуски без opt-in
сохраняют прежний путь. Сигнал завершает ожидающий native read и текущий CLI/SDK.

Reviewer модель может запросить только ещё не прочитанные TEXT_IDS внутри capture.
После ответа вызывается тот же исходный Reviewer с фактическими rows/limitations.
При наличии фактов новый native запрос не требуется. Дополнительных skill cards,
v6 loop, публичного канала и отдельных URL для этого обмена нет.

## UX Writer

Прежний standard request/result, без v6. Платформа определяется для каждого
экрана по исходному навыку. Unknown использует общие правила без patterns.
В model input `scopeSources: [{scopeNodeId,platform,paths}]` фиксирует собственный
набор документов каждого экрана. Default выбирается отдельно для каждого scope;
компоненты/синонимы паттерна совпадают полностью с подтверждённым componentName.
Один основной вызов оригинального check.py применим ко всем IDs: код не читает
platform и проверяет тексты независимо. Проверка replacements остаётся отдельной.
Штатный PNG доступен только для overlay или неопределённой ключевой роли.
Невалидная экранная строка не уничтожает независимые проверенные layer findings:
результат partial с явным пробелом покрытия; механический apply не расширяется.
