import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import type { IMessage } from '..';
import { createMessageMethods } from './message';
import { createModels } from '../models';

jest.mock('~/config/winston', () => ({
  error: jest.fn(),
  warn: jest.fn(),
  info: jest.fn(),
  debug: jest.fn(),
}));

let server: InstanceType<typeof MongoMemoryServer>;
let Message: mongoose.Model<IMessage>;
let getMessageTurn: ReturnType<typeof createMessageMethods>['getMessageTurn'];

beforeAll(async () => {
  server = await MongoMemoryServer.create();
  await mongoose.connect(server.getUri(), { autoIndex: false });
  Message = createModels(mongoose).Message as mongoose.Model<IMessage>;
  ({ getMessageTurn } = createMessageMethods(mongoose));
}, 60_000);

afterAll(async () => {
  await mongoose.disconnect();
  await server?.stop();
}, 60_000);

beforeEach(async () => {
  await Message.deleteMany({});
  await Message.create([
    {
      messageId: 'question-1',
      parentMessageId: '00000000-0000-0000-0000-000000000000',
      conversationId: 'convo-1',
      user: 'owner-1',
      isCreatedByUser: true,
      text: 'What is a solar cell?',
    },
    {
      messageId: 'reply-1',
      parentMessageId: 'question-1',
      conversationId: 'convo-1',
      user: 'owner-1',
      isCreatedByUser: false,
      text: '',
      content: [{ type: 'text', text: 'It turns light into electricity.' }],
      endpoint: 'Ollama',
      model: 'qwen2.5:1.5b',
    },
  ]);
});

const ids = {
  user: 'owner-1',
  conversationId: 'convo-1',
  messageId: 'reply-1',
  parentMessageId: 'question-1',
};

describe('getMessageTurn', () => {
  it('reads a reply and its question as plain values', async () => {
    const turn = await getMessageTurn(ids);

    expect(turn).toEqual({
      request: {
        text: 'What is a solar cell?',
        content: undefined,
        endpoint: undefined,
        model: undefined,
      },
      response: {
        text: '',
        content: [{ type: 'text', text: 'It turns light into electricity.' }],
        endpoint: 'Ollama',
        model: 'qwen2.5:1.5b',
      },
    });
  });

  it("does not read another user's messages", async () => {
    expect(await getMessageTurn({ ...ids, user: 'someone-else' })).toBeNull();
  });

  it('needs the named parent to be the question the reply answered', async () => {
    await Message.create({
      messageId: 'question-2',
      parentMessageId: 'reply-1',
      conversationId: 'convo-1',
      user: 'owner-1',
      isCreatedByUser: true,
      text: 'Another question',
    });

    expect(await getMessageTurn({ ...ids, parentMessageId: 'question-2' })).toBeNull();
    expect(await getMessageTurn({ ...ids, messageId: 'question-1' })).toBeNull();
  });

  it('skips a failed reply', async () => {
    await Message.updateOne({ messageId: 'reply-1' }, { $set: { error: true } });

    expect(await getMessageTurn(ids)).toBeNull();
  });

  it('never reads a turn that holds private text', async () => {
    await Message.updateOne({ messageId: 'question-1' }, { $set: { privateText: 'secret' } });

    expect(await getMessageTurn(ids)).toBeNull();
  });

  it('answers null for missing ids instead of querying', async () => {
    expect(await getMessageTurn({ ...ids, messageId: '' })).toBeNull();
  });
});
