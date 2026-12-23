import test from 'node:test';
import assert from 'node:assert/strict';
import {
  citeDoi,
  parseDoi,
  lookupDoi,
  searchArxiv,
  formatResults,
  searchOpenAlex,
  rebuildAbstract,
} from './lib.mjs';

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
    { title: 'T', authors: 'A', year: 2020, venue: 'V', doi: '10.1/x', citations: 3, abstract: 'B' },
  ]);
  assert.match(out, /^1\. \*\*T\*\*/);
  assert.match(out, /DOI: https:\/\/doi\.org\/10\.1\/x/);
  assert.match(formatResults([]), /No results/);
});
