# Оригинальные Passport 0.6 и Reviewer 0.5

Источник: `nkichigin/figma-skills`, точная ревизия
`4cb3f68445ee9c88cb4ace39d4a59342fb4321cc`. Правила и файлы редакции
сохраняются без изменений. Технические адаптеры не используют прежние
fast-track gates для нового Reviewer.

## Выбор версии

Существующие endpoints `/skills/task-passport/status`, `/skills/task-passport/runs`
и `/skills/text-reviewer/status`, `/skills/text-reviewer/runs` сохраняются.
Polling и `/runs/:id/cancel`, локальное ограничение Origin и секрет конкретного
запуска (`X-Apollo-Task-Passport-Key` / `X-Apollo-Text-Reviewer-Key`) прежние.

Status сообщает `schemaVersions` и, только если новый профиль фактически
прочитан, `originals[]` с `schemaVersion`, `skillVersion`, `originalRevision`,
`collectorSha256`, `rendererSha256`. Новые форматы —
`apollo.task-passport.v3` и `apollo.text-reviewer.v3`.
Их нельзя определять по версии приложения или по наличию файлов в каталоге.

В пакете данных новые профили имеют отдельные IDs `task-passport-original`
и `text-reviewer-original`. Старые `task-passport` и `text-reviewer` и их
исполняемый код остаются прежними: запросы v1/v2 не получают новой семантики.
Старый bootstrap отклоняет новые IDs; новый bootstrap читает оба комплекта.
Пакет данных содержит все неизменные JS/Python этих двух новых навыков.
Каждый допущен только точной комбинацией profile/path/bytes/SHA. Кодовые
копии в `upstream/4cb3` служат проверенным входом native-сборки; серверный
helper читает именно выбранный проверенный data package. Произвольные
файлы, команды или код модели/документа не получают права исполнения.

## Запросы v3

Точная синтетическая форма и ответы находятся в
`test/fixtures/editorial-4cb3.json`. Это пример DTO; он не доказывает native
исполнение сборщика или рендера.

Общие поля: `schemaVersion`, `originalRevision`, `collectorSha256`,
`capture` и `images`. `capture` — JSON исходного JS-сборщика без замены
порядка, screenEvidence, edges, notes или orderMethod. `flowIds` сохраняются.
Ошибку сборщика до получения такого capture показывает native producer.
Fallback Python не выдаётся за исполненный JS-collector.

`images` содержит ровно одну запись на каждый собранный экран:
`{screenId,status,image,reason}`. `status` — `available`, `partial` или
`unavailable`. При unavailable `image:null` и конкретная причина обязательны;
при partial нужен PNG и причина. Изображения связаны с исходными ID.
Лимиты существующего транспорта: PNG до 1600×1600 и 2 МиБ, общий запрос
до 24 МиБ, структурный capture до 4 МиБ. Это технический размер запроса,
не редакционный предел количества экранов или строк.

Passport дополнительно принимает `brief`. Его кодовый preflight из
`references/brief.md` выполняется до слота/согласия/модели. Модель оценивает
смысл по оригиналу; расплывчатый пункт не становится автоматическим отказом.
Reviewer принимает `uxWriterStatus`: `unknown`, `not-run`, `passed`, `issues`,
`partial`, `failed`. Это переданный статус, не подтверждение редактора.
Неизвестный статус не включает старый host gate.

## Результат Passport

Обычный run DTO сохраняет status completed/failed/cancelled и безопасные
`editorialDiagnostics`. В `result`:

- `status:'draft'`, исходный `passport:{flowIds,title,subtitle,status,sections}`;
  sections имеют `name`, строки — `label,source,value`, как в render_passport.js;
- `links` с `edgeIndex,from,to,source,status,confidence,reason,question`;
  каждой исходной edge соответствует одна запись. Новая гипотеза имеет
  `edgeIndex:null`. Nullable и внешние цели сохраняются. Подтверждение требует
  точной prototype edge и прочитанной собранной цели; геометрия не становится
  переходом. Исходные edges остаются отдельно без перезаписи;
- `questions`, двухколоночный `csv` из того же PASSPORT и `captureEvidence`:
  structural screenEvidence, ограничения и доступность PNG без самих изображений.

При `brief_insufficient` passport/csv равны null, links пусты, есть вопросы.
При пустом списке экранов `flow_not_found` без модели и паспорта.
Факт записи фрейма сообщает native renderer, не Proxy. По PNG нельзя
подтверждать действие или переход; визуальный источник/уверенность оригинал
указывает в value соответствующего поля.

## Результат Reviewer

`result.status:'reviewed'`, `review` — один канонический REVIEW оригинала,
`csv` сформирован из него же. В REVIEW не переименованы `verdict` и
`textOnlyReadiness`. Для экранов сохраняются `checked-issues`, `checked-clean`,
`checked-partial`, `not-checked`; у требований отдельные русские статусы.
Непроверенное не превращается в ноль замечаний. Coverage и action/how
проверяет исходный `validateReview` из выбранного packaged render_review.js;
CSV — его исходная чистая функция. Проверяются полные bytes/SHA файла,
затем только точный pure-фрагмент выполняется в минимальном VM-контексте.
Figma-часть этого скрипта в Node не выполняется. Current guards действуют
до и после вызова; повреждение или отсутствие файла закрывает запуск.

До модели при отсутствующем/неоднозначном паспорте или пустом наборе экранов
возвращается `status:'stopped', review:null, csv:null, questions:[...]`.
Не придумывается textOnlyReadiness. Остановка по смыслу и частичная проверка
определяются исходным навыком в каноническом REVIEW.

`editorDecision:{status:'pending'}` не даёт модели роль редактора. Исходный
capture.previous возвращается как `previous` и не интерпретируется как
новая история. В REVIEW.state сохраняются прежние поля и технический
`apolloReviewV3` с текущим валидированным REVIEW для следующего original capture;
непросмотренные записи старой истории не удаляются. Никакого вывода о качестве
модели по неприменённой рекомендации адаптер не делает.

## Незакрытые native границы

Обновлённый Apollo должен передавать original collector capture, PNG receipts
и читать новый результат. Старый v2 клиент остаётся на старых профилях.
Без этого потребителя сборка Proxy не означает готовый пользовательский цикл.
Проверки локального кандидата используют fake providers; реальные модели и
Figma запускает владелец отдельно.

У Reviewer исходный connector-only граф может дать `explicit-links`, тогда
как Passport оставляет connector гипотезой. Адаптер сохраняет source и raw
orderMethod и не объединяет эти выводы в общее подтверждение перехода.
Редакция [уточнила этот случай](https://github.com/nkichigin/figma-skills/pull/2#issuecomment-7409642557):
`explicit-links` задаёт единственный порядок просмотра, в расчёте могут
участвовать connectors. Только прототип подтверждает пользовательский
переход; один connector не снимает ограничение по существенному переходу.
Остальные условия оцениваются независимо: общего запрета fast-track нет.
Ответ редакции с URL и датой передаётся модели отдельно от неизменных
upstream-файлов. Подставные ответы проверяют передачу и сохранение выводов,
но не доказывают качество рассуждений реальной модели.
