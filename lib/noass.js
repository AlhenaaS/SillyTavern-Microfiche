// Merged-payload handling for Microfiche.
//
// NoAss (and SillyTavern's own "Squash system messages" toggle) folds the
// setup half of the prompt — main prompt, modules, world info, card, persona,
// examples — into ONE system message by joining consecutive same-role
// messages with a separator. Microfiche attributes setup blocks by matching
// payload content against the prompt manager, and a joined string matches
// nothing: the whole block falls back to a generic "preset" kind and the
// lorebook never reaches its per-entry split.
//
// These helpers let Microfiche recognize that shape and undo it:
//
//   - alignMergedPrefix checks that a merged message is exactly the setup
//     prefix items joined in order, so the payload can be expanded back into
//     per-prompt messages. The rule is the same one that drives the lorebook
//     splitter: whatever cannot be confidently attributed stays as text.
//
//   - splitMergedAtMarker cuts a squashed chat blob at the archive marker.
//     The interceptor splices the marker between archived and kept messages;
//     after squashing all three live in one message, and replacing that
//     message wholesale would silently drop the kept text with it.
//
// The module is pure and DOM-free so it can be tested directly in Node.

/** A prompt-manager message flattened to the fields the payload carries.
 * @typedef {{role: string, name?: string, content: string}} PrefixItem
 */

/**
 * Normalizes line endings the way payload joins mix them.
 * @param {string} text
 * @returns {string}
 */
function normalize(text) {
    return String(text ?? '').replace(/\r\n?/g, '\n');
}

/**
 * Checks that `mergedText` is exactly the prefix `items` joined in order by
 * whitespace separators, allowing each item's own edge whitespace to have
 * been trimmed by the squash. Order matters, coverage is total: anything
 * extra between or after the items fails the check.
 *
 * @param {PrefixItem[]} items the setup prefix, flattened, in prompt order
 * @param {string} mergedText the candidate merged message content
 * @returns {boolean} true when every item is confidently accounted for
 */
export function alignMergedPrefix(items, mergedText) {
    const text = normalize(mergedText);
    if (!items?.length || !text.trim()) return false;
    let pointer = 0;
    let matched = 0;
    for (const item of items) {
        const content = normalize(item?.content).trim();
        if (!content) continue;
        // Whitespace at the seam is the squash separator; it belongs to the
        // join, not to either message.
        while (pointer < text.length && /\s/.test(text[pointer])) pointer++;
        if (!text.startsWith(content, pointer)) return false;
        pointer += content.length;
        matched++;
    }
    while (pointer < text.length && /\s/.test(text[pointer])) pointer++;
    return matched > 0 && pointer === text.length;
}

/**
 * Counts the consecutive items starting at `pointer` whose whitespace join
 * is exactly `text`. The squash merges same-role neighbours, so a message
 * from a squashed payload is always such a run; a user-role module between
 * system runs keeps its own message.
 *
 * @param {PrefixItem[]} items the setup prefix, flattened, in prompt order
 * @param {number} pointer the first item this message may account for
 * @param {string} text the candidate message content
 * @returns {{matched: number, complete: boolean}} `matched` counts items
 *   consumed before the walk stopped; `complete` is true only when the text
 *   is fully accounted for at an item boundary. `matched: 0` means the text
 *   does not even start with the next item.
 */
function alignRun(items, pointer, text) {
    let pos = 0;
    let matched = 0;
    for (let i = pointer; i < items.length; i++) {
        const content = normalize(items[i]?.content).trim();
        if (!content) {
            matched++;
            continue;
        }
        while (pos < text.length && /\s/.test(text[pos])) pos++;
        if (!text.startsWith(content, pos)) return { matched: matched, complete: false };
        pos += content.length;
        matched++;
        let rest = pos;
        while (rest < text.length && /\s/.test(text[rest])) rest++;
        if (rest >= text.length) return { matched: matched, complete: true };
    }
    return { matched: matched, complete: false };
}

/**
 * Walks a squashed payload head against the flattened prefix: every payload
 * message is either exactly one item or a whitespace-joined run of
 * consecutive items. The walk stops as soon as every item is accounted for;
 * payload messages after that are the chat history and are left alone. This
 * handles multi-head squashes, where a user-role module in the middle of the
 * preset splits the merged setup into several system runs.
 *
 * @param {PrefixItem[]} items the setup prefix, flattened, in prompt order
 * @param {unknown[]} messages the payload messages
 * @returns {{ok: boolean, plan: {index: number, from: number, count: number}[], consumedItems: number, partialHead: boolean}}
 *   `ok` false means the head stopped matching partway through. `plan` holds
 *   the messages that did align (up to the failure point): each entry maps a
 *   payload message to the run of items it covers. `partialHead` marks a
 *   message that started like the prefix but diverged — a merged head with
 *   unexpected content, worth a warning.
 */
export function alignMergedPayload(items, messages) {
    const plan = [];
    const fail = (consumedItems, partialHead) => ({ ok: false, plan: plan, consumedItems: consumedItems, partialHead: partialHead });
    if (!Array.isArray(items) || !Array.isArray(messages) || !items.length) return fail(0, false);
    let pointer = 0;
    for (let i = 0; i < messages.length; i++) {
        if (pointer >= items.length) return { ok: true, plan: plan, consumedItems: pointer, partialHead: false };
        const m = messages[i];
        if (!m || typeof m.content !== 'string') return fail(pointer, false);
        const run = alignRun(items, pointer, normalize(m.content));
        if (!run.matched) return fail(pointer, false);
        if (!run.complete) return fail(pointer + run.matched, true);
        plan.push({ index: i, from: pointer, count: run.matched });
        pointer += run.matched;
    }
    return { ok: pointer >= items.length, plan: plan, consumedItems: pointer, partialHead: false };
}

/**
 * Splits a squashed chat blob at the archive marker. The marker was spliced
 * into the chat as its own message, so under a `\n`-style separator it sits
 * on its own line (its role prefix may share that line); the text before the
 * line and after it are the kept-as-text history around the archive.
 *
 * @param {string} text the squashed blob content
 * @param {string} marker the unique archive marker string
 * @returns {{before: string, after: string} | null} the kept text around the
 *   marker (either side may be empty), or null when the marker is absent.
 *   `before`/`after` are trimmed of the seam whitespace but otherwise intact.
 */
export function splitMergedAtMarker(text, marker) {
    const raw = normalize(text);
    const needle = String(marker ?? '');
    if (!needle) return null;
    const at = raw.indexOf(needle);
    if (at === -1) return null;
    const lineStart = raw.lastIndexOf('\n', at) + 1;
    const lineEndNewline = raw.indexOf('\n', at + needle.length);
    const lineEnd = lineEndNewline === -1 ? raw.length : lineEndNewline;
    if (lineStart > 0 || raw.slice(0, at).trim() === '') {
        // The marker opens its own line. Removing that line whole also removes
        // the role prefix the squash glued in front of it.
        return {
            before: raw.slice(0, lineStart).replace(/\s+$/, ''),
            after: raw.slice(lineEnd === raw.length ? raw.length : lineEnd + 1).replace(/^\s+/, ''),
        };
    }
    // Everything collapsed onto one line (messages_separator: 'space'): cut
    // at the marker itself. Its role prefix stays glued to the end of the
    // before text — cosmetic junk, no data loss.
    return {
        before: raw.slice(0, at).replace(/\s+$/, ''),
        after: raw.slice(at + needle.length).replace(/^\s+/, ''),
    };
}
