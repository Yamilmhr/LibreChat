import { MAX_SUGGESTION_CHARS, buildFollowUpsPrompt, parseFollowUps, clip } from '../prompt';

describe('parseFollowUps', () => {
  it('reads the JSON object it asked for, inside a code fence', () => {
    const text = 'Sure!\n```json\n{"follow_ups": ["One?", "Two?"]}\n```';
    expect(parseFollowUps(text, 3)).toEqual(['One?', 'Two?']);
  });

  it('reads a bare JSON array and other key names', () => {
    expect(parseFollowUps('["A?", "B?"]', 3)).toEqual(['A?', 'B?']);
    expect(parseFollowUps('{"questions": ["A?"]}', 3)).toEqual(['A?']);
  });

  it('falls back to one question per line, without bullets or numbers', () => {
    const text = '1. چرا این روش بهتر است؟\n- What about cost?\n۲) نمونه‌ای داری؟\n\n• "Quoted?"';
    expect(parseFollowUps(text, 5)).toEqual([
      'چرا این روش بهتر است؟',
      'What about cost?',
      'نمونه‌ای داری؟',
      'Quoted?',
    ]);
  });

  it('drops duplicates, blanks and non-strings, and keeps at most count', () => {
    const text = JSON.stringify({ follow_ups: ['Why?', 'why?', '', 4, 'How?', 'When?', 'Who?'] });
    expect(parseFollowUps(text, 3)).toEqual(['Why?', 'How?', 'When?']);
  });

  it('shortens an over-long suggestion at a word', () => {
    const long = `${'word '.repeat(60)}end?`;
    const [suggestion] = parseFollowUps(JSON.stringify([long]), 1);
    expect(suggestion.length).toBeLessThanOrEqual(MAX_SUGGESTION_CHARS + 1);
    expect(suggestion.endsWith('word…')).toBe(true);
  });

  it('returns nothing for empty or unusable output', () => {
    expect(parseFollowUps('', 3)).toEqual([]);
    expect(parseFollowUps('{"follow_ups": "not a list"}', 3)).toEqual([]);
  });
});

describe('buildFollowUpsPrompt', () => {
  it('places the count, question and answer', () => {
    const prompt = buildFollowUpsPrompt({
      question: 'Q?',
      answer: 'A.',
      count: 4,
      maxChars: 1000,
    });
    expect(prompt).toContain('Suggest 4 follow-up questions');
    expect(prompt).toContain('<user_question>\nQ?\n</user_question>');
    expect(prompt).toContain('<assistant_answer>\nA.\n</assistant_answer>');
  });

  it('keeps the head and tail of a long answer', () => {
    const answer = `start ${'x'.repeat(5000)} finish`;
    const prompt = buildFollowUpsPrompt({ question: 'Q?', answer, count: 3, maxChars: 600 });
    expect(prompt).toContain('start');
    expect(prompt).toContain('finish');
    expect(prompt.length).toBeLessThan(2000);
  });
});

describe('clip', () => {
  it('never splits a character outside the basic plane', () => {
    const text = '😀'.repeat(100);
    const clipped = clip(text, 21);
    expect(clipped).toBe(`${'😀'.repeat(9)} … ${'😀'.repeat(9)}`);
  });
});
