import test from 'node:test';
import assert from 'node:assert/strict';
import {
  citeAll,
  citeDoi,
  parseDoi,
  lookupDoi,
  formatWork,
  LookupError,
  linkedWorks,
  searchArxiv,
  formatResults,
  searchOpenAlex,
  formatCitations,
  rebuildAbstract,
  citeWithFallback,
} from './lib.mjs';
import { createCache } from './cache.mjs';

const opts = { agent: 'test' };

/** A fetch that answers from a table of URL prefixes and records what it was asked. */
function fake(routes) {
  const calls = [];
  const fn = async (url, init) => {
    calls.push({ url: String(url), headers: init?.headers ?? {} });
    const match = Object.keys(routes).find((prefix) => String(url).startsWith(prefix));
    if (!match) {
      return new Response('not found', { status: 404 });
    }
    const { status = 200, body } = routes[match];
    return new Response(typeof body === 'string' ? body : JSON.stringify(body), { status });
  };
  fn.calls = calls;
  return fn;
}

test('parseDoi accepts DOIs, doi: URIs and doi.org links, and refuses the rest', () => {
  assert.equal(parseDoi('10.1038/nature14539'), '10.1038/nature14539');
  assert.equal(parseDoi('https://doi.org/10.1038/nature14539'), '10.1038/nature14539');
  assert.equal(parseDoi('doi: 10.1109/5.771073'), '10.1109/5.771073');
  assert.equal(parseDoi('nature14539'), null);
  assert.equal(parseDoi(''), null);
  assert.equal(parseDoi(undefined), null);
});

test('rebuildAbstract restores word order from the inverted index', () => {
  assert.equal(rebuildAbstract({ learning: [1], Deep: [0], works: [2] }), 'Deep learning works');
  assert.equal(rebuildAbstract(null), '');
});

test('searchOpenAlex sends the filters and maps works', async () => {
  const fetch = fake({
    'https://api.openalex.org/works': {
      body: {
        results: [
          {
            title: 'Deep learning',
            doi: 'https://doi.org/10.1038/nature14539',
            publication_year: 2015,
            authorships: [1, 2, 3, 4].map((n) => ({ author: { display_name: `A${n}` } })),
            primary_location: { source: { display_name: 'Nature' } },
            cited_by_count: 70000,
            open_access: { oa_url: null },
            abstract_inverted_index: { Deep: [0], learning: [1] },
          },
        ],
      },
    },
  });
  const [work] = await searchOpenAlex(
    fetch,
    { query: 'deep learning', limit: 3, fromYear: 2010, toYear: 2020, openAccess: true },
    { ...opts, mailto: 'ops@example.org' },
  );
  const url = new URL(fetch.calls[0].url);
  assert.equal(url.searchParams.get('search'), 'deep learning');
  assert.equal(url.searchParams.get('per-page'), '3');
  assert.equal(
    url.searchParams.get('filter'),
    'from_publication_date:2010-01-01,to_publication_date:2020-12-31,is_oa:true',
  );
  assert.equal(url.searchParams.get('mailto'), 'ops@example.org');
  assert.deepEqual(work, {
    title: 'Deep learning',
    authors: 'A1, A2, A3 et al.',
    year: 2015,
    venue: 'Nature',
    doi: '10.1038/nature14539',
    citations: 70000,
    openAccessUrl: null,
    abstract: 'Deep learning',
  });
});

test('searchOpenAlex sends no contact address or key unless configured', async () => {
  const fetch = fake({ 'https://api.openalex.org/works': { body: { results: [] } } });
  await searchOpenAlex(fetch, { query: 'x y', limit: 1 }, opts);
  const plain = new URL(fetch.calls[0].url).searchParams;
  assert.equal(plain.has('mailto'), false);
  assert.equal(plain.has('api_key'), false);

  await searchOpenAlex(fetch, { query: 'x y', limit: 1 }, { ...opts, openalexKey: 'k-123' });
  assert.equal(new URL(fetch.calls[1].url).searchParams.get('api_key'), 'k-123');
});

test('searchArxiv parses one or many Atom entries', async () => {
  const entry = (n) => `<entry>
      <id>http://arxiv.org/abs/1706.0376${n}v1</id>
      <published>2017-06-12T17:57:34Z</published>
      <title>Attention Is
        All You Need ${n}</title>
      <summary>  The dominant sequence
        transduction models.</summary>
      <author><name>Ashish Vaswani</name></author>
      <author><name>Noam Shazeer</name></author>
      <arxiv:doi xmlns:arxiv="http://arxiv.org/schemas/atom">10.48550/arXiv.1706.0376${n}</arxiv:doi>
    </entry>`;
  const feed = (entries) =>
    `<?xml version="1.0"?><feed xmlns="http://www.w3.org/2005/Atom">${entries}</feed>`;

  const one = await searchArxiv(
    fake({ 'https://export.arxiv.org': { body: feed(entry(1)) } }),
    { query: 'attention', limit: 1 },
    opts,
  );
  assert.deepEqual(one, [
    {
      title: 'Attention Is All You Need 1',
      authors: 'Ashish Vaswani, Noam Shazeer',
      year: 2017,
      arxivId: '1706.03761v1',
      url: 'http://arxiv.org/abs/1706.03761v1',
      doi: '10.48550/arXiv.1706.03761',
      abstract: 'The dominant sequence transduction models.',
    },
  ]);

  const two = await searchArxiv(
    fake({ 'https://export.arxiv.org': { body: feed(entry(1) + entry(2)) } }),
    { query: 'attention', limit: 2 },
    opts,
  );
  assert.equal(two.length, 2);

  const none = await searchArxiv(
    fake({ 'https://export.arxiv.org': { body: feed('') } }),
    { query: 'zzz', limit: 2 },
    opts,
  );
  assert.deepEqual(none, []);
});

test('lookupDoi maps a Crossref record and answers null for an unknown DOI', async () => {
  const fetch = fake({
    'https://api.crossref.org/works/10.1038/nature14539': {
      body: {
        message: {
          DOI: '10.1038/nature14539',
          title: ['Deep learning'],
          author: [
            { given: 'Yann', family: 'LeCun' },
            { given: 'Yoshua', family: 'Bengio' },
          ],
          issued: { 'date-parts': [[2015, 5, 27]] },
          'container-title': ['Nature'],
          type: 'journal-article',
          volume: '521',
          issue: '7553',
          page: '436-444',
          'is-referenced-by-count': 70000,
          URL: 'https://doi.org/10.1038/nature14539',
        },
      },
    },
  });
  const work = await lookupDoi(fetch, '10.1038/nature14539', opts);
  assert.equal(work.authors, 'Yann LeCun, Yoshua Bengio');
  assert.equal(work.year, 2015);
  assert.equal(work.pages, '436-444');
  assert.equal(await lookupDoi(fetch, '10.9999/made-up', opts), null);
});

test('citeDoi asks doi.org for the style and keeps the DOI slash in the path', async () => {
  const fetch = fake({
    'https://doi.org/10.1038/nature14539': { body: '@article{LeCun_2015, title={Deep learning}}' },
  });
  const bib = await citeDoi(fetch, '10.1038/nature14539', 'bibtex', opts);
  assert.match(bib, /^@article/);
  assert.equal(fetch.calls[0].headers.Accept, 'application/x-bibtex');

  await citeDoi(fetch, '10.1038/nature14539', 'apa', opts);
  assert.equal(fetch.calls[1].headers.Accept, 'text/x-bibliography; style=apa');

  assert.equal(await citeDoi(fetch, '10.9999/unknown', 'apa', opts), null);
});

test('citeDoi refuses an HTML page in place of a citation', async () => {
  const fetch = fake({ 'https://doi.org/': { body: '<html>landing page</html>' } });
  await assert.rejects(citeDoi(fetch, '10.1/x', 'apa', opts), /web page/);
});

test('a 429 is retried once, then reported as a rate limit', async () => {
  let calls = 0;
  const flaky = async () => {
    calls++;
    return calls === 1
      ? new Response('', { status: 429, headers: { 'retry-after': '0' } })
      : new Response(JSON.stringify({ results: [] }), { status: 200 });
  };
  assert.deepEqual(await searchOpenAlex(flaky, { query: 'x y', limit: 1 }, opts), []);
  assert.equal(calls, 2);

  const limited = async () => new Response('', { status: 429, headers: { 'retry-after': '0' } });
  await assert.rejects(lookupDoi(limited, '10.1/x', opts), /limiting requests/);
});

test('formatResults numbers results and links DOIs', () => {
  const out = formatResults([
    {
      title: 'T',
      authors: 'A',
      year: 2020,
      venue: 'V',
      doi: '10.1/x',
      citations: 3,
      abstract: 'B',
    },
  ]);
  assert.match(out, /^1\. \*\*T\*\*/);
  assert.match(out, /DOI: https:\/\/doi\.org\/10\.1\/x/);
  assert.match(formatResults([]), /No results/);
});

test('searchOpenAlex sorts within titles and abstracts, and keeps future dates out', async () => {
  const fetch = fake({ 'https://api.openalex.org/works': { body: { results: [] } } });
  const query = 'solar cell, stability: a|b';
  await searchOpenAlex(fetch, { query, limit: 3, sort: 'most_cited' }, opts);
  await searchOpenAlex(fetch, { query, limit: 3, sort: 'newest' }, opts);
  const [cited, newest] = fetch.calls.map(({ url }) => new URL(url).searchParams);
  assert.equal(cited.get('search'), null);
  assert.equal(cited.get('sort'), 'cited_by_count:desc');
  assert.equal(cited.get('filter'), 'title_and_abstract.search:solar cell  stability  a b');
  assert.equal(newest.get('sort'), 'publication_date:desc');
  assert.match(newest.get('filter'), /,to_publication_date:\d{4}-\d{2}-\d{2}$/);
});

test('linkedWorks follows citing, cited and related papers', async () => {
  const work = {
    id: 'https://openalex.org/W1',
    title: 'Key paper',
    related_works: ['https://openalex.org/W2', 'https://openalex.org/W3'],
  };
  const fetch = fake({
    'https://api.openalex.org/works/doi:10.1/key': { body: work },
    'https://api.openalex.org/works?': { body: { results: [{ title: 'Linked' }] } },
  });
  const filters = {};
  for (const relation of ['citing', 'references', 'related']) {
    const found = await linkedWorks(
      fetch,
      { doi: '10.1/key', relation, sort: 'most_cited', limit: 2 },
      opts,
    );
    assert.equal(found.title, 'Key paper');
    assert.equal(found.records[0].title, 'Linked');
    filters[relation] = new URL(fetch.calls.at(-1).url).searchParams.get('filter');
  }
  assert.deepEqual(filters, {
    citing: 'cites:W1',
    references: 'cited_by:W1',
    related: 'openalex:W2|W3',
  });
  const missing = { doi: '10.1/none', relation: 'citing', sort: 'newest', limit: 2 };
  assert.equal(await linkedWorks(fetch, missing, opts), null);
});

test('lookupDoi finds DOIs registered outside Crossref through doi.org', async () => {
  const record = {
    DOI: '10.48550/arXiv.1706.03762',
    title: 'Attention Is All You Need',
    author: [{ given: 'Ashish', family: 'Vaswani' }, { literal: 'Google Brain' }],
    issued: { 'date-parts': [['2017']] },
    publisher: 'arXiv',
    type: 'article',
  };
  const calls = [];
  const fetch = async (url, init) => {
    calls.push(init.headers.Accept);
    return url.startsWith('https://doi.org/10.48550/arXiv.1706.03762')
      ? Response.json(record)
      : new Response('', { status: 404 });
  };
  const work = await lookupDoi(fetch, '10.48550/arXiv.1706.03762', opts);
  assert.equal(calls[1], 'application/vnd.citationstyles.csl+json');
  assert.equal(work.title, 'Attention Is All You Need');
  assert.equal(work.authors, 'Ashish Vaswani, Google Brain');
  assert.equal(work.year, 2017);
  assert.equal(work.venue, 'arXiv');
  assert.doesNotMatch(formatWork(work), /Cited by/);
});

test('lookupDoi does not call a DOI invented when its record is only unreadable', async () => {
  const fetch = async (url) =>
    url.startsWith('https://doi.org/')
      ? new Response('<html>', { headers: { 'content-type': 'text/html' } })
      : new Response('', { status: 404 });
  await assert.rejects(lookupDoi(fetch, '10.1/x', opts), /no readable record/);
});

test('a 503 or a dropped connection is retried once', async () => {
  for (const first of [
    async () => new Response('', { status: 503 }),
    async () => {
      throw new TypeError('fetch failed');
    },
  ]) {
    let calls = 0;
    const flaky = async () => (++calls === 1 ? first() : Response.json({ results: [] }));
    assert.deepEqual(await searchOpenAlex(flaky, { query: 'x y', limit: 1 }, opts), []);
    assert.equal(calls, 2);
  }
  const down = async () => new Response('', { status: 503 });
  await assert.rejects(searchOpenAlex(down, { query: 'x y', limit: 1 }, opts), /answered 503/);
});

test('BibTeX is built from the official record when doi.org fails; other styles are not', async () => {
  const fetch = async (url) =>
    url.startsWith('https://api.crossref.org/')
      ? Response.json({
          message: {
            DOI: '10.1/x',
            title: ['Cells & <i>panels</i>'],
            author: [
              { given: 'Sara', family: 'Ahmadi Nia' },
              { given: 'Ali', family: 'Rad' },
            ],
            issued: { 'date-parts': [[2024]] },
            'container-title': ['Solar Energy'],
            type: 'journal-article',
            page: '1-9',
          },
        })
      : new Response('', { status: 500 });
  const bib = await citeWithFallback(fetch, '10.1/x', 'bibtex', opts);
  assert.match(bib, /^@article\{AhmadiNia_2024,/);
  assert.match(bib, /title = \{\{Cells \\& panels\}\}/);
  assert.match(bib, /author = \{Ahmadi Nia, Sara and Rad, Ali\}/);
  assert.match(bib, /journal = \{Solar Energy\}/);
  assert.match(bib, /pages = \{1--9\}/);
  await assert.rejects(citeWithFallback(fetch, '10.1/x', 'apa', opts), /answered 500/);
});

test('citeAll keeps the order, reports failures, and starts nothing past its budget', async () => {
  const cite = async (doi) => {
    if (doi === 'bad') {
      throw new LookupError('doi.org answered 500');
    }
    return doi === 'none' ? null : `[1] ${doi}`;
  };
  const results = await citeAll(['b', 'none', 'a', 'bad'], cite, { limit: 2 });
  assert.equal(
    formatCitations(results, 'ieee'),
    '1. b\n2. a\n\nNo citation for:\n- none: not found; it may be invented\n- bad: doi.org answered 500',
  );
  assert.equal(formatCitations(results.slice(0, 1), 'bibtex'), '```\n[1] b\n```');
  assert.equal(formatCitations([{ text: 'Zed' }, { text: 'Abe' }], 'apa'), 'Abe\n\nZed');

  let time = 0;
  const slow = async (doi) => {
    time += 10;
    return doi;
  };
  const late = await citeAll(['a', 'b'], slow, { limit: 1, budget: 5, now: () => time });
  assert.equal(late[0].text, 'a');
  assert.match(late[1].error, /in time/);
});

test('the cache serves within the TTL, keeps no failure, and drops the least recently used', async () => {
  let time = 0;
  let loads = 0;
  const cached = createCache({ max: 2, now: () => time });
  const get = (key, value = key) => cached(key, 100, async () => (loads++, value));
  await get('a');
  await get('a');
  assert.equal(loads, 1);
  time = 100;
  await get('a');
  assert.equal(loads, 2);
  await get('gone', null);
  await get('gone', null);
  assert.equal(loads, 4);
  await assert.rejects(
    cached('e', 100, async () => Promise.reject(new Error('down'))),
    /down/,
  );
  assert.equal(await get('e'), 'e');
  await get('a');
  await get('c');
  loads = 0;
  await get('a');
  assert.equal(loads, 0);
  await get('e');
  assert.equal(loads, 1);
});

test('citations marked up as HTML come back as Markdown', async () => {
  const fetch = async () => new Response('<i>Cells &amp; panels</i> (Version 7). arXiv.');
  assert.equal(await citeDoi(fetch, '10.1/x', 'apa', opts), '*Cells & panels* (Version 7). arXiv.');
  assert.match(await citeDoi(fetch, '10.1/x', 'ris', opts), /&amp;/);
});

test('lookupDoi asks doi.org when Crossref is out of order', async () => {
  const fetch = async (url) =>
    url.startsWith('https://doi.org/')
      ? Response.json({ title: 'From DataCite', issued: { 'date-parts': [[2020]] } })
      : new Response('', { status: 503 });
  assert.equal((await lookupDoi(fetch, '10.5281/zenodo.1', opts)).title, 'From DataCite');
});

test('a DOI registered without metadata is not reported as invented', async () => {
  const fetch = async (url) =>
    new Response(null, { status: url.startsWith('https://doi.org/') ? 204 : 404 });
  await assert.rejects(citeDoi(fetch, '10.1/x', 'apa', opts), /registered, but without/);
  await assert.rejects(lookupDoi(fetch, '10.1/x', opts), /no readable record/);
});
