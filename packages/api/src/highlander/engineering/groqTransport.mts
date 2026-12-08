import { request } from 'node:https';
import { Readable } from 'node:stream';

export const groqChatUrl = 'https://api.groq.com/openai/v1/chat/completions';

/** One POST, without pooling, redirects, a retrying SDK or an HTTP retry handler. */
export const sendGroqOnce: typeof fetch = async (url, options) => {
  if (url !== groqChatUrl || options?.method !== 'POST' || typeof options.body !== 'string') {
    throw new Error('groq_transport_config_invalid');
  }
  const body = options.body;
  const headers: Record<string, string> = {};
  new Headers(options.headers).forEach((value, key) => { headers[key] = value; });
  headers['content-length'] = String(Buffer.byteLength(body, 'utf8'));
  const signal = AbortSignal.timeout(30_000);
  return new Promise<Response>((resolve, reject) => {
    const post = request(groqChatUrl, {
      method: 'POST', agent: false, headers,
      signal: options.signal ? AbortSignal.any([signal, options.signal]) : signal,
    }, (incoming) => {
      const outgoing = new Headers();
      for (const [key, value] of Object.entries(incoming.headers)) {
        if (value !== undefined) outgoing.set(key, Array.isArray(value) ? value.join(', ') : value);
      }
      const status = incoming.statusCode ?? 502;
      if (status < 200 || status > 599) {
        incoming.destroy();
        reject(new Error('groq_transport_response_invalid'));
        return;
      }
      if (status < 200 || status >= 300 || status === 204 || status === 205) {
        incoming.destroy();
        resolve(new Response(null, { status, headers: outgoing }));
        return;
      }
      try {
        const stream = Readable.toWeb(incoming) as ReadableStream<Uint8Array>;
        resolve(new Response(stream, { status, headers: outgoing }));
      } catch (error) {
        incoming.destroy();
        reject(error);
      }
    });
    post.once('error', reject);
    post.end(body);
  });
};
