# Оригинальные навыки редакции

Источник: `https://github.com/nkichigin/figma-skills`, закреплённая ревизия
`9d1799faa4e1b821604cbfd53e7cb647a4c53276`. Правила принадлежат редакции.
Техническая версия упаковки не заменяет ревизию оригинала.

## Выбор профиля и данные

Существующий каталог `apollo.skill-catalog.v1` поддерживает descriptor
`apollo.skill-package.v5`. Сохраняются id/executor:

| id | executorId | upstream.skill | Ресурсы данных | Код |
| --- | --- | --- | --- | --- |
| task-passport | apollo.task-passport | task-passport | 3 | 3 |
| text-reviewer | apollo.text-reviewer | text-reviewer | 6 | 3 |
| ux-writer-v2 | apollo.ux-writer | ux-writer | 59 | 4 |

Descriptor содержит прежние `id`, `version`, `name`, `description`, `executorId`,
`files`, а также `upstream: {repository, revision, skill}`. Точный набор ресурсов,
размеров и SHA закреплён в `src/skills/editorial/original-manifest.json`.
Относительные пути и исходные байты сохранены, включая `scripts/glossary.csv`.
Проекция — `skills/<id>/manifest.json` и объявленные файлы в release.
Ограниченный локальный профиль UX Writer v6 описан ниже; v5 остаётся прежним.

Штатные catalog, release reader и builder проверяют descriptor и pins. CSV
допускается только как объявленный ресурс принятого навыка; произвольный CSV
и произвольные исполняемые файлы в data release запрещены. Runtime compatibility и защита
от ссылок, traversal, drift и повреждения сохраняются.

Новый выбранный release с v5 включает оригинальный профиль. Старый release
с v1/v4 продолжает использовать прежние обработчики. Task Passport v1 сохраняет
свой прежний контракт; оригинал подключён к v2. Для Reviewer сохраняются v1/v2,
а исправленные stop/flow/expert gates действуют в v2 оригинального профиля.

## Фактическое использование

- Passport v2 читает исходные `SKILL.md` и `references/brief.md` из выбранного
  release. Формальная проверка выполняется до слота, согласия и provider.
  Подписи полей Apollo не прибавляются к введённым словам. Расплывчатый ключевой
  пункт сохраняется в draft с вопросом; отсутствие всех ключевых пунктов после
  смысловой проверки даёт `brief_insufficient`.
- Reviewer читает SKILL и три исходных reference-документа. Заголовки правил
  сохраняются без переименования. Проверяемый код оригинального `scripts/check.py`
  очищает варианты с оригинальным CSV. Остановка при недостающем обязательном
  контексте предшествует provider. Высокая/средняя уверенность основного пути
  допускается; неподтверждённая геометрия не даёт fast-track.
- UX Writer читает исходный SKILL, базовые references, документы нужных ролей,
  индекс и подходящие доступные паттерны. Отсутствующий файл из оригинального
  индекса отмечается как пробел покрытия. Оригинальный checker исполняется кодом
  Proxy; результаты кода сохраняются независимо от ответа модели.

В v5 все 10 JS/Python закреплены отдельно в `src/skills/editorial/upstream/`, вне
данных. В этом адаптере исполняются два `check.py`. `runpy` получает проверенный кодовый
путь, а `HERE` указывает на проверенный CSV оригинального release. JS collectors,
renderers, Python fallback/maintenance не запускаются текущим snapshot adapter.
Наличие этих файлов не означает исполнение соответствующих этапов.

## Технические результаты

Внутренний JSON Reviewer v2 оригинального профиля содержит
`expertUncertainty: [{screenId, kind, requiresExpertDecision, evidence}]`.
`passportCheck: {status, questions}` передаёт смысловую проверку обязательного
контекста исходным исполнителем; insufficient возвращает stopped без анализа
и новой истории. Обнаруживаемое кодом отсутствие поля останавливает до provider.
`kind`: product/legal/financial. Признак означает существенную нерешённую
неопределённость, требующую отдельного экспертного решения по оригиналу.
Только `requiresExpertDecision=true` добавляет основание classic. Упоминание
роли или обычный вопрос этого основания не устанавливают. Модель не получает
UX evidence или полномочия назначить финального редактора. Решение — pending.

Внутренний JSON UX Writer сохраняет `findings` и добавляет исходную колонку
`group`, а также отдельный `screenFindings` с известным `scopeNodeId` и без
replacement. В host result `primaryGroup: {id, label}` содержит исходный label
и его технический SHA; `groupKey` не зависит от набора механических операций.
Если исполнитель не прислал основную группу, primaryGroup=null и покрытие partial;
группа не выводится из операций или заголовков. Массовое применение зависит от
отдельного доказательства полного текста.
Для каждой записи checker в технической копии входа передаётся готовый `source`
с точными путём и ruleId; исполнитель переносит его для той же находки.
Исходный `prepared.request` и ответ оригинального checker остаются неизменными.
При объединении подтверждённой строки сохраняются назначенная исполнителем группа
и полная замена. Отклонение источника отдельно отмечается в диагностике:
группа из отвергнутой строки не переносится в формальную находку, и такой случай
не описывается как отсутствие группы в ответе исполнителя. Реальное отсутствие
группы также оставляет покрытие неполным; Proxy не назначает её самостоятельно.
Полный контекстный вариант повторно проходит оригинальный checker; он остаётся
индивидуальным даже при совпадении основной группы с механическими правками.
Оригинальный код не меняется: wrapper лишь добавляет техническую классификацию
операций, когда полный after точно совпал с разрешёнными преобразованиями.

Добавочные результаты: `editorialCsv` с десятью исходными колонками и настоящими
NBSP, `coverage` с code=run/not-run, `originalRevision`. Прежние findings остаются на
реальных TEXT-адресах. Screen finding не превращается в текстовую цель/apply.

## Границы текущего подключения

Это адаптер существующих снимков, а не полная замена Figma workflow оригинала.

- UX capture не передаёт PNG или достоверную видимость каждого перекрытого
  текста. При overlay остаётся partial с причинами; можно выбрать модалку
  отдельно. Разбивка фона/модалки по одному флагу не выдумывается.
- В штатном original-профиле роли задаёт подключённый агент по закреплённой
  исходной таблице, до первичного `check.py`. Пустая роль сохраняет исходную
  неопределённость; пропущенный ответ не подменяется mapper-ом. Legacy mapper
  сохраняется для прежних адаптированных профилей. Данных для on-demand чтения
  Figma у Proxy нет; визуальные факты за пределами capture не выдумываются.
- Reviewer получает существующие PNG и тексты. Дополнительно прочитать слой
  или найти новый паспорт за пределами переданного снимка Proxy не может.
- Proxy v2 сохраняет open findings непросмотренных экранов и их счётчики.
  UI/native reader старого Apollo может отвергнуть такую историю; изменение
  этого reader не входит в Proxy scope. Добавленное поле паспорта не считается
  подтверждённым дизайнером без существующего доверенного источника.
- Screen focus, оригинальный renderer, подтверждение редактора, audit receiver
  и публикация в Хабе требуют отдельных принятых consumers. Сейчас hub=null,
  editorDecision=pending; legacy history остаётся legacy_unconfirmed.

Автотесты используют fake providers и минимальные временные releases с точными
upstream bytes. Они не проверяют качество реальной модели или ручную Figma.

## Локальная упаковка кода

Code store разрешает только пять закреплённых Python-путей оригинала, помимо
прежних допустимых файлов. Список находится в доверенном bootstrap-коде,
а не берётся из candidate manifest. Произвольный Python остаётся запрещённым.
Старый установленный bootstrap эти пути не принимает: для поставки требуется
отдельно принятый новый полный bundle с обновлённым bootstrap, а не обещание
совместимого code-only обновления старой установки.

## Содержательные основания Classic

Для оригинального профиля внутренний JSON модели содержит
`classicRequired: {required, reasons: [{screenId, issue}]}`. Это уже установленные
исполнителем содержательные основания из оригинального `fast-track.md`, а не
решение редактора. true требует 1–5 точных причин на известных экранах; false
требует пустого массива и не отменяет host gates. Исходные заголовки не
переводятся в прежние `coverage.conflict`/`intent.promise`, основания не ищутся
по словам. Количество non-text замечаний сохраняется для отчёта; оригинальные
содержательные основания не заменяются одним счётчиком.

Shared result использует эти причины только для оригинального профиля.
Старые адаптированные профили сохраняют прежнюю schema и классификатор.
Для original-v5 через v1 отсутствуют авторитетные v2-доказательства флоу,
UX Writer и критичного покрытия. Такой результат консервативно classic, с
точной причиной в существующем gaps и hub=null. Новых публичных полей/gates
v1 не получает. Его legacy history не становится подтверждением редактора.


## Task Passport v0.5 / Proxy 1.4.67

Task Passport 0.5.0 binds the unchanged upstream SKILL to revision
`1d38b6b1113362206ca19d05015209a47d750136`. The code manifest selects the
whole current or previous exact resource set per skill; Reviewer and UX Writer
remain on their prior revisions. Old v5 data, legacy v1 and prior v2 behavior
remain supported.

The internal v0.5 model projection adds strict `actionEvidence` keyed by each
raw action item's array index, with task/local/unknown disposition, actual
brief quotation and an optional original question. Coverage is one-to-one;
foreign, duplicate, missing references and fabricated quotations fail closed.
The host verifies actual input provenance, not intent by matching keywords.
A generated narrative is never independent factual evidence. Literal
`required_copy` remains unchanged. A synthesized layout action is shown as a
hypothesis and cannot make the action field grounded under the existing client
reader; real brief quotations can support coherent values.

Only captured known prototype endpoints are observed; connectors stay
hypotheses. Geometry does not create transitions, and technical paths are not
appended to the original narrative. Model-reported unknown/unread targets keep
their exact reason and question in the existing sections and assessment; no
new endpoints, enum or public native fields are invented. The current native
input cannot retain an incomplete prototype event, and is not changed here.

Run the focused fake-provider controls with an accepted frozen original:
`TMPDIR=/private/tmp APOLLO_PASSPORT_V05_SKILL=/exact/SKILL.md node --test test/task-passport-v05.test.js`.
They use the actual existing Apollo result reader, strict release loader and
real mounted routes, without Figma or a paid model. Packaged/protected-data
checks and stable publication remain separate release stages.


## Диагностика штатных редакторских запусков

UX Writer использует обычный `/v1/analyze/codex/runs`, Passport —
`/skills/task-passport/runs`, Reviewer — `/skills/text-reviewer/runs`.
Отдельный native v6 pilot, его маршрут status/native polling и локальный
помощник 3002 удалены из канонического кода. Независимый стенд Glassur,
исторические сборки, отчёты и пользовательская история сохраняются.
Общий reader пакетов и закреплённые оригинальные файлы остаются самостоятельными
входами; диагностика не расширяет допуск исполняемого содержимого пакета.

В текущем run DTO необязательный `editorialDiagnostics` имеет schemaVersion
`apollo.editorial-run-diagnostics.v1`, skillId, фактические phase/status и
`steps: [{phase,status,code?}]`. Фазы: queued, preflight, prepare, approval,
role_assignment, primary_check, provider, validation, context_gate, completed.
Невыполненный шаг не добавляется. При наличии подтверждённых значений передаются
skillVersion, skillRevision, releaseId, proxyVersion, provider/model. Имена
файлов, пути, контекст, тексты, PNG, ключи и raw model в этот блок не попадают.
Предыдущие клиенты игнорируют новые поля; прежние producers могут их не отдавать.
Старые HTTP-коды, run/result, согласие, таймеры, guards и покрытие сохраняются.
Отказ до создания run остаётся прежним HTTP-отказом, без выдуманного запуска.

`failure` содержит безопасный code и, для известного отказа финала UX Writer,
reason из `FINAL_JSON_INVALID`, `FINAL_FINDINGS_INVALID`,
`FINAL_FINDING_FIELD_INVALID`, `FINAL_PRIMARY_GROUP_REQUIRED`,
`FINAL_SOURCES_REQUIRED`, `FINAL_SOURCES_UNVERIFIED`,
`FINAL_SCREEN_FINDINGS_INVALID`, `FINAL_SCREEN_FINDING_INVALID`,
`FINAL_VALIDATION_FAILED`. Необязательные field и rowNumber указывают точное
известное поле и позицию с 1 в исходном массиве модели. Field выбирается из
findings, screenFindings, nodeId, scopeNodeId, priority, category, message,
replacement, group, sources. Для агрегатного, внутреннего и сгенерированного
кодом отказа номер не выдаётся; ID Figma не становится номером строки.

У UX Writer `editorialCheck: {attempts,completed,inputTexts}` начинается с нулей.
Attempts и сумма фактических входных слоёв растут непосредственно перед
первичным вызовом Python после существующих guards. Completed растёт после
успешного разбора ответа чекера, до последующих guards. Ошибка или отмена
сохраняет эти значения. Перепроверка замен не получает primary observer и
не входит в эти счётчики; распределение ролей также не считается чекером.

В штатном original UX Writer согласие относится ко всему логическому запуску:
затем единственный producer ролей, первичный чекер и контекстная проверка.
Passport `brief_insufficient` и Reviewer `stopped` сохраняют существующий
верхний status=completed, а диагностический phase=context_gate и outcome
отражают фактическую остановку. reasonCodes берутся только из закрытого набора
причин; вопросы, доказательства и формулировки пользователя не копируются.
Отсутствие provider-шага у preflight stop означает, что модель не вызывалась.

Автотесты используют существующие mounts, подставные providers/CLI и
закреплённый оригинальный Python. Реальный Figma/model-прогон выполняет владелец.

Отказ роли передаёт только исходный технический reason: role-assignment-count,
role-assignment-entry, role-assignment-duplicate-node, role-assignment-missing-node.
Модельный ID, роль и исходный ответ в диагностику не копируются; первичный
чекер остаётся с нулевыми счётчиками до принятия полного набора ролей.
