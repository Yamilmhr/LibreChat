import {
  AlignmentType,
  Document,
  ExternalHyperlink,
  Footer,
  FootnoteReferenceRun,
  HeadingLevel,
  ImageRun,
  LineRuleType,
  Packer,
  PageNumber,
  Paragraph,
  Tab,
  Table,
  TableCell,
  TableLayoutType,
  TableRow,
  TabStopType,
  TextRun,
  WidthType,
} from 'docx';
import type { FootnoteDefinition, List, ListItem, Table as MarkdownTable } from 'mdast';
import type { IParagraphOptions, ParagraphChild } from 'docx';
import type { MarkdownVariant, ReferenceContext, SerializableNode } from '../richtext';
import type { CharacterClass } from './direction';
import type { Picture } from './images';
import type { Fonts } from './styles';
import {
  linkUrl,
  imageUrl,
  parseMarkdown,
  collectContext,
  resolveReference,
  ARTIFACT_DIRECTIVE,
  ARTIFACT_DEFAULT_TITLE,
} from '../richtext';
import {
  BORDER,
  INDENT,
  SHADE,
  TEXT_WIDTH,
  documentStyles,
  listLevels,
  resolveFonts,
} from './styles';
import { classify, hasRtl, rtlLanguage, rtlShare, split } from './direction';
import { displayed, toEquation } from './equation';
import { loadPictures } from './images';

/** One Markdown text. `reserved` holds citation numbers that are not reference links. */
export type WordText = { text: string; reserved?: ReadonlySet<string> };

/** A part of the document with its own heading, such as one message of a conversation. */
export type WordSection = { heading?: string; texts: WordText[] };

export type WordOptions = {
  sections: WordSection[];
  /** Drawn at the top of the document; without it a lone first-level heading is the title. */
  title?: string;
  fonts?: Partial<Fonts>;
  variant?: MarkdownVariant;
  /** Whether `$...$` is read as math. */
  latex?: boolean;
  /** The signed-in user, whose id identifies links to their own generated files. */
  userId?: string;
};

type Block = Paragraph | Table;

type Marks = {
  bold?: boolean;
  italics?: boolean;
  strike?: boolean;
  underline?: boolean;
  superScript?: boolean;
  subScript?: boolean;
  code?: boolean;
  link?: string;
};

/** A paragraph's content before its direction is known. */
type Piece =
  | { kind: 'text'; text: string; marks: Marks }
  | { kind: 'atom'; child: ParagraphChild; strong: boolean }
  | { kind: 'break' };

/** What a block inherits from the blocks around it. */
type Place = {
  rtl: boolean;
  indent: number;
  depth: number;
  width: number;
  quote: boolean;
  /** Added to the first paragraph of a list item. */
  marker?: IParagraphOptions['numbering'];
  prefix?: string;
};

type Scope = ReferenceContext & {
  /** Turns a heading's Markdown depth into its depth in this document. */
  shift: number;
  title: SerializableNode | null;
  notes: Map<string, FootnoteDefinition>;
  /** The Word footnote each label was given. */
  numbers: Map<string, number>;
};

const HEADINGS = [
  HeadingLevel.HEADING_1,
  HeadingLevel.HEADING_2,
  HeadingLevel.HEADING_3,
  HeadingLevel.HEADING_4,
  HeadingLevel.HEADING_5,
  HeadingLevel.HEADING_6,
];

/** A document is right to left from this share of right-to-left letters on: a Persian article
 *  keeps its direction under a long list of English references. */
const RTL_DOCUMENT = 0.25;
/** A list entry longer than this with no right-to-left letter is a text of its own, such as an
 *  English reference in a Persian list, and reads left to right. */
const LONG_ENTRY = 60;
const TWIPS_PER_PIXEL = 15;
const MAX_IMAGE_HEIGHT = 860;
const LRM = '\u200E';
const EMPTY: SerializableNode = { type: 'paragraph', children: [] };

const HTML_MARKS: Record<string, Marks> = {
  b: { bold: true },
  strong: { bold: true },
  i: { italics: true },
  em: { italics: true },
  u: { underline: true },
  s: { strike: true },
  del: { strike: true },
  sub: { subScript: true },
  sup: { superScript: true },
};

function plainText(nodes: readonly SerializableNode[]): string {
  let text = '';
  for (const node of nodes) {
    if (node.type === 'code' || node.type === 'math' || node.type === 'inlineMath') {
      continue;
    }
    if (node.type === 'text') {
      text += node.value;
    } else if ('children' in node) {
      text += `${plainText(node.children)} `;
    }
  }
  return text;
}

/** The LaTeX of a paragraph that holds one formula and nothing else, which stands on its own line. */
function loneFormula(nodes: readonly SerializableNode[]): string | null {
  const content = nodes.filter((node) => node.type !== 'text' || node.value.trim() !== '');
  return content.length === 1 && content[0].type === 'inlineMath' ? content[0].value : null;
}

const stripTags = (html: string): string =>
  new DOMParser().parseFromString(html.replace(/<!--[\s\S]*?-->/g, ''), 'text/html').body
    .textContent ?? '';

/** The artifact types that hold a text to read, rather than code or a page to run. */
const WRITTEN = /markdown|text\/plain/;

/** Opens the documents an answer holds, so that their text, pictures and notes count as its own. */
function openDocuments(nodes: SerializableNode[], latex: boolean): SerializableNode[] {
  return nodes.map((node) => {
    if (node.type !== 'containerDirective' || !WRITTEN.test(node.attributes?.type ?? '')) {
      return node;
    }
    const [body] = node.children;
    if (node.children.length !== 1 || body.type !== 'code') {
      return node;
    }
    const children = parseMarkdown(body.value, { variant: 'lite', latex });
    return { ...node, children: children as typeof node.children };
  });
}

/** The references and footnotes a text defines. */
function scopeOf(
  nodes: SerializableNode[],
  { reserved, shift, title }: Pick<Scope, 'reserved' | 'shift' | 'title'>,
): Scope {
  const context: ReferenceContext = { definitions: new Map(), footnotes: new Map(), reserved };
  collectContext(nodes, context);
  const notes = new Map<string, FootnoteDefinition>();
  for (const node of nodes) {
    if (node.type === 'footnoteDefinition') {
      notes.set(node.identifier, node);
    }
  }
  return { ...context, shift, title, notes, numbers: new Map() };
}

class Writer {
  readonly numbering: { reference: string; levels: ReturnType<typeof listLevels> }[] = [];
  readonly footnotes: Record<string, { children: Paragraph[] }> = {};
  private notes = 0;
  private scope!: Scope;

  constructor(
    private readonly pictures: Map<string, Picture>,
    private readonly options: WordOptions,
  ) {}

  /** Writes one text's blocks, with the references and footnotes that text defines. */
  write(
    nodes: SerializableNode[],
    { rtl, reserved, shift, title }: Pick<Scope, 'reserved' | 'shift' | 'title'> & { rtl: boolean },
  ): Block[] {
    this.scope = scopeOf(nodes, { reserved, shift, title });
    return this.blocks(nodes, { rtl, indent: 0, depth: 0, width: TEXT_WIDTH, quote: false });
  }

  private blocks(nodes: readonly SerializableNode[], place: Place): Block[] {
    const output: Block[] = [];
    let current = place;
    nodes.forEach((node, index) => {
      const written = this.block(node, current, nodes[index + 1]);
      output.push(...written);
      if (written.length > 0) {
        current = { ...current, marker: undefined, prefix: undefined };
      }
    });
    return output;
  }

  private directionOf(nodes: readonly SerializableNode[], place: Place, fallback = false): boolean {
    const share = rtlShare(plainText(nodes));
    if (share > 0) {
      return place.rtl || share > 0.5;
    }
    return fallback && place.rtl;
  }

  private block(node: SerializableNode, place: Place, next?: SerializableNode): Block[] {
    switch (node.type) {
      case 'heading': {
        const own = plainText(node.children);
        /** A heading with no letter of its own direction follows the text it introduces. */
        const rtl = hasRtl(own)
          ? this.directionOf(node.children, place)
          : place.rtl && (next?.type !== 'paragraph' || this.directionOf([next], place));
        const level = Math.min(Math.max(node.depth + this.scope.shift, 1), HEADINGS.length) - 1;
        return [
          this.paragraph(
            node.children,
            { ...place, rtl },
            {
              heading: node === this.scope.title ? HeadingLevel.TITLE : HEADINGS[level],
            },
          ),
        ];
      }
      case 'paragraph': {
        const formula = loneFormula(node.children);
        if (formula) {
          return [this.formula(formula, place)];
        }
        const rtl = this.directionOf(node.children, place, place.marker != null);
        const justify = !node.children.some(
          (child) =>
            child.type === 'break' || (child.type === 'text' && child.value.includes('\n')),
        );
        return [
          this.paragraph(
            node.children,
            { ...place, rtl },
            {
              alignment:
                justify && place.marker == null && place.depth === 0
                  ? AlignmentType.JUSTIFIED
                  : undefined,
            },
          ),
        ];
      }
      case 'list':
        return this.list(node, place);
      case 'table':
        return this.table(node, place);
      case 'code':
        return [this.code(node.value, place)];
      case 'math':
        return [this.formula(node.value, place)];
      case 'blockquote': {
        const rtl = this.directionOf(node.children, place);
        return this.blocks(node.children, {
          ...place,
          rtl,
          quote: true,
          indent: place.indent + INDENT,
          width: place.width - INDENT,
        });
      }
      case 'thematicBreak':
        return [
          new Paragraph({
            children: [],
            border: { bottom: { ...BORDER, space: 1 } },
            spacing: { before: 60, after: 180, line: 120, lineRule: LineRuleType.AUTO },
          }),
        ];
      case 'html': {
        const text = stripTags(node.value).trim();
        return text.length > 0
          ? [this.paragraph([{ type: 'text', value: text }], { ...place, rtl: hasRtl(text) })]
          : [];
      }
      case 'containerDirective':
      case 'leafDirective':
        return node.name === ARTIFACT_DIRECTIVE
          ? this.artifact(node, place)
          : this.blocks(node.children as SerializableNode[], place);
      case 'definition':
      case 'footnoteDefinition':
      case 'mcp-ui-resource':
      case 'mcp-ui-carousel':
        return [];
      default:
        return [this.paragraph([node], place)];
    }
  }

  /** A document written in an artifact is part of the answer; code and pages keep their title. */
  private artifact(
    node: Extract<SerializableNode, { type: 'containerDirective' | 'leafDirective' }>,
    place: Place,
  ): Block[] {
    const type = node.attributes?.type ?? '';
    if (WRITTEN.test(type) && node.children.length > 0) {
      const nodes = node.children as SerializableNode[];
      const outer = this.scope;
      this.scope = scopeOf(nodes, outer);
      const written = this.blocks(nodes, place);
      this.scope = outer;
      return written;
    }
    const title = node.attributes?.title || ARTIFACT_DEFAULT_TITLE;
    return [this.paragraph([{ type: 'text', value: title }], { ...place, rtl: hasRtl(title) })];
  }

  private paragraph(
    nodes: readonly SerializableNode[],
    place: Place,
    options: IParagraphOptions = {},
  ): Paragraph {
    const pieces = this.pieces(nodes, {});
    if (place.prefix) {
      pieces.unshift({ kind: 'text', text: place.prefix, marks: {} });
    }
    const line = { style: BORDER.style, size: 12, color: 'BFBFBF', space: 8 };
    return new Paragraph({
      ...(place.quote
        ? { style: 'BlockQuote', border: place.rtl ? { right: line } : { left: line } }
        : {}),
      ...options,
      bidirectional: place.rtl || undefined,
      ...(place.marker
        ? { numbering: place.marker }
        : place.indent > 0 && { indent: { left: place.indent } }),
      children: this.runs(pieces, place.rtl),
    });
  }

  private code(value: string, place: Place): Paragraph {
    const lines = value.replace(/\t/g, '    ').split('\n');
    return new Paragraph({
      style: 'CodeBlock',
      shading: SHADE,
      indent: place.indent > 0 ? { left: place.indent } : undefined,
      children: lines.map((text, index) => new TextRun({ text, break: index > 0 ? 1 : undefined })),
    });
  }

  private formula(latex: string, place: Place): Paragraph {
    const equation = toEquation(latex, true);
    if (!equation) {
      return this.code(latex, place);
    }
    if (!equation.tag) {
      return new Paragraph({
        alignment: AlignmentType.CENTER,
        children: [displayed(equation.content) as ParagraphChild],
      });
    }
    return new Paragraph({
      tabStops: [
        { type: TabStopType.CENTER, position: place.width / 2 },
        { type: TabStopType.RIGHT, position: place.width },
      ],
      children: [
        new TextRun({ children: [new Tab()] }),
        equation.content as ParagraphChild,
        new TextRun({ children: [new Tab(), `(${equation.tag})`] }),
      ],
    });
  }

  private list(node: List, place: Place): Block[] {
    const rtl = this.directionOf(node.children, place);
    const start = node.ordered === true ? (node.start ?? 1) : undefined;
    const reference = `list-${this.numbering.length}`;
    this.numbering.push({ reference, levels: listLevels(rtl, start) });
    return node.children.flatMap((item) => this.item(item, { ...place, rtl }, reference));
  }

  private item(item: ListItem, place: Place, reference: string): Block[] {
    const text = plainText(item.children);
    const children = item.children.length > 0 ? item.children : [EMPTY];
    let prefix: string | undefined;
    if (item.checked != null) {
      prefix = item.checked ? '☑ ' : '☐ ';
    }
    return this.blocks(children, {
      ...place,
      rtl: place.rtl && (hasRtl(text) || text.length <= LONG_ENTRY),
      depth: place.depth + 1,
      indent: place.indent + INDENT,
      width: place.width - INDENT,
      marker: { reference, level: Math.min(place.depth, 8) },
      prefix,
    });
  }

  private table(node: MarkdownTable, place: Place): Block[] {
    const rtl = this.directionOf([node], place);
    const count = Math.max(1, ...node.children.map((row) => row.children.length));
    const weights = Array.from({ length: count }, (_, column) =>
      Math.min(
        40,
        Math.max(
          6,
          ...node.children.map((row) =>
            row.children[column] ? plainText(row.children[column].children).trim().length : 0,
          ),
        ),
      ),
    );
    const total = weights.reduce((sum, weight) => sum + weight, 0);
    const widths = weights.map((weight) => Math.floor((weight / total) * place.width));

    const cell = (row: MarkdownTable['children'][number], column: number, header: boolean) => {
      const children = (row.children[column]?.children ?? []) as SerializableNode[];
      const align = node.align?.[column];
      let alignment: IParagraphOptions['alignment'];
      if (align === 'center') {
        alignment = AlignmentType.CENTER;
      } else if (align === 'right' && !rtl) {
        /** In a right-to-left table either side marker asks for the reading edge. */
        alignment = AlignmentType.RIGHT;
      }
      const pieces = this.pieces(children, header ? { bold: true } : {});
      return new TableCell({
        width: { size: widths[column], type: WidthType.DXA },
        margins: { top: 40, bottom: 40, left: 100, right: 100 },
        shading: header ? SHADE : undefined,
        children: [
          new Paragraph({
            style: 'TableText',
            bidirectional: rtl || undefined,
            alignment,
            children: this.runs(pieces, rtl),
          }),
        ],
      });
    };

    return [
      new Table({
        width: { size: widths.reduce((sum, width) => sum + width, 0), type: WidthType.DXA },
        columnWidths: widths,
        indent: place.indent > 0 ? { size: place.indent, type: WidthType.DXA } : undefined,
        layout: TableLayoutType.FIXED,
        visuallyRightToLeft: rtl || undefined,
        borders: {
          top: BORDER,
          bottom: BORDER,
          left: BORDER,
          right: BORDER,
          insideHorizontal: BORDER,
          insideVertical: BORDER,
        },
        rows: node.children.map(
          (row, index) =>
            new TableRow({
              tableHeader: index === 0,
              cantSplit: true,
              children: widths.map((_, column) => cell(row, column, index === 0)),
            }),
        ),
      }),
      new Paragraph({
        children: [],
        spacing: { after: 80, line: 160, lineRule: LineRuleType.AUTO },
      }),
    ];
  }

  private pieces(nodes: readonly SerializableNode[], marks: Marks): Piece[] {
    const output: Piece[] = [];
    /** Open HTML tags such as `<sub>`, which mdast leaves as siblings of what they wrap. */
    const tags: { name: string; marks: Marks }[] = [];
    for (const node of nodes) {
      const active = tags.reduce<Marks>((all, tag) => ({ ...all, ...tag.marks }), marks);
      if (node.type !== 'html') {
        output.push(...this.inline(node, active));
        continue;
      }
      const [, closing, name = ''] = node.value.match(/^<(\/?)([a-z][a-z0-9]*)/i) ?? [];
      const tag = name.toLowerCase();
      if (tag === 'br') {
        output.push({ kind: 'break' });
      } else if (closing) {
        const open = tags.findLastIndex((entry) => entry.name === tag);
        if (open >= 0) {
          tags.splice(open, 1);
        }
      } else if (HTML_MARKS[tag]) {
        tags.push({ name: tag, marks: HTML_MARKS[tag] });
      }
    }
    return output;
  }

  private inline(node: SerializableNode, marks: Marks): Piece[] {
    const nested = (extra: Marks): Piece[] =>
      'children' in node
        ? this.pieces(node.children as SerializableNode[], { ...marks, ...extra })
        : [];
    const literal = (text: string): Piece[] => [{ kind: 'text', text, marks }];

    switch (node.type) {
      case 'text':
        return node.value
          .split('\n')
          .flatMap<Piece>((text, index) => [
            ...(index > 0 ? [{ kind: 'break' } as const] : []),
            ...(text.length > 0 ? [{ kind: 'text', text, marks } as const] : []),
          ]);
      case 'strong':
        return nested({ bold: true });
      case 'emphasis':
        return nested({ italics: true });
      case 'delete':
        return nested({ strike: true });
      case 'superscript':
        return nested({ superScript: true });
      case 'subscript':
        return nested({ subScript: true });
      case 'inlineCode':
        return [{ kind: 'text', text: node.value, marks: { ...marks, code: true } }];
      case 'inlineMath': {
        const equation = toEquation(node.value, false);
        return equation
          ? [{ kind: 'atom', child: equation.content as ParagraphChild, strong: true }]
          : [{ kind: 'text', text: node.value, marks: { ...marks, code: true } }];
      }
      case 'break':
        return [{ kind: 'break' }];
      case 'link':
        return nested({ link: linkUrl(node.url, this.options.userId) || undefined });
      case 'linkReference': {
        const definition = resolveReference(node, this.scope);
        if (definition) {
          return nested({ link: linkUrl(definition.url, this.options.userId) || undefined });
        }
        const tail = {
          full: `][${node.label ?? node.identifier}]`,
          collapsed: '][]',
          shortcut: ']',
        }[node.referenceType];
        return [...literal('['), ...nested({}), ...literal(tail)];
      }
      case 'image':
        return this.image(node.url, node.alt ?? '', marks);
      case 'imageReference': {
        const definition = resolveReference(node, this.scope);
        return definition
          ? this.image(definition.url, node.alt ?? '', marks)
          : literal(node.alt ?? '');
      }
      case 'footnoteReference':
        return this.footnote(node.identifier);
      case 'textDirective':
        return literal(`:${node.name}`);
      default:
        return nested({});
    }
  }

  private image(url: string, alt: string, marks: Marks): Piece[] {
    const picture = this.pictures.get(url);
    if (!picture) {
      const link = imageUrl(url);
      return [{ kind: 'text', text: alt || link, marks: { ...marks, link: link || undefined } }];
    }
    const scale = Math.min(
      1,
      TEXT_WIDTH / TWIPS_PER_PIXEL / picture.width,
      MAX_IMAGE_HEIGHT / picture.height,
    );
    const child = new ImageRun({
      type: picture.type,
      data: picture.data,
      transformation: {
        width: Math.round(picture.width * scale),
        height: Math.round(picture.height * scale),
      },
      altText: { name: alt || 'image', title: alt, description: alt },
    });
    return [{ kind: 'atom', child, strong: false }];
  }

  private footnote(identifier: string): Piece[] {
    const definition = this.scope.notes.get(identifier);
    if (!definition) {
      return [];
    }
    let number = this.scope.numbers.get(identifier);
    if (number == null) {
      number = ++this.notes;
      this.scope.numbers.set(identifier, number);
      const rtl = hasRtl(plainText(definition.children));
      const nodes = definition.children.flatMap((child) =>
        'children' in child ? [child.children as SerializableNode[]] : [],
      );
      this.footnotes[number] = {
        children: nodes.map(
          (children) =>
            new Paragraph({
              style: 'FootnoteText',
              bidirectional: rtl || undefined,
              children: this.runs(
                [{ kind: 'text', text: ' ', marks: {} }, ...this.pieces(children, {})],
                rtl,
              ),
            }),
        ),
      };
    }
    return [{ kind: 'atom', child: new FootnoteReferenceRun(number), strong: false }];
  }

  /** Splits a paragraph into runs of one direction and one look, line by line. */
  private runs(pieces: readonly Piece[], rtl: boolean): ParagraphChild[] {
    const output: ParagraphChild[] = [];
    let line: Piece[] = [];
    const flush = () => {
      output.push(...this.line(line, rtl));
      line = [];
    };
    for (const piece of pieces) {
      if (piece.kind === 'break') {
        flush();
        output.push(new TextRun({ break: 1 }));
      } else {
        line.push(piece);
      }
    }
    flush();
    return output;
  }

  private line(pieces: readonly Piece[], rtl: boolean): ParagraphChild[] {
    let text = '';
    const classes: CharacterClass[] = [];
    for (const piece of pieces) {
      if (piece.kind === 'atom') {
        text += '\uFFFC';
        classes.push(piece.strong ? 'L' : 'N');
      } else if (piece.kind === 'text') {
        text += piece.text;
        classes.push(
          ...(piece.marks.code
            ? new Array<CharacterClass>(piece.text.length).fill('L')
            : classify(piece.text)),
        );
      }
    }
    const spans = split(text, classes, rtl);
    const output: ParagraphChild[] = [];
    let link: { url: string; children: TextRun[] } | null = null;
    let offset = 0;
    let index = 0;

    const push = (child: ParagraphChild, url?: string) => {
      if (link && link.url !== url) {
        output.push(new ExternalHyperlink({ link: link.url, children: link.children }));
        link = null;
      }
      if (url) {
        link ??= { url, children: [] };
        link.children.push(child as TextRun);
      } else {
        output.push(child);
      }
    };

    for (const piece of pieces) {
      if (piece.kind === 'break') {
        continue;
      }
      const end = offset + (piece.kind === 'atom' ? 1 : piece.text.length);
      while (index < spans.length && spans[index].end <= offset) {
        index += 1;
      }
      if (piece.kind === 'atom') {
        push(piece.child);
        offset = end;
        continue;
      }
      for (let at = index; at < spans.length && spans[at].start < end; at++) {
        const span = spans[at];
        const from = Math.max(span.start, offset);
        const to = Math.min(span.end, end);
        let value = text.slice(from, to);
        /** Word follows the run; the mark keeps `12.5 kW` in order in other editors too. */
        if (rtl && !span.rtl && from === span.start && classes[from] !== 'L') {
          value = LRM + value;
        }
        if (rtl && !span.rtl && to === span.end && classes[to - 1] === 'N') {
          value += LRM;
        }
        push(this.run(value, piece.marks, span.rtl), piece.marks.link);
      }
      offset = end;
    }
    if (link) {
      const { url, children } = link as { url: string; children: TextRun[] };
      output.push(new ExternalHyperlink({ link: url, children }));
    }
    return output;
  }

  private run(text: string, { code, link, underline, ...marks }: Marks, rtl: boolean): TextRun {
    let style = link ? 'Hyperlink' : undefined;
    if (code) {
      style = 'InlineCode';
    }
    return new TextRun({
      text,
      ...marks,
      style,
      underline: underline ? {} : undefined,
      rightToLeft: rtl || undefined,
    });
  }
}

/** The document's title when it opens with its only first-level heading. */
function findTitle(nodes: readonly SerializableNode[]): SerializableNode | null {
  const headings = nodes.filter((node) => node.type === 'heading' && node.depth === 1);
  return headings.length === 1 && nodes[0] === headings[0] ? headings[0] : null;
}

const headingOf = (text: string): SerializableNode => ({
  type: 'heading',
  depth: 1,
  children: [{ type: 'text', value: text }],
});

/** Builds the `.docx` file for some Markdown. */
export async function toWord(options: WordOptions): Promise<Blob> {
  const mode = { variant: options.variant ?? 'lite', latex: options.latex === true };
  const sections = options.sections.map((section) => ({
    heading: section.heading,
    texts: section.texts.map(({ text, reserved }) => ({
      nodes: openDocuments(parseMarkdown(text, mode), mode.latex),
      reserved: reserved ?? new Set<string>(),
    })),
  }));
  const nodes = sections.flatMap((section) => section.texts.flatMap((text) => text.nodes));
  const all = `${options.title ?? ''} ${plainText(nodes)}`;
  const language = rtlLanguage(all);
  const writer = new Writer(await loadPictures(nodes), options);
  const none: ReadonlySet<string> = new Set();
  const lone = options.title == null ? findTitle(nodes) : null;
  /** A document's sections start at the first heading level: under its title, or its parts' own. */
  let shift = lone ? -1 : 0;
  if (sections.some((section) => section.heading != null)) {
    shift = 1;
  }

  const children: Block[] = [];
  const label = (text: string, isTitle: boolean) => {
    const heading = headingOf(text);
    const title = isTitle ? heading : null;
    children.push(
      ...writer.write([heading], { rtl: hasRtl(text), reserved: none, shift: 0, title }),
    );
  };
  if (options.title != null) {
    label(options.title, true);
  }
  for (const section of sections) {
    const rtl = rtlShare(plainText(section.texts.flatMap((text) => text.nodes))) >= RTL_DOCUMENT;
    if (section.heading != null) {
      label(section.heading, false);
    }
    for (const text of section.texts) {
      children.push(
        ...writer.write(text.nodes, {
          rtl,
          reserved: text.reserved,
          shift,
          title: lone,
        }),
      );
    }
  }

  const title = options.title ?? (lone ? plainText([lone]).trim() : undefined);
  return Packer.toBlob(
    new Document({
      title,
      creator: '',
      lastModifiedBy: '',
      styles: documentStyles(resolveFonts(language, options.fonts), language),
      numbering: { config: writer.numbering },
      footnotes: writer.footnotes,
      sections: [
        {
          properties: {
            page: {
              size: { width: 11906, height: 16838 },
              margin: { top: 1440, right: 1440, bottom: 1440, left: 1440 },
            },
          },
          footers: {
            default: new Footer({
              children: [
                new Paragraph({
                  alignment: AlignmentType.CENTER,
                  children: [new TextRun({ children: [PageNumber.CURRENT] })],
                }),
              ],
            }),
          },
          children: children.length > 0 ? children : [new Paragraph({ children: [] })],
        },
      ],
    }),
  );
}
