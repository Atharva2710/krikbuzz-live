import { transaction } from '../api/store.js';

export class BudgetExhausted extends Error {}

export function createBudget(pool, env) {
  const scope = env.AI_BUDGET_SCOPE;
  const limit = Number(env.AI_BUDGET_RUPEES) * 1_000_000;
  const required = env.NODE_ENV === 'production' && Boolean(env.SARVAM_API_KEY?.trim());
  if (!required && !scope && !env.AI_BUDGET_RUPEES) return null;
  const enabled = Boolean(pool && scope && Number.isSafeInteger(limit) && limit > 0);
  if (!enabled) console.warn('AI spending budget configuration is invalid; provider calls are paused.');

  return {
    async status() {
      if (!enabled) return 'unavailable';
      const { rows: [row] } = await pool.query('SELECT reserved_microrupees FROM ai_usage_budget WHERE scope=$1', [scope]);
      return Number(row?.reserved_microrupees ?? 0) >= limit ? 'exhausted' : 'available';
    },
    async reserve(operation, maximum) {
      if (!enabled) throw new BudgetExhausted('AI budget configuration is invalid');
      const change = await transaction(pool, async client => {
        await client.query('INSERT INTO ai_usage_budget(scope) VALUES ($1) ON CONFLICT DO NOTHING', [scope]);
        const { rows: [row] } = await client.query(`
          UPDATE ai_usage_budget SET reserved_microrupees = reserved_microrupees + $2
          WHERE scope=$1 AND reserved_microrupees + $2 <= $3
          RETURNING reserved_microrupees
        `, [scope, maximum, limit]);
        if (!row) return null;
        await client.query(`
          INSERT INTO ai_usage_totals(scope,operation,requests,estimated_microrupees)
          VALUES($1,$2,1,$3) ON CONFLICT(scope,operation) DO UPDATE SET
          requests=ai_usage_totals.requests+1,
          estimated_microrupees=ai_usage_totals.estimated_microrupees+EXCLUDED.estimated_microrupees
        `, [scope, operation, maximum]);
        return Number(row.reserved_microrupees);
      });
      if (change === null) {
        console.warn('AI hard spending limit reached; provider calls are paused.');
        throw new BudgetExhausted('AI spending limit reached');
      }
      for (const threshold of [70, 85, 95]) {
        if ((change - maximum) * 100 < limit * threshold && change * 100 >= limit * threshold) {
          console.warn(`AI budget reached ${threshold}% (application estimate).`);
        }
      }
      return async (input, output, estimated = maximum) => {
        const release = maximum - estimated;
        if (release < 0) console.warn('AI usage exceeded its reservation; the ledger is reconciling the difference.');
        await transaction(pool, async client => {
          if (release) await client.query(`
            UPDATE ai_usage_budget SET reserved_microrupees=reserved_microrupees-$2 WHERE scope=$1
          `, [scope, release]);
          await client.query(`
            UPDATE ai_usage_totals SET input_units=input_units+$3, output_units=output_units+$4,
              estimated_microrupees=estimated_microrupees-$5 WHERE scope=$1 AND operation=$2
          `, [scope, operation, input, output, release]);
        });
      };
    },
  };
}

export function sarvamRates(env, activeModel) {
  if (!['sarvam-105b', 'sarvam-105b-conversations'].includes(activeModel)) return null;
  const input = Number(env.AI_BUDGET_TEXT_INPUT_PER_MILLION);
  const output = Number(env.AI_BUDGET_TEXT_OUTPUT_PER_MILLION);
  if (!(input > 0 && output > 0 && input <= 100000 && output <= 100000)) return null;
  return { input, output };
}
