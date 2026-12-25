import { createHash } from 'node:crypto';
import { boundedInteger } from '../worker/provider.js';

const reserveVoiceRequest = `
if redis.call('EXISTS', KEYS[2]) == 1 then return 0 end
local used = tonumber(redis.call('GET', KEYS[1]) or '0')
if used >= tonumber(ARGV[1]) then return 0 end
if redis.call('INCR', KEYS[1]) == 1 then redis.call('EXPIRE', KEYS[1], 86400) end
redis.call('SET', KEYS[2], '1', 'EX', 20)
return 1
`;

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

export function createVoice({ redis, env, request = fetch }) {
  const key = env.SARVAM_API_KEY?.trim();
  const enabled = env.SARVAM_VOICE_ENABLED === 'true' && Boolean(key);
  const transcription = env.SARVAM_STT_ENABLED === 'true' && Boolean(key);
  const speechLimit = boundedInteger(env.SARVAM_STT_REQUESTS_PER_DAY, 20, 1, 1000);
  const model = env.SARVAM_TTS_MODEL || 'bulbul:v3';
  const speaker = env.SARVAM_TTS_SPEAKER || 'shubh';
  const limit = boundedInteger(env.SARVAM_TTS_REQUESTS_PER_DAY, 10, 1, 1000);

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
      return typeof transcript === 'string' ? transcript.trim().slice(0, 350) || null : null;
    },
    async speak(input) {
      if (!enabled) return null;
      const text = Array.from(input).slice(0, 240).join('');
      const id = createHash('sha256').update(JSON.stringify([model, speaker, text])).digest('hex');
      const cache = 'ai:voice:' + id;
      const cached = await redis.get(cache);
      if (cached) return cached;
      if (await redis.get('ai:voice:paused')) return null;
      const day = new Date().toISOString().slice(0, 10);
      if (!await redis.eval(reserveVoiceRequest, 2, 'ai:voice:daily:' + day, cache + ':pending', limit)) return null;
      const response = await request('https://api.sarvam.ai/text-to-speech', {
        method: 'POST',
        headers: { 'api-subscription-key': key, 'Content-Type': 'application/json' },
        body: JSON.stringify({ text, model, speaker, target_language_code: 'en-IN', output_audio_codec: 'mp3' }),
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
      if (typeof audio !== 'string' || audio.length < 16 || audio.length > 512000 || !/^[A-Za-z0-9+/]+={0,2}$/.test(audio)) return null;
      await redis.set(cache, audio, 'EX', 3600).catch(() => {});
      return audio;
    },
  };
}
