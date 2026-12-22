// Dataset-reading examples: rows go in the context block (as the chat's retrieval puts them) and the question has an answer that can be computed,
// so the generator knows the right answer and the evaluation can score it exactly.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { list, out, phrasing, SYSTEM, type Lang, type Rng, type Turn } from "./lib.ts";
import { DOMAINS, draw, NAMES, NAMES_PEOPLE } from "./pools.ts";
import { shown, STUDIO } from "./tools.ts";

export type RowLang = "pt" | "en" | "es";
export interface Row {
  text: string;
  lang: RowLang;
  source: string;
  title: string;
}
export interface Corpus {
  rows: Row[];
}
export const LANG_NAME: Record<Lang, Record<RowLang, string>> = {
  pt: { pt: "português", en: "inglês", es: "espanhol" },
  en: { pt: "Portuguese", en: "English", es: "Spanish" },
};

/** `s` cut at a word boundary to at most `n` characters, on one line. */
export const clip = (s: string, n: number) => {
  const one = s.replace(/\s+/g, " ").trim();
  if (one.length <= n) return one;
  const cut = one.slice(0, n),
    sp = cut.lastIndexOf(" ");
  return (sp > n * 0.6 ? cut.slice(0, sp) : cut).replace(/[,;:\s]+$/, "");
};
export const firstSentence = (s: string) => {
  const m = /^(.+?[.!?])(\s|$)/.exec(s.replace(/\s+/g, " ").trim());
  return m ? m[1]! : clip(s, 80);
};

/** Rows of the fetched public datasets, split: every fifth row is held out for the evaluation. */
export const loadCorpus = (dir: string, held: boolean): Corpus => {
  const rows: Row[] = [];
  for (const f of readdirSync(dir).filter((x) => x.endsWith(".json"))) {
    const j = JSON.parse(readFileSync(join(dir, f), "utf8")) as { id: string; lang: RowLang; rows: { title?: string; text: string }[] };
    j.rows.forEach((x, i) => {
      if ((i % 5 === 4) !== held) return;
      const text = clip(x.text.split(/\n\s*\n/)[0] ?? "", 200);
      if (text.length >= 50 && /[.!?]/.test(text)) rows.push({ text, lang: j.lang, source: j.id, title: x.title ?? "" });
    });
  }
  return { rows };
};

const CODE = [
  "const total = items.reduce((s, x) => s + x.price, 0);",
  "def soma(a, b):\n    return a + b",
  "for (let i = 0; i < n; i++) console.log(i);",
  "SELECT id, nome FROM clientes WHERE ativo = 1;",
  "function ola(nome) { return `Olá, ${nome}`; }",
  "import os\nprint(os.getcwd())",
];
const FORMATS: Record<string, { pt: string; en: string; make: (r: Rng, c: Corpus) => string }> = {
  prose: { pt: "texto corrido", en: "prose", make: (r, c) => clip(r.pick(c.rows).text, 90) },
  code: { pt: "código", en: "code", make: (r) => r.pick(CODE) },
  json: { pt: "JSON", en: "JSON", make: (r, c) => JSON.stringify({ id: r.int(1, 99), text: clip(r.pick(c.rows).text, 30) }) },
  markdown: { pt: "Markdown", en: "Markdown", make: (r) => `# ${r.pick(["Título", "Guia", "Notas"])}\n- ${r.pick(["item um", "passo dois"])}\n- ${r.pick(["item três", "passo quatro"])}` },
  csv: { pt: "CSV", en: "CSV", make: (r) => `id,nome,idade\n${r.int(1, 9)},${r.pick(NAMES_PEOPLE)},${r.int(18, 70)}` },
};

const person = (r: Rng) => r.pick(NAMES_PEOPLE).toLowerCase();
const PII = {
  email: (r: Rng) => `${person(r)}${r.int(1, 99)}@${r.pick(DOMAINS)}`,
  phone: (r: Rng) => `(${r.int(11, 99)}) 9${r.int(1000, 9999)}-${r.int(1000, 9999)}`,
  cpf: (r: Rng) => `${r.int(100, 999)}.${r.int(100, 999)}.${r.int(100, 999)}-${r.int(10, 99)}`,
};
const PII_NAME: Record<keyof typeof PII, Record<Lang, string>> = { email: { pt: "e-mail", en: "email" }, phone: { pt: "telefone", en: "phone number" }, cpf: { pt: "CPF", en: "CPF" } };

const ordinal = (xs: number[], lang: Lang) => (xs.length ? list(xs.map(String), lang) : "");
const rowsWord = (xs: number[], lang: Lang) => (lang === "pt" ? (xs.length > 1 ? "As linhas" : "A linha") : xs.length > 1 ? "Rows" : "Row");
const pickRows = (r: Rng, c: Corpus, n: number, langs?: RowLang[]) => r.sample(langs ? c.rows.filter((x) => langs.includes(x.lang)) : c.rows, n);
const ctxOf = (rows: string[]) => rows.map((x) => clip(x, 220));

type Q = (r: Rng, lang: Lang, held: boolean, c: Corpus) => Turn;
const ask = (r: Rng, held: boolean, pt: string[], en: string[], lang: Lang) => phrasing(r, lang === "pt" ? pt : en, held);

const READERS: Record<string, Q> = {
  /** the language of one row */
  language: (r, lang, held, c) => {
    const rows = pickRows(r, c, r.int(2, 5)),
      k = r.int(1, rows.length),
      row = rows[k - 1]!;
    return {
      context: ctxOf(rows.map((x) => x.text)),
      user: ask(
        r,
        held,
        [`Em que idioma está a linha ${k}?`, `Qual é a língua do trecho ${k}?`, `A linha ${k} está em qual idioma?`, `Me diga o idioma da linha ${k}.`],
        [`What language is row ${k} in?`, `What is the language of snippet ${k}?`, `Which language is row ${k} in?`, `Tell me the language of row ${k}.`],
        lang,
      ),
      answer: lang === "pt" ? `A linha ${k} está em ${LANG_NAME.pt[row.lang]}.` : `Row ${k} is in ${LANG_NAME.en[row.lang]}.`,
    };
  },
  /** which rows are in a language */
  whichLanguage: (r, lang, held, c) => {
    const rows = pickRows(r, c, r.int(3, 6)),
      want = r.pick(["pt", "en", "es"] as RowLang[]),
      hit = rows.flatMap((x, i) => (x.lang === want ? [i + 1] : []));
    return {
      context: ctxOf(rows.map((x) => x.text)),
      user: ask(
        r,
        held,
        [
          `Quais linhas estão em ${LANG_NAME.pt[want]}?`,
          `Em quais trechos o idioma é ${LANG_NAME.pt[want]}?`,
          `Aponte as linhas em ${LANG_NAME.pt[want]}.`,
          `Me diga que linhas são de ${LANG_NAME.pt[want]}.`,
        ],
        [
          `Which rows are in ${LANG_NAME.en[want]}?`,
          `In which snippets is the language ${LANG_NAME.en[want]}?`,
          `Point out the rows in ${LANG_NAME.en[want]}.`,
          `Tell me which rows are ${LANG_NAME.en[want]}.`,
        ],
        lang,
      ),
      answer: hit.length
        ? lang === "pt"
          ? `${rowsWord(hit, lang)} ${ordinal(hit, lang)}.`
          : `${rowsWord(hit, lang)} ${ordinal(hit, lang)}.`
        : lang === "pt"
          ? `Nenhuma linha está em ${LANG_NAME.pt[want]}.`
          : `No row is in ${LANG_NAME.en[want]}.`,
    };
  },
  /** how many rows have a word */
  count: (r, lang, held, c) => {
    const rows = pickRows(r, c, r.int(3, 6)),
      words = [...new Set(rows.flatMap((x) => x.text.toLowerCase().match(/\p{L}{4,}/gu) ?? []))],
      w = r.pick(words),
      n = rows.filter((x) => x.text.toLowerCase().includes(w)).length;
    return {
      context: ctxOf(rows.map((x) => x.text)),
      user: ask(
        r,
        held,
        [
          `Quantas linhas contêm "${w}"?`,
          `Em quantos trechos aparece "${w}"?`,
          `Conte as linhas que citam "${w}".`,
          `Quantas vezes a palavra "${w}" aparece entre as linhas (uma contagem por linha)?`,
        ],
        [`How many rows contain "${w}"?`, `In how many snippets does "${w}" appear?`, `Count the rows that mention "${w}".`, `How many rows does the word "${w}" appear in?`],
        lang,
      ),
      answer: lang === "pt" ? `${n} ${n === 1 ? "linha contém" : "linhas contêm"} "${w}".` : `${n} ${n === 1 ? "row contains" : "rows contain"} "${w}".`,
    };
  },
  /** which row says something */
  find: (r, lang, held, c) => {
    const rows = pickRows(r, c, r.int(3, 6)),
      k = r.int(1, rows.length),
      mine = new Set(rows[k - 1]!.text.toLowerCase().match(/\p{L}{5,}/gu) ?? []),
      others = new Set(rows.filter((_, i) => i !== k - 1).flatMap((x) => x.text.toLowerCase().match(/\p{L}{5,}/gu) ?? [])),
      unique = [...mine].filter((w) => !others.has(w));
    if (!unique.length) return READERS.language!(r, lang, held, c);
    const w = r.pick(unique);
    return {
      context: ctxOf(rows.map((x) => x.text)),
      user: ask(
        r,
        held,
        [`Qual linha menciona "${w}"?`, `Em que trecho aparece "${w}"?`, `Onde está a palavra "${w}"?`, `Me aponte a linha que fala de "${w}".`],
        [`Which row mentions "${w}"?`, `In which snippet does "${w}" appear?`, `Where is the word "${w}"?`, `Point me to the row that talks about "${w}".`],
        lang,
      ),
      answer: lang === "pt" ? `A palavra "${w}" aparece na linha ${k}.` : `The word "${w}" appears in row ${k}.`,
    };
  },
  /** the longest or shortest row */
  longest: (r, lang, held, c) => {
    const rows = pickRows(r, c, r.int(3, 6)).map((x, i) => ({ ...x, text: clip(x.text, 40 + ((i * 37 + r.int(0, 30)) % 160)) })),
      lens = rows.map((x) => x.text.length);
    const long = r.chance(0.5),
      target = long ? Math.max(...lens) : Math.min(...lens);
    if (lens.filter((x) => x === target).length > 1) return READERS.language!(r, lang, held, c);
    const k = lens.indexOf(target) + 1;
    return {
      context: ctxOf(rows.map((x) => x.text)),
      user: ask(
        r,
        held,
        [
          long ? "Qual é a linha mais longa?" : "Qual é a linha mais curta?",
          long ? "Qual trecho tem mais caracteres?" : "Qual trecho tem menos caracteres?",
          long ? "Me diga a linha maior." : "Me diga a linha menor.",
          long ? "Qual linha é a mais extensa?" : "Qual linha é a mais breve?",
        ],
        [
          long ? "Which row is the longest?" : "Which row is the shortest?",
          long ? "Which snippet has the most characters?" : "Which snippet has the fewest characters?",
          long ? "Tell me the biggest row." : "Tell me the smallest row.",
          long ? "Which row is the most extensive?" : "Which row is the briefest?",
        ],
        lang,
      ),
      answer: lang === "pt" ? `A linha ${k} é a mais ${long ? "longa" : "curta"}, com ${target} caracteres.` : `Row ${k} is the ${long ? "longest" : "shortest"}, with ${target} characters.`,
    };
  },
  /** personal data in some rows */
  pii: (r, lang, held, c) => {
    const rows = pickRows(r, c, r.int(3, 5)).map((x) => ({ ...x, text: clip(x.text, 120) })),
      kinds = Object.keys(PII) as (keyof typeof PII)[],
      found: { row: number; kind: keyof typeof PII }[] = [];
    rows.forEach((x, i) => {
      if (!r.chance(0.4)) return;
      const kind = r.pick(kinds);
      x.text = `${x.text} ${r.pick(["Contato:", "Fale com", "Reach me at", "Tel/ID:"])} ${PII[kind](r)}`;
      found.push({ row: i + 1, kind });
    });
    return {
      context: ctxOf(rows.map((x) => x.text)),
      user: ask(
        r,
        held,
        [
          "Alguma linha tem dados pessoais? Diga quais e de que tipo.",
          "Há informação pessoal nesses trechos?",
          "Procure PII nas linhas.",
          "Quais linhas trazem dados sensíveis, como e-mail ou telefone?",
        ],
        [
          "Do any rows have personal data? Say which and what kind.",
          "Is there personal information in these snippets?",
          "Look for PII in the rows.",
          "Which rows carry sensitive data, like an email or a phone number?",
        ],
        lang,
      ),
      answer: found.length
        ? lang === "pt"
          ? `Sim: ${found.map((f) => `a linha ${f.row} tem ${PII_NAME[f.kind].pt}`).join("; ")}. Antes de treinar, remova ou oculte esses dados.`
          : `Yes: ${found.map((f) => `row ${f.row} has an ${PII_NAME[f.kind].en}`).join("; ")}. Remove or redact them before training.`
        : lang === "pt"
          ? "Não encontrei dados pessoais nessas linhas."
          : "I found no personal data in these rows.",
    };
  },
  /** the format of each row */
  format: (r, lang, held, c) => {
    const ids = Array.from({ length: r.int(2, 5) }, () => r.pick(Object.keys(FORMATS))),
      rows = ids.map((f) => FORMATS[f]!.make(r, c));
    return {
      context: rows,
      user: ask(
        r,
        held,
        ["Qual é o formato de cada linha?", "Que tipo de conteúdo é cada trecho?", "Diga o formato de cada linha: texto, código, JSON, Markdown ou CSV.", "Classifique cada linha pelo formato."],
        ["What is the format of each row?", "What kind of content is each snippet?", "Say the format of each row: prose, code, JSON, Markdown or CSV.", "Classify each row by format."],
        lang,
      ),
      answer: ids.map((f, i) => `${lang === "pt" ? "Linha" : "Row"} ${i + 1}: ${FORMATS[f]![lang]}.`).join(" "),
    };
  },
  /** repeated rows */
  duplicates: (r, lang, held, c) => {
    const rows = pickRows(r, c, r.int(3, 5)).map((x) => clip(x.text, 130)),
      dup = r.chance(0.65);
    let pair: number[] = [];
    if (dup) {
      const from = r.int(0, rows.length - 1);
      rows.splice(r.int(0, rows.length), 0, rows[from]!);
      const first = rows.indexOf(rows[from]!),
        last = rows.lastIndexOf(rows[from]!);
      pair = [first + 1, last + 1];
    }
    return {
      context: ctxOf(rows),
      user: ask(
        r,
        held,
        ["Existem linhas repetidas?", "Alguma linha está duplicada?", "Há trechos idênticos aqui?", "Procure duplicatas entre as linhas."],
        ["Are there repeated rows?", "Is any row duplicated?", "Are there identical snippets here?", "Look for duplicates among the rows."],
        lang,
      ),
      answer: dup
        ? lang === "pt"
          ? `Sim, as linhas ${pair[0]} e ${pair[1]} são idênticas.`
          : `Yes, rows ${pair[0]} and ${pair[1]} are identical.`
        : lang === "pt"
          ? "Não há linhas repetidas."
          : "There are no repeated rows.",
    };
  },
  /** rows not worth training on */
  quality: (r, lang, held, c) => {
    const bad = {
      empty: ["", "   ", "\u00a0"],
      short: ["ok", "sim", "a", "..."],
      repeated: ["aaaaaaaaaaaaaaaaaa", "comprar já comprar já comprar já comprar já", "haha haha haha haha haha haha"],
      symbols: ["#### #### ####", "@@@ !!! ???", "-----------"],
    } as const;
    const names = {
      pt: { empty: "vazia", short: "curta demais", repeated: "repetitiva", symbols: "só símbolos" },
      en: { empty: "empty", short: "too short", repeated: "repetitive", symbols: "only symbols" },
    };
    const rows = pickRows(r, c, r.int(3, 5)).map((x) => clip(x.text, 120)),
      flags: { row: number; kind: keyof typeof bad }[] = [];
    rows.forEach((_, i) => {
      if (!r.chance(0.35)) return;
      const kind = r.pick(Object.keys(bad)) as keyof typeof bad;
      rows[i] = r.pick(bad[kind]);
      flags.push({ row: i + 1, kind });
    });
    return {
      context: ctxOf(rows.map((x) => x || "(vazio)")),
      user: ask(
        r,
        held,
        [
          "Quais linhas não valem a pena para treinar (vazias, curtas, repetitivas ou só símbolos)?",
          "Aponte as linhas de baixa qualidade.",
          "Alguma linha deve ser descartada?",
          "Que trechos você limparia antes de treinar?",
        ],
        [
          "Which rows are not worth training on (empty, short, repetitive or only symbols)?",
          "Point out the low-quality rows.",
          "Should any row be discarded?",
          "Which snippets would you clean before training?",
        ],
        lang,
      ),
      answer: flags.length
        ? lang === "pt"
          ? `Descarte: ${flags.map((f) => `linha ${f.row} (${names.pt[f.kind]})`).join(", ")}.`
          : `Discard: ${flags.map((f) => `row ${f.row} (${names.en[f.kind]})`).join(", ")}.`
        : lang === "pt"
          ? "Todas as linhas parecem boas para treinar."
          : "All the rows look fine to train on.",
    };
  },
  /** the columns and size of a CSV or JSONL excerpt */
  schema: (r, lang, held) => {
    const cols = r.sample(["id", "texto", "idioma", "fonte", "autor", "data", "licença", "nota"], r.int(2, 4)),
      n = r.int(2, 4),
      jsonl = r.chance(0.5),
      value = (k: string, i: number) =>
        k === "id"
          ? String(i + 1)
          : k === "nota"
            ? String(r.int(1, 5))
            : k === "idioma"
              ? r.pick(["pt", "en"])
              : k === "data"
                ? `2027-0${r.int(1, 9)}-1${r.int(0, 9)}`
                : k === "texto"
                  ? r.pick(["Bom dia", "Muito bom", "Hello", "Gostei"])
                  : r.pick(["web", "livro", "ana", "mit"]),
      data = Array.from({ length: n }, (_, i) => cols.map((k) => value(k, i)));
    const text = jsonl
      ? data.map((row) => JSON.stringify(Object.fromEntries(cols.map((k, j) => [k, /^\d+$/.test(row[j]!) ? +row[j]! : row[j]])))).join("\n")
      : [cols.join(","), ...data.map((row) => row.join(","))].join("\n");
    const kind = r.pick(["cols", "count", "cell"] as const),
      j = r.int(0, cols.length - 1),
      i = r.int(0, n - 1);
    const q = {
      cols: ask(
        r,
        held,
        ["Quais são as colunas?", "Que campos esse arquivo tem?", "Liste as colunas dos dados.", "Me diga os nomes dos campos."],
        ["What are the columns?", "What fields does this file have?", "List the columns of the data.", "Tell me the field names."],
        lang,
      ),
      count: ask(
        r,
        held,
        ["Quantos registros há no trecho?", "Quantas linhas de dados existem?", "Conte os registros.", "Quantos exemplos tem aqui?"],
        ["How many records are in the excerpt?", "How many data rows are there?", "Count the records.", "How many examples are here?"],
        lang,
      ),
      cell: ask(
        r,
        held,
        [
          `Qual é o valor de "${cols[j]}" no registro ${i + 1}?`,
          `No registro ${i + 1}, o que diz a coluna ${cols[j]}?`,
          `Me diga ${cols[j]} do registro ${i + 1}.`,
          `Que valor tem ${cols[j]} no ${i + 1}º registro?`,
        ],
        [
          `What is the value of "${cols[j]}" in record ${i + 1}?`,
          `In record ${i + 1}, what does the ${cols[j]} column say?`,
          `Tell me ${cols[j]} of record ${i + 1}.`,
          `What value does ${cols[j]} have in the ${i + 1}th record?`,
        ],
        lang,
      ),
    }[kind];
    const a = {
      cols: lang === "pt" ? `As colunas são ${list(cols, lang)}.` : `The columns are ${list(cols, lang)}.`,
      count: lang === "pt" ? `Há ${n} registros (${jsonl ? "JSONL" : "CSV"}).` : `There are ${n} records (${jsonl ? "JSONL" : "CSV"}).`,
      cell: lang === "pt" ? `${cols[j]} é ${data[i]![j]}.` : `${cols[j]} is ${data[i]![j]}.`,
    }[kind];
    return { context: [text], user: q, answer: a };
  },
  /** what a row is about: its first sentence */
  about: (r, lang, held, c) => {
    const rows = pickRows(r, c, r.int(2, 4)),
      k = r.int(1, rows.length);
    return {
      context: ctxOf(rows.map((x) => x.text)),
      user: ask(
        r,
        held,
        [`Do que trata a linha ${k}?`, `Resuma a linha ${k} em uma frase.`, `Sobre o que fala o trecho ${k}?`, `Me conte o assunto da linha ${k}.`],
        [`What is row ${k} about?`, `Summarize row ${k} in one sentence.`, `What does snippet ${k} talk about?`, `Tell me the subject of row ${k}.`],
        lang,
      ),
      answer: lang === "pt" ? `A linha ${k} começa assim: "${firstSentence(clip(rows[k - 1]!.text, 220))}"` : `Row ${k} begins like this: "${firstSentence(clip(rows[k - 1]!.text, 220))}"`,
    };
  },
};

/** Keep only some rows as a new dataset: the dataset-making step this model is being prepared for. */
const keepRows: Q = (r, lang, held, c) => {
  const rows = pickRows(r, c, r.int(3, 5)),
    want = r.pick(["pt", "en"] as RowLang[]),
    keep = rows.filter((x) => x.lang === want);
  if (!keep.length) return READERS.language!(r, lang, held, c);
  const name = draw(r, NAMES, held),
    text = keep.map((x) => clip(x.text, 220)).join("\n\n"),
    create = STUDIO.find((t) => t.name === "create_text_dataset")!;
  return {
    context: ctxOf(rows.map((x) => x.text)),
    user: ask(
      r,
      held,
      [
        `Crie um dataset ${name} só com as linhas em ${LANG_NAME.pt[want]}.`,
        `Salve num dataset novo (${name}) as linhas que estão em ${LANG_NAME.pt[want]}.`,
        `Monte ${name} com os trechos em ${LANG_NAME.pt[want]} e descarte o resto.`,
        `Quero um dataset chamado ${name} contendo somente o que estiver em ${LANG_NAME.pt[want]}.`,
      ],
      [
        `Create a dataset ${name} with only the ${LANG_NAME.en[want]} rows.`,
        `Save the ${LANG_NAME.en[want]} rows in a new dataset (${name}).`,
        `Build ${name} from the ${LANG_NAME.en[want]} snippets and drop the rest.`,
        `I want a dataset called ${name} with only what is in ${LANG_NAME.en[want]}.`,
      ],
      lang,
    ),
    tools: shown(r, [create], held),
    steps: [{ call: { name: "studio.create_text_dataset", arguments: { name, text } }, result: out({ id: r.hex() }) }],
    answer:
      lang === "pt"
        ? `Criei ${name} com ${keep.length} ${keep.length > 1 ? "linhas" : "linha"} em ${LANG_NAME.pt[want]}.`
        : `I created ${name} with ${keep.length} ${LANG_NAME.en[want]} ${keep.length > 1 ? "rows" : "row"}.`,
  };
};

export const READING_KINDS = [...Object.keys(READERS), "keep"];
export const readingTurn = (r: Rng, held: boolean, c: Corpus, kind?: string): Turn & { kind: string } => {
  const lang: Lang = r.chance(0.5) ? "pt" : "en",
    k = kind ?? (r.chance(0.12) ? "keep" : r.pick(Object.keys(READERS)));
  const t = (k === "keep" ? keepRows : READERS[k]!)(r, lang, held, c);
  // the chat lists its tools whether or not they are needed
  if (!t.tools && r.chance(0.5)) t.tools = shown(r, [r.pick(STUDIO)], held);
  if (r.chance(0.12)) t.system = r.pick(SYSTEM[lang]);
  return { ...t, kind: k };
};
