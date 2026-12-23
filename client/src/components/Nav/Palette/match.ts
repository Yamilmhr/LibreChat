/**
 * Folds text for matching: case, width and accents, the Arabic forms of Persian letters
 * (ي ى → ی, ك → ک, ة → ه), Persian and Arabic digits, and the zero-width joiners Persian
 * typing leaves between word parts. "مقاله‌ها" then matches "مقالهها" and "ARTICLE" matches
 * "article".
 */
export function fold(text: string): string {
  return text
    .normalize('NFKD')
    .replace(/[\u0300-\u036f\u064b-\u065f\u0670]/g, '')
    .replace(/[يى]/g, 'ی')
    .replace(/ك/g, 'ک')
    .replace(/ة/g, 'ه')
    .replace(/[۰-۹]/g, (digit) => String(digit.charCodeAt(0) - 0x06f0))
    .replace(/[٠-٩]/g, (digit) => String(digit.charCodeAt(0) - 0x0660))
    .replace(/\u200c|\u200d|\u200e|\u200f/g, '')
    .toLocaleLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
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
