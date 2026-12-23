/** Longest suggestion kept, in characters; a longer one is cut at a word. */
export const MAX_SUGGESTION_CHARS = 160;

/**
 * The built-in instruction. It asks for JSON because small local models follow a shape better
 * than prose rules, and `parseFollowUps` still accepts a plain list when they do not.
 */
export const DEFAULT_FOLLOW_UPS_PROMPT = `Suggest {{count}} follow-up questions the user might ask next in the conversation below.

Rules:
- Write each one as the user would type it to the assistant, in the language of the user's question.
- Keep each one short (at most 15 words) and specific to this conversation.
- Go deeper, ask for an example, a source, a comparison or the next step; do not repeat what was already answered.
- Reply with JSON only, no other text: {"follow_ups": ["...", "..."]}`;

export interface FollowUpsPromptInput {
  question: string;
  answer: string;
  count: number;
  /** Characters of the question and of the answer kept, each. */
  maxChars: number;
  /** Replaces the built-in instruction. */
  template?: string;
}

/** Keeps the head and tail of a long text, where questions and conclusions usually are. */
export function clip(text: string, max: number): string {
  const trimmed = text.trim();
  if (trimmed.length <= max) {
    return trimmed;
  }
  const chars = Array.from(trimmed);
  if (chars.length <= max) {
    return trimmed;
  }
  const half = Math.floor((max - 3) / 2);
  return `${chars.slice(0, half).join('')} … ${chars.slice(chars.length - half).join('')}`;
}

export function buildFollowUpsPrompt({
  question,
  answer,
  count,
  maxChars,
  template,
}: FollowUpsPromptInput): string {
  const instruction = (template ?? DEFAULT_FOLLOW_UPS_PROMPT).replaceAll(
    '{{count}}',
    String(count),
  );
  return `${instruction}

<user_question>
${clip(question, maxChars)}
</user_question>

<assistant_answer>
${clip(answer, maxChars)}
</assistant_answer>`;
}

const BULLET = /^\s*(?:[-*•‣·]|\d+[.)\]:]|[۰-۹]+[.)\]:])\s*/u;
const QUOTES = /^["'“”«»`]+|["'“”«»`]+$/gu;

function tidy(value: unknown): string {
  if (typeof value !== 'string') {
    return '';
  }
  const text = value.replace(BULLET, '').replace(QUOTES, '').replace(/\s+/g, ' ').trim();
  if (text.length <= MAX_SUGGESTION_CHARS) {
    return text;
  }
  const cut = text.slice(0, MAX_SUGGESTION_CHARS);
  const space = cut.lastIndexOf(' ');
  return `${(space > MAX_SUGGESTION_CHARS / 2 ? cut.slice(0, space) : cut).trim()}…`;
}

function fromJson(text: string): unknown[] | null {
  const starts = [text.indexOf('{'), text.indexOf('[')].filter((index) => index >= 0);
  if (starts.length === 0) {
    return null;
  }
  const start = Math.min(...starts);
  const end = Math.max(text.lastIndexOf('}'), text.lastIndexOf(']'));
  if (end <= start) {
    return null;
  }
  try {
    const parsed: unknown = JSON.parse(text.slice(start, end + 1));
    if (Array.isArray(parsed)) {
      return parsed;
    }
    if (parsed != null && typeof parsed === 'object') {
      const record = parsed as Record<string, unknown>;
      const list = record.follow_ups ?? record.followUps ?? record.questions;
      return Array.isArray(list) ? list : null;
    }
  } catch {
    return null;
  }
  return null;
}

/**
 * Reads the model's suggestions: the JSON it was asked for, or else one question per line.
 * Empty, duplicate (ignoring case) and over-long entries are dropped or shortened, and at most
 * `count` are kept.
 */
export function parseFollowUps(text: string, count: number): string[] {
  const raw = fromJson(text) ?? text.split(/\r?\n/);
  const seen = new Set<string>();
  const suggestions: string[] = [];
  for (const item of raw) {
    const suggestion = tidy(item);
    const key = suggestion.toLocaleLowerCase();
    if (suggestion.length < 2 || seen.has(key) || /^[{}[\]]|^```/.test(suggestion)) {
      continue;
    }
    seen.add(key);
    suggestions.push(suggestion);
    if (suggestions.length === count) {
      break;
    }
  }
  return suggestions;
}
