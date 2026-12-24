import { createServer } from 'node:http';
import { once } from 'node:events';
import { pathToFileURL } from 'node:url';

function answer(system, data) {
  if (system.includes('fan chat moderator')) {
    return { allowed: !(data.text ?? '').includes('Everyone should harass you.') };
  }
  if (system.includes('Choose a presentation style')) return { format: 1 };
  if (Array.isArray(data.balls) && Array.isArray(data.innings)) {
    return {
      reactions: data.balls.map((_, index) => index % 3),
      highlights: data.innings.map(() => [0, 1, 2]),
    };
  }
  return {};
}

export async function startProviderFixture({ port = 0 } = {}) {
  const requests = [];
  const server = createServer(async (req, res) => {
    res.setHeader('Content-Type', 'application/json');
    if (req.url !== '/v1/chat/completions' || req.method !== 'POST') {
      res.writeHead(404).end('{}');
      return;
    }
    try {
      const chunks = [];
      let size = 0;
      for await (const chunk of req) {
        size += chunk.length;
        if (size > 64000) throw new Error('Fixture request too large');
        chunks.push(chunk);
      }

      const { messages } = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      const system = messages.find(({ role }) => role === 'system').content;
      const data = JSON.parse(messages.find(({ role }) => role === 'user').content);
      requests.push({ system, data });
      const value = answer(system, data);
      res.end(JSON.stringify({
        choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(value) } }],
        usage: { total_tokens: 75 },
      }));
    } catch (error) {
      res.writeHead(400).end(JSON.stringify({ error: error.message }));
    }
  });
  server.listen(port, '127.0.0.1');
  await once(server, 'listening');
  return {
    baseUrl: `http://127.0.0.1:${server.address().port}/v1`,
    requests,
    close: () => new Promise((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve());
      server.closeAllConnections();
    }),
  };
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const fixture = await startProviderFixture({ port: Number(process.env.QA_AI_PORT ?? 9000) });
  console.log(`Local provider fixture listening at ${fixture.baseUrl}`);
}
