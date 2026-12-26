// Scholar MCP server: real papers, verified DOIs and formatted citations for LibreChat.
// Streamable HTTP, stateless: every POST /mcp gets a fresh server and transport.
// Environment: PORT (default 8000), SCHOLAR_MAILTO (optional contact address that OpenAlex
// and Crossref ask polite clients to send; leave unset to send none), OPENALEX_API_KEY
// (optional: without one, OpenAlex shares a small free daily budget per IP address).

import http from 'node:http';
import * as z from 'zod';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import {
  SORTS,
  STYLES,
  citeAll,
  parseDoi,
  RELATIONS,
  lookupDoi,
  formatWork,
  searchArxiv,
  LookupError,
  linkedWorks,
  formatResults,
  searchOpenAlex,
  formatCitations,
  citeWithFallback,
} from './lib.mjs';
import { createCache } from './cache.mjs';

const port = Number(process.env.PORT ?? 8000);
const mailto = process.env.SCHOLAR_MAILTO || undefined;
const opts = {
  mailto,
  openalexKey: process.env.OPENALEX_API_KEY || undefined,
  agent: `LibreChat-Scholar-MCP/1.0${mailto ? ` (mailto:${mailto})` : ''}`,
};
const MAX_BODY = 1024 * 1024;

const MINUTE = 60_000;
/** Search results change slowly; a DOI's record hardly ever. */
const SEARCH_TTL = 30 * MINUTE;
const RECORD_TTL = 24 * 60 * MINUTE;
const cached = createCache();
const through = (name, ttl, load) => (args) =>
  cached(`${name}:${JSON.stringify(args)}`, ttl, () => load(args));

const papers = through('papers', SEARCH_TTL, (args) => searchOpenAlex(fetch, args, opts));
const arxiv = through('arxiv', SEARCH_TTL, (args) => searchArxiv(fetch, args, opts));
const linked = through('linked', SEARCH_TTL, (args) => linkedWorks(fetch, args, opts));
const record = through('record', RECORD_TTL, ({ doi }) => lookupDoi(fetch, doi, opts));
const citation = through('cite', RECORD_TTL, ({ doi, style }) =>
  citeWithFallback(fetch, doi, style, opts),
);
/** DOIs are case-insensitive, so one spelling shares one cache entry. */
const key = (doi) => doi.toLowerCase();

const text = (value) => ({ content: [{ type: 'text', text: value }] });
const failure = (value) => ({ content: [{ type: 'text', text: value }], isError: true });

/** Runs a lookup, turning network trouble into a tool error the model can relay. */
async function run(task) {
  try {
    return await task();
  } catch (error) {
    if (error instanceof LookupError || error?.name === 'TimeoutError') {
      return failure(`The scholarly database could not be reached: ${error.message}`);
    }
    // Node's fetch reports DNS and connection failures as a bare TypeError.
    if (error instanceof TypeError && error.message === 'fetch failed') {
      const host = error.cause?.hostname ?? 'the scholarly database';
      return failure(`${host} could not be reached from this server.`);
    }
    console.error(error);
    return failure('The lookup failed unexpectedly.');
  }
}

const sort = z.enum(Object.keys(SORTS));
const year = z.number().int().min(1800).max(2100).optional();

const invalidDoi = (doi) => `"${doi}" is not a valid DOI (they start with 10.).`;

const LINK_HEADINGS = {
  citing: 'Works that cite',
  references: 'Works cited by',
  related: 'Works on the same topic as',
};

function createServer() {
  const server = new McpServer({ name: 'scholar', version: '1.1.0' });

  server.registerTool(
    'search_papers',
    {
      title: 'Search papers',
      description:
        'Search published scholarly works (OpenAlex: journals, conferences, books, theses) by ' +
        'topic. Returns real papers with authors, year, venue, DOI, citation count, a free ' +
        'full-text link when one exists, and the abstract. Use English keywords for best ' +
        'results. Sort by most_cited for the founding papers of a topic, or by newest for the ' +
        'latest ones. Cite only papers these tools returned.',
      inputSchema: {
        query: z.string().min(2).max(300).describe('Topic or keywords, preferably in English'),
        limit: z.number().int().min(1).max(10).default(5),
        from_year: year.describe('Earliest publication year'),
        to_year: year.describe('Latest publication year'),
        open_access_only: z.boolean().default(false).describe('Only works with free full text'),
        sort: sort.default('relevance'),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    ({ query, limit, from_year, to_year, open_access_only, sort: order }) =>
      run(async () =>
        text(
          formatResults(
            await papers({
              query,
              limit,
              fromYear: from_year,
              toYear: to_year,
              openAccess: open_access_only,
              sort: order,
            }),
          ),
        ),
      ),
  );

  server.registerTool(
    'related_papers',
    {
      title: 'Papers linked to a paper',
      description:
        'Start from one key paper and follow its links: "citing" for newer works that cite it, ' +
        '"references" for the works it cites, "related" for works on the same topic. Sort ' +
        'citing works by newest to see where the topic went, or by most_cited for the ' +
        'influential ones.',
      inputSchema: {
        doi: z.string().min(4).max(300).describe('DOI of the paper to start from'),
        relation: z.enum(RELATIONS).default('citing'),
        limit: z.number().int().min(1).max(10).default(5),
        sort: sort.default('most_cited'),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    ({ doi, relation, limit, sort: order }) =>
      run(async () => {
        const bare = parseDoi(doi);
        if (!bare) {
          return failure(invalidDoi(doi));
        }
        const found = await linked({ doi: key(bare), relation, limit, sort: order });
        if (!found) {
          return failure(`OpenAlex has no paper with DOI ${bare}. Check it with verify_doi.`);
        }
        const heading = `${LINK_HEADINGS[relation]} "${found.title}":`;
        return text(
          found.records.length
            ? `${heading}\n\n${formatResults(found.records)}`
            : `${heading} none listed in OpenAlex.`,
        );
      }),
  );

  server.registerTool(
    'search_arxiv',
    {
      title: 'Search arXiv',
      description:
        'Search arXiv preprints (physics, mathematics, computer science, engineering, ' +
        'quantitative biology and finance, statistics). Returns title, authors, year, arXiv ' +
        'link and abstract. Preprints may not be peer reviewed: say so when citing one.',
      inputSchema: {
        query: z.string().min(2).max(300).describe('Topic or keywords in English'),
        limit: z.number().int().min(1).max(10).default(5),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    ({ query, limit }) => run(async () => text(formatResults(await arxiv({ query, limit })))),
  );

  server.registerTool(
    'verify_doi',
    {
      title: 'Verify a DOI',
      description:
        'Check that a DOI exists and return its official bibliographic record (title, authors, ' +
        'year, journal, volume, pages), whichever agency registered it. Use it before citing any DOI, ' +
        'including one the user supplied; if it is not found, do not cite it.',
      inputSchema: {
        doi: z.string().min(4).max(300).describe('A DOI, doi: URI or https://doi.org/ link'),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    ({ doi }) =>
      run(async () => {
        const bare = parseDoi(doi);
        if (!bare) {
          return failure(invalidDoi(doi));
        }
        const work = await record({ doi: key(bare) });
        return work
          ? text(formatWork(work))
          : failure(`DOI ${bare} does not exist. It may be wrong or invented.`);
      }),
  );

  server.registerTool(
    'cite',
    {
      title: 'Format a citation',
      description:
        'Format the reference for a DOI from its official metadata: BibTeX or RIS for ' +
        'reference managers (Zotero, Mendeley, EndNote), or a reference-list entry in APA, ' +
        'IEEE, Vancouver, Harvard or Chicago style. For more than one DOI use cite_batch.',
      inputSchema: {
        doi: z.string().min(4).max(300),
        style: z.enum(Object.keys(STYLES)).default('apa'),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    ({ doi, style }) =>
      run(async () => {
        const bare = parseDoi(doi);
        if (!bare) {
          return failure(invalidDoi(doi));
        }
        const cited = await citation({ doi: key(bare), style });
        return cited
          ? text(style === 'bibtex' || style === 'ris' ? `\`\`\`\n${cited}\n\`\`\`` : cited)
          : failure(`DOI ${bare} was not found. It may be wrong or invented.`);
      }),
  );

  server.registerTool(
    'cite_batch',
    {
      title: 'Format a reference list',
      description:
        'Format up to 20 DOIs in one call: a reference list in APA, IEEE, Vancouver, Harvard or ' +
        'Chicago style (IEEE and Vancouver numbered in the order given, the others sorted by ' +
        'author), or one BibTeX or RIS block to import. Names every DOI that gave no citation.',
      inputSchema: {
        dois: z.array(z.string().min(4).max(300)).min(1).max(20),
        style: z.enum(Object.keys(STYLES)).default('apa'),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    ({ dois, style }) =>
      run(async () => {
        const unique = [...new Set(dois.map((doi) => key(parseDoi(doi) ?? doi)))];
        const results = await citeAll(unique, async (doi) => {
          if (!parseDoi(doi)) {
            throw new LookupError('not a valid DOI (they start with 10.)');
          }
          return citation({ doi, style });
        });
        const list = formatCitations(results, style);
        return results.some((result) => result.text) ? text(list) : failure(list);
      }),
  );

  return server;
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY) {
        reject(new Error('too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function reply(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(body));
}

const httpServer = http.createServer(async (req, res) => {
  const { pathname } = new URL(req.url ?? '/', 'http://scholar');
  if (pathname === '/health') {
    return reply(res, 200, { ok: true });
  }
  if (pathname !== '/mcp') {
    return reply(res, 404, { error: 'not found' });
  }
  if (req.method !== 'POST') {
    // Stateless: no server-initiated stream and no session to delete.
    return reply(res, 405, {
      jsonrpc: '2.0',
      error: { code: -32000, message: 'Method not allowed.' },
      id: null,
    });
  }
  let body;
  try {
    body = JSON.parse(await readBody(req));
  } catch {
    return reply(res, 400, {
      jsonrpc: '2.0',
      error: { code: -32700, message: 'Parse error' },
      id: null,
    });
  }
  const server = createServer();
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
  res.on('close', () => {
    transport.close();
    server.close();
  });
  try {
    await server.connect(transport);
    await transport.handleRequest(req, res, body);
  } catch (error) {
    console.error(error);
    if (!res.headersSent) {
      reply(res, 500, {
        jsonrpc: '2.0',
        error: { code: -32603, message: 'Internal server error' },
        id: null,
      });
    }
  }
});

httpServer.listen(port, () => console.log(`scholar MCP listening on :${port}`));
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => httpServer.close(() => process.exit(0)));
}
