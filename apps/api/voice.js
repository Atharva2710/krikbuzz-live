import { createHash } from 'node:crypto';
import { setTimeout as wait } from 'node:timers/promises';
import { boundedInteger } from '../worker/provider.js';

const reserveVoiceRequest = `
if redis.call('EXISTS', KEYS[3]) == 1 then return 2 end
if redis.call('EXISTS', KEYS[2]) == 1 then return 2 end
local used = tonumber(redis.call('GET', KEYS[1]) or '0')
if used >= tonumber(ARGV[1]) then return 0 end
if redis.call('INCR', KEYS[1]) == 1 then redis.call('EXPIRE', KEYS[1], 86400) end
redis.call('SET', KEYS[2], '1', 'EX', 20)
return 1
`;

export class VoiceLimit extends Error {}

export function validSpeechClip(wav) {
  return Buffer.isBuffer(wav) && wav.length > 44 && wav.length <= 160044 && wav.length % 2 === 0 &&
    wav.toString('ascii', 0, 4) === 'RIFF' && wav.readUInt32LE(4) === wav.length - 8 &&
    wav.toString('ascii', 8, 16) === 'WAVEfmt ' && wav.readUInt32LE(16) === 16 &&
    wav.readUInt16LE(20) === 1 && wav.readUInt16LE(22) === 1 && wav.readUInt32LE(24) === 16000 &&
    wav.readUInt32LE(28) === 32000 && wav.readUInt16LE(32) === 2 && wav.readUInt16LE(34) === 16 &&
    wav.toString('ascii', 36, 40) === 'data' && wav.readUInt32LE(40) === wav.length - 44;
}

const reserveSpeechRequest = `
local used = tonumber(redis.call('GET', KEYS[1]) or '0')
if used >= tonumber(ARGV[1]) then return 0 end
if redis.call('INCR', KEYS[1]) == 1 then redis.call('EXPIRE', KEYS[1], 86400) end
return 1
`;

export function createVoice({ redis, env, request = fetch, budget }) {
  const key = env.SARVAM_API_KEY?.trim();
  const enabled = env.SARVAM_VOICE_ENABLED === 'true' && Boolean(key);
  const transcription = env.SARVAM_STT_ENABLED === 'true' && Boolean(key);
  const speechLimit = boundedInteger(env.SARVAM_STT_REQUESTS_PER_DAY, 20, 1, 1000);
  const model = env.SARVAM_TTS_MODEL || 'bulbul:v3';
  const speaker = env.SARVAM_TTS_SPEAKER || 'shubh';
  const limit = boundedInteger(env.SARVAM_TTS_REQUESTS_PER_DAY, 10, 1, 120);

  return {
    enabled,
    transcription,
    async transcribe(wav) {
      if (!transcription || !validSpeechClip(wav) || await redis.get('ai:speech:paused')) return null;
      const day = new Date().toISOString().slice(0, 10);
      if (!await redis.eval(reserveSpeechRequest, 1, 'ai:speech:daily:' + day, speechLimit)) return null;
      const body = new FormData();
      body.set('file', new Blob([wav], { type: 'audio/wav' }), 'question.wav');
      body.set('model', env.SARVAM_STT_MODEL || 'saaras:v4');
      body.set('mode', 'transcribe');
      body.set('language_code', 'en-IN');
      const seconds = Math.ceil((wav.length - 44) / 32000);
      let record;
      if (budget) {
        const rate = Number(env.AI_BUDGET_STT_PER_HOUR);
        if (!(rate > 0 && rate <= 100000)) return null;
        const cost = Math.ceil(rate * 1_000_000 * seconds / 3600);
        record = await budget.reserve('stt', cost);
      }
      const response = await request('https://api.sarvam.ai/speech-to-text', {
        method: 'POST', body, headers: { 'api-subscription-key': key },
        redirect: 'error', signal: AbortSignal.timeout(10000),
      });
      if (response.status === 402 || response.status === 429) {
        const delay = boundedInteger(response.headers.get('retry-after') ?? '', response.status === 402 ? 3600 : 60, 1, 86400);
        await redis.set('ai:speech:paused', '1', 'EX', delay);
      }
      if (!response.ok) return null;
      const { transcript } = await response.json();
      if (typeof transcript !== 'string') return null;
      if (record) await record(seconds, 0).catch(() => {});
      return transcript.trim().slice(0, 350) || null;
    },
    async speak(input, delivery = null) {
      if (!enabled) return null;
      const text = Array.from(input).slice(0, 240).join('');
      const language = 'en-IN';
      const chars = Array.from(text).length;
      const id = createHash('sha256').update(JSON.stringify([delivery, model, speaker, language, text])).digest('hex');
      const cache = 'ai:voice:' + id;
      const cached = await redis.get(cache);
      if (cached) return cached;
      if (await redis.get('ai:voice:paused')) return null;
      const day = new Date().toISOString().slice(0, 10);
      const decision = await redis.eval(reserveVoiceRequest, 3, 'ai:voice:daily:' + day, cache + ':pending', cache, limit);
      if (decision === 2) {
        for (let elapsed = 0; elapsed < 11000; elapsed += 300) {
          const pending = await redis.get(cache);
          if (pending) return pending;
          await wait(300);
        }
        return null;
      }
      if (decision !== 1) throw new VoiceLimit('The daily delivery audio limit has been reached.');
      let record;
      if (budget) {
        const rate = Number(env.AI_BUDGET_TTS_PER_THOUSAND);
        if (!(rate > 0 && rate <= 100000)) return null;
        const cost = Math.ceil(rate * 1000 * chars);
        record = await budget.reserve('tts', cost);
      }
      const response = await request('https://api.sarvam.ai/text-to-speech', {
        method: 'POST',
        headers: { 'api-subscription-key': key, 'Content-Type': 'application/json' },
        body: JSON.stringify({ text, model, speaker, target_language_code: language, output_audio_codec: 'mp3' }),
        redirect: 'error',
        signal: AbortSignal.timeout(10000),
      });
      if (response.status === 402 || response.status === 429) {
        const wait = boundedInteger(response.headers.get('retry-after') ?? '', response.status === 402 ? 3600 : 60, 1, 86400);
        await redis.set('ai:voice:paused', '1', 'EX', wait);
      }
      if (!response.ok) return null;
      const { audios } = await response.json();
      const audio = audios?.[0];
      if (typeof audio !== 'string' || audio.length < 16 || audio.length > 128000 || !/^[A-Za-z0-9+/]+={0,2}$/.test(audio)) return null;
      if (record) await record(chars, 0).catch(() => {});
      await redis.set(cache, audio, 'EX', 3600).catch(() => {});
      return audio;
    },
  };
}
