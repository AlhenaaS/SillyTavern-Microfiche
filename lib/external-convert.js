// Planning helpers for turning OTHER extensions' outgoing requests into
// Microfiche pages.
//
// Extensions that send their own LLM requests (Glosses, DS-Comments, anything
// speaking through connection profiles) bypass SillyTavern's generation
// pipeline, so the main interceptor never sees their prompts. Microfiche wraps
// ConnectionManagerRequestService.sendRequest instead; this module decides
// which of the outgoing {role, content} messages may become image pages.
//
// Governing rule, the same as everywhere in Microfiche: anything not
// confidently convertible stays as text. Losing TEXT is damage, losing an
// image is only a waste — so a message converts only when the policy says so
// explicitly and the payload shape is a plain string.
//
// The policy converts EVERYTHING by default (system prompt included): other
// extensions bake their whole context — card, persona, lorebooks — into the
// system message, and skipping it would leave exactly that content as text.

export const EXTERNAL_POLICY_DEFAULTS = Object.freeze({
    convertSystem: true,
    convertChat: true,
    keepLast: 0,
    keepLastMode: 'messages'
});

/**
 * A piece of one convertible run, in run order.
 *
 * `from`/`to` are message indexes within the run, inclusive. A 'convert'
 * chunk covers whole messages. A 'split' chunk covers one message cut in
 * two: `head` goes as pages, `tail` stays as its original text right after
 * the images — the caller handles the pair atomically, so a head that fails
 * to convert falls back to the untouched original message with no tail left
 * behind. A message that stays as text entirely is simply not chunked, and
 * the caller keeps the original object untouched.
 *
 * @typedef {{kind: 'convert'|'split', from: number, to: number,
 *     head?: string, tail?: string|null}} RunChunk
 */

/**
 * The chat tail that stays as text: the newest `keepLast` chat messages of
 * the request — the same "leave the newest as text" semantics the main
 * settings use, applied literally. In the character mode the newest messages
 * accumulate until the character budget is spent.
 *
 * The tail counts chat messages only (user/assistant): a system prompt is
 * the extension's setup, not a new message of the dialogue. Counting it in
 * would let a short request (system + a couple of turns) be kept whole, and
 * nothing would ever convert.
 *
 * The count is literal by design: some extensions split their prompt into
 * many messages (one per source block), others pack everything into one
 * blob, and no threshold can reliably tell a "context blob" from a "task" —
 * a long anchor post IS a task. When the tail keeps a large share of the
 * request, the caller warns instead of guessing.
 */
const isChatRole = role => role === 'user' || role === 'assistant';

function keptIndexes(list, policy) {
    const kept = new Set();
    if (policy.keepLast <= 0) return kept;
    if (policy.keepLastMode === 'chars') {
        let budget = policy.keepLast;
        let seen = 0;
        for (let i = list.length - 1; i >= 0; i--) {
            if (!isChatRole(list[i]?.role)) continue;
            const len = String(list[i]?.content ?? '').length;
            if (seen > 0 && len > budget) break;
            kept.add(i);
            seen++;
            budget -= Math.min(budget, len);
        }
        return kept;
    }
    for (let i = list.length - 1; i >= 0 && kept.size < policy.keepLast; i--) {
        if (isChatRole(list[i]?.role)) kept.add(i);
    }
    return kept;
}

/**
 * Plans which messages of an outgoing request go as pages.
 *
 * Consecutive convertible messages merge into one group: the caller replaces
 * the whole run with a single image-group message, the same way the setup
 * pipeline packs ticked prompts. Anything not covered by a group stays as
 * text at its own position.
 *
 * @param {Array<{role: string, content: any}>} messages Outgoing request messages.
 * @param {{convertSystem?: boolean, convertChat?: boolean, keepLast?: number, keepLastMode?: 'messages'|'chars'}} [policy]
 * @returns {{groups: Array<{from: number, to: number}>, convertedChars: number, convertedCount: number, totalChars: number, keptCount: number}} `from`/`to` are inclusive message indexes; chars count raw string lengths.
 */
export function planExternalConversion(messages, policy = {}) {
    const p = { ...EXTERNAL_POLICY_DEFAULTS, ...policy };
    const list = Array.isArray(messages) ? messages : [];
    const kept = keptIndexes(list, p);
    // A trailing assistant message is a prefill by the convention side-channel
    // extensions use (the model continues "its own" answer): rendering it as a
    // user-role image group would end the conversation instead of continuing
    // it, so it always stays as text.
    const prefillAt = list.length && list[list.length - 1]?.role === 'assistant' ? list.length - 1 : -1;
    if (prefillAt !== -1) kept.add(prefillAt);
    const groups = [];
    let convertedChars = 0;
    let convertedCount = 0;
    let totalChars = 0;
    let keptChars = 0;
    let run = null;
    for (let i = 0; i < list.length; i++) {
        const m = list[i];
        const text = typeof m?.content === 'string' ? m.content : '';
        totalChars += text.length;
        if (kept.has(i)) keptChars += text.length;
        if (kept.has(i) || !convertible(m, p)) {
            run = null;
            continue;
        }
        if (!run) {
            run = { from: i, to: i };
            groups.push(run);
        } else {
            run.to = i;
        }
        convertedChars += text.length;
        convertedCount++;
    }
    return {
        groups: groups,
        convertedChars: convertedChars,
        convertedCount: convertedCount,
        totalChars: totalChars,
        keptCount: kept.size,
        keptChars: keptChars
    };
}

// A message is convertible when the policy covers its role and the payload is
// a plain string. The system prompt holds everything the extension assembled
// (its instructions plus any card, persona or lorebook context it baked in);
// chat messages are the request's own data.
function convertible(m, policy) {
    if (!m || typeof m !== 'object') return false;
    if (Array.isArray(m.content)) return false;
    if (typeof m.content !== 'string' || !m.content.trim()) return false;
    if (m.tool_calls || m.tool_call_id || m.signature || m.reasoning) return false;
    if (m.role === 'system') return policy.convertSystem === true;
    if (m.role === 'user' || m.role === 'assistant') return policy.convertChat === true;
    return false;
}

/**
 * Cuts one convertible run into chunks that each fit the page budget.
 *
 * The budget is what the caller still has left for the whole request, so the
 * chunks spend it front to back: the oldest content goes as pages first, and
 * whatever does not fit keeps its original text — the same "older as pages,
 * newest as text" shape the main pipeline produces. Nothing is dropped: a
 * message either becomes pages (fully or its head) or stays as its original
 * text, exactly where it was.
 *
 * A message that alone exceeds the remaining budget is cut at its own
 * paragraph breaks (extensions separate lorebook books and entries with blank
 * lines, so the cut lands between entries); the leftover tail stays as a
 * 'text' chunk with the same content it had. Paragraphs are never cut open.
 *
 * @param {Array<{role: string, content: any}>} messages the run's messages
 * @param {number} budget pages still available for the whole request
 * @param {(text: string) => number} pagesOf wrapped-page estimate for one
 *   text, in fractions of a page (line count / page rows)
 * @returns {RunChunk[]} chunks in run order; gaps between them mean the
 *   message stays as its original text
 */
export function splitRunForPages(messages, budget, pagesOf) {
    const list = Array.isArray(messages) ? messages : [];
    let room = Math.max(0, Number(budget) || 0);
    const chunks = [];
    let start = null;   // first message of the open chunk
    let pages = 0;      // fractional pages accumulated in the open chunk
    let joined = false; // the open chunk holds more than one message

    const flush = end => {
        if (start === null) return;
        chunks.push({ kind: 'convert', from: start, to: end });
        // Ceil per chunk plus one for the line the ' ¶ ' join can steal from
        // two neighbouring messages when the caller lays the blocks out.
        room -= Math.ceil(pages) + (joined ? 1 : 0);
        start = null;
        pages = 0;
        joined = false;
    };

    for (let i = 0; i < list.length; i++) {
        const content = typeof list[i]?.content === 'string' ? list[i].content : '';
        const p = pagesOf(content);
        // Close the open chunk when this message would not fit in it; the
        // flush spends budget, so re-check this message against what is left.
        if (start !== null && pages + p + 1 > room) flush(i - 1);
        if (p > room) {
            const cut = cutMessageForPages(content, room, pagesOf);
            if (cut.head !== null) {
                chunks.push({ kind: 'split', from: i, to: i, head: cut.head, tail: cut.tail });
                room -= Math.ceil(pagesOf(cut.head));
            }
            continue;
        }
        if (start === null) start = i; else joined = true;
        pages += p;
    }
    flush(list.length - 1);
    return chunks;
}

/**
 * Splits one oversized message into a convertible head and a text tail at
 * paragraph boundaries. The head takes the longest prefix of paragraphs that
 * fits `budget` pages; a paragraph that does not fit is never cut open — it
 * stays whole in the tail.
 *
 * @param {string} text the message content
 * @param {number} budget pages available for the head
 * @param {(text: string) => number} pagesOf wrapped-page estimate
 * @returns {{head: string|null, tail: string|null}} both null when the budget
 *   is spent or no paragraph fits; `head` covering every paragraph yields a
 *   null tail; the re-joined head + tail equals the text with its `\n\n+`
 *   separators normalized to `\n\n`
 */
function cutMessageForPages(text, budget, pagesOf) {
    if (budget <= 0) return { head: null, tail: null };
    const paragraphs = String(text ?? '').split(/\n{2,}/);
    let pages = 0;
    let take = 0;
    for (let i = 0; i < paragraphs.length; i++) {
        const p = pagesOf(paragraphs[i]);
        // A paragraph alone over the budget stops the head even at the first
        // one: cutting text open mid-paragraph is the damage the main rule
        // forbids, leaving it whole as text is only a wasted page.
        if (p > budget) break;
        if (take > 0 && pages + p > budget) break;
        pages += p;
        take = i + 1;
    }
    const head = take ? paragraphs.slice(0, take).join('\n\n') : null;
    const tail = take < paragraphs.length ? paragraphs.slice(take).join('\n\n') : null;
    return {
        head: head !== null && head.trim() ? head : null,
        tail: tail !== null && tail.trim() ? tail : null,
    };
}
