import test from "node:test";
import assert from "node:assert/strict";
import * as c from "../js/core.js";
import { createClient, ApiError } from "../js/api.js";
import { findClaims, checkClaim } from "../js/pipeline.js";
import { demoClient, DEMO_TEXT, DEMO_DATE, DEMO_TODAY } from "../js/demo.js";
const D = s => Date.parse(s), src = (url, day, snippet = "testo") => ({ url, title: "t", snippet, day: day ? D(day) : null });

test("trascrizioni: testo, minuti, SRT e VTT", () => {
  assert.deepEqual(c.parseTranscript("[01:02] ciao\nsenza minuto"), [{ time: 62, text: "ciao" }, { time: null, text: "senza minuto" }]);
  assert.equal(c.parseTranscript("1\n00:00:24,500 --> 00:00:26,000\nSaturno")[0].time, 24);
  assert.equal(c.parseTranscript("WEBVTT\n\n01:05.000 --> 01:06.000\nx y")[0].time, 65);
  assert.equal(c.parseTranscript("1:02:03 testo")[0].time, 3723);
});
test("citazione su due righe: minuto della prima, inventata: assente", () => {
  const s = c.parseTranscript("[00:10] Saturno ha\n[00:12] 83 lune conosciute");
  assert.equal(c.locateQuote(s, "Saturno ha 83 lune"), 10);
  assert.equal(c.locateQuote(s, "83 lune conosciute"), 12);
  assert.equal(c.locateQuote(s, "Giove ha 95 lune"), undefined);
});
test("affermazioni con citazione inventata o duplicate vengono scartate", () => {
  const s = c.parseTranscript("Saturno ha 83 lune");
  const out = c.cleanClaims({ claims: [{ claim: "A", quote: "Saturno ha 83 lune" }, { claim: "a!", quote: "Saturno ha 83 lune" }, { claim: "B", quote: "frase mai detta" }] }, s);
  assert.equal(out.length, 1);
});
test("la citazione deve rispettare i confini di parola", () => {
  assert.ok(c.containsQuote("Il canone è di 90 euro l'anno", "di 90 EURO"));
  assert.ok(!c.containsQuote("costa 1190 euro", "190 euro"));
});
test("Exa: legge date e frasi, scarta URL non web e doppioni", () => {
  const r = c.parseExa("Title: A\nURL: https://a.it/x\nPublished: 2023-02-03T00:00:00.000Z\nHighlights:\nuno\ndue\n\n---\n\nTitle: B\nURL: javascript:alert(1)\nHighlights:\nz\n\n---\n\nTitle: A2\nURL: https://a.it/x\nHighlights:\nq");
  assert.equal(r.length, 1); assert.equal(r[0].snippet, "uno due"); assert.equal(r[0].day, D("2023-02-03"));
  assert.deepEqual(c.parseExa("No search results found."), []);
});
test("allora: margine di 60 giorni, mai fonti senza data o successive", () => {
  const p = c.splitSources([src("https://a/1", "2023-02-03"), src("https://a/2", "2023-06-01"), src("https://a/3", null), src("https://a/4", "2020-01-01")], D("2023-01-15"), D("2026-12-29"));
  assert.deepEqual(p.then.map(s => s.url), ["https://a/1", "https://a/4"]);
});
test("oggi: esclude fonti vecchie, salvo fatti che non cambiano", () => {
  const list = [src("https://a/1", "2023-02-03"), src("https://a/2", "2026-10-01"), src("https://a/3", null)];
  assert.deepEqual(c.splitSources(list, D("2023-01-15"), D("2026-12-29")).now.map(s => s.url), ["https://a/2", "https://a/3"]);
  const t = c.splitSources(list, D("2023-01-15"), D("2026-12-29"), true).now;
  assert.equal(t.length, 3); assert.equal(t.find(s => s.url === "https://a/1").stale, true);
});
test("pagina riscritta: anno nell'indirizzo più vecchio della data", () => {
  assert.ok(c.maybeRewritten(src("https://www.money.it/canone-rai-dal-2024", "2026-01-12")));
  assert.ok(!c.maybeRewritten(src("https://x.it/2024/01/04/canone", "2024-01-04")));
  assert.ok(!c.maybeRewritten(src("https://x.it/articolo-1850202379", "2026-01-04")));
});
test("verdetto netto solo con fonte e frase reali", () => {
  const pool = [src("https://a/1", "2023-01-01", "Saturn has 83 known moons")];
  const ok = { verdict: "true", source: 1, quote: "83 known moons", explanation: "x" };
  assert.equal(c.gateVerdict(ok, pool).verdict, "true");
  const bad = c.gateVerdict({ ...ok, quote: "99 known moons" }, pool);
  assert.deepEqual([bad.verdict, bad.reason, bad.explanation], ["unclear", "quoteMissing", ""]);
  assert.equal(c.gateVerdict({ ...ok, source: 2 }, pool).verdict, "unclear");
  assert.equal(c.gateVerdict(undefined, []).reason, "noSources");
});
test("sottotitoli: formato, nessuna sovrapposizione, testo protetto", () => {
  const notes = [{ time: 24, text: "uno" }, { time: 25, text: "due <b>" }, { time: null, text: "escluso" }];
  const srt = c.buildSubtitles(notes);
  assert.match(srt, /1\n00:00:24,000 --> 00:00:26,000\nuno/); assert.match(srt, /2\n00:00:26,000 --> 00:00:32,000/); assert.ok(!srt.includes("escluso"));
  assert.match(c.buildSubtitles(notes, "vtt"), /^WEBVTT\n\n1\n00:00:24\.000[\s\S]*due &lt;b>/);
});
test("esempio completo IT ed EN attraverso i controlli reali", async () => {
  for (const lang of ["it", "en"]) {
    const client = demoClient(lang), opt = { videoDate: DEMO_DATE, lang, today: DEMO_TODAY };
    const claims = await findClaims(client, c.parseTranscript(DEMO_TEXT[lang]), opt);
    assert.deepEqual(claims.map(x => x.time), [24, 72, 118, 172]);
    const out = []; for (const x of claims) out.push(await checkClaim(client, x, opt));
    assert.deepEqual(out.map(x => x.now.verdict), ["false", "false", "false", "uncheckable"]);
    assert.deepEqual(out.map(x => x.then.length), [1, 1, 1, 0]);
  }
});
test("Exa via MCP: sessione, SSE e costo", async () => {
  const calls = [];
  const fetchImpl = async (url, init) => {
    const b = JSON.parse(init.body); calls.push([b.method, init.headers["Mcp-Session-Id"], init.headers.Authorization]);
    if (b.method === "initialize") return new Response(JSON.stringify({ jsonrpc: "2.0", id: b.id, result: {} }), { headers: { "mcp-session-id": "s1", "content-type": "application/json" } });
    if (b.id == null) return new Response(null, { status: 202 });
    const m = { jsonrpc: "2.0", id: b.id, result: { content: [{ type: "text", text: "Title: A\nURL: https://a.it/\nHighlights:\nciao" }] } };
    return new Response(`event: message\ndata: ${JSON.stringify(m)}\n\n`, { headers: { "content-type": "text/event-stream", "x-pollinations-mcp-cost": "0.007" } });
  };
  const k = createClient({ apiKey: "prova", fetchImpl });
  const [a] = await Promise.all([k.search("x"), k.search("y")]);
  assert.equal(a[0].url, "https://a.it/"); assert.equal(k.spent.value, 0.014);
  assert.deepEqual(calls.map(x => x[0]), ["initialize", "notifications/initialized", "tools/call", "tools/call"]);
  assert.equal(calls[2][1], "s1"); assert.equal(calls[2][2], "Bearer prova");
});
test("errori: un solo nuovo tentativo su 429, nessuno su 402 o rete", async () => {
  let n = 0;
  const run = (reply) => { n = 0; return createClient({ apiKey: "k", wait: async () => {}, fetchImpl: async () => { n++; return reply(); } }).chat("a", "b"); };
  await assert.rejects(run(() => new Response("{}", { status: 429 })), e => e.status === 429); assert.equal(n, 2);
  await assert.rejects(run(() => new Response('{"error":{"code":"INSUFFICIENT_BALANCE"}}', { status: 402 })), e => e instanceof ApiError && e.fatal && e.code === "INSUFFICIENT_BALANCE"); assert.equal(n, 1);
  await assert.rejects(run(() => { throw new TypeError("x"); }), e => e.code === "NETWORK"); assert.equal(n, 1);
});
test("caso reale NASA: data 2017, testo di agosto 2026, non vale per il 2023", () => {
  const nasa = src("https://science.nasa.gov/saturn/moons/", "2017-11-11", "Saturn has 293 confirmed moons in its orbit as of August 2026");
  const p = c.splitSources([nasa], D("2023-01-15"), D("2026-12-29"));
  assert.equal(p.then.length, 0);
  assert.ok(!c.looksLaterThan("limite di 2.000 euro, 2.030 euro, 2022", D("2022-11-15")));
  assert.ok(!c.looksLaterThan("dal 2023 cambia", D("2022-11-15"), 1));
});
const base = { claim: "Il canone costa 70 euro", quote: "q", time: 0, checkable: true, timeless: false, queryThen: "canone 2024", queryNow: "canone oggi" };
const old = src("https://a/1", "2024-01-05", "il canone nel 2024 costa 70 euro"), recent = src("https://a/2", "2026-10-01", "il canone nel 2026 costa 90 euro");
test("fonti senza un verdetto possibile: due ricerche e nessun giudizio", async () => {
  let q = 0; const client = { search: async () => { q++; return []; }, chat: async () => { throw new Error("non deve essere chiamato"); } };
  const r = await checkClaim(client, base, { videoDate: "2024-02-01", today: D("2026-12-29"), lang: "it" });
  assert.equal(q, 2); assert.equal(r.now.reason, "noSources"); assert.deepEqual(r.then, []);
});
test("citazione inesatta: una sola correzione, poi non dimostrato", async () => {
  for (const fixed of [true, false]) {
    let n = 0;
    const client = { search: async () => [old, recent], chat: async () => JSON.stringify({ verdict: "false", source: 1, quote: n++ && fixed ? "nel 2026 costa 90 euro" : "costa adesso 90 euro" }) };
    const r = await checkClaim(client, base, { videoDate: "2024-02-01", today: D("2026-12-29"), lang: "it" });
    assert.equal(n, 2); assert.equal(r.now.verdict, fixed ? "false" : "unclear"); assert.equal(r.then[0].url, "https://a/1");
  }
});
test("citazione vuota: vale la frase dell'affermazione solo se è stata detta", () => {
  const s = c.parseTranscript("Joe Biden è il presidente degli Stati Uniti.");
  assert.equal(c.cleanClaims({ claims: [{ claim: "Joe Biden è il presidente degli Stati Uniti.", quote: "" }] }, s).length, 1);
  assert.equal(c.cleanClaims({ claims: [{ claim: "Biden guida gli USA.", quote: "" }] }, s).length, 0);
});
test("tempi delle frasi: parole scritte diversamente, frasi ripetute, stima", () => {
  const text = "Ciao a tutti. In Croazia si paga in kune. Costa 4.5 euro. Ciao a tutti.";
  const words = "Ciao a tutti In Croazia si paga incune Costa 4.5 euro Ciao a tutti".split(" ").map((word, i) => ({ word, start: i }));
  assert.deepEqual(c.timeSentences(text, words, 20).map(s => s.time), [0, 3, 8, 11]);
  const est = c.timeSentences(text, [], 20).map(s => s.time);
  assert.equal(est[0], 0); assert.ok(est.every((t, i) => !i || t > est[i - 1]) && est.at(-1) < 20);
  assert.deepEqual(c.timeSentences(text, [{ word: "altro", start: 9 }], 20).map(s => s.time), est);
});
test("trascrizione: se i tempi non arrivano resta il testo", async () => {
  for (const timingOk of [true, false]) {
    const client = createClient({ apiKey: "k", wait: async () => {}, fetchImpl: async (u, i) => {
      if (i.body.get("model") === "microsoft/mai-transcribe-2") return new Response(JSON.stringify({ text: "Uno due tre. Quattro cinque sei.", duration: 10, segments: [{ start: 0, text: "x" }] }));
      return timingOk ? new Response(JSON.stringify({ duration: 10, words: "Uno due tre Quattro cinque sei".split(" ").map((word, n) => ({ word, start: n })) })) : new Response("{}", { status: 500 });
    } });
    const s = await client.transcribe(new Blob(["a"]), 10);
    assert.equal(s.length, 2); assert.equal(s[1].text, "Quattro cinque sei.");
    if (timingOk) assert.equal(s[1].time, 3); else assert.ok(s[1].time > 2 && s[1].time < 6);
  }
});
test("spiegazione: si chiede solo la lingua dell'interfaccia", async () => {
  for (const [lang, want, other] of [["en", "English", "Italian"], ["it", "Italian", "English"]]) {
    let system = ""; const client = { search: async () => [recent], chat: async s => { system = s; return JSON.stringify({ verdict: "false", source: 1, quote: "nel 2026 costa 90 euro" }); } };
    await checkClaim(client, base, { videoDate: "2024-02-01", today: D("2026-12-29"), lang });
    assert.ok(system.includes(want)); assert.ok(!system.includes(other));
  }
});
test("pagina che dichiara un aggiornamento successivo: non è una fonte di allora", () => {
  assert.ok(c.updatedAfter("Historical relations Updated 03 April 2024 Relations", 2023));
  assert.ok(c.updatedAfter("Aggiornato il 3 aprile 2024", 2023));
  assert.ok(!c.updatedAfter("Updated 5 April 2023", 2023)); assert.ok(!c.updatedAfter("Dal 2024 cambia tutto", 2023));
});
