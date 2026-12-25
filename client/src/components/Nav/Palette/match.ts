/**
 * Folds text for matching: case, width and accents, the Arabic forms of Persian letters
 * (ي ى → ی, ك → ک, ة → ه), Persian and Arabic digits, and the zero-width joiners Persian
 * typing leaves between word parts. "مقاله‌ها" then matches "مقالهها" and "ARTICLE" matches
 * "article".
 */
export function fold(text: string): string {
  return foldLetters(text).replace(/\s+/g, ' ').trim();
}

function foldLetters(text: string): string {
  return text
    .normalize('NFKD')
    .replace(/[\u0300-\u036f\u064b-\u065f\u0670]/g, '')
    .replace(/[يى]/g, 'ی')
    .replace(/ك/g, 'ک')
    .replace(/ة/g, 'ه')
    .replace(/[۰-۹]/g, (digit) => String(digit.charCodeAt(0) - 0x06f0))
    .replace(/[٠-٩]/g, (digit) => String(digit.charCodeAt(0) - 0x0660))
    .replace(/\u200c|\u200d|\u200e|\u200f/g, '')
    .toLocaleLowerCase();
}

export type Segment = { text: string; hit: boolean };

/**
 * A label cut where the words of a query match it, folded as `score` folds them. The parts are
 * the label's own text: joined back together they are the label unchanged.
 */
export function segments(label: string, query: string): Segment[] {
  const words = fold(query).split(' ').filter(Boolean);
  if (words.length === 0 || label === '') {
    return [{ text: label, hit: false }];
  }
  /** `starts[i]` and `ends[i]` bound, in the label, the character the folded letter `i` is from. */
  let folded = '';
  const starts: number[] = [];
  const ends: number[] = [];
  let position = 0;
  for (const character of label) {
    const letters = foldLetters(character);
    const end = position + character.length;
    for (let index = 0; index < letters.length; index += 1) {
      starts.push(position);
      ends.push(end);
    }
    /** An accent or a joiner folds away; it stays with the letter it follows. */
    if (letters === '' && ends.length > 0) {
      ends[ends.length - 1] = end;
    }
    folded += letters;
    position = end;
  }

  const ranges = words
    .map((word) => ({ at: folded.indexOf(word), length: word.length }))
    .filter(({ at }) => at >= 0)
    .map(({ at, length }) => [starts[at], ends[at + length - 1]])
    .sort((a, b) => a[0] - b[0]);
  const parts: Segment[] = [];
  let done = 0;
  for (const [start, end] of ranges) {
    if (end <= done) {
      continue;
    }
    const from = Math.max(start, done);
    if (from > done) {
      parts.push({ text: label.slice(done, from), hit: false });
    }
    parts.push({ text: label.slice(from, end), hit: true });
    done = end;
  }
  if (done < label.length) {
    parts.push({ text: label.slice(done), hit: false });
  }
  return parts;
}

/**
 * How well a label answers a query: 3 when it starts with it, 2 when a word does, 1 when it
 * holds it elsewhere, 0 when it does not. Each word of the query must match on its own, in
 * any order, so "new chat" and "chat new" both find "New chat"; the weakest word decides.
 */
export function score(label: string, query: string): number {
  const words = fold(query).split(' ').filter(Boolean);
  if (words.length === 0) {
    return 1;
  }
  const text = fold(label);
  let weakest = 3;
  for (const word of words) {
    const index = text.indexOf(word);
    if (index < 0) {
      return 0;
    }
    let value = 1;
    if (index === 0) {
      value = 3;
    } else if (text[index - 1] === ' ') {
      value = 2;
    }
    weakest = Math.min(weakest, value);
  }
  return weakest;
}

/** Items that answer the query, best first; ties keep their given order. */
export function rank<T>(items: readonly T[], query: string, label: (item: T) => string): T[] {
  return items
    .map((item, index) => ({ item, index, value: score(label(item), query) }))
    .filter((entry) => entry.value > 0)
    .sort((a, b) => b.value - a.value || a.index - b.index)
    .map((entry) => entry.item);
}
