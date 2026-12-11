/**
 * Stateless Cloudflare Worker Proxy for Opt-In Gemini Flash Table Extraction.
 * Keeps your GEMINI_API_KEY off iOS/Android client binaries and discards images immediately.
 *
 * Deploy:
 *   wrangler secret put GEMINI_API_KEY
 *   wrangler deploy worker/gemini-ocr-proxy.ts
 */

export interface Env {
  GEMINI_API_KEY: string;
  ALLOWED_ORIGIN?: string;
}

const PROMPT = `Extract the scientific data table from this lab photo into structured JSON rows.
Ignore crossed-out values. Put units in column headers, not inside numeric cells.
Estimate per-cell confidence in [0, 1].`;

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const corsOrigin = env.ALLOWED_ORIGIN || '*';
    const corsHeaders = {
      'Access-Control-Allow-Origin': corsOrigin,
      'Access-Control-Allow-Methods': 'POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
    };

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: corsHeaders });
    }
    if (request.method !== 'POST') {
      return new Response('Method Not Allowed', { status: 405, headers: corsHeaders });
    }

    try {
      const body = (await request.json()) as {
        imageBase64?: string;
        mimeType?: string;
        model?: string;
      };

      if (!body.imageBase64 || body.imageBase64.length > 6_000_000) {
        return Response.json(
          { error: 'Invalid or oversized image payload (max ~4.5MB base64).' },
          { status: 400, headers: corsHeaders }
        );
      }

      const model = body.model || 'gemini-2.5-flash';
      const upstream = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(env.GEMINI_API_KEY)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [
              {
                parts: [
                  { text: PROMPT },
                  {
                    inlineData: {
                      mimeType: body.mimeType || 'image/jpeg',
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
        return Response.json(
          { error: `Upstream Gemini error (${upstream.status})` },
          { status: 502, headers: corsHeaders }
        );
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
      return Response.json(
        { error: 'Failed to process table extraction request.' },
        { status: 500, headers: corsHeaders }
      );
    }
  },
};
