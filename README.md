# DalelAI · Дәлел

Казахоязычная правовая справочная для жителей Казахстана. Каждый вывод о ситуации жителя должен открываться вместе с точным фрагментом статьи, её статусом и версией источника.

**IT Fest Co-Pilot 2026 · Smart City · Vtiposhniki.**

[Запустить общую версию с интерфейсом, поиском, локальной моделью и независимой оценкой](https://github.com/Mustiks07/DalelAI/tree/codex/integration) · [Проверить пример для чекпоинта 02](https://github.com/Mustiks07/DalelAI/blob/progress-2026-12-04.2/docs/CHECKPOINT_02.md)

## Разработка

[Техническое задание и контракты](docs/DEVELOPMENT.md) · [Продуктовая спецификация](docs/SMART_CITY_PRODUCT_SPEC.md) · [Чекпоинты, комплект сдачи и журнал ИИ](docs/COMPETITION.md) · [Пример структурированного ответа](contracts/examples.json)

| Направление | Задание | Ветка |
|---|---|---|
| Интерфейс и продукт | [Claude Pro 1 · Мустафа](docs/agents/01-claude-mustafa.md) | `codex/claude-mustafa-product` |
| Независимая оценка и проверка выпуска | [Claude Pro 2 · Мырзабек](docs/agents/02-claude-myrzabek.md) | `codex/claude-myrzabek-evaluation` |
| Корпус и поисковые алгоритмы | [GPT Pro 1](docs/agents/03-gpt-retrieval.md) | `codex/gpt-1-retrieval` |
| Локальные ответы, API и конкурсный CLI | [GPT Pro 2](docs/agents/04-gpt-answer.md) | `codex/gpt-2-answer` |

## Подготовка данных

Требуется Python 3.11 или новее. Запускать из корня репозитория.

```shell
python -m unittest discover -s tests -v
python -m dalel.prepare --output data
python -m dalel.prepare --output data --offline
python -m dalel.doctor
python research/check_passage_search.py data/corpus.jsonl data/evaluation/dev_questions.jsonl
```

Последняя команда воспроизводит исследование поиска по фрагментам и транслитерации. Во время оценки используются 122 открытых вопроса. Поисковик получает только текст вопроса. На старте разработки зафиксированы 43/61 устойчивых пар и оба основания в топ-5 для 3/5 открытых составных вопросов. На двух новых бытовых формулировках оба основания в топ-5 пока не нашлись. Это измерения поиска до интеграции генератора.

Для сравнения локальных моделей на Windows предусмотрен [диагностический сценарий](check_smart_city_model.ps1). Он дважды отправляет один вопрос на локальный Ollama, сначала с полным, затем с сокращённым контекстом. Результаты этой диагностики и требования к финальным прогонам приведены в спецификации.

Перед показом команда `python -m dalel.doctor --require-ready` сверяет SHA-256 данных, наличие файла индекса и собранного интерфейса, имя и идентификатор установленной модели Ollama. Для NVIDIA также выводятся драйвер, общий и свободный объём видеопамяти. Измерять качество и задержку нужно отдельным живым прогоном на этом ПК.

Корпус и набор оценки предоставлены НИЦ Big Data and Blockchain Technologies, Astana IT University, на основе KazLegalQA. Версия данных фиксирована, лицензия CC BY 4.0. [Конкурсный снимок и атрибуция](https://huggingface.co/datasets/bigdata-blockchain-center/itfest2026-kazakh-legal-rag/tree/436fbad5fac76f5d98225e4ad676bdb8029cb935)
