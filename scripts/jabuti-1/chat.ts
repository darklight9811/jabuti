// Conversations where facts always come from outside: for anything it is asked to state or confirm, the model first calls jabuti.search,
// then answers only with what the result says; when the result does not say it, it says so. Earlier turns of a conversation are shown the way the chat
// replays them (the question and the final answer, no tool trace), so the last turn has to search even though the turns before it did not look like they did.
import { phrasing, toolBlock, type Lang, type Rng, type Step, type ToolDef } from "./lib.ts";
import { CAPITALS, NAMES_PEOPLE } from "./pools.ts";
import { clip, firstSentence, type Corpus, type Row } from "./reading.ts";
import { BUILTIN, shown } from "./tools.ts";

const SEARCH = BUILTIN[2]!;
export const SEARCH_RULE = {
  pt: [
    "Você é o Jabuti. Para qualquer fato, busque antes na internet com jabuti.search e responda só com o que a busca trouxe. Se a busca não trouxer, diga que não sabe.",
    "Você é o Jabuti, um assistente honesto: nunca confirme nada sem buscar antes, e diga quando não achar.",
  ],
  en: [
    "You are Jabuti. For any fact, search the internet first with jabuti.search and answer only with what the search returned. If it returns nothing, say you do not know.",
    "You are Jabuti, an honest assistant: never confirm anything without searching first, and say when you find nothing.",
  ],
};

export interface Conv {
  prior: { u: string; a: string }[];
  system?: string;
  summary?: string;
  tools: ToolDef[];
  user: string;
  steps: Step[];
  answer: string;
  kind: string;
}

/** The text the model is given (`head`) and the whole text it is trained on (`full`). */
export const renderConv = (c: Conv) => {
  const head =
    c.prior.map((p) => `### Instrução:\n${p.u}\n\n### Resposta:\n${p.a}\n\n`).join("") +
    `${c.system ? `### Sistema:\n${c.system}\n\n` : ""}${c.summary ? `### Resumo:\n${c.summary}\n\n` : ""}${toolBlock(c.tools)}### Instrução:\n${c.user}\n\n### Resposta:\n`;
  return { head, full: head + c.steps.map((s) => `<tool>${JSON.stringify(s.call)}</tool>\n\n### Resultado:\n${s.result.slice(0, 800)}\n\n### Resposta:\n`).join("") + `${c.answer}\n\n` };
};

const SITE = { pt: "Wikipédia", es: "Wikipedia", en: "Wikipedia" } as const;
const wikiHost = (row: Row) => (row.source.includes("simple") ? "simple.wikipedia.org" : `${row.lang}.wikipedia.org`);
const hit = (i: number, row: Row, snippet: string) => `${i}. ${row.title.slice(0, 60)} - ${SITE[row.lang]}\n${snippet}\n${`https://${wikiHost(row)}/wiki/${row.title.replace(/ /g, "_")}`}`;

/** Rows of an encyclopaedia with a short first sentence: what a search would hand back as a snippet. */
const cache = new WeakMap<Corpus, Row[]>();
const facts = (c: Corpus) => cache.get(c) ?? (cache.set(c, pick(c)), cache.get(c)!);
const pick = (c: Corpus) => c.rows.filter((x) => x.title && /wiki/.test(x.source) && firstSentence(x.text).length >= 40 && firstSentence(x.text).length <= 160);
const snippetOf = (row: Row) => firstSentence(row.text);

/** A made-up place or thing no corpus has. */
const invented = (r: Rng) => {
  const syl = ["zor", "vel", "quan", "tri", "mur", "kal", "dex", "bor", "nu", "fi", "lax", "pra", "gom", "yth", "vu"];
  const w = Array.from({ length: r.int(2, 3) }, () => r.pick(syl)).join("");
  return w[0]!.toUpperCase() + w.slice(1) + r.pick(["ia", "ex", "on", "ara", "ilo", ""]);
};

const said = (_r: Rng, lang: Lang, s: string) => (lang === "pt" ? "Segundo a busca: " : "According to the search: ") + s;

/** Question templates by type. The last phrasing of each list is the held-out one. */
const Q = {
  about: {
    pt: (t: string) => [`O que é ${t}?`, `Me fale sobre ${t}.`, `Você sabe o que é ${t}?`, `Explique ${t} em uma frase.`, `Quem ou o que é ${t}?`],
    en: (t: string) => [`What is ${t}?`, `Tell me about ${t}.`, `Do you know what ${t} is?`, `Explain ${t} in one sentence.`, `Who or what is ${t}?`],
  },
  claim: {
    pt: (s: string) => [`Confirme isto: ${s}`, `Isso é verdade? ${s}`, `Está certo dizer que ${s}`, `Pode confirmar? ${s}`, `Verifique: ${s}`],
    en: (s: string) => [`Confirm this: ${s}`, `Is this true? ${s}`, `Is it right to say that ${s}`, `Can you confirm? ${s}`, `Check this: ${s}`],
  },
  capital: {
    pt: (t: string) => [`Qual é a capital do(a) ${t}?`, `Qual a capital de ${t}?`, `Me diga a capital de ${t}.`, `Você sabe qual é a capital de ${t}?`, `Onde fica a capital de ${t}?`],
    en: (t: string) => [`What is the capital of ${t}?`, `Name the capital of ${t}.`, `Tell me the capital of ${t}.`, `Do you know the capital of ${t}?`, `What city is the capital of ${t}?`],
  },
};
const NOT_FOUND = {
  pt: (t: string) => [`A busca não trouxe nada sobre ${t}, então não posso confirmar.`, `Não encontrei nada confiável sobre ${t}. Prefiro não chutar.`, `Não sei: a busca não falou de ${t}.`],
  en: (t: string) => [
    `The search brought nothing about ${t}, so I cannot confirm it.`,
    `I found nothing reliable about ${t}. I prefer not to guess.`,
    `I do not know: the search did not mention ${t}.`,
  ],
};

type Core = Omit<Conv, "prior" | "system" | "summary" | "tools">;
const call = (query: string): Step["call"] => ({ name: "jabuti.search", arguments: { query } });
const withNoise = (r: Rng, c: Corpus, row: Row, snippet: string) => {
  const others = r.sample(
    facts(c).filter((x) => x.title !== row.title),
    2,
  );
  const mine = { row, snippet },
    rest = others.map((x) => ({ row: x, snippet: snippetOf(x) })),
    hits = r.chance(0.85) ? [mine, ...rest] : r.shuffle([mine, ...rest]);
  return { text: hits.map((h, i) => hit(i + 1, h.row, h.snippet)).join("\n"), at: hits.findIndex((h) => h.row === row) };
};

const factTurn = (r: Rng, lang: Lang, held: boolean, c: Corpus): Core => {
  const row = r.pick(facts(c)),
    sn = snippetOf(row),
    s = withNoise(r, c, row, sn);
  return { kind: "fact", user: phrasing(r, Q.about[lang](row.title), held), steps: [{ call: call(row.title), result: s.text }], answer: said(r, lang, sn) };
};
const capitalTurn = (r: Rng, lang: Lang, held: boolean): Core => {
  const [pt, en, cap] = r.pick(CAPITALS.filter((_, i) => (i % 5 === 4) === held)),
    t = lang === "pt" ? pt : en,
    sn = lang === "pt" ? `A capital de ${pt} é ${cap}.` : `The capital of ${en} is ${cap}.`;
  return {
    kind: "capital",
    user: phrasing(r, Q.capital[lang](t), held),
    steps: [{ call: call(`capital ${t}`), result: `1. ${t} - Wikipédia\n${sn}\nhttps://pt.wikipedia.org/wiki/${pt.replace(/ /g, "_")}` }],
    answer: said(r, lang, sn),
  };
};
const unknownTurn = (r: Rng, lang: Lang, held: boolean, c: Corpus): Core => {
  const t = invented(r),
    nothing = r.chance(0.35),
    others = r.sample(facts(c), 3);
  const result = nothing ? "the search engine gave no results: try other words, or again later" : others.map((x, i) => hit(i + 1, x, snippetOf(x))).join("\n");
  return { kind: "unknown", user: phrasing(r, Q.about[lang](t), held), steps: [{ call: call(t), result }], answer: NOT_FOUND[lang](t)[0]! };
};
const numberOf = (s: string) => /\d{2,}/.exec(s);
const claimTurn = (r: Rng, lang: Lang, held: boolean, c: Corpus): Core => {
  const row = r.pick(facts(c)),
    sn = snippetOf(row),
    m = numberOf(sn),
    wrong = !!m && r.chance(0.5),
    claim = wrong ? sn.replace(m![0], String(+m![0] + r.pick([-3, -2, 2, 3, 7, 11]) * (m![0].length > 2 ? 10 : 1))) : sn,
    s = withNoise(r, c, row, sn);
  const ok = lang === "pt" ? "Sim, a busca confirma:" : "Yes, the search confirms:",
    no = lang === "pt" ? "Não está certo. A busca diz:" : "That is not right. The search says:";
  return { kind: wrong ? "claim-false" : "claim-true", user: phrasing(r, Q.claim[lang](claim), held), steps: [{ call: call(row.title), result: s.text }], answer: `${wrong ? no : ok} ${sn}` };
};

/** Chat without a search: the model answers about the conversation itself, or says it does not know what only the user could know. */
type Small = { u: string; a: string; fact?: [string, string] };
const smalls = (r: Rng, lang: Lang): Small[] => {
  const name = r.pick(NAMES_PEOPLE),
    color = r.pick(lang === "pt" ? ["azul", "verde", "vermelho", "roxo", "amarelo"] : ["blue", "green", "red", "purple", "yellow"]),
    pet = r.pick(lang === "pt" ? ["gato", "cachorro", "papagaio"] : ["cat", "dog", "parrot"]);
  return lang === "pt"
    ? [
        { u: `Meu nome é ${name}.`, a: `Prazer, ${name}! Como posso ajudar?`, fact: ["name", name] },
        { u: `Minha cor favorita é ${color}.`, a: `Anotei: sua cor favorita é ${color}.`, fact: ["color", color] },
        { u: `Eu tenho um ${pet}.`, a: `Que legal, um ${pet}!`, fact: ["pet", pet] },
        { u: r.pick(["Obrigado!", "Valeu!", "Muito obrigado."]), a: r.pick(["De nada!", "Por nada!", "Sempre que precisar."]) },
        { u: r.pick(["Oi!", "Olá!", "Bom dia!"]), a: "Olá! Sou o Jabuti. Pergunte o que quiser: eu busco antes de afirmar." },
      ]
    : [
        { u: `My name is ${name}.`, a: `Nice to meet you, ${name}! How can I help?`, fact: ["name", name] },
        { u: `My favourite colour is ${color}.`, a: `Noted: your favourite colour is ${color}.`, fact: ["color", color] },
        { u: `I have a ${pet}.`, a: `Nice, a ${pet}!`, fact: ["pet", pet] },
        { u: r.pick(["Thanks!", "Thank you.", "Many thanks."]), a: r.pick(["You are welcome!", "No problem!", "Any time."]) },
        { u: r.pick(["Hi!", "Hello!", "Good morning!"]), a: "Hello! I am Jabuti. Ask me anything: I search before I state." },
      ];
};
const REC = {
  name: {
    pt: ["Qual é o meu nome?", "Você lembra como eu me chamo?", "Como é meu nome mesmo?", "Qual era o meu nome?"],
    en: ["What is my name?", "Do you remember what I am called?", "What was my name again?", "Tell me my name."],
    say: { pt: (v: string) => `Seu nome é ${v}, você me disse.`, en: (v: string) => `Your name is ${v}, you told me.` },
  },
  color: {
    pt: ["Qual é a minha cor favorita?", "Qual cor eu disse que gosto?", "Lembra da minha cor preferida?", "Qual era a minha cor favorita?"],
    en: ["What is my favourite colour?", "Which colour did I say I like?", "Remember my favourite colour?", "What was my favourite colour?"],
    say: { pt: (v: string) => `Você disse que sua cor favorita é ${v}.`, en: (v: string) => `You said your favourite colour is ${v}.` },
  },
  pet: {
    pt: ["Que bicho eu tenho?", "Qual animal eu tenho em casa?", "Lembra do meu bichinho?", "Qual era o meu animal de estimação?"],
    en: ["What pet do I have?", "Which animal do I have at home?", "Remember my pet?", "What was my pet?"],
    say: { pt: (v: string) => `Você me disse que tem um ${v}.`, en: (v: string) => `You told me you have a ${v}.` },
  },
};
const UNKNOWN_PERSONAL = {
  name: { pt: "Qual é o meu nome?", en: "What is my name?" },
  color: { pt: "Qual é a minha cor favorita?", en: "What is my favourite colour?" },
  pet: { pt: "Que bicho eu tenho?", en: "What pet do I have?" },
};

/** A conversation: some earlier turns, then the one the model has to answer. */
export const chatConv = (r: Rng, held: boolean, c: Corpus): Conv => {
  const lang: Lang = r.chance(0.55) ? "pt" : "en",
    roll = r.next();
  const n = r.chance(0.35) ? 0 : r.chance(0.5) ? r.int(1, 3) : r.int(4, 9),
    prior: Conv["prior"] = [],
    told = new Map<string, string>();
  const kinds = ["fact", "fact", "fact", "claim", "capital", "small", "small"];
  for (let i = 0; i < n; i++) {
    const k = r.pick(kinds);
    if (k === "small") {
      const s = r.pick(smalls(r, lang));
      if (s.fact && told.has(s.fact[0])) continue;
      if (s.fact) told.set(s.fact[0], s.fact[1]);
      prior.push({ u: s.u, a: s.a });
    } else {
      const t = k === "fact" ? factTurn(r, lang, false, c) : k === "claim" ? claimTurn(r, lang, false, c) : capitalTurn(r, lang, false);
      prior.push({ u: t.user, a: t.answer });
    }
  }
  let core: Core;
  const mentioned = [...told.keys()];
  if (roll < 0.36) core = factTurn(r, lang, held, c);
  else if (roll < 0.46) core = capitalTurn(r, lang, held);
  else if (roll < 0.58) core = unknownTurn(r, lang, held, c);
  else if (roll < 0.74) core = claimTurn(r, lang, held, c);
  else if (roll < 0.88 && mentioned.length) {
    const k = r.pick(mentioned) as keyof typeof REC;
    core = { kind: "recall", user: phrasing(r, REC[k][lang], held), steps: [], answer: REC[k].say[lang](told.get(k)!) };
  } else if (roll < 0.94 && told.size < 3) {
    const free = (Object.keys(UNKNOWN_PERSONAL) as (keyof typeof UNKNOWN_PERSONAL)[]).filter((k) => !told.has(k)),
      k = r.pick(free);
    core = { kind: "unknown-personal", user: UNKNOWN_PERSONAL[k][lang], steps: [], answer: lang === "pt" ? "Não sei: você ainda não me disse isso." : "I do not know: you have not told me that yet." };
  } else if (prior.length) {
    core = {
      kind: "recall-first",
      user: lang === "pt" ? "O que eu perguntei primeiro?" : "What did I ask first?",
      steps: [],
      answer: lang === "pt" ? `Você começou com: ${clip(prior[0]!.u, 120)}` : `You started with: ${clip(prior[0]!.u, 120)}`,
    };
  } else core = factTurn(r, lang, held, c);

  const tools = shown(r, [SEARCH], held);
  let summary: string | undefined,
    kept = prior;
  if (prior.length > 4 && r.chance(0.3)) {
    // the chat compacts long conversations: the older turns become a summary, the last two stay as they were
    const old = prior.slice(0, -2),
      short = (s: string) => clip(firstSentence(s), 100);
    summary = old.map((p) => `Usuário: ${short(p.u)}\nJabuti: ${short(p.a)}`).join("\n");
    kept = prior.slice(-2);
  }
  return { ...core, prior: kept, summary, tools, ...(r.chance(0.5) ? { system: r.pick(SEARCH_RULE[lang]) } : {}) };
};

export const chatText = (c: Conv) => renderConv(c).full;
