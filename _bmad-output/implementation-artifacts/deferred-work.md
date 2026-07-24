- source_spec: none
  summary: Согласовать frozen JSON Schema spec с фактическими `title` и результатом пустой схемы.
  evidence: Это отдельное изменение внутреннего контракта, не требуемое для исправления публичной документации.
- source_spec: none
  summary: Исправить устаревшие и ложные правила в `_bmad-output/project-context.md`.
  evidence: Контекст для AI имеет отдельную аудиторию и может быть проверен независимо от npm-facing README.
- source_spec: none
  summary: Добавить lifecycle-статусы и supersession-ссылки либо архивировать реализованные specs и plans.
  evidence: Управление историческими артефактами является самостоятельной задачей информационной архитектуры.
- source_spec: none
  summary: Обновить, заменить или явно пометить legacy ELK snapshot.
  evidence: Невоспроизводимый snapshot требует отдельного решения по тестовым данным и acceptance criteria.
- source_spec: none
  summary: Актуализировать publishing guide после завершённой первой публикации и зафиксировать состояние Trusted Publishing.
  evidence: Release runbook зависит от внешнего состояния npm и GitHub и поставляется независимо от пользовательской документации JSON Schema.
- source_spec: `_bmad-output/implementation-artifacts/spec-document-json-schema.md`
  summary: Выпустить новую версию npm-пакета после объединения JSON Schema runtime и публичной документации.
  evidence: Текущий npm dist-tag `latest` указывает на 0.1.0 без `--format`; до новой публикации команды `npx ...@latest --format schema` отражают следующий релиз, а не текущий registry artifact.
