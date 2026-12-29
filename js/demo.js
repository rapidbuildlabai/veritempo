// Provider simulato: stessi formati di Exa e del modello, nessuna rete e nessun credito.
// Le fonti sono pagine reali lette il 29/12/2026; i verdetti sono scritti a mano.
import { parseExa } from "./core.js";
export const DEMO_DATE = "2023-02-10", DEMO_TODAY = Date.parse("2026-12-29"), DEMO_DURATION = 200;
export const DEMO_TEXT = {
  it: `[00:05] Benvenuti, oggi parliamo di spazio e tecnologia.
[00:24] Saturno ha 83 lune conosciute, un numero enorme.
[01:12] ChatGPT non può cercare informazioni aggiornate sul web.
[01:58] La Grande Muraglia si vede a occhio nudo dalla Luna.
[02:52] Tra dieci anni andremo tutti in vacanza nello spazio.`,
  en: `[00:05] Welcome, today we talk about space and technology.
[00:24] Saturn has 83 known moons, a huge number.
[01:12] ChatGPT cannot look up current information on the web.
[01:58] The Great Wall can be seen with the naked eye from the Moon.
[02:52] In ten years we will all go on holiday in space.`,
};
const src = (title, url, published, text) => `Title: ${title}\nURL: ${url}\n${published ? `Published: ${published}T00:00:00.000Z\n` : ""}Highlights:\n${text}`;
const SOURCES = {
  moon: src("Jupiter overtakes Saturn's moon count", "https://gizmodo.com/jupiter-most-moons-in-the-solar-system-saturn-1850070379", "2023-02-03", "Saturn, which only has 83 documented moons.")
    + "\n\n---\n\n" + src("Saturn's moons and rings, DLR", "https://www.dlr.de/en/research-and-transfer/projects-and-missions/cassini-huygens/saturns-moons-and-rings", "", "Saturn has 293 known moons."),
  gpt: src("ChatGPT, The Asia Business Daily", "https://view.asiae.co.kr/en/article/2023013112490557935", "2023-02-01", "Limited to 2021 Information")
    + "\n\n---\n\n" + src("ChatGPT search, OpenAI", "https://help.openai.com/en/articles/9237897-chatgpt-search", "", "ChatGPT can search the web to answer questions with current information"),
  wall: src("Is China's Great Wall Visible from Space?", "https://www.scientificamerican.com/article/is-chinas-great-wall-visible-from-space/", "2008-02-21", "visible from the moon. Both are false, say astronauts")
    + "\n\n---\n\n" + src("Can you see the Great Wall of China from space?", "https://www.skyatnightmagazine.com/space-science/can-you-see-great-wall-china-from-space", "2026-12-07", "One space-based myth that we all have heard"),
};
const C = {
  it: [["Saturno ha 83 lune conosciute.", "Saturno ha 83 lune conosciute", "moon"], ["ChatGPT non può cercare informazioni aggiornate sul web.", "ChatGPT non può cercare informazioni aggiornate sul web", "gpt"],
    ["La Grande Muraglia si vede a occhio nudo dalla Luna.", "La Grande Muraglia si vede a occhio nudo dalla Luna", "wall"], ["Tra dieci anni andremo tutti in vacanza nello spazio.", "Tra dieci anni andremo tutti in vacanza nello spazio", ""]],
  en: [["Saturn has 83 known moons.", "Saturn has 83 known moons", "moon"], ["ChatGPT cannot look up current information on the web.", "ChatGPT cannot look up current information on the web", "gpt"],
    ["The Great Wall can be seen with the naked eye from the Moon.", "The Great Wall can be seen with the naked eye from the Moon", "wall"], ["In ten years we will all go on holiday in space.", "In ten years we will all go on holiday in space", ""]],
};
const V = {
  it: { moon: "Le scoperte successive hanno portato il totale a 293.", gpt: "Ora può fare ricerche sul web.", wall: "È un mito molto diffuso." },
  en: { moon: "Later discoveries raised the total to 293.", gpt: "It can now search the web.", wall: "This is a widespread myth." },
};
const PICK = { moon: "Saturn has 293 known moons", gpt: "ChatGPT can search the web", wall: "One space-based myth that we all have heard" };
export function demoClient(lang) {
  let judged = 0;
  const pause = () => new Promise(r => setTimeout(r, typeof document === "undefined" ? 0 : 350));
  return {
    spent: { value: 0, searches: 0 },
    async search(q) { await pause(); return parseExa(SOURCES[q]); },
    async chat(system) {
      await pause();
      if (system.startsWith("You select")) return JSON.stringify({ claims: C[lang].map(([claim, quote, k]) => ({ claim, quote, checkable: !!k, timeless: k === "wall", query_then: k, query_now: k })) });
      const k = ["moon", "gpt", "wall"][judged++ % 3];
      // In tutti e tre i casi la fonte recente è la prima della lista "oggi".
      return JSON.stringify({ verdict: "false", quote: PICK[k], explanation: V[lang][k], source: 1 });
    },
  };
}
