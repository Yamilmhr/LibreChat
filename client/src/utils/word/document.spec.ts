import { strFromU8, unzipSync } from 'fflate';
import type { WordOptions } from './document';
import { toWord } from './document';

const read = (file: Blob): Promise<ArrayBuffer> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as ArrayBuffer);
    reader.onerror = () => reject(reader.error);
    reader.readAsArrayBuffer(file);
  });

type Files = { document: Document; part: (name: string) => string };

async function open(options: WordOptions): Promise<Files> {
  const parts = unzipSync(new Uint8Array(await read(await toWord(options))));
  const part = (name: string) => strFromU8(parts[name]);
  return {
    part,
    document: new DOMParser().parseFromString(part('word/document.xml'), 'application/xml'),
  };
}

const write = (text: string, options: Partial<WordOptions> = {}) =>
  open({ latex: true, sections: [{ texts: [{ text }] }], ...options });

const all = (root: Document | Element, name: string): Element[] =>
  Array.from(root.getElementsByTagName(name));
const paragraph = (document: Document, text: string): Element => {
  const found = all(document, 'w:p').find((node) => (node.textContent ?? '').includes(text));
  if (!found) {
    throw new Error(`No paragraph holds "${text}"`);
  }
  return found;
};
const isRtl = (node: Element): boolean => all(node, 'w:bidi').length > 0;
const styleOf = (node: Element) => all(node, 'w:pStyle')[0]?.getAttribute('w:val');

describe('toWord', () => {
  it('writes a Persian paragraph right to left and its Latin terms left to right', async () => {
    const { document } = await write('ظرفیت 12.5 kW با مدل **LSTM** است.');
    const text = paragraph(document, 'ظرفیت');
    expect(isRtl(text)).toBe(true);
    const runs = all(text, 'w:r').map((run) => [
      run.textContent,
      all(run, 'w:rtl').length > 0,
      all(run, 'w:bCs').length > 0,
    ]);
    expect(runs).toEqual([
      ['ظرفیت ', true, false],
      ['\u200E12.5 kW', false, false],
      [' با مدل ', true, false],
      ['LSTM', false, true],
      [' است.', true, false],
    ]);
  });

  it('gives each block its own direction in a mixed article', async () => {
    const { document } = await write(
      [
        '# عنوان مقاله',
        'LSTM یک شبکه عصبی بازگشتی است که برای داده‌های دنباله‌ای مناسب است.',
        '## Abstract',
        'An English abstract stays left to right.',
        '- Python',
        '- زبان دوم',
      ].join('\n\n'),
    );
    expect(isRtl(paragraph(document, 'شبکه عصبی'))).toBe(true);
    expect(isRtl(paragraph(document, 'Abstract'))).toBe(false);
    expect(isRtl(paragraph(document, 'An English'))).toBe(false);
    expect(isRtl(paragraph(document, 'Python'))).toBe(true);
  });

  it('turns a Persian article with an English reference list into a right-to-left document', async () => {
    const reference =
      '1. Hochreiter, S., & Schmidhuber, J. (1997). Long short-term memory. Neural.';
    const { document } = await write(
      `در این مقاله روشی تازه برای پیش‌بینی توان خورشیدی معرفی می‌شود.\n\n| a | مدل |\n|---|---|\n| 1 | 2 |\n\n${reference}`,
    );
    expect(isRtl(paragraph(document, 'Hochreiter'))).toBe(false);
    expect(all(document, 'w:bidiVisual')).toHaveLength(1);
  });

  it('makes a lone first heading the title and starts its sections at Heading 1', async () => {
    const { document } = await write('# Paper\n\n## Methods\n\n### Data');
    expect(styleOf(paragraph(document, 'Paper'))).toBe('Title');
    expect(styleOf(paragraph(document, 'Methods'))).toBe('Heading1');
    expect(styleOf(paragraph(document, 'Data'))).toBe('Heading2');
  });

  it('keeps heading levels when no single title opens the text', async () => {
    const { document } = await write('Intro\n\n# One\n\n## Two');
    expect(styleOf(paragraph(document, 'One'))).toBe('Heading1');
    expect(styleOf(paragraph(document, 'Two'))).toBe('Heading2');
  });

  it('writes LaTeX as Word equations, numbered by its tag', async () => {
    const { document } = await write(
      'Value $x^2$ here.\n\n$$\\sum_{i=1}^N \\frac{a_i}{2} = \\sqrt{b} \\tag{3}$$\n\n$$\ny = x\n$$',
    );
    expect(all(paragraph(document, 'Value'), 'm:sSup')).toHaveLength(1);
    const numbered = paragraph(document, '(3)');
    expect(all(numbered, 'm:nary')).toHaveLength(1);
    expect(all(numbered, 'm:f')).toHaveLength(1);
    expect(all(numbered, 'm:rad')).toHaveLength(1);
    expect(all(numbered, 'w:tab').length).toBeGreaterThan(2);
    expect(all(document, 'm:oMathPara')).toHaveLength(1);
  });

  it('keeps LaTeX it cannot read as text instead of losing it', async () => {
    const { document } = await write('$$\n\\notacommand{x\n$$');
    expect(document.documentElement.textContent).toContain('\\notacommand{x');
    expect(all(document, 'm:oMath')).toHaveLength(0);
  });

  it('writes real footnotes, in Persian right to left', async () => {
    const { document, part } = await write('متن[^a] ادامه.\n\n[^a]: منبع این گزارش');
    expect(all(document, 'w:footnoteReference')).toHaveLength(1);
    expect(part('word/footnotes.xml')).toContain('منبع این گزارش');
    expect(document.documentElement.textContent).not.toContain('منبع این گزارش');
  });

  it('restarts every numbered list and keeps its first number', async () => {
    const { document, part } = await write('1. one\n2. two\n\ntext\n\n5. five');
    const numbers = all(document, 'w:numId').map((node) => node.getAttribute('w:val'));
    expect(numbers[0]).toBe(numbers[1]);
    expect(numbers[2]).not.toBe(numbers[0]);
    expect(part('word/numbering.xml')).toContain('<w:start w:val="5"/>');
  });

  it('keeps code left to right, line by line', async () => {
    const { document } = await write('```python\ndef f():\n    # توضیح\n    return 1\n```');
    const code = paragraph(document, 'def f()');
    expect(styleOf(code)).toBe('CodeBlock');
    expect(isRtl(code)).toBe(false);
    expect(all(code, 'w:br')).toHaveLength(2);
  });

  it('links what it can and leaves unsafe links as text', async () => {
    const { document, part } = await write(
      '[ok](https://example.com/a) [bad](javascript:alert(1))',
    );
    expect(all(document, 'w:hyperlink')).toHaveLength(1);
    const links = part('word/_rels/document.xml.rels');
    expect(links).toContain('https://example.com/a');
    expect(links).not.toContain('javascript');
    expect(document.documentElement.textContent).toContain('bad');
  });

  it('does not let a citation number open a reference link', async () => {
    const text = 'Cited [1].\n\n[1]: https://elsewhere.example';
    const { document } = await write('', {
      sections: [{ texts: [{ text, reserved: new Set(['1']) }] }],
    });
    expect(all(document, 'w:hyperlink')).toHaveLength(0);
    expect(document.documentElement.textContent).toContain('Cited [1].');
  });

  it('includes a document written in an artifact and only names other artifacts', async () => {
    const { document } = await write(
      ':::artifact{identifier="a" type="text/markdown" title="Draft"}\n```\n## Inside\n```\n:::\n\n' +
        ':::artifact{identifier="b" type="text/html" title="Page"}\n```\n<b>secret markup</b>\n```\n:::',
      { variant: 'full' },
    );
    expect(document.documentElement.textContent).toContain('Inside');
    expect(document.documentElement.textContent).toContain('Page');
    expect(document.documentElement.textContent).not.toContain('secret markup');
  });

  it('keeps the footnotes and the direction of a Persian document inside an English answer', async () => {
    const { document, part } = await write(
      'Here is the draft.[^1]\n\n[^1]: Outer note\n\n' +
        ':::artifact{identifier="a" type="text/markdown" title="Draft"}\n````markdown\n' +
        'متن مقاله درباره انرژی خورشیدی است.[^1]\n\n| الف | ب |\n|---|---|\n| ۱ | ۲ |\n\n[^1]: پانوشت درونی\n````\n:::',
      { variant: 'full' },
    );
    expect(all(document, 'w:footnoteReference')).toHaveLength(2);
    expect(part('word/footnotes.xml')).toContain('Outer note');
    expect(part('word/footnotes.xml')).toContain('پانوشت درونی');
    expect(isRtl(paragraph(document, 'متن مقاله'))).toBe(true);
    expect(all(document, 'w:bidiVisual')).toHaveLength(1);
  });

  it('puts a conversation under its title, one heading for each message', async () => {
    const { document } = await open({
      title: 'گفتگو',
      sections: [
        { heading: 'You', texts: [{ text: 'سوال؟' }] },
        { heading: 'Assistant', texts: [{ text: '# Answer\n\nEnglish.' }] },
      ],
    });
    expect(styleOf(paragraph(document, 'گفتگو'))).toBe('Title');
    expect(styleOf(paragraph(document, 'Assistant'))).toBe('Heading1');
    expect(styleOf(paragraph(document, 'Answer'))).toBe('Heading2');
    expect(isRtl(paragraph(document, 'سوال'))).toBe(true);
    expect(isRtl(paragraph(document, 'English.'))).toBe(false);
  });

  it('uses the fonts the deployment names, and names no author', async () => {
    const { part } = await write('سلام', { fonts: { rtlFont: 'IRANSans' } });
    expect(part('word/styles.xml')).toContain('w:cs="IRANSans"');
    expect(part('word/styles.xml')).toContain('w:bidi="fa-IR"');
    expect(part('docProps/core.xml')).not.toContain('Un-named');
  });

  it('writes an empty document rather than failing on empty text', async () => {
    const { document } = await write('');
    expect(all(document, 'w:body')).toHaveLength(1);
  });
});
