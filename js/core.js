// Logica pura di VeriTempo: niente rete e niente DOM, così è tutta verificabile con i test.
export const DAY = 86400000;
export const THEN_MARGIN_DAYS = 60;   // fonti uscite poco dopo il video valgono ancora per "allora"
export const STALE_DAYS = 550;        // oltre circa 18 mesi una fonte non dimostra "oggi"
export const MAX_CLAIMS = 5;
export const PRICES = { search: 0.007, sttSecond: 0.000020833333, timingSecond: 0.000045277778, judge: 0.002, extract: 0.002 };
const DECIDED = ["true", "false", "partly"];

export function norm(s) {
  return String(s ?? "").normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}
export function containsQuote(text, quote) {
  const q = norm(quote);
  return q.length >= 8 && ` ${norm(text)} `.includes(` ${q} `);
}
export function safeUrl(u) {
  try { const x = new URL(u); return /^https?:$/.test(x.protocol) ? x.href : null; } catch { return null; }
}
export function parseDay(s) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(s ?? "").trim());
  if (!m) return null;
  const t = Date.UTC(+m[1], m[2] - 1, +m[3]);
  return new Date(t).toISOString().slice(0, 10) === m[0] ? t : null;
}
const seconds = (h, m, s) => (+h || 0) * 3600 + +m * 60 + +s;

/** Legge testo semplice, righe [mm:ss], SRT e VTT. */
export function parseTranscript(raw) {
  const out = [];
  let pending = null;
  for (const line0 of String(raw ?? "").split(/\r?\n/)) {
    const line = line0.trim();
    if (!line || line === "WEBVTT" || /^\d+$/.test(line)) continue;
    const cue = /^(?:(\d+):)?(\d{1,2}):(\d{2})[.,]\d{1,3}\s*-->/.exec(line);
    if (cue) { pending = seconds(cue[1], cue[2], cue[3]); continue; }
    const mark = /^[[(]?(?:(\d{1,2}):)?(\d{1,3}):(\d{2})[\])]?[\s\-–:]+(.+)$/.exec(line);
    if (mark) { out.push({ time: seconds(mark[1], mark[2], mark[3]), text: mark[4] }); pending = null; continue; }
    out.push({ time: pending, text: line });
    pending = null;
  }
  return out;
}
/** Minuto in cui inizia una citazione, anche se attraversa più righe. undefined = non presente. */
export function locateQuote(segments, quote) {
  const q = norm(quote);
  if (q.length < 8) return undefined;
  let all = " ";
  const starts = [];
  for (const s of segments) { starts.push([all.length, s.time]); all += norm(s.text) + " "; }
  const at = all.indexOf(` ${q} `);
  if (at < 0) return undefined;
  let time = null;
  for (const [pos, t] of starts) { if (pos > at + 1) break; if (t != null) time = t; }
  return time;
}
export function parseJson(text) {
  const s = String(text ?? "");
  try { return JSON.parse(s); } catch { /* prova a isolare l'oggetto */ }
  const a = s.indexOf("{"), b = s.lastIndexOf("}");
  if (a >= 0 && b > a) { try { return JSON.parse(s.slice(a, b + 1)); } catch { /* sotto */ } }
  throw new Error("BAD_JSON");
}
/** Tiene solo affermazioni la cui citazione esiste davvero nella trascrizione. */
export function cleanClaims(json, segments) {
  const seen = new Set(), out = [];
  for (const c of Array.isArray(json?.claims) ? json.claims : []) {
    const claim = String(c?.claim ?? "").trim().slice(0, 300);
    let quote = String(c?.quote ?? "").trim().slice(0, 400);
    let time = locateQuote(segments, quote);
    if (time === undefined) { quote = claim; time = locateQuote(segments, claim); }   // vale se la frase è stata detta così
    if (!claim || time === undefined || seen.has(norm(claim))) continue;
    seen.add(norm(claim));
    out.push({
      claim, quote, time,
      checkable: c.checkable !== false, timeless: c.timeless === true,
      queryThen: String(c.query_then || claim).slice(0, 300),
      queryNow: String(c.query_now || claim).slice(0, 300),
    });
    if (out.length === MAX_CLAIMS) break;
  }
  return out;
}
/** Converte il testo restituito da web_search_exa in fonti. */
export function parseExa(text) {
  const out = [], seen = new Set();
  for (const block of String(text ?? "").split(/\n\s*---\s*\n/)) {
    const head = k => (new RegExp(`^${k}:[ \\t]*(.*)$`, "m").exec(block) || [])[1]?.trim() ?? "";
    const url = safeUrl(head("URL"));
    if (!url || seen.has(url)) continue;
    seen.add(url);
    const at = block.search(/^Highlights:/m);
    const snippet = at < 0 ? "" : block.slice(at + 11).replace(/\s+/g, " ").trim().slice(0, 1800);
    const day = parseDay(head("Published"));
    out.push({ url, title: head("Title").slice(0, 180) || new URL(url).hostname, snippet, day });
  }
  return out;
}
/** Se l'indirizzo cita un anno precedente alla data dichiarata, la pagina può essere stata riscritta. */
export function maybeRewritten(source) {
  if (source.day == null) return false;
  const years = (new URL(source.url).pathname.match(/(?<!\d)20[0-3]\d(?!\d)/g) || []).map(Number);
  return years.length > 0 && Math.max(...years) < new Date(source.day).getUTCFullYear();
}
const yearsIn = s => (String(s).match(/(?<![\d.,])20[0-4]\d(?![\d]|[.,]\d)/g) || []).map(Number);
/** La data dichiarata può essere quella di creazione di una pagina aggiornata anni dopo:
 *  se il testo parla di anni ben successivi al video, non prova che cosa fosse vero allora. */
export function looksLaterThan(text, cut, slack = 0) {
  return yearsIn(text).some(y => y > new Date(cut).getUTCFullYear() + slack);
}
/** Exa non filtra per data: qui si decide quali fonti valgono per "allora" e quali per "oggi". */
/** La pagina stessa dichiara un aggiornamento in un anno successivo, ad esempio "Updated 03 April 2024". */
export function updatedAfter(text, year) {
  return [...String(text).matchAll(/\b(?:updated|modified|aggiornat\w*|modificat\w*)\b[^\n.]{0,25}?\b(20\d\d)\b/gi)].some(m => +m[1] > year);
}
export function splitSources(sources, videoDay, today, timeless = false, limit = 5) {
  const uniq = [...new Map(sources.filter(s => s.snippet).map(s => [s.url, s])).values()];
  const cut = videoDay + THEN_MARGIN_DAYS * DAY;
  const then = uniq.filter(s => s.day != null && s.day <= cut && !looksLaterThan(s.title + " " + s.snippet, cut, 1)
      && !updatedAfter(s.snippet, new Date(videoDay).getUTCFullYear()))
    .sort((a, b) => Math.abs(a.day - videoDay) - Math.abs(b.day - videoDay)).slice(0, limit);
  const fresh = s => s.day != null && today - s.day <= STALE_DAYS * DAY;
  const now = uniq.filter(s => fresh(s) || s.day == null || timeless)
    .sort((a, b) => (b.day ?? today - STALE_DAYS * DAY) - (a.day ?? today - STALE_DAYS * DAY)).slice(0, limit)
    .map(s => ({ ...s, stale: s.day != null && !fresh(s) }));
  return { then, now };
}
/** Un verdetto netto richiede una fonte del periodo giusto e una frase realmente presente. */
export function gateVerdict(raw, pool) {
  const verdict = String(raw?.verdict ?? "");
  const explanation = String(raw?.explanation ?? "").trim().slice(0, 400);
  if (verdict === "uncheckable") return { verdict, explanation, source: null, quote: "" };
  const source = Number.isInteger(raw?.source) ? pool[raw.source - 1] : undefined;
  const quote = String(raw?.quote ?? "").trim().slice(0, 300);
  if (DECIDED.includes(verdict) && source && containsQuote(source.snippet, quote))
    return { verdict, explanation, source, quote };
  // La spiegazione di un verdetto scartato potrebbe affermare cose non dimostrate: non la mostriamo.
  const rejected = DECIDED.includes(verdict);
  return { verdict: "unclear", explanation: rejected ? "" : explanation, source: null, quote: "",
    reason: !pool.length ? "noSources" : rejected ? "quoteMissing" : "" };
}
export function estimate({ audioSeconds = 0, claims = 0, extract = true }) {
  return audioSeconds * (PRICES.sttSecond + PRICES.timingSecond) + (extract ? PRICES.extract : 0) + claims * (2 * PRICES.search + PRICES.judge);
}
/** Divide il testo in frasi e dà a ognuna il suo inizio. I tempi vengono da un secondo servizio, che può scrivere
 *  alcune parole in modo diverso: si cerca la frase vicino alla posizione attesa. Senza tempi si stima dalla lunghezza. */
export function timeSentences(text, words, duration) {
  const flat = s => norm(s).replace(/ /g, "");
  const sentences = String(text).split(/(?<=[.!?…])\s+/).map(s => s.trim()).filter(s => flat(s));
  const total = sentences.reduce((n, s) => n + flat(s).length, 0);
  let heard = ""; const starts = [];
  for (const w of words || []) if (Number.isFinite(w?.start) && flat(w.word)) { starts.push([heard.length, w.start]); heard += flat(w.word); }
  const usable = heard.length >= total * 0.7 && heard.length <= total * 1.4;   // altrimenti non è lo stesso parlato
  let pos = 0, last = 0;
  return sentences.map(s => {
    const f = flat(s), share = pos / total; pos += f.length;
    let time = share * duration;
    if (usable) {
      const expected = Math.round(share * heard.length), span = Math.max(40, heard.length * 0.03), head = f.slice(0, 12);
      let best = -1;
      for (let i = heard.indexOf(head, Math.max(0, expected - span)); i >= 0 && i <= expected + span; i = heard.indexOf(head, i + 1))
        if (best < 0 || Math.abs(i - expected) < Math.abs(best - expected)) best = i;
      const at = best < 0 ? expected : best;
      time = starts.reduce((t, [o, st]) => o <= at ? st : t, 0);
    }
    last = Math.max(last, Math.min(time, duration));
    return { time: last, text: s };
  });
}
export function clock(s) {
  s = Math.max(0, Math.floor(s));
  const p = n => String(n).padStart(2, "0"), h = Math.floor(s / 3600);
  return (h ? h + ":" : "") + p(Math.floor(s / 60) % 60) + ":" + p(s % 60);
}
function stamp(sec, sep) {
  const ms = Math.round(sec * 1000), p = (n, l = 2) => String(n).padStart(l, "0");
  return `${p(Math.floor(ms / 3600000))}:${p(Math.floor(ms / 60000) % 60)}:${p(Math.floor(ms / 1000) % 60)}${sep}${p(ms % 1000, 3)}`;
}
/** Note a tempo; quelle vicine non si sovrappongono. Le note senza minuto restano fuori. */
export function buildSubtitles(notes, format = "srt", seconds = 6) {
  const list = notes.filter(n => n.time != null && n.text).sort((a, b) => a.time - b.time);
  let free = 0;
  const cues = list.map((n, i) => {
    const start = Math.max(n.time, free);
    const next = list[i + 1]?.time ?? Infinity;
    const end = next > start + 2 ? Math.min(start + seconds, next) : start + 2;
    free = end;
    const sep = format === "vtt" ? "." : ",";
    const text = n.text.replace(/-->/g, "→").replace(/\s+/g, " ").trim();
    const safe = format === "vtt" ? text.replace(/&/g, "&amp;").replace(/</g, "&lt;") : text;
    return `${i + 1}\n${stamp(start, sep)} --> ${stamp(end, sep)}\n${safe}\n`;
  });
  return (format === "vtt" ? "WEBVTT\n\n" : "") + cues.join("\n");
}
