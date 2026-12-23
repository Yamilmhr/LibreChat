// Scholarly lookups for the scholar MCP server: OpenAlex and arXiv search, DOI verification
// through Crossref, and formatted citations through doi.org content negotiation. Every
// function takes `fetch` so tests can run without the network.

import { XMLParser } from 'fast-xml-parser';

const TIMEOUT_MS = 15_000;
const MAX_ABSTRACT = 900;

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

/** One request, retried once after a short wait when the service answers 429. */
async function request(fetch, url, init) {
  let response = await fetch(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (response.status === 429) {
    const wait = Math.min(Number(response.headers.get('retry-after')) || 2, 5);
    await new Promise((resolve) => setTimeout(resolve, wait * 1000));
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
  const text = words.filter(Boolean).join(' ');
  return text.length > MAX_ABSTRACT ? `${text.slice(0, MAX_ABSTRACT)}…` : text;
}

function authorList(names) {
  const clean = names.filter(Boolean);
  if (clean.length <= 3) {
    return clean.join(', ');
  }
  return `${clean.slice(0, 3).join(', ')} et al.`;
}

/** Searches OpenAlex works; answers plain records. */
export async function searchOpenAlex(fetch, { query, limit, fromYear, toYear, openAccess }, opts) {
  const params = new URLSearchParams({
    search: query,
    'per-page': String(limit),
    select:
      'id,doi,title,publication_year,authorships,primary_location,cited_by_count,open_access,abstract_inverted_index',
  });
  const filters = [];
  if (fromYear) {
    filters.push(`from_publication_date:${fromYear}-01-01`);
  }
  if (toYear) {
    filters.push(`to_publication_date:${toYear}-12-31`);
  }
  if (openAccess) {
    filters.push('is_oa:true');
  }
  if (filters.length) {
    params.set('filter', filters.join(','));
  }
  if (opts.mailto) {
    params.set('mailto', opts.mailto);
  }
  if (opts.openalexKey) {
    params.set('api_key', opts.openalexKey);
  }
  const data = await getJson(fetch, `https://api.openalex.org/works?${params}`, opts.agent);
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
  const squash = (text) => String(text ?? '').replace(/\s+/g, ' ').trim();
  return entries.map((entry) => {
    const summary = squash(entry.summary);
    return {
      title: squash(entry.title),
      authors: authorList([entry.author ?? []].flat().map((a) => squash(a?.name))),
      year: entry.published ? Number(String(entry.published).slice(0, 4)) : null,
      arxivId: squash(entry.id).replace(/^https?:\/\/arxiv\.org\/abs\//, ''),
      url: squash(entry.id),
      doi: parseDoi(entry['arxiv:doi']?.['#text'] ?? entry['arxiv:doi']),
      abstract: summary.length > MAX_ABSTRACT ? `${summary.slice(0, MAX_ABSTRACT)}…` : summary,
    };
  });
}

/** Looks a DOI up in Crossref; null when Crossref has no such DOI. */
export async function lookupDoi(fetch, doi, opts) {
  const suffix = opts.mailto ? `?mailto=${encodeURIComponent(opts.mailto)}` : '';
  const data = await getJson(
    fetch,
    `https://api.crossref.org/works/${doiPath(doi)}${suffix}`,
    opts.agent,
  );
  const work = data?.message;
  if (!work) {
    return null;
  }
  const parts = work.issued?.['date-parts']?.[0] ?? work.published?.['date-parts']?.[0];
  return {
    doi: work.DOI ?? doi,
    title: work.title?.[0] ?? '(untitled)',
    authors: authorList(
      (work.author ?? []).map((a) => [a.given, a.family].filter(Boolean).join(' ') || a.name),
    ),
    year: parts?.[0] ?? null,
    venue: work['container-title']?.[0] ?? work.publisher ?? null,
    type: work.type ?? null,
    volume: work.volume ?? null,
    issue: work.issue ?? null,
    pages: work.page ?? null,
    citations: work['is-referenced-by-count'] ?? 0,
    url: work.URL ?? `https://doi.org/${doi}`,
  };
}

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
  if (text.startsWith('<')) {
    throw new LookupError('doi.org returned a web page instead of a citation');
  }
  return text;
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
  lines.push(`Cited by: ${work.citations}`);
  return lines.filter(Boolean).join('\n');
}
