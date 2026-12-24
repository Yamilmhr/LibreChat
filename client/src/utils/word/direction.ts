/**
 * Text direction for a Word file.
 *
 * A browser resolves the direction of mixed text by itself. Word does not: it draws each run the
 * way the run is marked, so the text has to arrive already split into right-to-left and
 * left-to-right runs, with every space, bracket and digit on the side it belongs to.
 */

const RTL_LETTER =
  /(?=\p{L})[\p{Script=Arabic}\p{Script=Hebrew}\p{Script=Syriac}\p{Script=Thaana}\p{Script=Nko}]/u;
const LETTER = /\p{L}/u;
const DIGIT = /\p{N}/u;
const PERSIAN = /[پچژگکی]/;
/** Letters Arabic writes and Persian does not, for a text too short to hold a Persian one. */
const ARABIC = /[ةيكىإ]/;
const HEBREW = /\p{Script=Hebrew}/u;

/** Read left to right whatever surrounds it: `-10`, and a number with its unit such as `12.5 kW`. */
const SIGNED = /(?<![\p{L}\p{N}])[±−+-]\d[\d.,]*%?/gu;
const UNIT =
  '(?:[munpµμkKMGT]?(?:Wh|Wp|W|VA|V|A|Hz|Pa|J|N|F|H|S|T|Ω|eV|bar|bps|b|B|m|g|s|L|l|mol)|m[²³]|°[CF]|K|h|min|dB[im]?|ppm|rpm|px|pt|USD|EUR)';
const MEASURE = new RegExp(
  `(?<![\\p{L}\\p{N}])[±−+-]?\\d[\\d.,]*[ \\u00A0]?${UNIT}(?![\\p{L}\\p{N}])`,
  'gu',
);

const PAIRS: Record<string, string> = { '(': ')', '[': ']', '{': '}' };

/** A character's part in the split. `L` and `R` are strong, `D` a digit, `N` everything else. */
export type CharacterClass = 'L' | 'R' | 'D' | 'N';

export type Span = { start: number; end: number; rtl: boolean };

export type Language = 'fa-IR' | 'ar-SA' | 'he-IL';

export function classify(text: string): CharacterClass[] {
  const classes: CharacterClass[] = [];
  for (const character of text) {
    let kind: CharacterClass = 'N';
    if (RTL_LETTER.test(character)) {
      kind = 'R';
    } else if (LETTER.test(character)) {
      kind = 'L';
    } else if (DIGIT.test(character)) {
      kind = 'D';
    }
    for (let unit = 0; unit < character.length; unit++) {
      classes.push(kind);
    }
  }
  return classes;
}

export const hasRtl = (text: string): boolean => RTL_LETTER.test(text);

/** The share of a text's letters that are right to left, from 0 to 1. */
export function rtlShare(text: string): number {
  let rtl = 0;
  let ltr = 0;
  for (const kind of classify(text)) {
    if (kind === 'R') {
      rtl += 1;
    } else if (kind === 'L') {
      ltr += 1;
    }
  }
  return rtl === 0 ? 0 : rtl / (rtl + ltr);
}

/** The language Word proofs right-to-left text in, and picks its digits and fonts by. */
export function rtlLanguage(text: string): Language {
  if (HEBREW.test(text)) {
    return 'he-IL';
  }
  return ARABIC.test(text) && !PERSIAN.test(text) ? 'ar-SA' : 'fa-IR';
}

/** Carries a left-to-right span over the symbols and closing brackets that belong to its end. */
function extend(text: string, start: number, end: number): number {
  let next = end;
  while (next < text.length && /[+#%°′″]/.test(text[next])) {
    next += 1;
  }
  const open: string[] = [];
  for (let index = start; index < next; index++) {
    const character = text[index];
    if (PAIRS[character]) {
      open.push(PAIRS[character]);
    } else if (open.at(-1) === character) {
      open.pop();
    }
  }
  while (open.length > 0 && text[next] === open.at(-1)) {
    open.pop();
    next += 1;
  }
  return next;
}

/** Marks `[start, end)` of every span that runs against the paragraph. */
function findOpposite(text: string, classes: readonly CharacterClass[], rtl: boolean): boolean[] {
  const strong: CharacterClass = rtl ? 'L' : 'R';
  const base: CharacterClass = rtl ? 'R' : 'L';
  const opposite = new Array<boolean>(text.length).fill(false);
  let index = 0;
  while (index < text.length) {
    if (classes[index] !== strong) {
      index += 1;
      continue;
    }
    let end = index + 1;
    for (let ahead = end; ahead < text.length && classes[ahead] !== base; ahead++) {
      if (classes[ahead] !== 'N') {
        end = ahead + 1;
      }
    }
    if (rtl) {
      end = extend(text, index, end);
    }
    opposite.fill(true, index, end);
    index = end;
  }
  if (!rtl) {
    return opposite;
  }
  /** Digits written against a Latin word are part of it: `3D`, `5G`. */
  for (let at = text.length - 2; at >= 0; at--) {
    if (opposite[at + 1] && classes[at] === 'D' && classes[at + 1] !== 'N') {
      opposite[at] = true;
    }
  }
  for (const pattern of [SIGNED, MEASURE]) {
    for (const match of text.matchAll(pattern)) {
      opposite.fill(true, match.index, match.index + match[0].length);
    }
  }
  return opposite;
}

/** Splits one line of a paragraph into spans of a single direction, in reading order. */
export function split(text: string, classes: readonly CharacterClass[], rtl: boolean): Span[] {
  const opposite = findOpposite(text, classes, rtl);
  const spans: Span[] = [];
  for (let index = 0; index < text.length; index++) {
    const direction = opposite[index] ? !rtl : rtl;
    const last = spans.at(-1);
    if (last && last.rtl === direction) {
      last.end = index + 1;
    } else {
      spans.push({ start: index, end: index + 1, rtl: direction });
    }
  }
  return spans;
}
