import { test } from 'node:test';
import assert from 'node:assert/strict';
import { alignMergedPrefix, alignMergedPayload, splitMergedAtMarker } from '../lib/noass.js';

// NoAss and Squash system messages fold the setup prefix into one message.
// The alignment check must be strict: only a confident join of the known
// items, in order, may be expanded — everything else stays as text.

const item = (content, role = 'system') => ({ role, content });

test('aligns a double-newline join', () => {
    const items = [ item('Main prompt.'), item('Lore text A.'), item('Lore text B.') ];
    const merged = items.map(i => i.content).join('\n\n');
    assert.equal(alignMergedPrefix(items, merged), true);
});

test('aligns single-newline and space joins', () => {
    const items = [ item('Alpha.'), item('Beta.') ];
    assert.equal(alignMergedPrefix(items, 'Alpha.\nBeta.'), true);
    assert.equal(alignMergedPrefix(items, 'Alpha. Beta.'), true);
});

test('item edge whitespace may have been trimmed by the squash', () => {
    const items = [ item('Alpha.\n'), item('\n  Beta.  \n') ];
    assert.equal(alignMergedPrefix(items, 'Alpha.\n\nBeta.'), true);
    assert.equal(alignMergedPrefix(items, 'Alpha.\nBeta.'), true);
});

test('CRLF in either side normalizes', () => {
    const items = [ item('Alpha.\r\n'), item('Beta.') ];
    assert.equal(alignMergedPrefix(items, 'Alpha.\r\n\r\nBeta.'), true);
    assert.equal(alignMergedPrefix(items, 'Alpha.\n\nBeta.\r\n'), true);
});

test('empty items are skipped, not required', () => {
    const items = [ item('Alpha.'), item(''), item('   '), item('Beta.') ];
    assert.equal(alignMergedPrefix(items, 'Alpha.\n\nBeta.'), true);
});

test('wrong order fails', () => {
    const items = [ item('Alpha.'), item('Beta.') ];
    assert.equal(alignMergedPrefix(items, 'Beta.\n\nAlpha.'), false);
});

test('a missing item fails — nothing is invented', () => {
    const items = [ item('Alpha.'), item('Beta.'), item('Gamma.') ];
    assert.equal(alignMergedPrefix(items, 'Alpha.\n\nGamma.'), false);
});

test('garbage between items fails', () => {
    const items = [ item('Alpha.'), item('Beta.') ];
    assert.equal(alignMergedPrefix(items, 'Alpha.\n\nSome injected text.\n\nBeta.'), false);
});

test('trailing junk after the last item fails', () => {
    const items = [ item('Alpha.'), item('Beta.') ];
    assert.equal(alignMergedPrefix(items, 'Alpha.\n\nBeta.\n\nAnd something else entirely.'), false);
});

test('a single item must cover the whole text', () => {
    const items = [ item('Alpha.') ];
    assert.equal(alignMergedPrefix(items, 'Alpha.'), true);
    assert.equal(alignMergedPrefix(items, 'Alpha.\n\nMore.'), false);
});

test('degenerate inputs are false, not crashes', () => {
    assert.equal(alignMergedPrefix([], 'text'), false);
    assert.equal(alignMergedPrefix(null, 'text'), false);
    assert.equal(alignMergedPrefix([ item('Alpha.') ], ''), false);
    assert.equal(alignMergedPrefix([ item('Alpha.') ], null), false);
    assert.equal(alignMergedPrefix([ item('   ') ], '   '), false);
});

// A user-role module between system runs splits the squashed setup into
// several heads; the walk must cover the whole head region message by
// message and stop before the chat history.

const msg = (content, role = 'system') => ({ role, content });

test('walks a multi-head squash: runs split by a user-role module', () => {
    const a = item('Main prompt.');
    const b = item('Lore text A.');
    const c = item('Lore text B.');
    const d = item('Anti-slop directives.', 'user');
    const e = item('Card description.');
    const messages = [
        msg([ a, b, c ].map(i => i.content).join('\n\n')),
        msg(d.content, 'user'),
        msg(e.content),
        msg('History user message.', 'user'),
    ];
    const r = alignMergedPayload([ a, b, c, d, e ], messages);
    assert.equal(r.ok, true);
    assert.deepEqual(r.plan, [
        { index: 0, from: 0, count: 3 },
        { index: 1, from: 3, count: 1 },
        { index: 2, from: 4, count: 1 },
    ]);
    assert.equal(r.consumedItems, 5);
});

test('walks the classic single-head NoAss blob', () => {
    const items = [ item('Alpha.'), item('Beta.'), item('Gamma.', 'user') ];
    const messages = [ msg('Alpha.\n\nBeta.\n\nGamma.'), msg('History.', 'user') ];
    const r = alignMergedPayload(items, messages);
    assert.equal(r.ok, true);
    assert.deepEqual(r.plan, [ { index: 0, from: 0, count: 3 } ]);
});

test('an unsquashed payload walks with single-item runs', () => {
    const items = [ item('Alpha.'), item('Beta.') ];
    const messages = [ msg('Alpha.'), msg('Beta.'), msg('History.', 'user') ];
    const r = alignMergedPayload(items, messages);
    assert.equal(r.ok, true);
    assert.deepEqual(r.plan, [
        { index: 0, from: 0, count: 1 },
        { index: 1, from: 1, count: 1 },
    ]);
});

test('coverage stops before the history — history is never consumed', () => {
    const items = [ item('Alpha.'), item('Beta.') ];
    const r = alignMergedPayload(items, [ msg('Alpha.\n\nBeta.'), msg('History one.', 'user'), msg('History two.') ]);
    assert.equal(r.ok, true);
    assert.equal(r.plan.length, 1);
    assert.equal(r.consumedItems, 2);
});

test('a head that starts like the prefix but diverges is a partial match', () => {
    const items = [ item('Alpha.'), item('Beta.') ];
    const r = alignMergedPayload(items, [ msg('Alpha.\n\nSomething else happened here.') ]);
    assert.equal(r.ok, false);
    assert.equal(r.partialHead, true);
    assert.equal(r.consumedItems, 1);
});

test('an unrelated first message is silent, not partial', () => {
    const items = [ item('Alpha.'), item('Beta.') ];
    const r = alignMergedPayload(items, [ msg('Completely different template text.') ]);
    assert.equal(r.ok, false);
    assert.equal(r.partialHead, false);
    assert.equal(r.consumedItems, 0);
});

test('a payload missing tail items fails without inventing coverage', () => {
    const items = [ item('Alpha.'), item('Beta.'), item('Gamma.') ];
    const r = alignMergedPayload(items, [ msg('Alpha.'), msg('Beta.'), msg('History.', 'user') ]);
    assert.equal(r.ok, false);
    assert.equal(r.consumedItems, 2);
});

test('walk degenerates are ok:false, not crashes', () => {
    assert.equal(alignMergedPayload([], []).ok, false);
    assert.equal(alignMergedPayload(null, []).ok, false);
    assert.equal(alignMergedPayload([ item('Alpha.') ], null).ok, false);
});

// The archive marker lands inside a squashed chat blob; the split must
// recover the kept text around it without dropping either side.

test('splits a prefixed own-line marker between kept texts', () => {
    const { before, after } = splitMergedAtMarker('Old text.\n\n**User:** ⟦M⟧\n\nKept tail.', '⟦M⟧');
    assert.equal(before, 'Old text.');
    assert.equal(after, 'Kept tail.');
});

test('marker-only blob splits to two empty halves', () => {
    const { before, after } = splitMergedAtMarker('⟦M⟧', '⟦M⟧');
    assert.equal(before, '');
    assert.equal(after, '');
});

test('marker at the start keeps the tail', () => {
    const { before, after } = splitMergedAtMarker('⟦M⟧\n\nKept.', '⟦M⟧');
    assert.equal(before, '');
    assert.equal(after, 'Kept.');
});

test('marker at the end keeps the older text', () => {
    const { before, after } = splitMergedAtMarker('Old.\n\n**User:** ⟦M⟧', '⟦M⟧');
    assert.equal(before, 'Old.');
    assert.equal(after, '');
});

test('absent marker is null', () => {
    assert.equal(splitMergedAtMarker('no marker here', '⟦M⟧'), null);
    assert.equal(splitMergedAtMarker('', '⟦M⟧'), null);
    assert.equal(splitMergedAtMarker('text', ''), null);
});

test('one-line blob falls back to a marker cut, keeping both sides', () => {
    // messages_separator: 'space' puts everything on one line; the marker's
    // role prefix stays glued to the before text — cosmetic, not data loss.
    const { before, after } = splitMergedAtMarker('Old text **User:** ⟦M⟧ kept tail', '⟦M⟧');
    assert.equal(before, 'Old text **User:**');
    assert.equal(after, 'kept tail');
});

test('CRLF blobs split cleanly', () => {
    const { before, after } = splitMergedAtMarker('Old.\r\n\r\n**User:** ⟦M⟧\r\n\r\nKept.', '⟦M⟧');
    assert.equal(before, 'Old.');
    assert.equal(after, 'Kept.');
});

test('real text on the marker line is never dropped', () => {
    // Degenerate shape: the marker shares a line with story text. The cut
    // keeps that text in before instead of removing the whole line.
    const { before, after } = splitMergedAtMarker('Story.⟦M⟧ More story.', '⟦M⟧');
    assert.equal(before, 'Story.');
    assert.equal(after, 'More story.');
});
