import { expect, it, vi } from 'vitest';
import { createBudget } from '../../apps/worker/budget.js';
import { createProvider } from '../../apps/worker/provider.js';
import { createAI } from '../../apps/api/ai.js';
import { createVoice } from '../../apps/api/voice.js';

const env = { AI_PROVIDER: 'sarvam', SARVAM_API_KEY: 'fixture-key' };

it('uses Sarvam authentication and the v2 structured-output token limit', async () => {
  const redis = { get: vi.fn().mockResolvedValue(null), eval: vi.fn().mockResolvedValue(0) };
  const request = vi.fn().mockResolvedValue(Response.json({
    usage: { total_tokens: 20 },
    choices: [{ finish_reason: 'stop', message: { content: '{"allowed":true}' } }],
  }));
  const provider = createProvider({ redis, env: { ...env, AI_BASE_URL: 'https://unrelated.example/v1' }, request });
  expect(await provider.json('Return JSON.', { text: 'Great batting!' }, { safety: true, maxTokens: 20 })).toEqual({ allowed: true });
  const [url, options] = request.mock.calls[0];
  expect(url).toBe('https://api.sarvam.ai/v2/chat/completions');
  expect(options.headers).toEqual({ 'api-subscription-key': 'fixture-key', 'Content-Type': 'application/json' });
  expect(JSON.parse(options.body)).toMatchObject({
    model: 'sarvam-105b-conversations', max_tokens: 20, response_format: { type: 'json_object' },
  });
  expect(JSON.parse(options.body)).not.toHaveProperty('max_completion_tokens');
  expect(redis.eval).toHaveBeenCalledTimes(2);
});

it('keeps demand requests bounded and skips them in continuous mode', async () => {
  const redis = { set: vi.fn().mockResolvedValue('OK') };
  const ai = createAI({ redis, env });
  expect(ai.features).toEqual({ demand: true, voice: false, transcription: false });
  expect(await ai.requestCommentary()).toBe(true);
  expect(redis.set).toHaveBeenCalledWith('bull:ai:commentary:demand', '1', 'EX', 180, 'NX');
  expect(await createAI({ redis, env: { ...env, AI_COMMENTARY_MODE: 'continuous' } }).requestCommentary()).toBe(false);
  expect(redis.set).toHaveBeenCalledTimes(1);
});

it('reuses cached clips and avoids calls when the shared voice budget is exhausted', async () => {
  const audio = Buffer.from('mock audio payload').toString('base64');
  const redis = { get: vi.fn().mockResolvedValue(null), eval: vi.fn().mockResolvedValueOnce(1).mockResolvedValue(0), set: vi.fn().mockResolvedValue('OK') };
  const request = vi.fn().mockResolvedValue(Response.json({ audios: [audio] }));
  const voice = createVoice({ redis, env: { ...env, SARVAM_VOICE_ENABLED: 'true' }, request });
  expect(await voice.speak('Four runs.')).toBe(audio);
  const [cacheKey] = redis.set.mock.calls[0];
  redis.get.mockImplementation(async key => key === cacheKey ? audio : null);
  expect(await voice.speak('Four runs.')).toBe(audio);
  await expect(voice.speak('A wicket.')).rejects.toThrow('daily delivery audio limit');
  expect(request).toHaveBeenCalledTimes(1);
  expect(JSON.parse(request.mock.calls[0][1].body)).toMatchObject({ text: 'Four runs.', model: 'bulbul:v3', output_audio_codec: 'mp3' });
});

it('fails closed on a Sarvam quota response and pauses repeat requests', async () => {
  const redis = { get: vi.fn().mockResolvedValueOnce(null).mockResolvedValue('1'), eval: vi.fn().mockResolvedValue(0), set: vi.fn().mockResolvedValue('OK') };
  const request = vi.fn().mockResolvedValue(new Response(null, { status: 402 }));
  const provider = createProvider({ redis, env, request });
  await expect(provider.json('Return JSON.', {})).rejects.toThrow('HTTP 402');
  expect(redis.set).toHaveBeenCalledWith('ai:sarvam:sarvam-105b-conversations:paused', '1', 'EX', 3600);
  await expect(provider.json('Return JSON.', {})).rejects.toThrow('temporarily throttled');
  expect(request).toHaveBeenCalledTimes(1);
});

it('rejects invalid WAV input and sends a bounded PCM clip to Sarvam transcription', async () => {
  const wav = Buffer.alloc(364);
  wav.write('RIFF');
  wav.writeUInt32LE(wav.length - 8, 4);
  wav.write('WAVEfmt ', 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(16000, 24);
  wav.writeUInt32LE(32000, 28);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write('data', 36);
  wav.writeUInt32LE(wav.length - 44, 40);
  const redis = { get: vi.fn().mockResolvedValue(null), eval: vi.fn().mockResolvedValue(1) };
  const request = vi.fn().mockResolvedValue(Response.json({ transcript: ' What is the score? ' }));
  const voice = createVoice({ redis, env: { ...env, SARVAM_STT_ENABLED: 'true' }, request });
  expect(await voice.transcribe(Buffer.alloc(160046))).toBeNull();
  expect(await voice.transcribe(wav)).toBe('What is the score?');
  const [url, { body }] = request.mock.calls[0];
  expect(url).toBe('https://api.sarvam.ai/speech-to-text');
  expect(body.get('file').size).toBe(wav.length);
  expect(body.get('model')).toBe('saaras:v4');
  expect(request).toHaveBeenCalledTimes(1);
});

it('asks Sarvam to enforce the exact batch schema when one is supplied', async () => {
  const schema = {
    type: 'object', required: ['choices'], additionalProperties: false,
    properties: { choices: { type: 'array', minItems: 2, maxItems: 2, items: { type: 'integer', enum: [0, 1, 2] } } },
  };
  const redis = { get: vi.fn().mockResolvedValue(null), eval: vi.fn().mockResolvedValue(0) };
  const request = vi.fn().mockResolvedValue(Response.json({
    choices: [{ finish_reason: 'stop', message: { content: '{"choices":[0,2]}' } }],
  }));
  const provider = createProvider({ redis, env, request });
  await expect(provider.json('Choose two indexes.', {}, { schema })).resolves.toEqual({ choices: [0, 2] });
  expect(JSON.parse(request.mock.calls[0][1].body).response_format).toEqual({
    type: 'json_schema', json_schema: { name: 'match_enrichment', strict: true, schema },
  });
});

it('requires both the campaign and pricing cutoffs before production Sarvam can spend', async () => {
  const pool = { query: vi.fn().mockResolvedValue({ rows: [{ spent: 0 }] }) };
  const production = {
    ...env, NODE_ENV: 'production', AI_BUDGET_SCOPE: 'production-fixture', AI_BUDGET_RUPEES: '600',
    AI_BUDGET_EXPIRES_AT: '2027-02-01T00:00:00+05:30',
    AI_BUDGET_RATES_VALID_UNTIL: '2027-01-01T00:00:00+05:30',
  };
  for (const setting of ['AI_BUDGET_EXPIRES_AT', 'AI_BUDGET_RATES_VALID_UNTIL']) {
    const budget = createBudget(pool, { ...production, [setting]: '' });
    expect(await budget.status()).toBe('unavailable');
    await expect(budget.reserve('ask', 1)).rejects.toThrow('configuration is invalid');
  }
  expect(pool.query).not.toHaveBeenCalled();
  expect(await createBudget(pool, production).status()).toBe('available');
});
