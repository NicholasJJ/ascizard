// What a sketch looks like as a file. Shared by the editor page and the dev
// server plugin that writes the files, so both agree on it.
//
// Sketches are JSON, laid out to be read and diffed by people: the grid is one
// row to a line, and every note, thing or place is a line of its own.

export const DIRS = ['levels', 'boards', 'maps'];

/** A sketch's name is also its file name: keep it to what is safe in one. Returns '' if nothing is left. */
export function cleanName(name) {
  return String(name ?? '').trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);
}

export function toText(doc) {
  const lines = Object.entries(doc).filter(([, v]) => v !== undefined).map(([key, v]) => {
    const k = `  ${JSON.stringify(key)}: `;
    if (Array.isArray(v)) return v.length ? `${k}[\n${v.map((it) => `    ${JSON.stringify(it)}`).join(',\n')}\n  ]` : `${k}[]`;
    if (v && typeof v === 'object') {
      const inner = Object.entries(v).map(([a, b]) => `    ${JSON.stringify(a)}: ${JSON.stringify(b)}`);
      return `${k}{\n${inner.join(',\n')}\n  }`;
    }
    return k + JSON.stringify(v);
  });
  return `{\n${lines.join(',\n')}\n}\n`;
}

/** Tidy a coordinate for saving: two decimals are plenty for a sketch. */
export const tidy = (v) => Math.round(v * 100) / 100;
