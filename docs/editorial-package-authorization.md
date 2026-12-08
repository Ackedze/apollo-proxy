# Разрешённые редакторские профили

`apollo.skill-package.v7` сохраняет обычное исполнение навыков, без `workflow` и
экспериментального tool loop. В пакет входят исходные Markdown/CSV и JS/Python.
Оригиналы не преобразуются. Версия навыка и upstream revision независимы от
версии поставки. v5/v6 продолжают проверяться по прежним точным pins.

В v7 к полям v5 добавлены `compatibility` и `authorization`:

```json
{
  "compatibility": {
    "profile": "ux-writer-standard",
    "runtimeId": "64 hex",
    "profileVersion": "0.4.1",
    "nativeSourceHash": "64 hex"
  },
  "authorization": {"issuer": "release-authority-id", "signature": "Ed25519 base64"}
}
```

Разрешены только три пары id/executor: `task-passport-original` /
`apollo.task-passport`, `text-reviewer-original` / `apollo.text-reviewer`,
`ux-writer-v2` / `apollo.ux-writer`. Их профили совместимости соответственно
`passport-v3`, `reviewer-v3`, `ux-writer-standard`. Это технические протоколы,
а не обещание поддержки другой смысловой версии навыка.

Подписано всё описание и `issuer` (кроме самой подписи), с доменом
`Apollo editorial profile authorization v1\0`: рекурсивно отсортированные ключи
объектов, исходный порядок массивов, JSON UTF-8. Подпись связывает id, executor,
репозиторий, revision, версию, профиль/runtime и каждый file/path/bytes/SHA256.
Ключ издателя берётся только из `src/skills/editorial/trusted-issuers.json`
доверенного кода приложения. Пакет, URL, env и Git remote не добавляют издателей.
Новые unsigned/self-signed профили отклоняются. Unit-проверка использует отдельный
fixture-ключ. Ключ `apollo-editorial-local-20261204` сохранён для чтения уже
подписанных локальных пакетов; его временный приватный материал удалён по закрытию
цикла. Издатель `apollo-editorial-stable-20261205` разрешён для UX Writer и профиля `text-reviewer-visual`.
Sparkle-ключ и пароль шифрования данных для подписи профилей не используются.

Постоянный приватный ключ находится в macOS Keychain, service
`Apollo Editorial Profile Publisher`, account `apollo-editorial-stable-20261205`.
`swift macos-app/scripts/editorial-publisher.swift init` создаёт запись только при
её отсутствии и выводит публичный ключ; `public` читает только публичную часть.
Команда `sign` принимает каноническое сообщение с доменом через stdin и возвращает
подпись. Приватный ключ не экспортируется. Производитель до вызова проверяет
descriptor через `authorization.shape`, все фактические file pins и после вызова
через `authorization.verify`. При очистке временных сборок Keychain-запись
сохраняется для следующих выпусков. Пакет не может назначить этого издателя сам.

`scripts/authorize-editorial-profile.js` экспортирует `authorize`: вызывающий
владеет отдельным приватным ключом и передаёт уже закреплённый upstream descriptor
и корень. Все реальные bytes проверяются до подписи. Ключ не хранится в пакете,
коде или отчёте. Конфигурация issuer ограничивает допустимые skill ids.

Установщик проверяет подпись и runtime до допуска исполняемых расширений.
Полная/инкрементальная установка, seed/ensure и rollback используют один
`validateRelease`. Loader повторяет подпись, runtime, полный manifest и file pins
при чтении и `assertCurrent`. Статические SHA новых ревизий в Proxy не нужны.

Исполняемые слоты закрыты: Passport — `collect_flow.js`, `build_flow.py`,
`render_passport.js`; Reviewer — `collect_review.js`, `check.py`,
`render_review.js`; UX — `collect_texts.js`, `check.py`, `build_data.py`,
`build_patterns.py`, все внутри `scripts/`. Наличие файла не даёт нового
исполнителя. Maintenance scripts только хранятся. Figma JS не выполняется Node.
Для REVIEW используются только прежние чистые declarations проверенного renderer.
Обычный UX читает `scripts/check.py` из выбранного package `codeRoot`, CSV рядом;
ни `eval`, ни команда из manifest не принимаются.

Безопасные optional поля существующей диагностики: `releaseId`, `dataId`,
`skillRevision`; у фактического checker также `scriptFile: "scripts/check.py"`
и `scriptSha256`. Перепроверка replacements не входит в основной счётчик.
Пользовательские тексты, PNG, модельные ответы и ключи сюда не попадают.

Этап 1 проверяет неизменные Passport 0.6 / Reviewer 0.5 (`4cb3f684`) и UX 2.0.10
(`9d1799f`), физические 78 оригиналов, два совместимых пакета на одном коде и
старый fallback. Рабочий 3001, приложение и данные не переключаются. Обновление
семантики Passport 0.7 относится к следующему этапу; тот же local issuer может
подписать его только в рамках последующего прямого поручения.
