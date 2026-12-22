// Where sketches are kept: files in the repo's sketches/ folder while the dev
// server is running; otherwise (on the website) in this browser, with the
// levels the site was built with there to open besides (library.js). Either
// way one can be downloaded as a file, or copied out as text (code.js).
import { toText } from './format.js';
import { library } from './library.js';

const BASE = '/__sketches';

async function ask(url, options) {
  const res = await fetch(url, options);
  const type = res.headers.get('content-type') ?? '';
  if (!type.includes('json')) throw new Error('offline'); // a plain web server answering with some page
  const body = await res.json();
  if (!res.ok) throw new Error(body.error ?? res.statusText);
  return body;
}

/** Is the dev server there to save through? (Asked once.) */
let server = null;
const served = () => (server ??= import.meta.env.DEV ? ask(BASE).then(() => true, () => false) : Promise.resolve(false));

export const store = {
  served,
  /** What is there: [{ name, at, builtIn }], newest first. */
  async list(dir) {
    if (await served()) try { return (await ask(BASE))[dir]; } catch { /* it has gone away: what is kept here, then */ }
    return library.list(dir);
  },
  async load(dir, name) {
    if (await served()) return ask(`${BASE}/${dir}/${name}`);
    const doc = library.load(dir, name);
    if (!doc) throw new Error(`there is no "${name}" kept in this browser`);
    return doc;
  },
  /** Returns { file: where it went, in words }. */
  async save(dir, name, doc) {
    if (await served()) return ask(`${BASE}/${dir}/${name}`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(doc) });
    library.save(dir, name, doc);
    return { file: `"${name}", in this browser` };
  },
  download(name, doc) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([toText(doc)], { type: 'application/json' }));
    a.download = `${name}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  },
  /** Ask for a file from disk. Resolves to its parsed contents, or null. */
  upload() {
    return new Promise((resolve) => {
      const input = document.createElement('input');
      input.type = 'file';
      input.accept = '.json,application/json';
      input.oncancel = () => resolve(null);
      input.onchange = async () => {
        try { resolve(JSON.parse(await input.files[0].text())); } catch { resolve(null); }
      };
      input.click();
    });
  },
};
