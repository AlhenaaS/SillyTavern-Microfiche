// Sender attribution for OTHER extensions' outgoing requests.
//
// The external hook wraps ConnectionManagerRequestService.sendRequest, a
// static method every side-channel extension calls. The wrapper runs in the
// caller's stack, so `new Error().stack` captured at wrapper entry names the
// file that issued the request. User extension files are served under
// /scripts/extensions/third-party/<folder>/... and bundled ones under
// /scripts/extensions/<folder>/..., so a frame URL identifies both the
// extension and whether it is a third-party one.
//
// Attribution only ADDS information: a request whose sender cannot be
// recognized is left as text, never converted on a guess.

/**
 * Extracts the extension folder name from one stack frame URL.
 *
 * Matches `/scripts/extensions/` followed by an optional `third-party/`
 * prefix and a folder component. Files that live directly under
 * `/scripts/extensions/` (shared.js, custom-request.js of the host) or under
 * `/scripts/` itself are core files, not extensions, and yield no folder.
 *
 * @param {string} url One stack frame URL (origin + path).
 * @returns {{folder: string, thirdParty: boolean}|null} The folder name and
 *   whether it is a third-party one; null when the URL is not an extension file.
 */
export function extensionFromUrl(url) {
    const match = /\/scripts\/extensions\/(third-party\/)?([A-Za-z0-9._-]+)\//.exec(String(url ?? ''));
    if (!match) return null;
    return { folder: match[2], thirdParty: Boolean(match[1]) };
}

/**
 * Picks the extension that issued a request from its Error stack.
 *
 * Walks frames from the top (the wrapper itself) down and returns the first
 * frame that belongs to a KNOWN third-party extension. Known names come from
 * the host's extension discover list (`third-party/<folder>` entries), so a
 * stray path that merely looks like an extension cannot be attributed. Core
 * frames (the wrapper chain, shared.js, custom-request.js, script.js) carry
 * no third-party folder and are skipped by the same rule — and the wrapper's
 * own frames belong to Microfiche, itself a known third-party extension, so
 * they must be named in `self` and are skipped explicitly.
 *
 * @param {string|undefined} stack `new Error().stack` captured at wrapper
 *   entry, before any await.
 * @param {Iterable<string>} known Third-party extension folder names, e.g.
 *   ['SillyTavern-DS-Comments', 'SillyTavern-Glosses'].
 * @param {{self?: string}} [options] `self`: this extension's own folder;
 *   frames from it are skipped so the caller behind the wrapper is found.
 * @returns {string|null} The folder name of the sending extension, or null
 *   when no frame names a known third-party extension (the caller keeps the
 *   request as text and logs the miss).
 */
export function senderFromStack(stack, known, { self = '' } = {}) {
    const text = String(stack ?? '');
    if (!text) return null;
    const knownSet = known instanceof Set ? known : new Set(known ?? []);
    if (!knownSet.size) return null;
    for (const line of text.split('\n')) {
        const url = line;
        const found = extensionFromUrl(url);
        if (!found || !found.thirdParty) continue;
        if (self && found.folder === self) continue;
        if (knownSet.has(found.folder)) return found.folder;
    }
    return null;
}
