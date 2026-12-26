// Scholarly lookups for the scholar MCP server: OpenAlex and arXiv search, citation links in
// OpenAlex, DOI verification through Crossref and doi.org, and formatted citations through
// doi.org content negotiation. Every function takes `fetch` so tests can run without the network.

import { XMLParser } from 'fast-xml-parser';

const TIMEOUT_MS = 15_000;
const RETRY_MS = 500;
/** Long enough for the results and conclusion of a structured abstract. */
const MAX_ABSTRACT = 1500;
const CSL_JSON = 'application/vnd.citationstyles.csl+json';

/** Citation styles: CSL names for doi.org, or a dedicated media type. */
export const STYLES = {
  bibtex: 'application/x-bibtex',
  ris: 'application/x-research-info-systems',
  apa: 'text/x-bibliography; style=apa',
  ieee: 'text/x-bibliography; style=ieee',
  vancouver: 'text/x-bibliography; style=vancouver',
  harvard: 'text/x-bibliography; style=harvard-cite-them-right',
  chicago: 'text/x-bibliography; style=chicago-author-date',
};

export class LookupError extends Error {}

/** A bare DOI from a DOI, a doi: URI or a doi.org link; null when it is not one. */
export function parseDoi(value) {
  const doi = String(value ?? '')
    .trim()
    .replace(/^https?:\/\/(dx\.)?doi\.org\//i, '')
    .replace(/^doi:\s*/i, '');
  return /^10\.\d{4,9}\/\S+$/.test(doi) ? doi : null;
}

/** Encodes a DOI for a URL path, keeping its slashes. */
const doiPath = (doi) => doi.split('/').map(encodeURIComponent).join('/');

function headers(agent, accept = 'application/json') {
  return { Accept: accept, 'User-Agent': agent };
}

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** One attempt; a dropped connection answers `null` so the caller can try again. */
async function attempt(fetch, url, init) {
  try {
    return await fetch(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch (error) {
    if (error instanceof TypeError) {
      return null;
    }
    throw error;
  }
}

/**
 * One request, retried once when the service answers 429 (after the wait it asks for), when it
 * answers 502, 503 or 504, and when the connection drops. A timeout is not retried: the tool
 * call would run out of time as well.
 */
async function request(fetch, url, init) {
  let response = await attempt(fetch, url, init);
  if (!response || [429, 502, 503, 504].includes(response.status)) {
    const asked = Number(response?.headers.get('retry-after') ?? NaN);
    const wait = response?.status === 429 ? (Number.isNaN(asked) ? 2 : asked) * 1000 : RETRY_MS;
    await pause(Math.min(wait, 5000));
    response = await fetch(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) });
  }
  if (response.status === 429) {
    throw new LookupError(`${new URL(url).host} is limiting requests; try again in a minute`);
  }
  return response;
}

async function getJson(fetch, url, agent) {
  const response = await request(fetch, url, { headers: headers(agent) });
  if (response.status === 404) {
    return null;
  }
  if (!response.ok) {
    throw new LookupError(`${new URL(url).host} answered ${response.status}`);
  }
  return response.json();
}

/** OpenAlex stores abstracts as word -> positions; rebuild the text. */
export function rebuildAbstract(index) {
  if (!index || typeof index !== 'object') {
    return '';
  }
  const words = [];
  for (const [word, positions] of Object.entries(index)) {
    for (const position of positions) {
      words[position] = word;
    }
  }
  return clip(words.filter(Boolean).join(' '));
}

function authorList(names) {
  const clean = names.filter(Boolean);
  if (clean.length <= 3) {
    return clean.join(', ');
  }
  return `${clean.slice(0, 3).join(', ')} et al.`;
}

const WORK_FIELDS =
  'id,doi,title,publication_year,authorships,primary_location,cited_by_count,open_access,abstract_inverted_index';

/** How results can be ordered; `relevance` is OpenAlex's own order. */
export const SORTS = {
  relevance: null,
  most_cited: 'cited_by_count:desc',
  newest: 'publication_date:desc',
};

const clip = (text) => (text.length > MAX_ABSTRACT ? `${text.slice(0, MAX_ABSTRACT)}…` : text);

/** A page of OpenAlex works for the given filters, as plain records. */
async function listWorks(fetch, { search, filters, sort, limit }, opts) {
  const params = new URLSearchParams({ 'per-page': String(limit), select: WORK_FIELDS });
  if (search) {
    params.set('search', search);
  }
  const all = [...filters];
  if (sort === 'newest') {
    // Some records carry a mistaken date in the future, which would lead the list.
    all.push(`to_publication_date:${new Date().toISOString().slice(0, 10)}`);
  }
  if (all.length) {
    params.set('filter', all.join(','));
  }
  if (SORTS[sort]) {
    params.set('sort', SORTS[sort]);
  }
  const data = await getJson(fetch, openAlexUrl('works', params, opts), opts.agent);
  return (data?.results ?? []).map((work) => ({
    title: work.title ?? '(untitled)',
    authors: authorList((work.authorships ?? []).map((a) => a.author?.display_name)),
    year: work.publication_year ?? null,
    venue: work.primary_location?.source?.display_name ?? null,
    doi: parseDoi(work.doi),
    citations: work.cited_by_count ?? 0,
    openAccessUrl: work.open_access?.oa_url ?? null,
    abstract: rebuildAbstract(work.abstract_inverted_index),
  }));
}

function openAlexUrl(path, params, opts) {
  if (opts.mailto) {
    params.set('mailto', opts.mailto);
  }
  if (opts.openalexKey) {
    params.set('api_key', opts.openalexKey);
  }
  return `https://api.openalex.org/${path}?${params}`;
}

/**
 * Searches OpenAlex works. By relevance it searches full texts too; ordered by citations or date
 * it looks in titles and abstracts only, since that order would otherwise put famous or recent
 * papers that merely mention the words first.
 */
export async function searchOpenAlex(
  fetch,
  { query, limit, fromYear, toYear, openAccess, sort = 'relevance' },
  opts,
) {
  const filters = [];
  if (SORTS[sort]) {
    // Commas, pipes and colons separate filters.
    filters.push(`title_and_abstract.search:${query.replace(/[,|:]+/g, ' ').trim()}`);
  }
  if (fromYear) {
    filters.push(`from_publication_date:${fromYear}-01-01`);
  }
  if (toYear) {
    filters.push(`to_publication_date:${toYear}-12-31`);
  }
  if (openAccess) {
    filters.push('is_oa:true');
  }
  return listWorks(fetch, { search: SORTS[sort] ? null : query, filters, sort, limit }, opts);
}

/** What `linkedWorks` can follow from a paper. */
export const RELATIONS = ['citing', 'references', 'related'];

/**
 * Papers linked to a DOI in OpenAlex: those that cite it, those it cites, or those on the same
 * topic. `null` when OpenAlex does not have the paper.
 */
export async function linkedWorks(fetch, { doi, relation, sort, limit }, opts) {
  const params = new URLSearchParams({ select: 'id,title,related_works' });
  const work = await getJson(
    fetch,
    openAlexUrl(`works/doi:${doiPath(doi)}`, params, opts),
    opts.agent,
  );
  if (!work?.id) {
    return null;
  }
  const short = (id) => id.split('/').pop();
  const filter = {
    citing: () => `cites:${short(work.id)}`,
    references: () => `cited_by:${short(work.id)}`,
    related: () =>
      work.related_works?.length ? `openalex:${work.related_works.map(short).join('|')}` : null,
  }[relation]();
  return {
    title: work.title ?? doi,
    records: filter ? await listWorks(fetch, { filters: [filter], sort, limit }, opts) : [],
  };
}

/** Searches arXiv's Atom API; answers plain records. */
export async function searchArxiv(fetch, { query, limit }, opts) {
  const params = new URLSearchParams({
    search_query: `all:${query}`,
    start: '0',
    max_results: String(limit),
    sortBy: 'relevance',
  });
  const response = await request(fetch, `https://export.arxiv.org/api/query?${params}`, {
    headers: headers(opts.agent, 'application/atom+xml'),
  });
  if (!response.ok) {
    throw new LookupError(`export.arxiv.org answered ${response.status}`);
  }
  const feed = new XMLParser({ ignoreAttributes: false }).parse(await response.text()).feed;
  const entries = feed?.entry ? [feed.entry].flat() : [];
  const squash = (text) =>
    String(text ?? '')
      .replace(/\s+/g, ' ')
      .trim();
  return entries.map((entry) => ({
    title: squash(entry.title),
    authors: authorList([entry.author ?? []].flat().map((a) => squash(a?.name))),
    year: entry.published ? Number(String(entry.published).slice(0, 4)) : null,
    arxivId: squash(entry.id).replace(/^https?:\/\/arxiv\.org\/abs\//, ''),
    url: squash(entry.id),
    doi: parseDoi(entry['arxiv:doi']?.['#text'] ?? entry['arxiv:doi']),
    abstract: clip(squash(entry.summary)),
  }));
}

/** Crossref answers titles as lists, other agencies as plain text. */
const first = (value) => (Array.isArray(value) ? value[0] : value) || null;

/** A plain record from Crossref's JSON or from CSL JSON, which share their field names. */
function toWork(work, doi) {
  const names = (work.author ?? []).map((a) => ({
    given: a.given ?? '',
    family: a.family ?? a.name ?? a.literal ?? '',
  }));
  const parts = work.issued?.['date-parts']?.[0] ?? work.published?.['date-parts']?.[0];
  return {
    doi: work.DOI ?? doi,
    title: first(work.title) ?? '(untitled)',
    names,
    authors: authorList(names.map((a) => [a.given, a.family].filter(Boolean).join(' '))),
    year: Number(parts?.[0]) || null,
    venue: first(work['container-title']) ?? work.publisher ?? null,
    type: work.type ?? null,
    volume: work.volume ?? null,
    issue: work.issue ?? null,
    pages: work.page ?? null,
    citations: work['is-referenced-by-count'] ?? null,
    url: work.URL ?? `https://doi.org/${doi}`,
  };
}

/**
 * The official record of a DOI; `null` when no such DOI exists. Crossref holds most journal
 * papers. What it does not have is asked of doi.org, which reaches the other agencies: arXiv,
 * Zenodo and most data sets and theses are registered with DataCite.
 */
export async function lookupDoi(fetch, doi, opts) {
  const suffix = opts.mailto ? `?mailto=${encodeURIComponent(opts.mailto)}` : '';
  const data = await getJson(
    fetch,
    `https://api.crossref.org/works/${doiPath(doi)}${suffix}`,
    opts.agent,
  ).catch((error) => {
    // Crossref being busy says nothing about a DOI another agency holds.
    if (error instanceof LookupError) {
      return null;
    }
    throw error;
  });
  if (data?.message) {
    return toWork(data.message, doi);
  }
  const response = await request(fetch, `https://doi.org/${doiPath(doi)}`, {
    headers: headers(opts.agent, CSL_JSON),
    redirect: 'follow',
  });
  if (response.status === 404) {
    return null;
  }
  const type = response.headers.get('content-type') ?? '';
  if (!response.ok || !type.includes('json')) {
    throw new LookupError(`doi.org has no readable record for ${doi} (status ${response.status})`);
  }
  return toWork(await response.json(), doi);
}

const BIB_TYPES = {
  'journal-article': 'article',
  'article-journal': 'article',
  'proceedings-article': 'inproceedings',
  'paper-conference': 'inproceedings',
  'book-chapter': 'incollection',
  chapter: 'incollection',
  book: 'book',
  monograph: 'book',
  dissertation: 'phdthesis',
  thesis: 'phdthesis',
};
const BIB_VENUE = { article: 'journal', inproceedings: 'booktitle', incollection: 'booktitle' };

/** A BibTeX entry from an official record, for when doi.org does not answer. */
export function toBibtex(work) {
  const type = BIB_TYPES[work.type] ?? 'misc';
  const plain = (value) => String(value).replace(/<[^>]+>/g, '');
  const escape = (value) => plain(value).replace(/[&%#_$]/g, '\\$&');
  const lead = work.names[0]?.family || 'ref';
  const key = `${lead.replace(/[^\p{L}\p{N}]/gu, '')}_${work.year ?? 'nd'}`;
  const fields = {
    title: `{${escape(work.title)}}`,
    author: work.names
      .map((a) => [a.family, a.given].filter(Boolean).join(', '))
      .map(escape)
      .join(' and '),
    [BIB_VENUE[type] ?? 'publisher']: work.venue && escape(work.venue),
    year: work.year,
    volume: work.volume,
    number: work.issue,
    pages: work.pages && String(work.pages).replace(/-+/g, '--'),
    DOI: work.doi,
    url: `https://doi.org/${work.doi}`,
  };
  const body = Object.entries(fields)
    .filter(([, value]) => value)
    .map(([name, value]) => `  ${name} = {${value}}`)
    .join(',\n');
  return `@${type}{${key},\n${body}\n}`;
}

/** DataCite marks up its citations as HTML; answers are Markdown. */
const toMarkdown = (citation) =>
  citation
    .replace(/<\/?(?:i|em)>/g, '*')
    .replace(/<[^>]+>/g, '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;/g, "'")
    .replace(/&amp;/g, '&');

/** A formatted citation for a DOI from doi.org; null when the DOI is unknown. */
export async function citeDoi(fetch, doi, style, opts) {
  const accept = STYLES[style];
  if (!accept) {
    throw new LookupError(`Unknown style ${style}`);
  }
  const response = await request(fetch, `https://doi.org/${doiPath(doi)}`, {
    headers: headers(opts.agent, accept),
    redirect: 'follow',
  });
  if (response.status === 404) {
    return null;
  }
  if (!response.ok) {
    throw new LookupError(`doi.org answered ${response.status}`);
  }
  const text = (await response.text()).trim();
  if (!text) {
    // DataCite answers 204 when the DOI exists but carries no metadata.
    throw new LookupError(`${doi} is registered, but without details to cite`);
  }
  if (/^<(?:!doctype|!--|html|\?xml)/i.test(text)) {
    throw new LookupError('doi.org returned a web page instead of a citation');
  }
  return style === 'bibtex' || style === 'ris' ? text : toMarkdown(text);
}

/** A citation from doi.org, or for BibTeX one built from the official record when that fails. */
export async function citeWithFallback(fetch, doi, style, opts) {
  try {
    return await citeDoi(fetch, doi, style, opts);
  } catch (error) {
    if (style !== 'bibtex') {
      throw error;
    }
    const work = await lookupDoi(fetch, doi, opts);
    return work && toBibtex(work);
  }
}

/** Reference lists numbered in the order cited; the other styles sort by author. */
const NUMBERED = new Set(['ieee', 'vancouver']);

/** Citations for several DOIs, `limit` at a time, starting none after `budget` ms. */
export async function citeAll(dois, cite, { limit = 5, budget = 12_000, now = Date.now } = {}) {
  const start = now();
  const results = new Array(dois.length);
  let next = 0;
  const work = async () => {
    while (next < dois.length) {
      const index = next++;
      const doi = dois[index];
      if (now() - start > budget) {
        results[index] = { doi, error: 'not reached in time; ask for it again' };
        continue;
      }
      try {
        const text = await cite(doi);
        results[index] = text ? { doi, text } : { doi, error: 'not found; it may be invented' };
      } catch (error) {
        results[index] = {
          doi,
          error: error instanceof LookupError ? error.message : 'could not be reached; try again',
        };
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, dois.length) }, work));
  return results;
}

/** One reference list or one BibTeX/RIS block, then the DOIs that gave none and why. */
export function formatCitations(results, style) {
  const texts = results.filter((r) => r.text).map((r) => r.text);
  const failed = results.filter((r) => r.error).map((r) => `- ${r.doi}: ${r.error}`);
  const parts = [];
  if (texts.length && (style === 'bibtex' || style === 'ris')) {
    parts.push(`\`\`\`\n${texts.join('\n\n')}\n\`\`\``);
  } else if (texts.length && NUMBERED.has(style)) {
    // doi.org numbers each entry as if it were the only one.
    parts.push(texts.map((t, i) => `${i + 1}. ${t.replace(/^(\[1\]|1\.)\s*/, '')}`).join('\n'));
  } else if (texts.length) {
    parts.push([...texts].sort((a, b) => a.localeCompare(b)).join('\n\n'));
  }
  if (failed.length) {
    parts.push(`No citation for:\n${failed.join('\n')}`);
  }
  return parts.join('\n\n');
}

/** Markdown for search results, numbered, with links the user can open. */
export function formatResults(records) {
  if (!records.length) {
    return 'No results. Try broader or English keywords.';
  }
  return records
    .map((r, i) => {
      const lines = [`${i + 1}. **${r.title}**`];
      const meta = [r.authors, r.year, r.venue].filter(Boolean).join(' · ');
      if (meta) {
        lines.push(`   ${meta}`);
      }
      if (r.doi) {
        lines.push(`   DOI: https://doi.org/${r.doi}`);
      }
      if (r.arxivId) {
        lines.push(`   arXiv: ${r.url}`);
      }
      if (r.openAccessUrl) {
        lines.push(`   Free full text: ${r.openAccessUrl}`);
      }
      if (typeof r.citations === 'number' && r.citations > 0) {
        lines.push(`   Cited by: ${r.citations}`);
      }
      if (r.abstract) {
        lines.push(`   Abstract: ${r.abstract}`);
      }
      return lines.join('\n');
    })
    .join('\n\n');
}

export function formatWork(work) {
  const lines = [
    `**${work.title}**`,
    [work.authors, work.year, work.venue].filter(Boolean).join(' · '),
    `DOI: https://doi.org/${work.doi}`,
  ];
  const detail = [
    work.type && `type ${work.type}`,
    work.volume && `vol. ${work.volume}`,
    work.issue && `issue ${work.issue}`,
    work.pages && `pp. ${work.pages}`,
  ].filter(Boolean);
  if (detail.length) {
    lines.push(detail.join(', '));
  }
  if (work.citations != null) {
    lines.push(`Cited by: ${work.citations}`);
  }
  return lines.filter(Boolean).join('\n');
}
