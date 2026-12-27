import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { transaction } from '../api/store.js';

export class BudgetExhausted extends Error {}

function rupeesInMicros(value) {
  return /^\d+(?:\.\d{1,6})?$/.test(value ?? '') ? Math.round(Number(value) * 1_000_000) : NaN;
}

export function createBudget(pool, env) {
  const scope = env.AI_BUDGET_SCOPE?.trim();
  const required = env.NODE_ENV === 'production' && Boolean(env.SARVAM_API_KEY?.trim());
  const expires = env.AI_BUDGET_EXPIRES_AT || null;
  const ratesValidUntil = env.AI_BUDGET_RATES_VALID_UNTIL || null;
  if (!required && !scope && !env.AI_BUDGET_RUPEES && !env.AI_BUDGET_WARNING_RUPEES && !expires && !ratesValidUntil) return null;
  const limit = rupeesInMicros(env.AI_BUDGET_RUPEES);
  const warning = env.AI_BUDGET_WARNING_RUPEES ? rupeesInMicros(env.AI_BUDGET_WARNING_RUPEES) : null;
  const cutoffValid = value => value === null || (
    z.iso.datetime({ offset: true }).safeParse(value).success && Number.isFinite(Date.parse(value))
  );
  const enabled = Boolean(pool && scope && Number.isSafeInteger(limit) && limit > 0 &&
    (!required || (expires !== null && ratesValidUntil !== null)) &&
    cutoffValid(expires) && cutoffValid(ratesValidUntil) &&
    (warning === null || (Number.isSafeInteger(warning) && warning > 0 && warning < limit)));
  if (!enabled) console.warn('AI spending budget configuration is invalid; provider calls are paused.');

  async function markWarning(client) {
    if (warning === null) return false;
    const { rowCount } = await client.query(`
      UPDATE ai_usage_budget SET warning_logged_at=clock_timestamp()
      WHERE scope=$1 AND warning_logged_at IS NULL AND reserved_microrupees >= $2
    `, [scope, warning]);
    return rowCount === 1;
  }

  function logWarning(warned) {
    if (warned) console.warn(`AI budget reached the configured INR ${warning / 1_000_000} warning (application estimate).`);
  }

  function currentStatus(row) {
    if (row.rates_expired) return 'rates_expired';
    return row.expired || Number(row.spent) >= limit ? 'exhausted' : 'available';
  }

  return {
    async status() {
      if (!enabled) return 'unavailable';
      const { rows: [row] } = await pool.query(`
        SELECT ($2::timestamptz <= clock_timestamp()) AS expired,
               ($3::timestamptz <= clock_timestamp()) AS rates_expired,
               COALESCE((SELECT reserved_microrupees FROM ai_usage_budget WHERE scope=$1), 0) AS spent
      `, [scope, expires, ratesValidUntil]);
      return currentStatus(row);
    },
    async usage() {
      if (!enabled) return { status: 'unavailable' };
      const { rows } = await pool.query(`
        WITH unreconciled AS (
          SELECT operation, count(*) AS requests, sum(reserved_microrupees) AS cost
          FROM ai_usage_reservations WHERE scope=$1 AND reconciled_at IS NULL GROUP BY operation
        )
        SELECT budget.reserved_microrupees AS spent, budget.warning_logged_at,
              ($2::timestamptz <= clock_timestamp()) AS expired,
              ($3::timestamptz <= clock_timestamp()) AS rates_expired, totals.operation, totals.requests,
              totals.input_units, totals.output_units, totals.estimated_microrupees,
              COALESCE(unreconciled.requests, 0) AS unreconciled_requests,
              COALESCE(unreconciled.cost, 0) AS unreconciled_microrupees
        FROM (SELECT $1::text AS scope) configured
        LEFT JOIN ai_usage_budget budget USING (scope)
        LEFT JOIN ai_usage_totals totals USING (scope)
        LEFT JOIN unreconciled ON unreconciled.operation=totals.operation
        ORDER BY totals.operation
      `, [scope, expires, ratesValidUntil]);
      const estimatedMicrorupees = Number(rows[0].spent ?? 0);
      return {
        status: currentStatus(rows[0]),
        limitMicrorupees: limit, estimatedMicrorupees, warningMicrorupees: warning,
        warnedAt: rows[0].warning_logged_at ?? null,
        expiresAt: expires === null ? null : new Date(expires).toISOString(),
        expired: Boolean(rows[0].expired),
        ratesValidUntil: ratesValidUntil === null ? null : new Date(ratesValidUntil).toISOString(),
        ratesExpired: Boolean(rows[0].rates_expired),
        operations: rows.filter(row => row.operation !== null).map(row => ({
          operation: row.operation, requests: Number(row.requests),
          inputUnits: Number(row.input_units), outputUnits: Number(row.output_units),
          estimatedMicrorupees: Number(row.estimated_microrupees),
          unreconciledRequests: Number(row.unreconciled_requests),
          unreconciledMicrorupees: Number(row.unreconciled_microrupees),
        })),
      };
    },
    async reserve(operation, maximum) {
      if (!enabled) throw new BudgetExhausted('AI budget configuration is invalid');
      if (!Number.isSafeInteger(maximum) || maximum < 0) throw new BudgetExhausted('AI reservation estimate is invalid');
      const id = randomUUID();
      const change = await transaction(pool, async client => {
        await client.query('INSERT INTO ai_usage_budget(scope) VALUES ($1) ON CONFLICT DO NOTHING', [scope]);
        const { rows: [row] } = await client.query(`
          UPDATE ai_usage_budget SET reserved_microrupees = reserved_microrupees + $2
          WHERE scope=$1 AND reserved_microrupees + $2 <= $3
            AND ($4::timestamptz IS NULL OR clock_timestamp() < $4)
            AND ($5::timestamptz IS NULL OR clock_timestamp() < $5)
          RETURNING reserved_microrupees
        `, [scope, maximum, limit, expires, ratesValidUntil]);
        if (!row) return null;
        await client.query(`
          INSERT INTO ai_usage_totals(scope,operation,requests,estimated_microrupees)
          VALUES($1,$2,1,$3) ON CONFLICT(scope,operation) DO UPDATE SET
          requests=ai_usage_totals.requests+1,
          estimated_microrupees=ai_usage_totals.estimated_microrupees+EXCLUDED.estimated_microrupees
        `, [scope, operation, maximum]);
        await client.query(`
          INSERT INTO ai_usage_reservations(id,scope,operation,reserved_microrupees)
          VALUES($1,$2,$3,$4)
        `, [id, scope, operation, maximum]);
        return { total: Number(row.reserved_microrupees), warned: await markWarning(client) };
      });
      if (change === null) {
        if (ratesValidUntil !== null && Date.now() >= Date.parse(ratesValidUntil)) {
          throw new BudgetExhausted('AI rates require verification');
        }
        const expired = expires !== null && Date.now() >= Date.parse(expires);
        throw new BudgetExhausted(expired ? 'AI spending window expired' : 'AI spending limit reached');
      }
      logWarning(change.warned);
      if (warning === null) {
        for (const threshold of [70, 85, 95]) {
          if ((change.total - maximum) * 100 < limit * threshold && change.total * 100 >= limit * threshold) {
            console.warn(`AI budget reached ${threshold}% (application estimate).`);
          }
        }
      }
      return async (input, output, estimated = maximum) => {
        if (![input, output, estimated].every(value => Number.isSafeInteger(value) && value >= 0)) return;
        const release = maximum - estimated;
        const reconciled = await transaction(pool, async client => {
          const { rowCount } = await client.query(`
            UPDATE ai_usage_reservations SET reconciled_at=clock_timestamp()
            WHERE id=$1 AND reconciled_at IS NULL
          `, [id]);
          if (!rowCount) return null;
          if (release) await client.query(`
            UPDATE ai_usage_budget SET reserved_microrupees=reserved_microrupees-$2 WHERE scope=$1
          `, [scope, release]);
          await client.query(`
            UPDATE ai_usage_totals SET input_units=input_units+$3, output_units=output_units+$4,
              estimated_microrupees=estimated_microrupees-$5 WHERE scope=$1 AND operation=$2
          `, [scope, operation, input, output, release]);
          return { warned: release < 0 && await markWarning(client) };
        });
        if (reconciled && release < 0) console.warn('AI usage exceeded its reservation; the ledger has reconciled the difference.');
        logWarning(reconciled?.warned);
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
