import { applyDelivery, randomOutcome } from '../api/cricket.js';
import { outcomeOf, selectCommentary } from './facts.js';

const batchSize = 12;
const refillAt = 5;
const policy = 'Select 12 varied cricket reactions in order. Rows are outcome, runs, total, wickets, target. Use 0, 1 or 2 for each. Return JSON reactions.';

export function createAdvanceBuffer(provider, continuousSince = null) {
  // Only the simulator owns this buffer. No future outcome enters Redis, an API or the scorebook.
  let queued = [];
  let preparing = false;
  let retryAt = 0;

  async function refill(committed) {
    if (preparing || queued.length > refillAt || Date.now() < retryAt) return;
    preparing = true;
    try {
      const tail = queued.at(-1) ?? committed;
      const batch = [];
      let state = tail.state;
      for (let index = 0; index < batchSize; index++) {
        const outcome = randomOutcome();
        const ball = applyDelivery(state, outcome);
        state = ball.state;
        batch.push({ seq: tail.seq + index + 1, outcome, state, ball });
      }
      queued.push(...batch);
      const balls = batch.map(({ ball }) => {
        const card = ball.state.scorecards[ball.innings - 1];
        return [outcomeOf(ball), ball.runs, card.runs, card.wickets, ball.state.target];
      });
      const response = await provider.json(policy, { balls }, {
        operation: 'commentary',
        maxTokens: 96,
        schema: {
          type: 'object', required: ['reactions'], additionalProperties: false,
          properties: { reactions: {
            type: 'array', minItems: batchSize, maxItems: batchSize,
            items: { type: 'integer', enum: [0, 1, 2] },
          } },
        },
      });
      const choices = response?.reactions;
      if (!Array.isArray(choices) || choices.length !== batchSize ||
          !choices.every(choice => Number.isInteger(choice) && choice >= 0 && choice <= 2)) {
        throw new Error('Invalid advance commentary');
      }
      batch.forEach((entry, index) => { entry.choice = choices[index]; });
    } catch {
      retryAt = Date.now() + 30000;
      console.warn('Advance commentary unavailable. Scoring continues with verified match data.');
    } finally {
      preparing = false;
    }
  }

  return {
    next(seq) {
      if (queued[0]?.seq !== seq) {
        queued = [];
        return null;
      }
      const entry = queued[0];
      return { outcome: entry.outcome, commentary: ball => selectCommentary(ball, entry.choice) };
    },
    committed(ball) {
      if (continuousSince && !(Date.parse(ball.createdAt) >= Date.parse(continuousSince))) return;
      if (queued[0]?.seq === ball.seq) queued.shift();
      else queued = [];
      return refill(ball);
    },
  };
}
