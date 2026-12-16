# Dialogue scripts

One plain-text file per character. The file name is the character's id: an
entity created with `talk: 'mayor'` speaks from `mayor.txt`. Several entities
can share a file (the three plain villagers all use `villager.txt`); each keeps
its own memory of what it has already said.

Save a file and the game reloads with the change.

## Format

```
# Lines starting with # are comments.

name: the mayor

[dragon, wyrm, beast]
That blasted dragon! Third time this month.

Ask the shepherd how many she's lost.
---
I've told you all I know about the dragon.

[*]
Hm? Speak up.
```

- **Header** — `name:` before the first topic. Shown in the status line.
- **Topic** — `[word, word, ...]` starts one. The character answers when what
  the player types contains any of these words, anywhere in the sentence.
  Case and punctuation are ignored, and a trailing `s` is forgiven (`dragons`
  matches `dragon`). A keyword of several words (`old mill`) must appear as a
  phrase. The **first** word is the one that floats up as a hint.
- **Answer** — the lines after the heading. Consecutive lines are joined; a
  **blank line** starts a new remark, typed out after a beat in the same bubble.
- **`---`** — separates what is said the first time from what is said the
  next time, and so on. The last one repeats.
- **`[*]`** — said when nothing matches. Its `---` alternatives are used in
  turn, round and round. It never shows as a hint.

If a sentence touches several topics, the one with the longest matching
keyword wins; ties go to whichever is written first in the file.

## Directives

Lines starting with `>` directly under a topic heading:

| Directive | Meaning |
|---|---|
| `> hidden` | Never floats up as a hint; the player has to think of it. |
| `> after: dragon` | Only available once this character's own `dragon` topic has been heard. Several may be listed. |
| `> needs: flag, !other` | Only available when `flag` is set and `other` is not. |
| `> sets: flag` | Sets a flag when heard. Flags are shared by everyone, so one character can open up a topic for another. |

Hearing a topic also sets a flag by itself, named `<file>.<first keyword>`
(for example `mayor.dragon`), which other characters can test with `needs`.

To start a line of speech with a literal `#`, write `\#`.

## The peddler's shop

`peddler.txt` is spoken through a hole in the wall of the cell the game
begins in (run by `src/page/Home.js`). There a topic can be a purchase:

| Directive | Meaning |
|---|---|
| `> buy: jar` | Hearing this topic buys one `jar` (the items and prices are in `src/page/economy.js`). The `---` alternatives are what is said on the first purchase, the second, and so on. Buying sets the flag `bought-jar`. |
| `> else: ...` | Said instead when the player cannot afford it. |
| `> gone: ...` | Said instead when there are no more to buy. |
| `> quote: ...` | Said instead when the player asks what it costs ("how much is a jar"), which does not buy it. |

In anything the peddler says, `{foo}` is the foo the player has, `{cost}` the
price of the thing being bought, `{short}` how much more is needed, `{holds}`
what the jar holds, and `{eyes}` `{jar}` `{cave}` `{legs}` the current prices.

`peddler.txt` begins with a summary of how to hold a topic back until something
has been bought (`> needs: bought-legs`), and the flags that can be tested.

Any entity can do the same: give it a `respond(topic, lines, said)` function
and what it returns is said in place of `lines`.
