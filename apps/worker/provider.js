import { BudgetExhausted, sarvamRates } from './budget.js';

const providers = {
  sarvam: {
    endpoint: 'https://api.sarvam.ai/v2/chat/completions',
    model: 'sarvam-105b-conversations',
    key: 'SARVAM_API_KEY',
  },
  groq: {
    endpoint: 'https://api.groq.com/openai/v1/chat/completions',
    model: 'openai/gpt-oss-20b',
    moderation: 'openai/gpt-oss-safeguard-20b',
    key: 'GROQ_API_KEY',
  },
  gemini: {
    endpoint: 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions',
    model: 'gemini-3.1-flash-lite',
    key: 'GEMINI_API_KEY',
  },
};

export class InvalidAIOutput extends Error {}
export class ProviderUnavailable extends Error {
  constructor(reason) {
    super(reason);
    this.reason = reason;
  }
}

export function boundedInteger(value, fallback, min, max) {
  const number = Number(value);
  return value !== '' && Number.isInteger(number) && number >= min && number <= max ? number : fallback;
}

const quotaScript = `
local wait = 0
local reserve = tonumber(ARGV[1])
for idx = 1, 4 do
  local current = tonumber(redis.call('GET', KEYS[idx]) or '0')
  local charge = idx < 3 and 1 or reserve
  if current + charge > tonumber(ARGV[idx + 1]) then
    wait = math.max(wait, tonumber(ARGV[idx + 5]))
  end
end
if wait > 0 then return wait end
for idx = 1, 4 do
  local charge = idx < 3 and 1 or reserve
  if redis.call('INCRBY', KEYS[idx], charge) == charge then
    redis.call('EXPIRE', KEYS[idx], ARGV[idx + 5])
  end
end
return 0
`;

const releaseScript = `
for idx = 1, #KEYS do
  local value = redis.call('GET', KEYS[idx])
  if value then redis.call('DECRBY', KEYS[idx], math.min(tonumber(value), tonumber(ARGV[1]))) end
end
`;

function readEndpoint(base, fallback) {
  if (!base) return fallback;
  const url = URL.parse(base);
  if (!url || !url.hostname || url.username || url.password || url.search || url.hash) return null;
  const localHttp = url.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname);
  if (url.protocol !== 'https:' && !localHttp) return null;
  url.pathname = url.pathname.replace(/\/+$/, '') + '/chat/completions';
  return url;
}

export function createProvider({ redis, env = process.env, request = fetch, budget }) {
  const name = env.AI_PROVIDER || (env.GROQ_API_KEY ? 'groq' : env.GEMINI_API_KEY ? 'gemini' : env.SARVAM_API_KEY ? 'sarvam' : '');
  const settings = Object.hasOwn(providers, name) ? providers[name] : null;
  const key = settings && (name === 'sarvam' ? env.SARVAM_API_KEY : env.AI_API_KEY || env[settings.key])?.trim();
  const endpoint = settings && readEndpoint(name === 'sarvam' ? '' : env.AI_BASE_URL, settings.endpoint);
  const enabled = Boolean(key && endpoint);
  if (!enabled && (name || env.AI_API_KEY || env.AI_BASE_URL)) {
    console.warn('AI disabled because its configuration is incomplete or invalid.');
  }
  const model = env.AI_MODEL || settings?.model;
  const moderation = env.AI_MODERATION_MODEL || settings?.moderation || model;
  const limitsFor = (safety) => {
    const separateSafety = safety && moderation !== model;
    const config = separateSafety ? 'AI_MODERATION' : 'AI';
    const groq = name === 'groq';
    return [
      boundedInteger(env[config + '_REQUESTS_PER_MINUTE'], groq ? (separateSafety ? 3 : 10) : 10, 1, 10000),
      boundedInteger(env[config + '_REQUESTS_PER_DAY'], 100, 1, 1000000),
      boundedInteger(env[config + '_TOKENS_PER_MINUTE'], groq && separateSafety ? 2000 : 8000, 128, 10000000),
      boundedInteger(env[config + '_TOKENS_PER_DAY'], 200000, 128, 100000000),
    ];
  };

  return {
    enabled,
    name,
    id: [name, model, moderation].join('-'),
    async json(system, payload, { maxTokens = 400, safety = false, schema, operation = 'ask' } = {}) {
      if (!enabled) throw new Error('AI provider is not configured');
      const activeModel = safety ? moderation : model;
      const scope = `${name}:${activeModel}`;
      const pauseKey = `ai:${scope}:paused`;
      if (await redis.get(pauseKey)) throw new ProviderUnavailable('AI provider is temporarily throttled');
      const content = JSON.stringify(payload);
      const now = Math.floor(Date.now() / 1000);
      const minute = Math.floor(now / 60);
      const day = Math.floor(now / 86400);
      const minuteTtl = 60 - now % 60;
      const dayTtl = 86400 - now % 86400;
      const keys = [
        `ai:${scope}:req:m:${minute}`,
        `ai:${scope}:req:d:${day}`,
        `ai:${scope}:token:m:${minute}`,
        `ai:${scope}:token:d:${day}`,
      ];
      // Reserve conservatively before calling, then release unused tokens when usage is supplied.
      const schemaBytes = schema ? Buffer.byteLength(JSON.stringify(schema)) : 0;
      const reserve = Buffer.byteLength(system) + Buffer.byteLength(content) + schemaBytes + maxTokens + 128;
      const wait = await redis.eval(quotaScript, 4, ...keys, reserve, ...limitsFor(safety), minuteTtl, dayTtl, minuteTtl, dayTtl);
      if (wait > 0) throw new ProviderUnavailable('AI quota exhausted (local request or token limit)');
      let record;
      const rates = budget && sarvamRates(env, activeModel);
      if (budget) {
        if (!rates || name !== 'sarvam') throw new BudgetExhausted('Missing verified model price');
        record = await budget.reserve(operation, Math.ceil(reserve * rates.input + maxTokens * rates.output));
      }
      const response = await request(endpoint, {
        method: 'POST',
        headers: {
          ...(name === 'sarvam' ? { 'api-subscription-key': key } : { Authorization: `Bearer ${key}` }),
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model: activeModel,
          messages: [{ role: 'system', content: system }, { role: 'user', content }],
          response_format: name === 'sarvam' && schema
            ? { type: 'json_schema', json_schema: { name: 'match_enrichment', strict: true, schema } }
            : { type: 'json_object' },
          ...(name === 'sarvam'
            ? { max_tokens: maxTokens, ...(activeModel === 'sarvam-105b' ? { reasoning_effort: null } : {}) }
            : { max_completion_tokens: maxTokens }),
          temperature: safety ? 0 : 0.3,
          ...(name === 'groq' && activeModel.startsWith('openai/gpt-oss') ? { reasoning_effort: 'low' } : {}),
        }),
        redirect: 'error',
        signal: AbortSignal.timeout(safety ? 7000 : 12000),
      });
      if (response.status === 429 || (name === 'sarvam' && response.status === 402)) {
        const rawDelay = response.headers.get('retry-after');
        const seconds = boundedInteger(rawDelay ?? '', response.status === 402 ? 3600 : 60, 1, 86400);
        await redis.set(pauseKey, '1', 'EX', seconds).catch(() => {});
      }
      if (!response.ok) throw new ProviderUnavailable(`provider HTTP ${response.status}`);
      let value;
      try {
        value = await response.json();
      } catch (error) {
        if (!(error instanceof SyntaxError)) throw error;
        throw new InvalidAIOutput('AI provider returned an invalid response body');
      }
      const tokens = value?.usage?.total_tokens;
      if (Number.isSafeInteger(tokens) && tokens > 0 && tokens < reserve) {
        // An expired window must never be recreated by a late provider response.
        await redis.eval(releaseScript, 2, ...keys.slice(2), reserve - tokens).catch(() => {});
      }
      const input = value?.usage?.prompt_tokens;
      const output = value?.usage?.completion_tokens;
      if (record && Number.isSafeInteger(input) && input >= 0 && Number.isSafeInteger(output) && output >= 0) {
        await record(input, output, Math.ceil(input * rates.input + output * rates.output)).catch(() => {});
      }
      const completion = value?.choices?.[0];
      if (completion?.finish_reason !== 'stop' || typeof completion.message?.content !== 'string') {
        throw new InvalidAIOutput('AI provider returned an incomplete response');
      }
      try {
        return JSON.parse(completion.message.content);
      } catch {
        throw new InvalidAIOutput('AI provider returned invalid structured content');
      }
    },
  };
}
