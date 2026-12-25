import type { TSpendResponse } from 'librechat-data-provider';
import type { Model } from 'mongoose';
import type { ITransaction } from '~/schema/transaction';

const dayMs = 24 * 60 * 60 * 1000;

type Cell = { _id: string; credits: number };
type Row = { _id: string | null; credits: number; tokens: number };
type Facets = { cells: Cell[]; models: Row[] };

export interface SpendMethods {
  /** What one user spent in the last `days` days. Hours are counted in `timeZone`. */
  getSpend(input: {
    userId: string;
    days: number;
    timeZone: string;
    now?: Date;
  }): Promise<TSpendResponse>;
}

export function createSpendMethods(mongoose: typeof import('mongoose')): SpendMethods {
  async function getSpend({
    userId,
    days,
    timeZone,
    now = new Date(),
  }: Parameters<SpendMethods['getSpend']>[0]): Promise<TSpendResponse> {
    const Transaction = mongoose.models.Transaction as Model<ITransaction>;
    /** Spend is stored as negative credits. */
    const credits = { $sum: { $multiply: [{ $ifNull: ['$tokenValue', 0] }, -1] } };
    const [found] = await Transaction.aggregate<Facets>([
      {
        $match: {
          user: new mongoose.Types.ObjectId(userId),
          tokenType: { $in: ['prompt', 'completion'] },
          createdAt: { $gt: new Date(now.getTime() - days * dayMs), $lte: now },
        },
      },
      {
        $facet: {
          cells: [
            {
              $group: {
                _id: { $dateToString: { format: '%w-%H', date: '$createdAt', timezone: timeZone } },
                credits,
              },
            },
          ],
          models: [
            {
              $group: {
                _id: { $ifNull: ['$model', null] },
                credits,
                tokens: { $sum: { $abs: { $ifNull: ['$rawAmount', 0] } } },
              },
            },
            { $sort: { credits: -1, _id: 1 } },
          ],
        },
      },
    ]);

    const heatmap = Array.from({ length: 7 }, () => Array<number>(24).fill(0));
    for (const cell of found?.cells ?? []) {
      /** Weekdays come 1 to 7 from Sunday. */
      const [day, hour] = cell._id.split('-').map(Number);
      heatmap[day - 1][hour] = Math.max(0, cell.credits);
    }
    const models = (found?.models ?? []).map(({ _id, credits, tokens }) => ({
      model: _id,
      credits,
      tokens,
    }));
    return {
      days,
      heatmap,
      models,
      total: models.reduce((sum, row) => sum + row.credits, 0),
    };
  }

  return { getSpend };
}
