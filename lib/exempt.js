export const KEEP_MARKER = '\x3c!-- microfiche:keep --\x3e';

// Same tolerance as the keep/image marker checks in lib/lorebook-split.js:
// case-insensitive, whitespace allowed inside — a marker variant detected by
// one module must be stripped by the other, never leak into the prompt.
const MARKER = /<!--\s*microfiche\s*:\s*keep\s*-->/gi;

export function textExemption(content) {
    let exempt = false;
    const lines = content.replace(/^([\t ]*)<!--\s*microfiche\s*:\s*keep\s*-->[\t ]*(?:\r?\n|$)/gim, () => {
        exempt = true;
        return '';
    });
    const text = lines.replace(MARKER, () => {
        exempt = true;
        return '';
    });
    return {
        exempt: exempt,
        text: text
    };
}
