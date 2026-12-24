import { AlignmentType, BorderStyle, LevelFormat, LineRuleType, ShadingType } from 'docx';
import type { ILevelsOptions, IStylesOptions } from 'docx';
import type { Language } from './direction';

export type Fonts = {
  /** Latin text. */
  font: string;
  /** Persian, Arabic and Hebrew text. */
  rtlFont: string;
};

export const MONOSPACE = 'Consolas';
/** Widest line of text on A4 between one-inch margins, in twentieths of a point. */
export const TEXT_WIDTH = 9026;
export const INDENT = 425;
export const BORDER = { style: BorderStyle.SINGLE, size: 4, color: 'A6A6A6' } as const;
export const SHADE = { type: ShadingType.CLEAR, color: 'auto', fill: 'F2F2F2' } as const;

const LATIN_FONT = 'Times New Roman';
const PERSIAN_FONT = 'B Nazanin';
const BULLETS = ['•', '○', '▪'];

/** The faces journals and theses ask for, unless the deployment names its own. */
export function resolveFonts(language: Language, fonts: Partial<Fonts> = {}): Fonts {
  const font = fonts.font ?? LATIN_FONT;
  return { font, rtlFont: fonts.rtlFont ?? (language === 'fa-IR' ? PERSIAN_FONT : font) };
}

/** `B Nazanin` is drawn small for its size, so right-to-left text is set two points larger. */
const text = (points: number) => ({ size: points * 2, sizeComplexScript: (points + 2) * 2 });

const heading = (points: number, before: number, italics = false) => ({
  run: { ...text(points), bold: true, italics, color: '000000' },
  paragraph: { spacing: { before, after: 80 }, keepNext: true, keepLines: true },
});

export function documentStyles(fonts: Fonts, language: Language): IStylesOptions {
  const face = {
    ascii: fonts.font,
    hAnsi: fonts.font,
    eastAsia: fonts.font,
    cs: fonts.rtlFont,
  };
  return {
    default: {
      document: {
        run: { ...text(12), font: face, language: { value: 'en-US', bidirectional: language } },
        paragraph: { spacing: { after: 120, line: 300, lineRule: LineRuleType.AUTO } },
      },
      title: {
        run: { ...text(18), bold: true, color: '000000' },
        paragraph: { spacing: { before: 0, after: 240 }, alignment: AlignmentType.CENTER },
      },
      heading1: heading(15, 320),
      heading2: heading(13, 260),
      heading3: heading(12, 220),
      heading4: heading(12, 180, true),
      heading5: heading(11, 160),
      heading6: heading(11, 160, true),
      hyperlink: { run: { color: '0563C1', underline: {} } },
      footnoteText: {
        run: text(10),
        paragraph: { spacing: { after: 40, line: 240, lineRule: LineRuleType.AUTO } },
      },
    },
    characterStyles: [
      {
        id: 'InlineCode',
        name: 'Inline Code',
        run: { font: MONOSPACE, size: 21, sizeComplexScript: 21, noProof: true, shading: SHADE },
      },
    ],
    paragraphStyles: [
      {
        id: 'CodeBlock',
        name: 'Code Block',
        basedOn: 'Normal',
        run: { font: MONOSPACE, size: 19, sizeComplexScript: 19, noProof: true },
        paragraph: { spacing: { before: 80, after: 160, line: 252, lineRule: LineRuleType.AUTO } },
      },
      {
        id: 'BlockQuote',
        name: 'Block Quote',
        basedOn: 'Normal',
        run: { color: '404040' },
      },
      {
        id: 'TableText',
        name: 'Table Text',
        basedOn: 'Normal',
        run: text(11),
        paragraph: { spacing: { before: 40, after: 40, line: 252, lineRule: LineRuleType.AUTO } },
      },
    ],
  };
}

const LEVELS = 9;

/** Nine levels of one list; `start` numbers it, and its absence draws bullets. */
export function listLevels(rtl: boolean, start?: number): ILevelsOptions[] {
  return Array.from({ length: LEVELS }, (_, level) => ({
    level,
    format: start == null ? LevelFormat.BULLET : LevelFormat.DECIMAL,
    text: start == null ? BULLETS[level % BULLETS.length] : `%${level + 1}.`,
    start: start ?? 1,
    alignment: AlignmentType.START,
    style: {
      paragraph: { indent: { left: INDENT * (level + 1), hanging: INDENT } },
      run: { rightToLeft: rtl && start != null },
    },
  }));
}
