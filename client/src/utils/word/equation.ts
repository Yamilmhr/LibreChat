import katex from 'katex';
import 'katex/contrib/mhchem';
import type { XmlComponent } from 'docx';
import { hasRtl } from './direction';
import { element } from './xml';

/**
 * LaTeX as a native, editable Word equation. KaTeX, which already draws the formula on screen,
 * turns it into MathML; this module turns that MathML into OMML, the markup of Word's own
 * equation editor.
 */

export type Equation = { content: XmlComponent; tag?: string };

const MATH_FONT = 'Cambria Math';
const FUNCTION_APPLICATION = '\u2061';
const THIN_SPACE = '\u2009';
const ZERO_WIDTH = '\u200B';

const NARY = /^[∑∏∐∫∬∭∮∯∰⋃⋂⋁⋀⨁⨂⨀⨄⨆]$/;
const INTEGRAL = /^[∫∬∭∮∯∰]$/;
/** Where an operator's operand ends: a sum reaches as far as the next relation or separator. */
const RELATION = /^[=<>≤≥≠≈≡∼≃≅∝→⇒⇔↔,;:]$/;

const ACCENTS: Record<string, string> = {
  '^': '\u0302',
  ˆ: '\u0302',
  '~': '\u0303',
  '˜': '\u0303',
  '⃗': '\u20D7',
  '→': '\u20D7',
  '˙': '\u0307',
  '¨': '\u0308',
  ˇ: '\u030C',
  '˘': '\u0306',
  '´': '\u0301',
  '`': '\u0300',
  '˚': '\u030A',
};
const LINES = new Set(['\u00AF', '\u203E', '\u0305', '\u2013', '\u2014', '\u2015', '_', '\u0332']);
const BRACES = /^[⏞⏟⎴⎵⏜⏝]$/;

const SCRIPTS: Record<string, string> = {
  'double-struck': 'double-struck',
  script: 'script',
  'bold-script': 'script',
  fraktur: 'fraktur',
  'bold-fraktur': 'fraktur',
  'sans-serif': 'sans-serif',
  'bold-sans-serif': 'sans-serif',
  monospace: 'monospace',
};

const value = (name: string, val: string): XmlComponent => element(name, [], { 'm:val': val });
const wrap = (name: string, children: XmlComponent[]): XmlComponent => element(name, children);

function run(text: string, options: { style?: string; script?: string; words?: boolean } = {}) {
  const properties: XmlComponent[] = [];
  if (options.words) {
    properties.push(element('m:nor'));
  } else {
    if (options.script) {
      properties.push(value('m:scr', options.script));
    }
    if (options.style) {
      properties.push(value('m:sty', options.style));
    }
  }
  const rtl = options.words === true && hasRtl(text);
  const fonts = rtl
    ? []
    : [
        element('w:rFonts', [], {
          'w:ascii': MATH_FONT,
          'w:hAnsi': MATH_FONT,
          'w:cs': MATH_FONT,
        }),
      ];
  return wrap('m:r', [
    ...(properties.length > 0 ? [wrap('m:rPr', properties)] : []),
    wrap('w:rPr', rtl ? [element('w:rtl')] : fonts),
    element('m:t', [], { 'xml:space': 'preserve' }).addChildElement(text),
  ]);
}

const childrenOf = (node: Element): Element[] => Array.from(node.children);
const textOf = (node: Element | undefined): string => (node?.textContent ?? '').trim();
const isOperator = (node: Element | undefined): node is Element => node?.localName === 'mo';

function isFence(node: Element | undefined): node is Element {
  return isOperator(node) && node.getAttribute('fence') === 'true';
}

function unwrap(node: Element): Element {
  let current = node;
  while (
    (current.localName === 'mrow' ||
      current.localName === 'mstyle' ||
      current.localName === 'mpadded') &&
    current.children.length === 1
  ) {
    current = current.children[0];
  }
  return current;
}

function token(node: Element): XmlComponent[] {
  const text = node.textContent ?? '';
  if (text.length === 0 || text === FUNCTION_APPLICATION) {
    return [];
  }
  if (node.localName === 'mtext') {
    return [run(text, { words: true })];
  }
  const variant = node.getAttribute('mathvariant') ?? '';
  const bold = variant.startsWith('bold');
  const upright =
    variant === 'normal' || (node.localName === 'mi' && variant === '' && [...text].length > 1);
  let style: string | undefined;
  if (variant === 'bold-italic') {
    style = 'bi';
  } else if (bold) {
    style = 'b';
  } else if (upright) {
    style = 'p';
  }
  return [run(text, { style, script: SCRIPTS[variant] })];
}

/** KaTeX writes a bar as the relation sign; Word stretches only the plain one. */
const bracket = (sign: string): string => sign.replace('\u2223', '|').replace('\u2225', '\u2016');

function delimited(open: string, close: string, content: XmlComponent[]): XmlComponent {
  return wrap('m:d', [
    wrap('m:dPr', [value('m:begChr', bracket(open)), value('m:endChr', bracket(close))]),
    wrap('m:e', content),
  ]);
}

/** A cell that opens with a relation, as every aligned `&=` does, keeps an empty left side. */
function cell(node: Element | undefined): XmlComponent[] {
  const content = node ? convert(node) : [];
  return content.length === 0 || RELATION.test(textOf(node).slice(0, 1))
    ? [run(ZERO_WIDTH), ...content]
    : content;
}

function table(node: Element): XmlComponent {
  const rows = childrenOf(node).filter((row) => row.localName === 'mtr');
  const width = Math.max(1, ...rows.map((row) => row.children.length));
  const align = (node.getAttribute('columnalign') ?? '').split(/\s+/).filter(Boolean);
  const spacing = node.getAttribute('columnspacing') ?? '';
  const columns = Array.from({ length: width }, (_, index) =>
    wrap('m:mc', [
      wrap('m:mcPr', [
        value('m:count', '1'),
        value('m:mcJc', align[index] ?? align.at(-1) ?? 'center'),
      ]),
    ]),
  );
  /** Aligned equations are a table whose columns touch at the relation sign. */
  const tight = spacing.startsWith('0em');
  return wrap('m:m', [
    wrap('m:mPr', [
      ...(tight ? [value('m:cGpRule', '3'), value('m:cGp', '0')] : []),
      wrap('m:mcs', columns),
    ]),
    ...rows.map((row) =>
      wrap(
        'm:mr',
        Array.from({ length: width }, (_, index) => wrap('m:e', cell(row.children[index]))),
      ),
    ),
  ]);
}

type Limits = { under?: Element; over?: Element; stacked: boolean };

function limitsOf(node: Element): Limits | null {
  const [, second, third] = childrenOf(node);
  switch (node.localName) {
    case 'msub':
      return { under: second, stacked: false };
    case 'msup':
      return { over: second, stacked: false };
    case 'msubsup':
      return { under: second, over: third, stacked: false };
    case 'munder':
      return { under: second, stacked: true };
    case 'mover':
      return { over: second, stacked: true };
    case 'munderover':
      return { under: second, over: third, stacked: true };
    default:
      return null;
  }
}

/** The sign of a sum, product or integral at `node`, with or without limits. */
function naryOf(node: Element): { sign: string; limits: Limits } | null {
  const plain = unwrap(node);
  if (isOperator(plain) && NARY.test(textOf(plain))) {
    return { sign: textOf(plain), limits: { stacked: !INTEGRAL.test(textOf(plain)) } };
  }
  const limits = limitsOf(plain);
  const base = limits && plain.children[0] ? unwrap(plain.children[0]) : null;
  return limits && base && isOperator(base) && NARY.test(textOf(base))
    ? { sign: textOf(base), limits }
    : null;
}

function nary(sign: string, limits: Limits, operand: XmlComponent[]): XmlComponent {
  return wrap('m:nary', [
    wrap('m:naryPr', [
      value('m:chr', sign),
      value('m:limLoc', limits.stacked ? 'undOvr' : 'subSup'),
      ...(limits.under ? [] : [value('m:subHide', '1')]),
      ...(limits.over ? [] : [value('m:supHide', '1')]),
    ]),
    wrap('m:sub', limits.under ? convert(limits.under) : []),
    wrap('m:sup', limits.over ? convert(limits.over) : []),
    /** Word draws a dotted placeholder in an operand left empty. */
    wrap('m:e', operand.length > 0 ? operand : [run(ZERO_WIDTH)]),
  ]);
}

/** A power, an index or both, on a base that is already converted. */
function scripted(node: Element, base: XmlComponent[]): XmlComponent[] {
  const [, second, third] = childrenOf(node);
  const body = wrap('m:e', base);
  if (node.localName === 'msup') {
    return [wrap('m:sSup', [body, wrap('m:sup', convert(second))])];
  }
  if (node.localName === 'msub') {
    return [wrap('m:sSub', [body, wrap('m:sub', convert(second))])];
  }
  return [wrap('m:sSubSup', [body, wrap('m:sub', convert(second)), wrap('m:sup', convert(third))])];
}

function decorated(node: Element): XmlComponent[] {
  const [base, mark, upper] = childrenOf(node);
  if (!base || !mark) {
    return base ? convert(base) : [];
  }
  const content = convert(base);
  const sign = textOf(mark);
  if (!upper && sign === '' && mark.querySelector('mo, mi, mn') == null) {
    return content;
  }
  const over = node.localName === 'mover';
  if (upper) {
    return [
      wrap('m:limUpp', [
        wrap('m:e', [wrap('m:limLow', [wrap('m:e', content), wrap('m:lim', convert(mark))])]),
        wrap('m:lim', convert(upper)),
      ]),
    ];
  }
  const single = isOperator(unwrap(mark));
  if (single && LINES.has(sign)) {
    return [
      wrap('m:bar', [
        wrap('m:barPr', [value('m:pos', over ? 'top' : 'bot')]),
        wrap('m:e', content),
      ]),
    ];
  }
  if (single && over && ACCENTS[sign]) {
    return [
      wrap('m:acc', [wrap('m:accPr', [value('m:chr', ACCENTS[sign])]), wrap('m:e', content)]),
    ];
  }
  if (single && BRACES.test(sign)) {
    return [
      wrap('m:groupChr', [
        wrap('m:groupChrPr', [
          value('m:chr', sign),
          value('m:pos', over ? 'top' : 'bot'),
          value('m:vertJc', over ? 'bot' : 'top'),
        ]),
        wrap('m:e', content),
      ]),
    ];
  }
  return [
    wrap(over ? 'm:limUpp' : 'm:limLow', [wrap('m:e', content), wrap('m:lim', convert(mark))]),
  ];
}

/** The end of the terms from `start` that a sum or a limit applies to. */
function reach(nodes: readonly Element[], start: number): number {
  let end = start;
  while (end < nodes.length && !(isOperator(nodes[end]) && RELATION.test(textOf(nodes[end])))) {
    end += 1;
  }
  return end;
}

/** The end of a function's argument: one term, or everything in its parentheses. */
function argument(nodes: readonly Element[], start: number): number {
  let depth = 0;
  for (let index = start; index < nodes.length; index++) {
    const sign = isOperator(nodes[index]) ? textOf(nodes[index]) : '';
    depth += Number(sign === '(') - Number(sign === ')');
    if (depth <= 0) {
      return index + 1;
    }
  }
  return nodes.length;
}

/** Whether a node names a function with its own power or limit: `sin²`, `lim` over `x → 0`. */
const isScriptedFunction = (node: Element): boolean =>
  limitsOf(node) != null && textOf(node.children[0]).endsWith(FUNCTION_APPLICATION);

/** `mhchem` hangs its subscripts on an invisible letter after the atom they belong to. */
const isHollow = (node: Element | undefined): boolean =>
  node?.localName === 'mpadded' &&
  node.getAttribute('width') === '0px' &&
  node.children[0]?.localName === 'mphantom';

/** Converts siblings, handing each sum, limit and function the terms it applies to. */
function sequence(nodes: readonly Element[]): XmlComponent[] {
  const output: XmlComponent[] = [];
  for (let index = 0; index < nodes.length; index++) {
    const node = nodes[index];
    const operator = naryOf(node);
    if (operator) {
      const end = reach(nodes, index + 1);
      output.push(nary(operator.sign, operator.limits, sequence(nodes.slice(index + 1, end))));
      index = end - 1;
      continue;
    }
    const named = textOf(nodes[index + 1]) === FUNCTION_APPLICATION;
    if (named || isScriptedFunction(node)) {
      const start = index + (named ? 2 : 1);
      const limited = limitsOf(node)?.stacked === true;
      const end = limited ? reach(nodes, start) : argument(nodes, start);
      const operand = sequence(nodes.slice(start, end));
      output.push(
        wrap('m:func', [
          wrap('m:fName', convert(node)),
          wrap('m:e', operand.length > 0 ? operand : [run(ZERO_WIDTH)]),
        ]),
      );
      index = end - 1;
      continue;
    }
    if (limitsOf(node) && isHollow(node.children[0]) && output.length > 0) {
      output.push(...scripted(node, output.splice(-1)));
      continue;
    }
    output.push(...convert(node));
  }
  return output;
}

function group(node: Element): XmlComponent[] {
  const nodes = childrenOf(node);
  const first = nodes[0];
  const last = nodes.at(-1);
  const opened = isFence(first);
  const closed = nodes.length > 1 && isFence(last);
  if (nodes.length > 1 && (opened || closed)) {
    const content = nodes.slice(opened ? 1 : 0, closed ? -1 : undefined);
    return [delimited(opened ? textOf(first) : '', closed ? textOf(last) : '', sequence(content))];
  }
  return sequence(nodes);
}

function convert(node: Element): XmlComponent[] {
  const nodes = childrenOf(node);
  const operator = naryOf(node);
  if (operator) {
    return [nary(operator.sign, operator.limits, [])];
  }
  switch (node.localName) {
    case 'math':
    case 'mrow':
    case 'mstyle':
    case 'mpadded':
    case 'mtd':
      return group(node);
    case 'semantics':
      return nodes[0] ? convert(nodes[0]) : [];
    case 'mi':
    case 'mn':
    case 'mo':
    case 'mtext':
      return token(node);
    case 'mspace':
      return parseFloat(node.getAttribute('width') ?? '0') > 0.1 ? [run(THIN_SPACE)] : [];
    case 'mfrac':
      return [
        wrap('m:f', [
          ...(parseFloat(node.getAttribute('linethickness') ?? '1') === 0
            ? [wrap('m:fPr', [value('m:type', 'noBar')])]
            : []),
          wrap('m:num', convert(nodes[0])),
          wrap('m:den', convert(nodes[1])),
        ]),
      ];
    case 'msqrt':
      return [
        wrap('m:rad', [
          wrap('m:radPr', [value('m:degHide', '1')]),
          wrap('m:deg', []),
          wrap('m:e', group(node)),
        ]),
      ];
    case 'mroot':
      return [wrap('m:rad', [wrap('m:deg', convert(nodes[1])), wrap('m:e', convert(nodes[0]))])];
    case 'msup':
    case 'msub':
    case 'msubsup':
      return scripted(node, convert(nodes[0]));
    case 'munder':
    case 'mover':
    case 'munderover':
      return decorated(node);
    case 'mtable':
      return [table(node)];
    case 'mphantom':
      return [
        wrap('m:phant', [wrap('m:phantPr', [value('m:show', '0')]), wrap('m:e', group(node))]),
      ];
    case 'menclose':
      return [wrap('m:borderBox', [wrap('m:e', group(node))])];
    case 'annotation':
      return [];
    default:
      return sequence(nodes);
  }
}

const TAG = /\\tag\*?\{([^{}]*)\}/;

/** The Word equation for a formula, or `null` for LaTeX that KaTeX cannot read. */
export function toEquation(latex: string, display: boolean): Equation | null {
  const tag = latex.match(TAG)?.[1];
  try {
    const markup = katex.renderToString(latex.replace(TAG, ''), {
      output: 'mathml',
      displayMode: display,
      strict: 'ignore',
      throwOnError: true,
    });
    const root = new DOMParser().parseFromString(markup, 'text/html').querySelector('math');
    const content = root ? convert(root) : [];
    return content.length > 0 ? { content: wrap('m:oMath', content), tag } : null;
  } catch {
    return null;
  }
}

export const displayed = (equation: XmlComponent): XmlComponent =>
  wrap('m:oMathPara', [wrap('m:oMathParaPr', [value('m:jc', 'center')]), equation]);
