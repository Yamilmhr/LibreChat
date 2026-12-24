import { classify, hasRtl, rtlLanguage, rtlShare, split } from './direction';

/** Shows a split as text, with the runs that go against the paragraph in brackets. */
const show = (text: string, rtl: boolean): string =>
  split(text, classify(text), rtl)
    .map((span) => {
      const run = text.slice(span.start, span.end);
      return span.rtl === rtl ? run : `⟦${run}⟧`;
    })
    .join('');

describe('split', () => {
  it.each([
    ['مدل LSTM بهتر است', 'مدل ⟦LSTM⟧ بهتر است'],
    ['سیستم فتوولتائیک (PV) است', 'سیستم فتوولتائیک (⟦PV⟧) است'],
    ['مدل LSTM (Long Short-Term Memory) بود', 'مدل ⟦LSTM (Long Short-Term Memory)⟧ بود'],
    ['زبان C++ و C# است', 'زبان ⟦C++⟧ و ⟦C#⟧ است'],
    ['چاپگر 3D و شبکه 5G است', 'چاپگر ⟦3D⟧ و شبکه ⟦5G⟧ است'],
    ['مقدار R = 0.95 است', 'مقدار ⟦R = 0.95⟧ است'],
  ])('keeps a Latin term whole in right-to-left text: %s', (text, expected) => {
    expect(show(text, true)).toBe(expected);
  });

  it.each([
    ['ظرفیت 12.5 kW است', 'ظرفیت ⟦12.5 kW⟧ است'],
    ['دما 45 °C است', 'دما ⟦45 °C⟧ است'],
    ['ولتاژ ±5 V است', 'ولتاژ ⟦±5 V⟧ است'],
    ['بین -10 و 20 است', 'بین ⟦-10⟧ و 20 است'],
  ])('keeps a sign and a unit on their side of the number: %s', (text, expected) => {
    expect(show(text, true)).toBe(expected);
  });

  it.each(['در سال 2023 بود', 'بازه 2020-2023 بود', 'حدود 18% کمتر', 'سال ۱۴۰۲ بود'])(
    'leaves a plain number in the Persian run: %s',
    (text) => {
      expect(show(text, true)).toBe(text);
    },
  );

  it('does not read a year before a Latin name as a measurement', () => {
    expect(show('در سال 2024 LSTM معرفی شد', true)).toBe('در سال 2024 ⟦LSTM⟧ معرفی شد');
  });

  it('marks Persian inside English text', () => {
    expect(show('The word سلام دنیا means hello', false)).toBe('The word ⟦سلام دنیا⟧ means hello');
    expect(show('Only English, 12 kW.', false)).toBe('Only English, 12 kW.');
  });

  it('covers every character once, in order', () => {
    const text = 'مدل GPT-4 (OpenAI)، [1] و 😀 «LSTM» 3/4';
    const spans = split(text, classify(text), true);
    expect(spans.map((span) => text.slice(span.start, span.end)).join('')).toBe(text);
  });
});

describe('language', () => {
  it('tells Persian, Arabic and Hebrew apart', () => {
    expect(rtlLanguage('این یک متن است')).toBe('fa-IR');
    expect(rtlLanguage('سلام')).toBe('fa-IR');
    expect(rtlLanguage('هذه الدراسة في الطاقة')).toBe('ar-SA');
    expect(rtlLanguage('שלום')).toBe('he-IL');
  });

  it('measures the share of right-to-left letters and ignores digits', () => {
    expect(rtlShare('سلام abcd 1234')).toBe(0.5);
    expect(rtlShare('1234')).toBe(0);
    expect(hasRtl('۱۲۳')).toBe(false);
  });
});
