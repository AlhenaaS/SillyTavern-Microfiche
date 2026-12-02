import { test } from 'node:test';
import assert from 'node:assert/strict';
import { planExternalConversion, splitRunForPages, EXTERNAL_POLICY_DEFAULTS } from '../lib/external-convert.js';

// The external planner decides which outgoing messages of another extension's
// LLM request may become pages. Governing rule: anything not confidently
// convertible stays as text.

const msg = (role, content, extra = {}) => ({ role, content, ...extra });

const run = plan => plan.groups.map(g => [ g.from, g.to ]);

test('converts the system prompt and chat messages by default', () => {
    const messages = [
        msg('system', 'You are a footnote lens.'),
        msg('user', 'Chapter text '.repeat(20)),
    ];
    const plan = planExternalConversion(messages);
    // Extensions bake their whole context — card, persona, lorebooks — into
    // the system message, so the default policy covers it too.
    assert.deepEqual(run(plan), [ [ 0, 1 ] ]);
    assert.equal(plan.convertedCount, 2);
});

test('with convertSystem off the leading system message stays as text', () => {
    const messages = [
        msg('system', 'Lens instructions.'),
        msg('user', 'Post text.'),
    ];
    const plan = planExternalConversion(messages, { convertSystem: false });
    assert.deepEqual(run(plan), [ [ 1, 1 ] ]);
    assert.equal(plan.convertedCount, 1);
});

test('chat coverage includes a non-trailing assistant message', () => {
    const messages = [
        msg('system', 'Lens.'),
        msg('user', 'Context.'),
        msg('assistant', 'Earlier reply.'),
        msg('user', 'Follow-up.'),
    ];
    const plan = planExternalConversion(messages, { convertSystem: true });
    assert.deepEqual(run(plan), [ [ 0, 3 ] ]);
    assert.equal(plan.convertedCount, 4);
});

test('keepLast keeps the newest chat messages as text regardless of role', () => {
    const messages = [
        msg('system', 'Lens.'),
        msg('user', 'Earlier context.'),
        msg('user', 'Middle comments.'),
        msg('user', 'The anchor post with instructions.'),
    ];
    const plan = planExternalConversion(messages, { keepLast: 1 });
    // The three older messages convert (the system prompt included by
    // default); the newest message (any role) stays.
    assert.deepEqual(run(plan), [ [ 0, 2 ] ]);
    assert.equal(plan.keptCount, 1);
});

test('keepLast tail can split a run of chat messages', () => {
    const messages = [
        msg('user', 'A.'),
        msg('user', 'B.'),
        msg('user', 'C.'),
        msg('user', 'D.'),
    ];
    const plan = planExternalConversion(messages, { keepLast: 2 });
    assert.deepEqual(run(plan), [ [ 0, 1 ] ]);
    assert.equal(plan.keptCount, 2);
});

test('the keepLast tail counts chat messages only — the system prompt converts', () => {
    // The Copilot shape: one huge system message and a couple of turns. A
    // keepLast that counts every role would keep the whole request as text.
    const messages = [
        msg('system', 'Extension setup with lorebooks.'),
        msg('user', 'Do the thing.'),
    ];
    const plan = planExternalConversion(messages, { keepLast: 3 });
    assert.deepEqual(run(plan), [ [ 0, 0 ] ]);
    assert.equal(plan.keptCount, 1);

    const longer = [
        msg('system', 'Setup.'),
        msg('user', 'One.'),
        msg('assistant', 'Two.'),
        msg('user', 'Three.'),
    ];
    const plan2 = planExternalConversion(longer, { keepLast: 3 });
    assert.deepEqual(run(plan2), [ [ 0, 0 ] ]);
    assert.equal(plan2.keptCount, 3);
});

test('keepLast 0 converts the whole chat tail', () => {
    const messages = [
        msg('user', 'Context.'),
        msg('user', 'Data.'),
    ];
    const plan = planExternalConversion(messages, { keepLast: 0 });
    assert.deepEqual(run(plan), [ [ 0, 1 ] ]);
    assert.equal(plan.keptCount, 0);
});

test('keepLast in the character mode keeps the newest messages within the budget', () => {
    const messages = [
        msg('user', '12345'),       // 5 chars
        msg('user', '1234567890'),  // 10 chars
    ];
    // 10 characters from the end: the last message covers the budget whole,
    // so it alone stays as text.
    const plan = planExternalConversion(messages, { keepLast: 10, keepLastMode: 'chars' });
    assert.deepEqual(run(plan), [ [ 0, 0 ] ]);
    assert.equal(plan.keptCount, 1);
});

test('the character mode keeps a tail of several messages when they fit', () => {
    const messages = [
        msg('user', '12345'),
        msg('user', '12345'),
        msg('user', '1234567890'),
    ];
    // Budget 12: the newest 10-char message covers most of it, and only 2
    // characters are left — the 5-char message no longer fits.
    const plan = planExternalConversion(messages, { keepLast: 12, keepLastMode: 'chars' });
    assert.deepEqual(run(plan), [ [ 0, 1 ] ]);
    assert.equal(plan.keptCount, 1);
});

test('content-parts arrays (already multimodal) never convert and break runs', () => {
    const messages = [
        msg('user', 'Text block.'),
        msg('user', [ { type: 'text', text: 'part' }, { type: 'image_url', image_url: { url: 'data:...' } } ]),
        msg('user', 'Another text block.'),
    ];
    const plan = planExternalConversion(messages);
    assert.deepEqual(run(plan), [ [ 0, 0 ], [ 2, 2 ] ]);
    assert.equal(plan.convertedCount, 2);
});

test('tool plumbing and reasoning metadata never convert', () => {
    const messages = [
        msg('assistant', 'call', { tool_calls: [ { id: '1' } ] }),
        msg('tool', 'result', { tool_call_id: '1' }),
        msg('assistant', 'thinking', { reasoning: '...' }),
        msg('assistant', 'final', { signature: 'sig' }),
        msg('user', 'Real data.'),
    ];
    const plan = planExternalConversion(messages);
    assert.deepEqual(run(plan), [ [ 4, 4 ] ]);
});

test('empty and whitespace-only content never converts', () => {
    const messages = [
        msg('user', '   '),
        msg('user', ''),
        msg('user', 'Actual content.'),
    ];
    const plan = planExternalConversion(messages);
    assert.deepEqual(run(plan), [ [ 2, 2 ] ]);
});

test('consecutive convertible messages merge into one group', () => {
    // The DS-Comments shape: system prompt, then one user message per source
    // block (persona, character, lore, past comments, anchor).
    const messages = [
        msg('system', 'Vibe instructions.'),
        msg('user', 'Persona block.'),
        msg('user', 'Character block.'),
        msg('user', 'Lore block.'),
        msg('user', 'Past comments.'),
        msg('user', 'Anchor post.'),
    ];
    const plan = planExternalConversion(messages);
    assert.deepEqual(run(plan), [ [ 0, 5 ] ]);
    assert.equal(plan.convertedChars, plan.totalChars);
});

test('DS-Comments payload with keepLast 1 pages the setup and history, keeps the anchor', () => {
    // Real-world shape from a 160k-char request: persona/card/lore/history
    // arrive as separate user messages, the anchor chapter is the newest one.
    // The old keepLast:5 semantics kept five of these blocks as text — i.e.
    // the whole history blob; keepLast:1 keeps only the task itself.
    const messages = [
        msg('system', 'Commentary instructions.'),
        msg('user', 'Persona.'),
        msg('user', 'Character card.'),
        msg('user', 'Lore.'),
        msg('user', 'Earlier chapters: ' + 'x'.repeat(500)),
        msg('user', 'Past comments.'),
        msg('user', 'Current chapter: the anchor.'),
    ];
    const plan = planExternalConversion(messages, { keepLast: 1 });
    assert.deepEqual(run(plan), [ [ 0, 5 ] ]);
    assert.equal(plan.convertedChars, plan.totalChars - 'Current chapter: the anchor.'.length);
    assert.equal(plan.keptChars, 'Current chapter: the anchor.'.length);
});

test('a single-blob prompt (Glosses shape) with a tail keeps the whole request as text', () => {
    // Documented literal semantics: the tail counts messages, and Glosses
    // packs card, persona, lore AND the anchor into ONE user message. With
    // keepLast:1 that message IS the newest message, so the whole request
    // stays as text. The planner does not guess which message is "the task"
    // — the caller warns when the tail keeps more than it converts.
    const blob = 'Annotate this post: ' + 'x'.repeat(30000);
    const messages = [
        msg('system', 'Annotator contract.'),
        msg('user', blob),
    ];
    const plan = planExternalConversion(messages, { keepLast: 1 });
    // The system prompt is setup, not a chat message: it converts. The user
    // blob is the whole tail.
    assert.deepEqual(run(plan), [ [ 0, 0 ] ]);
    assert.equal(plan.keptCount, 1);
    assert.equal(plan.keptChars, blob.length);
});

test('the trailing assistant prefill never converts', () => {
    // jailbreakRole 'assistant' sends the prefill as the last message; the
    // model continues "its own" answer, so it must stay as its original text.
    const messages = [
        msg('system', 'S.'),
        msg('user', 'U.'),
        msg('assistant', 'Continue here:'),
    ];
    const plan = planExternalConversion(messages);
    assert.deepEqual(run(plan), [ [ 0, 1 ] ]);
    assert.equal(plan.keptCount, 1);
});

test('a non-trailing assistant message still converts', () => {
    const messages = [
        msg('system', 'S.'),
        msg('assistant', 'Earlier reply.'),
        msg('user', 'U.'),
    ];
    const plan = planExternalConversion(messages);
    assert.deepEqual(run(plan), [ [ 0, 2 ] ]);
});

test('a non-string role payload (null message) is skipped, not a crash', () => {
    const messages = [ null, msg('user', 'Real block.'), undefined, msg('user', 'More.') ];
    const plan = planExternalConversion(messages);
    assert.deepEqual(run(plan), [ [ 1, 1 ], [ 3, 3 ] ]);
});

test('non-array input yields an empty plan', () => {
    for (const bad of [ undefined, null, 'string', 42 ]) {
        const plan = planExternalConversion(bad);
        assert.deepEqual(plan.groups, []);
        assert.equal(plan.convertedChars, 0);
    }
});

test('defaults are applied per call without mutating the frozen preset', () => {
    const policy = { convertSystem: false };
    const messages = [ msg('system', 'S.'), msg('user', 'U.') ];
    const plan = planExternalConversion(messages, policy);
    assert.deepEqual(run(plan), [ [ 1, 1 ] ]);
    assert.equal(policy.convertSystem, false);
    assert.equal(EXTERNAL_POLICY_DEFAULTS.convertSystem, true);
});

test('char accounting counts every string message, converted or not', () => {
    const messages = [
        msg('system', '1234'),
        msg('user', '56789'),
    ];
    const plan = planExternalConversion(messages);
    assert.equal(plan.totalChars, 9);
    assert.equal(plan.convertedChars, 9);
});

// The splitter cuts a convertible run into page-budgeted chunks: converted
// chunks and text tails together cover every character, so the caller can
// replace message ranges without losing or duplicating a word.

const pagesOf = text => String(text ?? '').length / 100;   // 100 chars = 1 page

const kinds = chunks => chunks.map(c => [ c.kind, c.from, c.to ]);

test('a run that fits the budget converts whole', () => {
    const messages = [ msg('user', 'x'.repeat(80)), msg('user', 'y'.repeat(80)) ];
    const chunks = splitRunForPages(messages, 4, pagesOf);
    assert.deepEqual(kinds(chunks), [ [ 'convert', 0, 1 ] ]);
});

test('the budget splits the run across messages, spent budget leaves plain text', () => {
    // Three messages of 2 pages each, budget 5: the first two convert as one
    // chunk (2 + 2 + the join slack fits), the third no longer fits anything
    // and stays as its original text — a gap, not a chunk.
    const messages = [ msg('user', 'x'.repeat(200)), msg('user', 'y'.repeat(200)), msg('user', 'z'.repeat(200)) ];
    const chunks = splitRunForPages(messages, 5, pagesOf);
    assert.deepEqual(kinds(chunks), [ [ 'convert', 0, 1 ] ]);
    assert.equal(chunks.length, 1);
});

test('an oversized message is cut at its own paragraph breaks', () => {
    const text = 'a'.repeat(250) + '\n\n' + 'b'.repeat(250);
    const messages = [ msg('user', text) ];
    const chunks = splitRunForPages(messages, 3, pagesOf);
    assert.deepEqual(kinds(chunks), [ [ 'split', 0, 0 ] ]);
    // Head and tail rejoin to the original content, separators included.
    assert.equal(chunks[0].head + '\n\n' + chunks[0].tail, text);
});

test('paragraphs are never cut open — the leftover stays text whole', () => {
    const text = 'x'.repeat(400) + '\n\n' + 'y'.repeat(20);
    const messages = [ msg('user', text) ];
    const chunks = splitRunForPages(messages, 2, pagesOf);
    // The first paragraph alone is 4 pages over a 2-page budget, so nothing
    // converts and the message stays as its original text (no chunk at all).
    assert.deepEqual(chunks, []);
});

test('a spent budget chunks nothing', () => {
    const messages = [ msg('user', 'a'.repeat(300)), msg('user', 'b'.repeat(50)) ];
    const chunks = splitRunForPages(messages, 0, pagesOf);
    assert.deepEqual(chunks, []);
});

test('the split head spends the budget for the messages after it', () => {
    // Head takes 2 pages of the 3-page budget, so the next message (2 pages)
    // does not fit and stays as text.
    const text = 'a'.repeat(200) + '\n\n' + 'b'.repeat(200);
    const messages = [ msg('user', text), msg('user', 'c'.repeat(200)) ];
    const chunks = splitRunForPages(messages, 3, pagesOf);
    assert.deepEqual(kinds(chunks), [ [ 'split', 0, 0 ] ]);
    assert.equal(chunks[0].head, 'a'.repeat(200));
    assert.equal(chunks[0].tail, 'b'.repeat(200));
    assert.equal(chunks.length, 1);
});
