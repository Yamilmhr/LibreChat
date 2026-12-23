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
  STYLES,
  citeDoi,
  parseDoi,
  lookupDoi,
  formatWork,
  searchArxiv,
  LookupError,
  formatResults,
  searchOpenAlex,
} from './lib.mjs';

const port = Number(process.env.PORT ?? 8000);
const mailto = process.env.SCHOLAR_MAILTO || undefined;
const opts = {
  mailto,
  openalexKey: process.env.OPENALEX_API_KEY || undefined,
  agent: `LibreChat-Scholar-MCP/1.0${mailto ? ` (mailto:${mailto})` : ''}`,
};
const MAX_BODY = 1024 * 1024;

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

const year = z.number().int().min(1800).max(2100).optional();

function createServer() {
  const server = new McpServer({ name: 'scholar', version: '1.0.0' });

  server.registerTool(
    'search_papers',
    {
      title: 'Search papers',
      description:
        'Search published scholarly works (OpenAlex: journals, conferences, books, theses) by ' +
        'topic. Returns real papers with authors, year, venue, DOI, citation count, a free ' +
        'full-text link when one exists, and the abstract. Use English keywords for best ' +
        'results. Cite only papers this tool or verify_doi returned.',
      inputSchema: {
        query: z.string().min(2).max(300).describe('Topic or keywords, preferably in English'),
        limit: z.number().int().min(1).max(10).default(5),
        from_year: year.describe('Earliest publication year'),
        to_year: year.describe('Latest publication year'),
        open_access_only: z.boolean().default(false).describe('Only works with free full text'),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    ({ query, limit, from_year, to_year, open_access_only }) =>
      run(async () =>
        text(
          formatResults(
            await searchOpenAlex(
              fetch,
              { query, limit, fromYear: from_year, toYear: to_year, openAccess: open_access_only },
              opts,
            ),
          ),
        ),
      ),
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
    ({ query, limit }) =>
      run(async () => text(formatResults(await searchArxiv(fetch, { query, limit }, opts)))),
  );

  server.registerTool(
    'verify_doi',
    {
      title: 'Verify a DOI',
      description:
        'Check that a DOI exists and return its real bibliographic record from Crossref ' +
        '(title, authors, year, journal, volume, pages). Use it before citing any DOI, ' +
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
          return failure(`"${doi}" is not a valid DOI (they start with 10.).`);
        }
        const work = await lookupDoi(fetch, bare, opts);
        return work
          ? text(formatWork(work))
          : failure(`DOI ${bare} was not found in Crossref. It may be wrong or invented.`);
      }),
  );

  server.registerTool(
    'cite',
    {
      title: 'Format a citation',
      description:
        'Format the reference for a DOI from its official metadata: BibTeX or RIS for ' +
        'reference managers (Zotero, Mendeley, EndNote), or a reference-list entry in APA, ' +
        'IEEE, Vancouver, Harvard or Chicago style.',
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
          return failure(`"${doi}" is not a valid DOI (they start with 10.).`);
        }
        const citation = await citeDoi(fetch, bare, style, opts);
        return citation
          ? text(style === 'bibtex' || style === 'ris' ? `\`\`\`\n${citation}\n\`\`\`` : citation)
          : failure(`DOI ${bare} was not found. It may be wrong or invented.`);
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
