// A sketch as one line of text, to copy out of one editor and paste into
// another (or into a message to somebody): its file, squeezed, in letters and
// digits that nothing along the way will "correct". Plain JSON - a sketch's
// file, as it is - is read too.
const MARK = 'ascizard:';

const toBase64 = (bytes) => { let s = ''; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000)); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); };
const fromBase64 = (text) => Uint8Array.from(atob(text.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
const through = async (stream, bytes) => new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(stream)).arrayBuffer());

/** kind: 'level', 'board' or 'map'. */
export async function toCode(kind, json) {
  const text = JSON.stringify(json);
  if (typeof CompressionStream === 'undefined') return text; // (an old browser: the file as it is will do)
  return `${MARK}${kind}:1:${toBase64(await through(new CompressionStream('deflate-raw'), new TextEncoder().encode(text)))}`;
}

/** Whatever was pasted, as a sketch's file. Throws, in words that can be shown, if it is not one. */
export async function fromCode(text, kind) {
  const t = String(text ?? '').trim();
  if (!t) throw new Error('there is nothing there');
  const at = t.indexOf(MARK);
  if (at < 0) {
    const from = t.indexOf('{');
    try { return JSON.parse(t.slice(from, t.lastIndexOf('}') + 1)); } catch { throw new Error(`that is not a ${kind}: it should begin "${MARK}${kind}:"`); }
  }
  const [, what, version, ...rest] = t.slice(at).split(':');
  if (what !== kind) throw new Error(`that is a ${what}, not a ${kind}`);
  if (version !== '1') throw new Error('that was made by a newer editor than this one');
  try {
    const body = rest.join(':').replace(/[^A-Za-z0-9_-]/g, ''); // (whatever a chat window has added: spaces, line breaks, a full stop)
    return JSON.parse(new TextDecoder().decode(await through(new DecompressionStream('deflate-raw'), fromBase64(body))));
  } catch { throw new Error('it is damaged: some of it is missing. Copy the whole of it again'); }
}
