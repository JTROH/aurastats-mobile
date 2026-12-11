/**
 * Stateless Cloudflare Worker proxy for opt-in Gemini table extraction.
 * Keeps GEMINI_API_KEY off the iOS/Android binaries; images are never stored.
 *
 * Fails closed: without APP_TOKEN configured it refuses every request, so a deployed
 * URL can never become an open, billable relay.
 *
 * Deploy (JT's Cloudflare account):
 *   wrangler secret put GEMINI_API_KEY
 *   wrangler secret put APP_TOKEN          # long random string; also entered in the app's Settings
 *   # optional vars (wrangler.toml [vars]):
 *   #   ALLOWED_ORIGINS = "capacitor://localhost,https://localhost"   (web/PWA origins; native apps send these)
 *   #   ALLOWED_MODELS  = "gemini-2.5-flash"
 *   # optional: a Rate Limiting binding named RATE_LIMITER (recommended), e.g.
 *   #   [[unsafe.bindings]] name = "RATE_LIMITER" type = "ratelimit" namespace_id = "1001" simple = { limit = 20, period = 60 }
 *   wrangler deploy worker/gemini-ocr-proxy.ts
 *
 * Note: a token shipped inside an app can be extracted by a determined user. It stops
 * casual abuse; the rate limit and a spending cap on the Gemini key are the real backstop.
 */

export interface Env {
  GEMINI_API_KEY: string;
  APP_TOKEN?: string;
  ALLOWED_ORIGINS?: string;
  /** @deprecated single-origin form, still honoured */
  ALLOWED_ORIGIN?: string;
  ALLOWED_MODELS?: string;
  RATE_LIMITER?: { limit: (opts: { key: string }) => Promise<{ success: boolean }> };
}

const PROMPT = `Extract the scientific data table from this lab photo into structured JSON rows.
Ignore crossed-out values. Copy numbers exactly as written: keep decimal commas, thousands
separators and any unit written next to a number; do not convert or reformat.
Estimate per-cell confidence in [0, 1].`;

const MAX_BASE64 = 6_000_000;
const ALLOWED_MIME = new Set(['image/jpeg', 'image/png', 'image/webp']);

/** Best-effort per-isolate fallback limiter (used only when no RATE_LIMITER binding exists) */
const hits = new Map<string, { count: number; reset: number }>();
function localLimit(key: string, limit = 20, periodMs = 60_000): boolean {
  const now = Date.now();
  const cur = hits.get(key);
  if (!cur || cur.reset < now) {
    hits.set(key, { count: 1, reset: now + periodMs });
    if (hits.size > 5000) hits.clear();
    return true;
  }
  cur.count++;
  return cur.count <= limit;
}

/** Constant-time string comparison */
function safeEqual(a: string, b: string): boolean {
  const ea = new TextEncoder().encode(a);
  const eb = new TextEncoder().encode(b);
  let diff = ea.length ^ eb.length;
  for (let i = 0; i < Math.max(ea.length, eb.length); i++) diff |= (ea[i] ?? 0) ^ (eb[i] ?? 0);
  return diff === 0;
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const origins = (env.ALLOWED_ORIGINS || env.ALLOWED_ORIGIN || '')
      .split(',')
      .map((o) => o.trim())
      .filter(Boolean);
    const reqOrigin = request.headers.get('Origin') || '';
    // No wildcard: only echo an origin that is explicitly allowed (native apps without an Origin need no CORS)
    const corsHeaders: Record<string, string> = {
      'Access-Control-Allow-Methods': 'POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, X-App-Token',
      Vary: 'Origin',
    };
    if (reqOrigin && origins.includes(reqOrigin)) corsHeaders['Access-Control-Allow-Origin'] = reqOrigin;
    const fail = (status: number, error: string) => Response.json({ error }, { status, headers: corsHeaders });

    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: corsHeaders });
    if (request.method !== 'POST') return fail(405, 'Method Not Allowed');
    if (reqOrigin && !origins.includes(reqOrigin)) return fail(403, 'Origin not allowed.');

    if (!env.APP_TOKEN || !env.GEMINI_API_KEY) return fail(503, 'Proxy not configured (APP_TOKEN / GEMINI_API_KEY).');
    if (!safeEqual(request.headers.get('X-App-Token') || '', env.APP_TOKEN)) return fail(401, 'Missing or invalid app token.');

    const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
    const allowed = env.RATE_LIMITER ? (await env.RATE_LIMITER.limit({ key: ip })).success : localLimit(ip);
    if (!allowed) return fail(429, 'Too many requests; try again in a minute.');

    const declared = Number(request.headers.get('Content-Length') || '0');
    if (declared > MAX_BASE64 + 10_000) return fail(413, 'Image too large.');

    try {
      const body = (await request.json()) as {
        imageBase64?: string;
        mimeType?: string;
        model?: string;
      };

      if (typeof body.imageBase64 !== 'string' || body.imageBase64.length === 0 || body.imageBase64.length > MAX_BASE64) {
        return fail(400, 'Invalid or oversized image payload (max ~4.5MB base64).');
      }
      const mimeType = ALLOWED_MIME.has(body.mimeType || '') ? (body.mimeType as string) : 'image/jpeg';
      // Model is pinned server-side; the client may only pick from the allowlist
      const allowedModels = (env.ALLOWED_MODELS || 'gemini-2.5-flash').split(',').map((m) => m.trim()).filter(Boolean);
      const model = body.model && allowedModels.includes(body.model) ? body.model : allowedModels[0];

      const upstream = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-goog-api-key': env.GEMINI_API_KEY },
          body: JSON.stringify({
            contents: [
              {
                parts: [
                  { text: PROMPT },
                  {
                    inlineData: {
                      mimeType,
                      data: body.imageBase64,
                    },
                  },
                ],
              },
            ],
            generationConfig: {
              temperature: 0.1,
              responseMimeType: 'application/json',
              responseSchema: {
                type: 'OBJECT',
                properties: {
                  rows: {
                    type: 'ARRAY',
                    items: {
                      type: 'ARRAY',
                      items: {
                        type: 'OBJECT',
                        properties: {
                          value: { type: 'STRING' },
                          confidence: { type: 'NUMBER' },
                        },
                        required: ['value', 'confidence'],
                      },
                    },
                  },
                  notes: { type: 'ARRAY', items: { type: 'STRING' } },
                },
                required: ['rows'],
              },
            },
          }),
        }
      );

      if (!upstream.ok) {
        return fail(502, `Upstream Gemini error (${upstream.status})`);
      }

      const data = (await upstream.json()) as {
        candidates?: { content?: { parts?: { text?: string }[] } }[];
      };
      const text = data.candidates?.[0]?.content?.parts?.[0]?.text || '{"rows":[]}';
      return new Response(text, {
        status: 200,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    } catch {
      return fail(500, 'Failed to process table extraction request.');
    }
  },
};
