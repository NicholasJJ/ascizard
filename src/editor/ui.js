// The little bit of page-building the editors need.

/** h('div', { class: 'x', onclick }, child, 'text', [more]) */
export function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props ?? {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'value' || k === 'checked' || k === 'textContent') el[k] = v;
    else if (k === 'style') el.style.cssText = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat(3)) if (c !== null && c !== undefined && c !== false) el.append(c);
  return el;
}

/** Put up a dialog; `build(close)` returns its contents. Resolves with whatever close() is given (Escape: null). */
export function dialog(build) {
  return new Promise((resolve) => {
    let shade;
    const close = (value = null) => { shade.remove(); window.removeEventListener('keydown', esc, true); resolve(value); };
    const esc = (e) => { if (e.key === 'Escape') { e.stopPropagation(); e.preventDefault(); close(); } };
    shade = h('div', { class: 'shade', onmousedown: (e) => { if (e.target === shade) close(); } }, h('div', { class: 'dialog' }, build(close)));
    window.addEventListener('keydown', esc, true);
    document.body.append(shade);
    (shade.querySelector('input, textarea') ?? shade.querySelector('button'))?.focus();
  });
}

/** A question with buttons: [[label, value], ...]. */
export const choose = (text, answers) => dialog((close) => [
  h('p', {}, text),
  h('div', { class: 'row' }, answers.map(([label, value]) => h('button', { onclick: () => close(value) }, label))),
]);

export const askName = (title, value, hint) => dialog((close) => {
  const input = h('input', { value, size: 34, spellcheck: 'false' });
  return h('form', { onsubmit: (e) => { e.preventDefault(); close(input.value); } },
    h('p', {}, title), input, hint && h('p', { class: 'dim' }, hint),
    h('div', { class: 'row' }, h('button', { type: 'submit' }, 'ok'), h('button', { type: 'button', onclick: () => close() }, 'cancel')));
});

/** A line of text that shows for a few seconds. */
export function toast(text, bad = false) {
  document.querySelector('.toast')?.remove();
  const el = h('div', { class: `toast${bad ? ' bad' : ''}` }, text);
  document.body.append(el);
  setTimeout(() => el.remove(), bad ? 7000 : 3500);
}
