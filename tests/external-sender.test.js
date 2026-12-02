import { test } from 'node:test';
import assert from 'node:assert/strict';

import { extensionFromUrl, senderFromStack } from '../lib/external-sender.js';

const KNOWN = [ 'SillyTavern-DS-Comments', 'SillyTavern-Glosses', 'SillyTavern-Diegetic' ];

// Real frame shapes: V8 ("at fn (url)") and Firefox/Safari ("fn@url"), plus
// the loader's module URLs the host actually serves.
const DS_STACK = [
    'Error',
    '    at sendFeed (http://localhost:8000/scripts/extensions/third-party/SillyTavern-DS-Comments/src/connection.js:194:28)',
    '    at callGeneration (http://localhost:8000/scripts/extensions/third-party/SillyTavern-DS-Comments/src/generator.js:710:20)',
    '    at sendRequest (http://localhost:8000/scripts/extensions/shared.js:427:24)',
].join('\n');

const GLOSSES_FIREFOX_STACK = [
    'generate@http://localhost:8000/scripts/extensions/third-party/SillyTavern-Glosses/src/connection.js:233:19',
    'run@http://localhost:8000/scripts/extensions/third-party/SillyTavern-Glosses/index.js:100:5',
    'sendRequest@http://localhost:8000/scripts/extensions/shared.js:427:24',
].join('\n');

test('extensionFromUrl parses third-party folders', () => {
    assert.deepEqual(
        extensionFromUrl('http://localhost:8000/scripts/extensions/third-party/SillyTavern-DS-Comments/src/connection.js'),
        { folder: 'SillyTavern-DS-Comments', thirdParty: true },
    );
});

test('extensionFromUrl parses bundled extension folders as non-third-party', () => {
    assert.deepEqual(
        extensionFromUrl('http://localhost:8000/scripts/extensions/connection-manager/index.js'),
        { folder: 'connection-manager', thirdParty: false },
    );
});

test('extensionFromUrl rejects core files and plain paths', () => {
    // Files directly under /scripts/extensions/ are host plumbing, not extensions.
    assert.equal(extensionFromUrl('http://localhost:8000/scripts/extensions/shared.js'), null);
    assert.equal(extensionFromUrl('http://localhost:8000/scripts/script.js'), null);
    assert.equal(extensionFromUrl('http://localhost:8000/lib/third-party/foo.js'), null);
    assert.equal(extensionFromUrl(''), null);
    assert.equal(extensionFromUrl(undefined), null);
});

test('senderFromStack attributes a V8 stack to the calling extension', () => {
    assert.equal(senderFromStack(DS_STACK, KNOWN), 'SillyTavern-DS-Comments');
});

test('senderFromStack attributes a Firefox-style stack', () => {
    assert.equal(senderFromStack(GLOSSES_FIREFOX_STACK, KNOWN), 'SillyTavern-Glosses');
});

test('senderFromStack skips unknown third-party folders and returns the first known sender', () => {
    // An unknown extension sits closer to the top than the known one; only
    // known names may be attributed.
    const stack = [
        'Error',
        '    at go (http://localhost:8000/scripts/extensions/third-party/Some-Unknown-Ext/src/x.js:1:1)',
        '    at send (http://localhost:8000/scripts/extensions/third-party/SillyTavern-DS-Comments/src/connection.js:194:28)',
    ].join('\n');
    assert.equal(senderFromStack(stack, KNOWN), 'SillyTavern-DS-Comments');
});

test('senderFromStack returns null when no frame names a known extension', () => {
    const coreOnly = [
        'Error',
        '    at sendRequest (http://localhost:8000/scripts/extensions/shared.js:427:24)',
        '    at processRequest (http://localhost:8000/scripts/custom-request.js:546:20)',
    ].join('\n');
    assert.equal(senderFromStack(coreOnly, KNOWN), null);
    // A bundled (system) extension never counts as a third-party sender.
    const bundled = '    at run (http://localhost:8000/scripts/extensions/connection-manager/index.js:671:9)';
    assert.equal(senderFromStack(bundled, KNOWN), null);
    assert.equal(senderFromStack(bundled, [ 'connection-manager' ]), null);
});

test('senderFromStack returns null for missing stacks or empty known lists', () => {
    assert.equal(senderFromStack(undefined, KNOWN), null);
    assert.equal(senderFromStack('', KNOWN), null);
    assert.equal(senderFromStack(DS_STACK, []), null);
    assert.equal(senderFromStack(DS_STACK, null), null);
});

// The wrapper lives inside Microfiche, itself a known third-party extension:
// without skipping its own frames every request would be attributed to
// Microfiche and never converted (the bug the shipped hook hit).
const WRAPPED_STACK = [
    'Error',
    '    at wrapped (http://localhost:8000/scripts/extensions/third-party/SillyTavern-Microfiche/index.js:2050:28)',
    '    at generateWithProfile (http://localhost:8000/scripts/extensions/third-party/SillyTavern-Glosses/src/connection.js:233:19)',
    '    at sendRequest (http://localhost:8000/scripts/extensions/shared.js:427:24)',
].join('\n');

test('senderFromStack skips its own wrapper frames and finds the real caller', () => {
    // Known includes Microfiche itself, as the discover list does.
    const knownWithSelf = [ ...KNOWN, 'SillyTavern-Microfiche' ];
    assert.equal(senderFromStack(WRAPPED_STACK, knownWithSelf, { self: 'SillyTavern-Microfiche' }), 'SillyTavern-Glosses');
});

test('senderFromStack without self-skip attributes the wrapper to itself (regression pin)', () => {
    // Documents the failure mode: without the skip the top known frame is
    // Microfiche's own wrapper. The wrapper must always pass `self`.
    const knownWithSelf = [ ...KNOWN, 'SillyTavern-Microfiche' ];
    assert.equal(senderFromStack(WRAPPED_STACK, knownWithSelf, { self: '' }), 'SillyTavern-Microfiche');
});

test('senderFromStack returns null when only self frames are known', () => {
    // A request Microfiche itself sends through the service must not be
    // attributed to anything.
    const selfOnly = [
        'Error',
        '    at wrapped (http://localhost:8000/scripts/extensions/third-party/SillyTavern-Microfiche/index.js:2050:28)',
        '    at preview (http://localhost:8000/scripts/extensions/third-party/SillyTavern-Microfiche/index.js:640:9)',
    ].join('\n');
    assert.equal(senderFromStack(selfOnly, [ ...KNOWN, 'SillyTavern-Microfiche' ], { self: 'SillyTavern-Microfiche' }), null);
});
