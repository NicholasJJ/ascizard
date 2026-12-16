// Where sketches are kept: files in the repo's sketches/ folder while the dev
// server is running, or files you download and open by hand when it isn't.
import { toText } from './format.js';

const BASE = '/__sketches';

async function ask(url, options) {
  const res = await fetch(url, options);
  const type = res.headers.get('content-type') ?? '';
  if (!type.includes('json')) throw new Error('offline'); // a plain web server answering with some page
  const body = await res.json();
  if (!res.ok) throw new Error(body.error ?? res.statusText);
  return body;
}

export const store = {
  /** What is there: [{ name, at }], newest first; null if the dev server isn't there to ask. */
  async list(dir) {
    try { return (await ask(BASE))[dir]; } catch { return null; }
  },
  load(dir, name) {
    return ask(`${BASE}/${dir}/${name}`);
  },
  save(dir, name, doc) {
    return ask(`${BASE}/${dir}/${name}`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(doc) });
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
