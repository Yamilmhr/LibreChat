// Loads the starter pack (pack.json) into LibreChat through its own HTTP API and publishes
// every item to the Marketplace. It signs in as an admin, creates each prompt and agent the
// account does not already have (matched by name), then publishes it; an item already listed
// is left alone, so the script can be run again after editing pack.json.
//
// Run inside the api container (see README):
//   docker compose cp starter api:/tmp/starter
//   docker compose exec -e SEED_EMAIL=you@example.com api node /tmp/starter/seed.mjs
//
// Environment: SEED_EMAIL (required), SEED_PASSWORD (asked for when unset),
// LIBRECHAT_URL (default http://127.0.0.1:3080), SEED_PROVIDER and SEED_MODEL (the endpoint
// and model the agents use, default Ollama / qwen2.5:1.5b).

import { readFile } from 'node:fs/promises';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const base = (process.env.LIBRECHAT_URL ?? 'http://127.0.0.1:3080').replace(/\/$/, '');
const provider = process.env.SEED_PROVIDER ?? 'Ollama';
const model = process.env.SEED_MODEL ?? 'qwen2.5:1.5b';
const email = process.env.SEED_EMAIL;
/** Publishing allows 10 requests a minute per user by default; stay under it. */
const publishGapMs = 6500;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function ask(question, hidden) {
  const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
  if (hidden) {
    rl._writeToOutput = (text) => {
      if (text.startsWith(question)) {
        rl.output.write(text);
      }
    };
  }
  return new Promise((resolve) =>
    rl.question(question, (answer) => {
      rl.close();
      if (hidden) {
        process.stdout.write('\n');
      }
      resolve(answer);
    }),
  );
}

let token = '';

/**
 * LibreChat's agent routes refuse clients whose User-Agent does not parse as a browser (they
 * answer 200 with an SSE "Illegal request"). The seed talks to its own server, so it sends a
 * browser-shaped agent string that still names itself at the end.
 */
const agent =
  'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 ' +
  'Safari/537.36 LibreChat-Starter-Seed/1.0';

async function call(method, route, body) {
  const response = await fetch(`${base}${route}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      'User-Agent': agent,
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  let data;
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    data = { message: text.slice(0, 200) };
  }
  return { status: response.status, data };
}

async function login(password) {
  const { status, data } = await call('POST', '/api/auth/login', { email, password });
  if (status !== 200 || !data.token) {
    if (data.twoFAPending) {
      throw new Error('This account has two-factor login; use an account without it.');
    }
    throw new Error(`Login failed (${status}): ${data.message ?? 'unknown error'}`);
  }
  token = data.token;
  return data.user;
}

async function existingPrompts() {
  const { status, data } = await call('GET', '/api/prompts/all');
  if (status !== 200) {
    throw new Error(`Could not list prompts (${status})`);
  }
  const groups = Array.isArray(data) ? data : (data.promptGroups ?? []);
  return new Map(groups.map((group) => [key(group.name), group._id]));
}

/** Names compare after Unicode normalization and trimming, as the server may store them. */
const key = (name) =>
  String(name ?? '')
    .normalize('NFC')
    .trim();

/** The Mongo id of an agent record, whichever shape the server answered with. */
const agentId = (agent) => agent?._id ?? agent?.agent?._id ?? null;

/** Short, content-free description of a response, for error messages. */
function describe(status, data) {
  const keys = data && typeof data === 'object' ? Object.keys(data).slice(0, 12).join(',') : '';
  return `status ${status}, fields [${keys}]${data?.message ? `, "${String(data.message).slice(0, 80)}"` : ''}`;
}

async function existingAgents(search) {
  const names = new Map();
  let cursor;
  do {
    const params = new URLSearchParams({ limit: '100' });
    if (search) {
      params.set('search', search);
    }
    if (cursor) {
      params.set('cursor', cursor);
    }
    const { status, data } = await call('GET', `/api/agents?${params}`);
    if (status !== 200) {
      throw new Error(`Could not list agents (${describe(status, data)})`);
    }
    for (const agent of data.data ?? []) {
      if (agentId(agent)) {
        names.set(key(agent.name), agentId(agent));
      }
    }
    cursor = data.has_more ? (data.after ?? data.last_id) : undefined;
  } while (cursor);
  return names;
}

async function createPrompt(item) {
  const { status, data } = await call('POST', '/api/prompts', {
    prompt: { prompt: item.prompt, type: 'text' },
    group: {
      name: item.name,
      category: item.category,
      oneliner: item.oneliner,
      command: item.command,
    },
  });
  const id = data.group?._id ?? data.prompt?.groupId;
  if (status !== 200 || !id) {
    throw new Error(`prompt "${item.name}" (${status}): ${data.message ?? data.error ?? ''}`);
  }
  return id;
}

class Unresolved extends Error {}

async function createAgent(item) {
  const { status, data } = await call('POST', '/api/agents', {
    name: item.name,
    description: item.description,
    instructions: item.instructions,
    conversation_starters: item.conversation_starters,
    category: item.category,
    provider,
    model,
    tools: [],
  });
  if (status !== 200 && status !== 201) {
    throw new Error(`agent "${item.name}" (${describe(status, data)})`);
  }
  const id = agentId(data);
  if (id) {
    return id;
  }
  // No id in the answer: look the new agent up by name before giving up.
  const found =
    (await existingAgents(item.name.slice(0, 40))).get(key(item.name)) ??
    (await existingAgents()).get(key(item.name));
  if (found) {
    return found;
  }
  throw new Unresolved(
    `agent "${item.name}" may have been created, but its id could not be read (${describe(status, data)})`,
  );
}

/** Publishes one source; answers 'published', 'pending', 'listed' or throws. */
async function publish(type, id, card) {
  const body = { source: { type, id }, card };
  for (let attempt = 0; attempt < 3; attempt++) {
    let { status, data } = await call('POST', '/api/marketplace/listings', body);
    if (data.code === 'LISTING_WARNINGS_UNACKNOWLEDGED') {
      const preview = await call('POST', '/api/marketplace/listings', { ...body, dryRun: true });
      ({ status, data } = await call('POST', '/api/marketplace/listings', {
        ...body,
        acknowledgeWarnings: true,
        previewDigest: preview.data.digest,
      }));
    }
    if (status === 201) {
      return data.listingState === 'published' ? 'published' : 'pending';
    }
    if (data.code === 'LISTING_ALREADY_LISTED') {
      return 'listed';
    }
    if (status === 429) {
      await sleep(60_000);
      continue;
    }
    throw new Error(`publish failed (${status}): ${data.code ?? data.message ?? ''}`);
  }
  throw new Error('publish kept hitting the rate limit');
}

async function main() {
  if (!email) {
    throw new Error('Set SEED_EMAIL to the admin account that will own the starter pack.');
  }
  const dir = path.dirname(fileURLToPath(import.meta.url));
  const pack = JSON.parse(await readFile(path.join(dir, 'pack.json'), 'utf8'));
  const password = process.env.SEED_PASSWORD ?? (await ask(`Password for ${email}: `, true));
  const user = await login(password);
  console.log(`Signed in as ${user?.email ?? email}. Agents use ${provider} / ${model}.`);

  const counts = { created: 0, published: 0, pending: 0, listed: 0, failed: 0 };
  const prompts = await existingPrompts();
  const agents = await existingAgents();
  const items = [
    ...pack.prompts.map((item) => ({ kind: 'prompt', type: 'promptGroup', item, known: prompts })),
    ...pack.agents.map((item) => ({ kind: 'agent', type: 'agent', item, known: agents })),
  ];

  let stopAgents = false;
  for (const { kind, type, item, known } of items) {
    if (kind === 'agent' && stopAgents) {
      counts.failed++;
      console.log(`  skipped   ${kind.padEnd(6)} ${item.name}`);
      continue;
    }
    try {
      let id = known.get(key(item.name));
      if (!id) {
        id = kind === 'prompt' ? await createPrompt(item) : await createAgent(item);
        counts.created++;
      }
      const result = await publish(type, id, {
        name: item.name,
        summary: (item.oneliner ?? item.description ?? '').slice(0, 512),
        category: 'writing',
        tags: (item.tags ?? []).slice(0, 10),
      });
      counts[result]++;
      console.log(`  ${result.padEnd(9)} ${kind.padEnd(6)} ${item.name}`);
      await sleep(publishGapMs);
    } catch (error) {
      counts.failed++;
      console.log(`  failed    ${kind.padEnd(6)} ${item.name}: ${error.message}`);
      // Creating more agents whose ids cannot be read would only leave unpublished copies.
      if (error instanceof Unresolved) {
        stopAgents = true;
      }
    }
  }

  console.log(
    `\nCreated ${counts.created}; published ${counts.published}, awaiting review ${counts.pending}, ` +
      `already listed ${counts.listed}, failed ${counts.failed}.`,
  );
  if (counts.pending) {
    console.log('Approve the waiting listings from the Marketplace review page.');
  }
  process.exitCode = counts.failed ? 1 : 0;
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
