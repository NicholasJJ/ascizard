// What every sketch editor does with the document on its desk: keeping it,
// undoing, saving, opening, and the labelled inputs its details are typed into.
// Sketch.js (a grid of characters) and Blockout.js (a level in 3D) are the two
// kinds of desk.
//
// `this.doc` is plain data. `this.mode` says what it is: { id, dir (its folder
// in sketches/), one (what to call it), blank() => doc, fromFile(json) => doc,
// toFile(doc) => json, changed?(doc), stop?() }.
import { h, dialog, choose, askName, toast } from './ui.js';
import { store } from './store.js';
import { cleanName, toText } from './format.js';
import { toCode, fromCode } from './code.js';

const MAX_UNDO = 300;
const TEXT_KEYS = new Set(['name', 'note', 'text', 'label']);

export class Desk {
  constructor(mode, shell) {
    this.mode = mode;
    this.shell = shell; // { canvas, left, right, status, help, title }
  }

  // ---- the document ------------------------------------------------------------

  /** Everything undo has to bring back, as one string. */
  _snapshot() { return JSON.stringify(this.doc); }
  _unpack(text) { return JSON.parse(text); }
  /** The document has been swapped for another: nothing may go on pointing into the old one. */
  _swapped() {}

  setDoc(doc, name, saved) {
    this.doc = doc;
    this.name = name; // the file it is saved in, or '' if it hasn't been
    this.undoList = [];
    this.redoList = [];
    this.now = this._snapshot();
    this.savedAs = saved ? this.now : null;
    this.sel = null;
    this.drag = null;
    this.mode.stop?.();
    this.mode.changed?.(doc);
    this._swapped(true);
    this.fitted = false;
    this.stale = true;
  }

  get dirty() { return this.savedAs !== this.now; }
  /** Is there anything here that would be missed? */
  get worthKeeping() { return this.dirty && this.undoList.length > 0; }

  /** An edit is finished: remember how things were before it, so it can be undone. */
  commit() {
    const now = this._snapshot();
    if (now === this.now) return;
    this.undoList.push(this.now);
    if (this.undoList.length > MAX_UNDO) this.undoList.shift();
    this.redoList.length = 0;
    this.now = now;
    this._touched();
  }

  _touched() {
    this.mode.changed?.(this.doc);
    this.keep();
    this.stale = true;
    this.shell.title(this);
  }

  undo(back = true) {
    this.commit(); // half-typed text counts as an edit
    const from = back ? this.undoList : this.redoList, to = back ? this.redoList : this.undoList;
    if (!from.length) return;
    to.push(this.now);
    this.now = from.pop();
    this.doc = this._unpack(this.now);
    this._swapped(false);
    this._touched();
    this.panels();
  }

  get keepKey() { return `ascizard.sketch.${this.mode.id}`; }

  /** Keep a copy in the browser after every edit, so closing the page loses nothing. */
  keep() {
    try { localStorage.setItem(this.keepKey, JSON.stringify({ name: this.name, now: this.now, savedAs: this.savedAs === this.now ? true : this.savedAs })); } catch { /* full, or private mode */ }
  }

  restore() {
    let kept = null;
    try { kept = JSON.parse(localStorage.getItem(this.keepKey)); } catch { /* nothing kept */ }
    try {
      this.setDoc(this._unpack(kept.now), kept.name, false);
      this.savedAs = kept.savedAs === true ? this.now : kept.savedAs;
      if (this.dirty) this.undoList.push(this.savedAs ?? this.now); // so it still counts as something to lose
    } catch {
      this.setDoc(this.mode.blank(), '', true);
    }
  }

  // ---- files ----------------------------------------------------------------------

  /** Before throwing the sketch away: is that all right? */
  async _letGo() {
    this.commit();
    if (!this.worthKeeping) return true;
    const answer = await choose(`"${this.name || 'This sketch'}" has changes that aren't saved.`, [['save them', 'save'], ['drop them', 'drop'], ['cancel', null]]);
    return answer === 'save' ? this.save() : answer === 'drop';
  }

  async new(make = null) {
    if (!(await this._letGo())) return;
    this.setDoc((make ?? this.mode.blank)(), '', !make);
    this.keep();
    this.panels();
  }

  async open() {
    if (!(await this._letGo())) return;
    const list = await store.list(this.mode.dir);
    const name = await dialog((close) => [
      h('p', {}, `Open a ${this.mode.one}`),
      list?.length === 0 && h('p', { class: 'dim' }, 'None saved yet.'),
      h('div', { class: 'files' }, (list ?? []).map((f) => h('button', { onclick: () => close(f.name) }, f.name, h('span', { class: 'dim' }, f.builtIn ? ' (came with the game)' : ` ${new Date(f.at).toLocaleString()}`)))),
      h('div', { class: 'row' }, h('button', { onclick: () => close('*file') }, 'open a file...'), h('button', { onclick: () => close('*text') }, 'paste one in...'), h('button', { onclick: () => close() }, 'cancel')),
    ]);
    if (name === '*text') await this.pasteText(true);
    else if (name) await this._load(name);
  }

  /** Open a saved sketch by name (from a link: /editor.html?open=NAME#level). */
  async openNamed(name) {
    if ((this.name === name && this.dirty) || !(await this._letGo())) return; // (it is on the desk already, half changed)
    await this._load(name);
  }

  async _load(name) {
    try {
      const json = name === '*file' ? await store.upload() : await store.load(this.mode.dir, name);
      if (!json) return;
      this.setDoc(this.mode.fromFile(json), name === '*file' ? cleanName(json.name) : name, name !== '*file');
      this.keep();
      this.panels();
    } catch (err) {
      toast(`Could not open it: ${err.message}`, true);
    }
  }

  /** Returns whether it is safely on disk. `as`: ask for a (new) name first. */
  async save(as = false) {
    this.commit();
    let name = this.name;
    if (as || !name) {
      name = cleanName(await askName(`Save this ${this.mode.one} as`, name || cleanName(this.doc.name), (await store.served()) ? `It goes in sketches/${this.mode.dir}/` : 'It is kept in this browser. To send it to somebody, or keep it safe: "copy as text", or "download".'));
      if (!name) return false;
      if (name !== this.name && (await store.list(this.mode.dir))?.some((f) => f.name === name && !f.builtIn)) {
        if (!(await choose(`There is already a ${this.mode.one} called "${name}".`, [['write over it', true], ['cancel', null]]))) return false;
      }
    }
    this.doc.name = name;
    const json = this._file();
    try {
      const { file } = await store.save(this.mode.dir, name, json);
      toast(`saved: ${file}`);
    } catch (err) {
      if (err.message !== 'offline' && !(err instanceof TypeError) && err.name !== 'QuotaExceededError') { toast(`Not saved: ${err.message}`, true); return false; }
      store.download(name, json);
      toast('It could not be kept here, so it was downloaded as a file instead.', true);
    }
    this.name = name;
    this.now = this._snapshot();
    this.savedAs = this.now;
    this.keep();
    this.panels();
    return true;
  }

  async duplicate() {
    if (!(await this._letGo())) return;
    this.name = '';
    this.doc.name = `${this.doc.name || this.mode.one} copy`;
    this.savedAs = null;
    this.commit();
    this.keep();
    this.panels();
    toast('This is a copy now: Save will ask what to call it.');
  }

  /** What goes into the file. */
  _file() { return this.mode.toFile(this.doc); }
  asText() { return toText(this._file()); }

  // ---- as text, to send to somebody -------------------------------------------------

  /** The sketch as one line of text (code.js), on the clipboard; or, if the browser won't allow that, in a box to copy it from. */
  async copyText() {
    this.commit();
    const name = cleanName(this.name || this.doc.name) || this.mode.one;
    const code = await toCode(this.mode.one, { ...this._file(), name });
    let copied = false;
    try { await navigator.clipboard.writeText(code); copied = true; } catch { /* not allowed: it is shown instead */ }
    await dialog((close) => {
      const box = h('textarea', { rows: 7, cols: 54, readonly: true, spellcheck: 'false', value: code, onfocus: (e) => e.target.select() });
      return [
        h('p', {}, copied ? `"${name}" is on the clipboard, as text: ${code.length.toLocaleString()} characters.` : `"${name}", as text. Select all of it and copy it:`),
        box,
        h('p', { class: 'dim' }, 'Paste it into a message, or a file. Whoever gets it opens the level editor, presses "paste as text", and has the level. If it is too long for a message, "download" gives the same thing as a file.'),
        h('div', { class: 'row' },
          h('button', { onclick: async () => { try { await navigator.clipboard.writeText(code); toast('copied'); } catch { box.focus(); toast('Copy it from the box: this browser won\'t let a page do it.', true); } } }, 'copy again'),
          h('button', { onclick: () => { store.download(name, this._file()); } }, 'download as a file'),
          h('button', { onclick: () => close() }, 'done')),
      ];
    });
  }

  /** Open a sketch from text that was copied out of an editor (or from a sketch's file, pasted whole). */
  async pasteText(asked = false) {
    if (!asked && !(await this._letGo())) return;
    const text = await dialog((close) => {
      const box = h('textarea', { rows: 7, cols: 54, spellcheck: 'false', placeholder: `ascizard:${this.mode.one}:1:...` });
      return h('form', { onsubmit: (e) => { e.preventDefault(); close(box.value); } },
        h('p', {}, `Paste a ${this.mode.one} here: the text somebody copied out of their editor.`), box,
        h('div', { class: 'row' },
          h('button', { type: 'submit' }, `open this ${this.mode.one}`),
          h('button', { type: 'button', onclick: async () => { try { box.value = await navigator.clipboard.readText(); } catch { toast('Paste it into the box: this browser won\'t let a page read the clipboard.', true); } } }, 'paste from the clipboard'),
          h('button', { type: 'button', onclick: () => close() }, 'cancel')));
    });
    if (!text) return;
    try {
      const json = await fromCode(text, this.mode.one);
      // (it has no file of its own here yet: Save asks what to call it, and says if that name is taken)
      this.setDoc(this.mode.fromFile(json), '', false);
      this.undoList.push(this.now); // (...and it is worth a warning before it is thrown away)
      this.keep();
      this.panels();
      toast(`Opened "${json.name || `a ${this.mode.one}`}". Save it to keep it.`);
    } catch (err) {
      toast(`Could not open it: ${err.message}`, true);
    }
  }

  // ---- typing in details -------------------------------------------------------------

  /** Something about `obj` is being typed (for whatever else on the page shows it). */
  _typed() {}

  /** One labelled input, tied to `obj[f.key]`. Typing shows at once; leaving the field makes it one undo step. */
  _field(f, obj, after = null) {
    const v = obj[f.key];
    const put = (value) => {
      if (value === '' || value === undefined || Number.isNaN(value)) {
        if (TEXT_KEYS.has(f.key)) obj[f.key] = ''; else delete obj[f.key];
      } else obj[f.key] = value;
      this.mode.changed?.(this.doc);
      this.stale = true;
      this._typed(obj);
    };
    const props = { 'data-first': f.first, onchange: () => { this.commit(); after?.(); } };
    let input;
    if (f.type === 'area') input = h('textarea', { ...props, rows: 5, value: v ?? '', oninput: (e) => put(e.target.value) });
    else if (f.type === 'select') {
      input = h('select', { ...props, onchange: (e) => { put(f.numeric ? +e.target.value : e.target.value); props.onchange(); } },
        f.options.map((o) => { const [value, label] = Array.isArray(o) ? o : [o, o]; return h('option', { value, selected: String(v ?? '') === String(value) }, label); }));
    } else if (f.type === 'check') input = h('input', { ...props, type: 'checkbox', checked: !!v, oninput: (e) => put(e.target.checked || undefined) });
    else if (f.type === 'number') input = h('input', { ...props, type: 'number', step: f.step ?? 0.1, value: v ?? '', placeholder: f.hint, oninput: (e) => put(e.target.value === '' ? '' : +e.target.value) });
    else input = h('input', { ...props, value: v ?? '', placeholder: f.hint, spellcheck: 'false', oninput: (e) => put(e.target.value), list: f.suggest && 'suggest' });
    return h('label', { class: `field ${f.type}` }, f.label, input);
  }
}
