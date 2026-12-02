# Differences from the original · Отличия от оригинала

Upstream original: [cata02222/SillyTavern-Microfiche](https://github.com/cata02222/SillyTavern-Microfiche) **v0.3.0** (commit `9b35fa8`).
This edition: **v0.4.1**, by AlhenaaS, under the same AGPL-3.0 license.

The original renders prompt blocks as images for Gemini with a `keep` marker and per-quality cost tuning. Everything below is what this edition changes, fixes and adds on top of it.

---

## English

### Fixed

- **Lorebook pages converted only one entry per block.** The activated-entry array that SillyTavern reports (`WORLD_INFO_ACTIVATED`) is in activation order, while the joined prompt string is built in the opposite direction. The splitter matched entries by array position with a forward-only cursor, so all entries except one degraded to plain text — which is why some lorebooks "worked" (a single activated entry) and others did not. Entries are now matched by position in the string, order-independently, with all occurrences considered and overlaps resolved deterministically. Multi-entry books convert fully.
- **Depth-injected lorebook entries can no longer steal text.** Entries positioned atDepth / author's note / EM are injected elsewhere in the payload and never belong to the World Info (before/after) strings; they are now filtered out of block matching instead of being able to claim text by coincidence.
- **Setup blocks stay attributable when NoAss (or Squash system messages) merges the prompt.** Those extensions fold consecutive same-role messages into one, joining the whole setup into a single system message that matched no prompt — every block inside degraded to a generic "preset" kind and lorebooks stopped converting. A merged head that confidently aligns with the flattened prompt prefix is now expanded back into per-prompt messages before attribution; anything that does not align stays as text.
- **The archive marker inside a merged chat blob no longer drops the kept tail.** NoAss folds the marker and the kept messages around it into one message; replacing that message wholesale removed the fresh tail from the request. The blob is now cut at the marker: the text on both sides survives as messages of the blob's role, and only the marker line becomes the image group.
- **Quiet generations are left alone.** Background requests from other extensions (summarizers, memory plugins) used to get converted into pages and disturbed the last-request state; they now pass through untouched.
- **Inline base64 payloads no longer fill pages with noise.** Data URLs pasted into messages (screenshots and the like) become a short `[inline … data omitted, ~N KB]` placeholder on the rendered page.

### Added

- **Lorebook granularity** — send all lorebooks or only selected books; per-entry `img` / `keep` markers override the selection; unattributed text always stays as text.
- **Keep-newest modes** — keep the newest messages as text by count (`Messages`) or by token budget (`Tokens`).
- **Payload audit and diagnostics** — attachment counts, an attachment order map (position → page → message range), comparison between prompt assembly and sending, bounded in-memory log with JSON/clipboard export. The log never contains chat text, URLs or base64.
- **Page viewer with zoom and export** — a popup per message showing exactly what was attached: zoom via ＋/－/⟲ buttons, Ctrl+wheel fine steps (plain wheel keeps scrolling), pinch and one-finger pan on touch screens, double click reset; per-page **PNG/JPG download** and the whole set as **one multi-page PDF**.
- **Notifications** — a success toast on every converted request (swipes included, toggleable); warnings when the current model has images off, and when an active lorebook is unticked in "selected" mode.
- **Setup image grouping** — merge selected prompts into fewer pages, or keep each at its preset position.
- **External requests as pages** — Microfiche wraps `ConnectionManagerRequestService.sendRequest`, so prompts that other extensions (Glosses, DS-Comments and the like) send through connection profiles go as pages too: the request messages are planned (`lib/external-convert.js`), rendered through the setup pipeline and swapped into `image_url` parts before the original call. You tick **extensions**, not profiles: each request is attributed to the extension whose file issued it (the calling frame in the request stack, `lib/external-sender.js`), and each extension keeps using whatever profile it chose in its own settings. Requests that cannot be attributed to a ticked extension — unknown senders, host plumbing, calls made outside connection profiles (custom endpoints) — always stay as text; nothing converts on a guess. A trailing assistant message (the prefill convention) never converts either. Chat Completion profiles only. The toggles mirror the main settings: the system prompt (which holds whatever card, persona or lorebook context the extension baked into it — external requests carry no ST prompt structure to split further) and the chat history, with a "leave new messages as text" tail counted in messages or characters (keep it small — side-channel extensions split their prompts into many messages, one per source block), a minimum length and a page cap. Anything that does not convert cleanly stays as text and the response is never touched.
- **Bilingual UI** — Russian and English, follows SillyTavern's language or is forced in settings.
- **Standalone lorebook converter** — `tools/convert-lorebooks.mjs` converts old book shapes (`entries` as an array, NovelAI lorebooks) to the native format with timestamped backups; `--check` reports without writing.
- **Test suite** — 181 Node tests over the pure modules (layout, splitting, rendering, audit, converter, i18n, external planning).

### Changed

- `loading_order` 90 → 1000: this edition runs its prompt hook after other extensions' hooks (trackers, prompt templates), so it sees and finalizes the payload last.
- Non-Gemini models: the experimental opt-in gained a per-model tokens-per-page estimate instead of a fixed one.

### Kept from the original

- The rendering pipeline and page format ideas, the `keep` marker, the Gemini quality tiers, the byte budget, the AGPL-3.0 license and the font credits.

---

## Русский

Оригинал: [cata02222/SillyTavern-Microfiche](https://github.com/cata02222/SillyTavern-Microfiche) **v0.3.0** (коммит `9b35fa8`).
Это издание: **v0.4.1**, автор AlhenaaS, под той же лицензией AGPL-3.0.

Оригинал рендерил блоки промпта картинками для Gemini, имел маркер `keep` и настройку качества. Ниже — всё, что это издание меняет, чинит и добавляет поверх него.

### Исправлено

- **Лорбук конвертировался одной записью на блок.** Массив активированных записей из события `WORLD_INFO_ACTIVATED` приходит в порядке активации, а строка промпта собирается в обратном направлении. Сплиттер сопоставлял записи по позиции в массиве с «только вперёд» курсором — все записи, кроме первой, оставались текстом. Поэтому одни лорбуки «работали» (активна одна запись), другие — нет. Теперь записи сопоставляются по позиции в строке независимо от порядка, с перебором всех вхождений и детерминированным разрешением пересечений. Многозаписные книги конвертируются целиком.
- **Записи с инъекцией на глубину больше не крадут текст.** Записи с позицией atDepth / авторская заметка / EM попадают в другое место промпта и не могут лежать в строках World Info (before/after); теперь они отфильтровываются до сопоставления.
- **Блоки сетапа остаются атрибутируемыми, когда NoAss (или Squash system messages) склеивает промпт.** Эти расширения объединяют подряд идущие одноролевые сообщения в одно — весь сетап превращается в единый system-месседж, который не совпадает ни с одним промптом: все блоки в нём деградировали до безымянного «пресета», и лорбук переставал конвертироваться. Слитая голова, которая уверенно выравнивается с плоским префиксом промпта, теперь разбирается обратно на отдельные промпты до атрибуции; всё, что не сошлось, остаётся текстом.
- **Маркер архива внутри слитого блоба истории больше не теряет свежий хвост.** NoAss склеивает маркер и окружающие его kept-сообщения в одно сообщение; полная замена такого сообщения удаляла свежий хвост из запроса. Теперь блоб разрезается по маркеру: текст с обеих сторон выживает как сообщения той же роли, картинкой становится только строка маркера.
- **Тихие генерации не трогаются.** Фоновые запросы других расширений (суммаризаторы, memory-плагины) больше не конвертируются и не сбивают состояние последнего запроса.
- **Inline base64 больше не заливает страницы шумом.** Data-URL, вставленные в сообщения, превращаются в короткую плашку `[inline … data omitted, ~N KB]`.

### Добавлено

- **Гранулярность лорбуков** — все книги или только отмеченные; маркеры `img` / `keep` в записях перекрывают выбор; неатрибутированный текст всегда остаётся текстом.
- **Режимы «хвоста текстом»** — по количеству сообщений (`Messages`) или по токен-бюджету (`Tokens`).
- **Аудит полезной нагрузки и диагностика** — счётчики вложений, карта порядка вложений (позиция → страница → диапазон сообщений), сверка сборки промпта с отправкой, ограниченный лог в памяти с экспортом JSON/в буфер. Лог не содержит текста чата, URL и base64. Сетап пишет своё решение зеркально архиву: `setup.plan` (страницы, токены, kinds, grouping, тумблер «всегда паковать», список скипнутых групп с причинами), `setup.skipped` при полном отказе, `setup.groupSkipped` при частичном, `setup.blocks` / `setup.lorebook` — формы и атрибуция блоков.
- **Просмотрщик страниц с зумом и экспортом** — попап по сообщению показывает ровно то, что ушло: зум кнопками ＋/－/⟲, Ctrl+колесо (обычное колесо скроллит), пинч и перетаскивание пальцем на тач-экранах, двойной клик — сброс; скачка каждой страницы в **PNG/JPG** и всего набора **одним многостраничным PDF**.
- **Уведомления** — тост об успешной конвертации на каждом запросе (свайпы тоже, отключается); предупреждения о выключенных картинках у модели и о неотмеченном активном лорбуке.
- **Группировка картинок настроек** — слить выбранные промпты в меньше страниц или держать каждый на своём месте.
- **Тумблер «Всегда упаковывать отмеченные промпты»** — эконом-порог сетапа (страница стоит ≥80% текста блока → блок остаётся текстом) по умолчанию как в оригинале; галочка отключает проверку, чтобы мелкие карточка/персона на высоком качестве уходили картинками даже в ущерб токенам. Проверки шрифта и пустых страниц не обходятся. В Details предпросмотра теперь видно, какие отмеченные промпты остались текстом и почему (раньше частичный скип молча уходил в общий счётчик).
- **Внешние запросы страницами** — промпты, которые другие расширения (Glosses, DS-Comments и подобные) шлют через `ConnectionManagerRequestService`, тоже уходят страницами: сообщения запроса планируются (`lib/external-convert.js`), рендерятся через сетап-конвейер и подменяются на `image_url`-части до оригинального вызова. Отмечаются **расширения**, а не профили: каждый запрос относится к расширению по файлу, который его отправил (кадр вызова в стеке запроса, `lib/external-sender.js`), а профиль каждое расширение продолжает выбирать само в своих настройках. Запросы, которые нельзя отнести к отмеченному расширению — неизвестные отправители, хостовое хозяйство, вызовы мимо профилей подключений (кастомные endpoint-ы) — всегда остаются текстом; ничего не конвертируется наугад. Замыкающее assistant-сообщение (префилл по конвенции) тоже никогда не конвертируется. Только профили Chat Completion; тогглы system/chat, «оставлять новые сообщения текстом» (держи хвост небольшим — side-channel расширения режут промпт на много сообщений, по блоку на источник), минимальная длина и лимит страниц охраняют конвертацию; всё, что не конвертируется уверенно, остаётся текстом, ответ не трогается.
- **Двуязычный интерфейс** — русский и английский.
- **Отдельный конвертер лорбуков** — `tools/convert-lorebooks.mjs` переводит старые форматы (`entries` массивом, NovelAI) в нативный вид с бэкапами; `--check` только показывает.
- **Набор тестов** — 181 Node-тест чистых модулей.

### Изменено

- `loading_order` 90 → 1000: хук промпта исполняется после хуков других расширений.
- Для не-Gemini моделей: настраиваемая оценка токенов на страницу вместо фиксированной.

### Сохранено из оригинала

- Идеи конвейера рендера и формата страниц, маркер `keep`, уровни качества Gemini, байтовый бюджет, лицензия AGPL-3.0 и авторы шрифтов.
