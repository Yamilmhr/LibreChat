import express from 'express';
import request from 'supertest';
import type { NextFunction, Request, Response } from 'express';
import type { TSpendResponse } from 'librechat-data-provider';
import { createSpendHandler } from './spend';

jest.mock('@librechat/data-schemas', () => ({ logger: { error: jest.fn() } }));

const spend: TSpendResponse = { days: 30, heatmap: [], models: [], total: 0 };
const getSpend = jest.fn();

function app(user?: { id: string }) {
  const server = express();
  server.use((req: Request, _res: Response, next: NextFunction) => {
    Object.assign(req, { user });
    next();
  });
  server.get('/usage', createSpendHandler({ getSpend }) as unknown as express.RequestHandler);
  return server;
}

describe('createSpendHandler', () => {
  beforeEach(() => getSpend.mockReset().mockResolvedValue(spend));

  it("reads the signed-in user's spend, whoever the request names", async () => {
    const response = await request(app({ id: 'sara' })).get(
      '/usage?days=7&timeZone=Asia/Tehran&userId=omid&user=omid',
    );
    expect(response.status).toBe(200);
    expect(response.body).toEqual(spend);
    expect(getSpend).toHaveBeenCalledWith({ userId: 'sara', days: 7, timeZone: 'Asia/Tehran' });
  });

  it('covers 30 days in UTC when nothing is asked', async () => {
    await request(app({ id: 'sara' })).get('/usage');
    expect(getSpend).toHaveBeenCalledWith({ userId: 'sara', days: 30, timeZone: 'UTC' });
  });

  it.each(['days=0', 'days=365', 'days=x', 'days=7&days=30', 'timeZone=Nowhere/Here'])(
    'refuses %s',
    async (query) => {
      const response = await request(app({ id: 'sara' })).get(`/usage?${query}`);
      expect(response.status).toBe(400);
      expect(getSpend).not.toHaveBeenCalled();
    },
  );

  it('refuses a request without a user', async () => {
    expect((await request(app()).get('/usage')).status).toBe(401);
    expect(getSpend).not.toHaveBeenCalled();
  });

  it('answers a failure without saying what failed', async () => {
    getSpend.mockRejectedValue(new Error('secret query'));
    const response = await request(app({ id: 'sara' })).get('/usage');
    expect(response.status).toBe(500);
    expect(response.text).not.toContain('secret');
  });
});
