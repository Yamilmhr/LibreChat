import { fold, rank, score, segments } from '../match';

describe('fold', () => {
  it('folds case, Arabic letter forms, digits and zero-width joiners', () => {
    expect(fold('ARTICLE')).toBe('article');
    expect(fold('مقاله‌ها')).toBe(fold('مقالهها'));
    expect(fold('كتاب علمي')).toBe('کتاب علمی');
    expect(fold('فصل ۱۲')).toBe('فصل 12');
    expect(fold('آزمایش')).toBe('ازمایش');
    expect(fold('  new   chat ')).toBe('new chat');
  });
});

describe('score', () => {
  it('prefers a start over a word over a middle match', () => {
    expect(score('New chat', 'new')).toBe(3);
    expect(score('Open new chat', 'new')).toBe(2);
    expect(score('Renewal', 'new')).toBe(1);
    expect(score('Settings', 'new')).toBe(0);
  });

  it('needs every word, in any order', () => {
    expect(score('New chat', 'chat new')).toBe(2);
    expect(score('New chat', 'new file')).toBe(0);
  });

  it('matches Persian typed with Arabic letters', () => {
    expect(score('نوشتن مقاله علمی', 'علمي')).toBe(2);
  });

  it('matches everything for an empty query', () => {
    expect(score('Anything', '  ')).toBe(1);
  });
});

describe('rank', () => {
  it('orders by score and keeps the given order on ties', () => {
    const items = ['Renew', 'Open new', 'New chat', 'New file', 'Settings'];
    expect(rank(items, 'new', (item) => item)).toEqual([
      'New chat',
      'New file',
      'Open new',
      'Renew',
    ]);
  });
});

describe('segments', () => {
  const marked = (label: string, query: string) =>
    segments(label, query)
      .map(({ text, hit }) => (hit ? `[${text}]` : text))
      .join('');

  it.each([
    ['New chat', 'chat new', '[New] [chat]'],
    ['Café menu', 'cafe', '[Café] menu'],
    ['Cafe\u0301 menu', 'cafe', '[Cafe\u0301] menu'],
    ['مقاله‌ی علمی', 'مقالهي', '[مقاله‌ی] علمی'],
    ['Renewal', 'new newal', 'Re[new][al]'],
    ['Settings', 'zzz', 'Settings'],
    ['Settings', '', 'Settings'],
    ['<b>bold</b>', '<b>', '[<b>]bold</b>'],
    ['😀 Solar', 'sol', '😀 [Sol]ar'],
  ])('marks %s for %s', (label, query, expected) => {
    expect(marked(label, query)).toBe(expected);
  });
});
