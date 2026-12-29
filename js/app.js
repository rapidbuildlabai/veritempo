import { parseTranscript, estimate, clock, buildSubtitles, maybeRewritten, parseDay } from "./core.js";
import { createClient, ApiError } from "./api.js";
import { findClaims, checkClaim } from "./pipeline.js";
import { demoClient, DEMO_TEXT, DEMO_DATE, DEMO_TODAY } from "./demo.js";
import { toWav, MAX_BYTES, MAX_SECONDS } from "./media.js";
import { T } from "./i18n.js";

const $ = id => document.getElementById(id), DRAFT = "veritempo-draft";
let lang = "it", state = { claims: [], results: [], demo: false, client: null, videoDate: "" }, busy = false, mediaUrl = null, fileSeconds = 0;
const t = k => T[lang][k];
const money = n => new Intl.NumberFormat(lang, { style: "currency", currency: "USD", maximumFractionDigits: 3 }).format(n);
const day = ms => new Intl.DateTimeFormat(lang, { dateStyle: "long", timeZone: "UTC" }).format(ms);
function h(tag, props = {}, ...kids) {   // solo textContent: nessun HTML da modelli o fonti
  const e = Object.assign(document.createElement(tag), props);
  e.append(...kids.filter(k => k != null && k !== "")); return e;
}
function setLang(l) {
  // I testi dell'esempio dipendono dalla lingua: cambiandola, l'esempio va riaperto.
  if (state.demo && l !== lang) { state.claims = []; state.results = []; $("choose").hidden = $("results").hidden = true; }
  lang = T[l] ? l : "it"; document.documentElement.lang = lang;
  document.querySelectorAll("[data-t]").forEach(e => { e.textContent = t(e.dataset.t); });
  document.querySelectorAll("[data-lang]").forEach(b => b.setAttribute("aria-pressed", b.dataset.lang === lang));
  $("text").placeholder = t("textPh"); $("error").textContent = ""; $("status").textContent = "";
  updateCost(); if (!$("choose").hidden) renderClaims(); if (!$("results").hidden) renderResults(); save();
}
function save() { try { sessionStorage.setItem(DRAFT, JSON.stringify({ lang, text: state.demo ? "" : $("text").value, date: state.demo ? "" : $("date").value })); } catch { /* memoria non disponibile */ } }
function fail(key) { $("error").textContent = T[lang].e[key] ?? T[lang].e.other; $("status").textContent = ""; $("error").scrollIntoView({ block: "center" }); }
function failWith(err) {
  if (!(err instanceof ApiError)) return fail(T[lang].e[err?.message] ? err.message : "other");
  fail(err.code === "NETWORK" ? "net" : err.status);
}
function setBusy(v) { busy = v; for (const id of ["find", "demo", "check"]) $(id).disabled = v; document.querySelectorAll("[data-lang]").forEach(b => { b.disabled = v; }); }
function updateCost() {
  const text = $("text").value.trim();
  $("cost").textContent = text || fileSeconds ? `${t("cost")} ${money(estimate({ audioSeconds: text ? 0 : fileSeconds }))}` : "";
}
const chosen = () => [...document.querySelectorAll("#claims input:checked")].map(i => state.claims[+i.value]);
function updateCost2() { $("cost2").textContent = state.demo ? "" : `${t("cost")} ${money(estimate({ claims: chosen().filter(c => c.checkable).length, extract: false }))}`; }

function renderClaims() {
  $("claims").replaceChildren(...state.claims.map((c, i) => h("label", { className: "pick" }, h("input", { type: "checkbox", value: i, checked: true, onchange: updateCost2 }),
    h("span", {}, h("span", { className: "time" }, c.time == null ? t("noTime") : clock(c.time)), " ", c.claim))));
  $("choose").hidden = false; updateCost2();
}
function side(title, v) {
  const box = h("div", { className: "side" }, h("h4", {}, title), h("span", { className: `badge ${v.verdict}` }, t("v")[v.verdict]));
  if (v.explanation) box.append(h("p", {}, v.explanation));
  if (v.reason) box.append(h("p", {}, t("r")[v.reason]));
  if (v.verdict === "uncheckable" && !v.explanation) box.append(h("p", {}, t("opinion")));
  if (v.source) {
    const s = v.source;
    box.append(h("blockquote", {}, `«${v.quote}»`), h("a", { href: s.url, target: "_blank", rel: "noopener noreferrer" }, s.title),
      h("p", { className: "hint" }, s.day == null ? t("noDate") : `${t("published")} ${day(s.day)}`));
    if (maybeRewritten(s)) box.append(h("span", { className: "flag" }, t("rewritten")));
    if (s.stale) box.append(h("span", { className: "flag" }, t("stale")));
  }
  return box;
}
/** Estratto leggibile: senza tag né simboli di formattazione. Serve solo per mostrarlo. */
function excerpt(text) {
  const s = text.replace(/<\/?[a-z][^>]*>/gi, "").replace(/(^|\s)#{1,6}\s+/g, "$1").replace(/\*\*/g, "").replace(/\s+/g, " ").trim();
  return s.length > 220 ? s.slice(0, 220).replace(/\s+\S*$/, "") + "…" : s;
}
function thenBox(r) {
  const box = h("div", { className: "side" }, h("h4", {}, `${t("then")}, ${day(Date.parse(state.videoDate))}`));
  if (r.now.verdict === "uncheckable") return h("div", { className: "side" }, h("h4", {}, t("then")), h("p", {}, t("opinion")));
  if (!r.then.length) box.append(h("p", {}, t("noThen")));
  for (const s of r.then) box.append(h("p", {}, h("a", { href: s.url, target: "_blank", rel: "noopener noreferrer" }, s.title), h("br"), h("span", { className: "time" }, `${t("published")} ${day(s.day)}`)),
    h("blockquote", {}, excerpt(s.snippet)));
  if (r.then.length) box.append(h("p", { className: "hint" }, t("thenNote")));
  return box;
}
function noteText(r) {
  if (["unclear", "uncheckable"].includes(r.now.verdict)) return "";
  return `[VeriTempo] ${r.claim} ${t("now")}: ${t("v")[r.now.verdict].toLowerCase()}. ${r.now.explanation}`.trim();
}
const notes = () => state.results.map(r => ({ time: r.time, text: noteText(r) }));
function renderResults() {
  $("results").hidden = false; $("demoNote").hidden = !state.demo; $("player").hidden = state.demo || !mediaUrl;
  $("timeline").replaceChildren(...state.results.map((r, i) => h("button", { type: "button", onclick: () => { $(`r${i}`).scrollIntoView({ block: "center" }); if (!$("player").hidden && r.time != null) $("video").currentTime = r.time; } },
    `${r.time == null ? i + 1 : clock(r.time)} · ${t("v")[r.now.verdict]}`)));
  $("cards").replaceChildren(...state.results.map((r, i) => h("article", { className: "card", id: `r${i}` },
    h("span", { className: "time" }, r.time == null ? "" : clock(r.time)),
    h("p", { className: "claim" }, r.claim), h("p", { className: "hint" }, `${t("said")}: «${r.quote}»`),
    h("div", { className: "cols" }, side(t("now"), r.now), thenBox(r)))));
  const any = notes().some(n => n.text && n.time != null); $("srt").disabled = $("vtt").disabled = !any;
}
async function find(demo) {
  if (busy) return;
  $("error").textContent = "";
  const date = $("date").value, text = $("text").value.trim(), file = $("file").files[0], key = document.querySelector("polli-connect")?.apiKey;
  if (!demo) {
    if (!text && !file) return fail("input");
    if (parseDay(date) == null || Date.parse(date) > Date.now()) return fail("date");
    if (!key) return fail("login");
  }
  setBusy(true); $("choose").hidden = $("results").hidden = true; $("video").pause();
  const client = demo ? demoClient(lang) : createClient({ apiKey: key });
  state = { claims: [], results: [], demo, client, videoDate: demo ? DEMO_DATE : date };
  try {
    let segments;
    if (demo) segments = parseTranscript(DEMO_TEXT[lang]);
    else if (text) segments = parseTranscript(text);
    else {
      $("status").textContent = t("reading"); const wav = await toWav(file);
      $("status").textContent = t("transcribing"); segments = await client.transcribe(wav.blob, wav.duration);
      // La trascrizione pagata resta nel campo: un nuovo tentativo non la riaddebita.
      $("text").value = segments.map(s => (s.time == null ? "" : `[${clock(s.time)}] `) + s.text).join("\n").slice(0, 30000); updateCost(); save();
    }
    $("status").textContent = t("finding");
    state.claims = await findClaims(client, segments, { videoDate: state.videoDate, lang });
    if (!state.claims.length) return fail("none");
    renderClaims(); $("status").textContent = "";
    $("choose").scrollIntoView({ block: "start" });
  } catch (e) { failWith(e); } finally { setBusy(false); }
}
async function check() {
  if (busy) return;
  const list = chosen(); if (!list.length) return fail("pick");
  $("error").textContent = ""; setBusy(true); state.results = []; $("results").hidden = true;
  let last = null;
  if (state.demo) state.client = demoSubset(list);
  for (const [i, c] of list.entries()) {
    $("status").textContent = `${t("checking")} ${i + 1}/${list.length}…`;
    try { state.results.push(await checkClaim(state.client, c, { videoDate: state.videoDate, today: state.demo ? DEMO_TODAY : Date.now(), lang })); renderResults(); }
    catch (e) { last = e; if (e.fatal || e.code === "NETWORK") break; }
  }
  setBusy(false);
  if (last) { failWith(last); if (state.results.length) $("status").textContent = t("stopped"); }
  else {
    $("status").textContent = t("done") + (state.demo ? "" : ` ${t("spent")} ${money(state.client.spent.value)}, ${state.client.spent.searches} ${t("searches")}.`);
    $("results").scrollIntoView({ block: "start" });
  }
}
/** Nell'esempio il giudizio va associato all'affermazione scelta, non all'ordine delle chiamate. */
function demoSubset(list) {
  const checkable = state.claims.filter(c => c.checkable), order = list.filter(c => c.checkable);
  let n = 0;
  return { ...state.client, spent: state.client.spent, async chat(s, u) {
    const one = demoClient(lang), target = checkable.indexOf(order[n++]);
    let out; for (let i = 0; i <= target; i++) out = await one.chat(s, u);
    return out;
  } };
}
function download(kind) {
  const url = URL.createObjectURL(new Blob([buildSubtitles(notes(), kind)], { type: kind === "vtt" ? "text/vtt" : "application/x-subrip" }));
  h("a", { href: url, download: `veritempo-${lang}.${kind}` }).click(); setTimeout(() => URL.revokeObjectURL(url), 5000);
}
async function report() {
  const line = (w, v) => `- ${w}: ${t("v")[v.verdict]}. ${v.explanation}${v.source ? `\n  «${v.quote}» ${v.source.url} (${v.source.day == null ? t("noDate") : day(v.source.day)})` : ""}`;
  const text = `VeriTempo\n${day(Date.parse(state.videoDate))}${state.demo ? "\n" + t("demoNote") : ""}\n\n`
    + state.results.map(r => `${r.time == null ? "" : clock(r.time) + " "}${r.claim}\n${line(t("now"), r.now)}\n- ${t("then")}: ${r.then.map(s => `${s.url} (${day(s.day)})`).join(", ") || t("noThen")}`).join("\n\n") + `\n\n${t("warning")}`;
  try { await navigator.clipboard.writeText(text); $("status").textContent = t("copied"); } catch { $("status").textContent = t("copyFail"); }
}
$("file").addEventListener("change", () => {
  if (mediaUrl) URL.revokeObjectURL(mediaUrl);
  mediaUrl = null; fileSeconds = 0; $("error").textContent = ""; $("video").removeAttribute("src"); $("player").hidden = true;
  const f = $("file").files[0]; updateCost(); if (!f) return;
  if (f.size > MAX_BYTES) { $("file").value = ""; return fail("big"); }
  // Un nuovo file sostituisce la trascrizione precedente, che altrimenti avrebbe la precedenza.
  $("text").value = ""; mediaUrl = URL.createObjectURL(f); $("video").src = mediaUrl; save();
});
$("video").addEventListener("loadedmetadata", () => { const d = $("video").duration; fileSeconds = Number.isFinite(d) ? d : 0; updateCost(); if (fileSeconds > MAX_SECONDS) fail("long"); });
$("video").addEventListener("timeupdate", () => { const now = $("video").currentTime, n = notes().findLast(x => x.text && x.time != null && now >= x.time && now < x.time + 6); $("overlay").hidden = !n; if (n) $("overlay").textContent = n.text; });
$("text").addEventListener("input", () => { updateCost(); state.demo = false; save(); }); $("date").addEventListener("change", save);
$("find").onclick = () => find(false); $("demo").onclick = () => find(true); $("check").onclick = check;
$("srt").onclick = () => download("srt"); $("vtt").onclick = () => download("vtt"); $("report").onclick = report;
document.querySelectorAll("[data-lang]").forEach(b => { b.onclick = () => setLang(b.dataset.lang); });
let draft = {}; try { draft = JSON.parse(sessionStorage.getItem(DRAFT)) || {}; } catch { /* bozza illeggibile */ }
$("text").value = draft.text || ""; $("date").value = draft.date || ""; $("date").max = new Date().toISOString().slice(0, 10);
setLang(draft.lang || (navigator.language.startsWith("it") ? "it" : "en"));
