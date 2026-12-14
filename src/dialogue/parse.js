// Parser for the dialogue scripts in /dialogue/*.txt.
// The format is described in /dialogue/README.md; in short:
//
//   name: the mayor              <- header lines, before the first topic
//
//   [dragon, wyrm, beast]        <- a topic: the words this character listens for
//   > after: sheep               <- optional directives
//   That blasted dragon!         <- what they say
//
//   And another thing...         <- a blank line starts a new line of speech
//   ---                          <- what they say the next time instead
//   I've told you about the dragon.
//
//   [*]                          <- said when nothing else matches

/**
 * @returns {{ id, name, topics: Topic[], fallback: Topic }}
 * Topic = { keywords: string[], responses: string[][], needs: string[], sets: string[], hidden: boolean }
 * A response is a list of lines of speech.
 */
export function parseScript(text, id) {
  const script = { id, name: id, topics: [], fallback: null };
  let topic = null;
  let response = null; // lines of speech collected so far for the current response
  let para = []; // source lines of the line of speech being collected

  const endPara = () => {
    if (para.length) (response ??= []).push(para.join(' '));
    para = [];
  };
  const endResponse = () => {
    endPara();
    if (topic && response && response.length) topic.responses.push(response);
    response = null;
  };
  const list = (s) => s.split(',').map((w) => w.trim().toLowerCase()).filter(Boolean);

  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (line.startsWith('#')) continue; // comment

    const head = line.match(/^\[(.*)\]$/);
    if (head) {
      endResponse();
      topic = { keywords: list(head[1]), responses: [], needs: [], sets: [], hidden: false };
      if (topic.keywords.includes('*')) {
        topic.hidden = true;
        script.fallback = topic;
      } else if (topic.keywords.length) {
        script.topics.push(topic);
      }
      continue;
    }
    if (!topic) {
      // header: "key: value"
      const kv = line.match(/^(\w+)\s*:\s*(.*)$/);
      if (kv && kv[1].toLowerCase() === 'name') script.name = kv[2];
      continue;
    }
    if (line.startsWith('>')) {
      const d = line.slice(1).trim();
      const kv = d.match(/^(\w+)\s*:\s*(.*)$/);
      const key = (kv ? kv[1] : d).toLowerCase();
      if (key === 'hidden') topic.hidden = true;
      else if (key === 'needs' && kv) topic.needs.push(...list(kv[2]));
      else if (key === 'sets' && kv) topic.sets.push(...list(kv[2]));
      // "after: dragon" = only once this character's own dragon topic has been heard
      else if (key === 'after' && kv) topic.needs.push(...list(kv[2]).map((k) => `${id}.${k}`));
      // anything else is kept as written, for whoever is hosting the talk (the page's shop uses "buy" and "else")
      else if (kv) (topic.meta ??= {})[key] = kv[2];
      continue;
    }
    if (line === '---') { endResponse(); continue; }
    if (line === '') { endPara(); continue; }
    para.push(line.replace(/^\\#/, '#'));
  }
  endResponse();

  for (const t of [...script.topics, script.fallback]) {
    if (t && !t.responses.length) t.responses.push(['...']);
  }
  script.fallback ??= { keywords: ['*'], responses: [['...']], needs: [], sets: [], hidden: true };
  return script;
}

/** Lower-case words of what was said, with punctuation and simple plurals removed. */
export function wordsOf(text) {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9' ]+/g, ' ')
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => w.replace(/'s$/, '').replace(/'/g, ''));
}

const stem = (w) => (w.length > 3 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w);

/**
 * Which of the available topics does this sentence touch on? The topic with
 * the longest matching keyword wins; ties go to the one written first.
 * Keywords of several words ("old mill") must appear as a phrase.
 */
export function matchTopic(topics, text) {
  const words = wordsOf(text);
  const stems = words.map(stem);
  const phrase = ` ${words.join(' ')} `;
  let best = null, bestLen = 0;
  for (const topic of topics) {
    for (const kw of topic.keywords) {
      const hit = kw.includes(' ') ? phrase.includes(` ${kw} `) : words.includes(kw) || stems.includes(stem(kw));
      if (hit && kw.length > bestLen) { best = topic; bestLen = kw.length; }
    }
  }
  return best;
}
