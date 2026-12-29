// Chiamate a Pollinations. La chiave arriva da <polli-connect> e resta solo in memoria.
import { parseExa, timeSentences, PRICES } from "./core.js";
const GEN = "https://gen.pollinations.ai";
export const MODELS = { text: "openai/gpt-5.4-nano", stt: "microsoft/mai-transcribe-2", timing: "openai/whisper-large-v3" };

export class ApiError extends Error {
  constructor(status, code = "", detail = "") {
    super(detail || code || `HTTP ${status}`); this.status = status; this.code = code;
  }
  /** Errori che bloccherebbero anche tutte le richieste successive. */
  get fatal() { return [401, 402, 403].includes(this.status); }
}
export function createClient({ apiKey, fetchImpl = (...a) => fetch(...a), wait = ms => new Promise(r => setTimeout(r, ms)) }) {
  const spent = { value: 0, searches: 0 };
  async function send(path, init, timeout = 60000, retry = true) {
    let res;
    try {
      res = await fetchImpl(GEN + path, { ...init, signal: AbortSignal.timeout(timeout), headers: { Authorization: `Bearer ${apiKey}`, ...init.headers } });
    } catch { throw new ApiError(0, "NETWORK"); }   // esito ignoto: non si ripete, potrebbe essere già stata addebitata
    if (res.ok) return res;
    const body = await res.json().catch(() => ({}));
    if (res.status === 429 && retry) {
      await wait(Math.min(Math.max(Number(res.headers.get("retry-after")) || 2, 1), 15) * 1000);
      return send(path, init, timeout, false);
    }
    throw new ApiError(res.status, body?.error?.code || body?.code || "", body?.error?.message || body?.message || "");
  }
  const json = (path, data, headers = {}) =>
    send(path, { method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(data) });

  async function rpc(message, session) {
    const res = await json("/mcp/exa", { jsonrpc: "2.0", ...message },
      { Accept: "application/json, text/event-stream", ...(session ? { "Mcp-Session-Id": session } : {}) });
    const text = await res.text();
    if (message.id == null) return { res };
    const isStream = (res.headers.get("content-type") || "").includes("event-stream");
    const parts = isStream ? text.split(/\r?\n\r?\n/).map(e => e.split(/\r?\n/).filter(l => l.startsWith("data:")).map(l => l.slice(5)).join("\n")) : [text];
    for (const p of parts) {
      let m; try { m = JSON.parse(p); } catch { continue; }
      if (m.id !== message.id) continue;
      if (m.error || m.result?.isError) throw new ApiError(502, "SEARCH", m.error?.message || m.result?.content?.[0]?.text);
      return { res, result: m.result };
    }
    throw new ApiError(502, "SEARCH");
  }
  let handshake = null;
  const session = () => handshake ??= (async () => {
    const { res } = await rpc({ id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "veritempo", version: "0.1.0" } } });
    const id = res.headers.get("mcp-session-id");
    await rpc({ method: "notifications/initialized" }, id);
    return id;
  })().catch(e => { handshake = null; throw e; });
  let nextId = 2;
  return {
    spent,
    async search(query, numResults = 10) {
      const sid = await session();
      const { res, result } = await rpc({ id: nextId++, method: "tools/call", params: { name: "web_search_exa", arguments: { query, numResults } } }, sid);
      const header = res.headers.get("x-pollinations-mcp-cost");
      spent.value += header != null && Number.isFinite(+header) ? +header : 0.007;
      spent.searches++;
      return parseExa((result?.content || []).filter(c => c.type === "text").map(c => c.text).join("\n"));
    },
    async chat(system, user) {
      const res = await json("/v1/chat/completions", {
        model: MODELS.text, response_format: { type: "json_object" }, reasoning_effort: "low", max_completion_tokens: 2500,
        messages: [{ role: "system", content: system }, { role: "user", content: user }],
      });
      const b = await res.json();
      spent.value += (b.usage?.prompt_tokens || 0) * 1.5e-7 + (b.usage?.completion_tokens || 0) * 9.375e-7;
      const text = b.choices?.[0]?.message?.content;
      if (!text) throw new ApiError(502, "EMPTY");
      return text;
    },
    /** Il testo viene dal modello più accurato, i tempi da Whisper. Se Whisper non risponde, i tempi sono stimati. */
    async transcribe(blob, duration) {
      const run = async (model, price, words) => {
        const form = new FormData();
        form.append("file", blob, "audio.wav"); form.append("model", model); form.append("response_format", "verbose_json");
        if (words) form.append("timestamp_granularities[]", "word");
        const b = await (await send("/v1/audio/transcriptions", { method: "POST", body: form }, 240000)).json();
        spent.value += (Number(b.duration) || duration) * price;
        return b;
      };
      const [main, timing] = await Promise.all([run(MODELS.stt, PRICES.sttSecond), run(MODELS.timing, PRICES.timingSecond, true).catch(() => null)]);
      if (!main.text?.trim()) throw new ApiError(422, "NO_SPEECH");
      return timeSentences(main.text, timing?.words, duration);
    },
  };
}
