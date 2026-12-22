// Tool-use examples: the studio's own MCP tools (read from the repo, so a new tool shows up in the next dataset), jabuti's built-ins and a few generic servers.
import { STUDIO_TOOLS } from "../../packages/server/src/features/mcp/domain/studio-tools.ts";
import { list, out, phrasing, SYSTEM, type Lang, type Rng, type ToolDef, type Turn } from "./lib.ts";
import { draw, HF, LICENSES, MODELS, NAMES, TOKENIZERS } from "./pools.ts";
import { clip, firstSentence, LANG_NAME, type Corpus } from "./reading.ts";

export const STUDIO: ToolDef[] = STUDIO_TOOLS.map((t) => ({ server: "studio", name: t.name, description: t.description, props: (t.props ?? {}) as ToolDef["props"], required: t.required ?? [] }));
export const BUILTIN: ToolDef[] = [
  { server: "jabuti", name: "time", description: "Current date and time.", props: {}, required: [] },
  { server: "jabuti", name: "whoami", description: "Name, display name and email of the signed-in user you are talking to.", props: {}, required: [] },
  { server: "jabuti", name: "search", description: "Search the web (DuckDuckGo).", props: { query: { type: "string" } }, required: ["query"] },
];
const g = (server: string, name: string, description: string, props: Record<string, string>): ToolDef => ({
  server,
  name,
  description,
  props: Object.fromEntries(Object.entries(props).map(([k, d]) => [k, { type: "string", description: d }])),
  required: Object.keys(props),
});
/** Servers a person might add: they teach the model that a tool list is whatever it is told, not only jabuti's own. */
export const EXTERNAL: ToolDef[] = [
  g("weather", "forecast", "Weather forecast for a city.", { city: "City" }),
  g("weather", "current", "Current temperature in a city.", { city: "City" }),
  g("files", "read_file", "Read a text file.", { path: "File path" }),
  g("files", "list_dir", "List the files of a folder.", { path: "Folder path" }),
  g("files", "write_file", "Write text to a file.", { path: "File path", content: "Text" }),
  g("github", "search_repos", "Search GitHub repositories.", { query: "Search text" }),
  g("github", "get_issue", "Read one issue of a repository.", { repo: "owner/name", number: "Issue number" }),
  g("notes", "add_note", "Save a note.", { title: "Title", body: "Text" }),
  g("notes", "find_notes", "Find notes by text.", { query: "Search text" }),
  g("calc", "evaluate", "Evaluate an arithmetic expression.", { expression: "Expression" }),
  g("calendar", "add_event", "Add an event to the calendar.", { title: "Title", date: "Date, YYYY-MM-DD" }),
  g("calendar", "list_events", "List the events of a day.", { date: "Date, YYYY-MM-DD" }),
  g("translate", "translate", "Translate text into another language.", { text: "Text", to: "Target language code" }),
  g("db", "query", "Run a read-only SQL query.", { sql: "SQL" }),
  g("mail", "send", "Send an email.", { to: "Address", subject: "Subject", body: "Text" }),
  g("web", "fetch", "Fetch a web page as text.", { url: "Address" }),
];
export const CATALOG = [...STUDIO, ...BUILTIN, ...EXTERNAL];
const key = (t: ToolDef) => `${t.server}.${t.name}`;

/** The list the model is shown: the tools of the example plus others, shuffled, at most 12. */
export const shown = (r: Rng, need: ToolDef[], _held = false): ToolDef[] => {
  const pool = CATALOG.filter((t) => !need.includes(t)),
    same = pool.filter((t) => t.server === need[0]!.server),
    from = r.chance(0.5) && same.length > 4 ? same : pool;
  return r.shuffle([...need, ...r.sample(from, r.int(2, 11 - need.length))]);
};

const q = (v: unknown) => (typeof v === "string" ? JSON.stringify(v) : String(v));
const WORD_POOL = [
  "amanhã",
  "o futuro",
  "receitas",
  "bolo de chocolate",
  "Bun",
  "inteligência artificial",
  "música brasileira",
  "dataset de código",
  "tartarugas",
  "história do Brasil",
  "tokenizers",
  "o clima",
];

/** A value for a tool argument, by the name of the argument. */
const valueFor = (r: Rng, k: string, p: ToolDef["props"][string], held: boolean): unknown => {
  if (p.enum) return r.pick(p.enum);
  if (p.type === "boolean") return r.chance(0.5);
  if (p.type === "number") return r.pick([5, 10, 20, 50, 100, 200]);
  if (p.type === "array") return [];
  if (p.type === "object") return {};
  if (/^(name|id|source)$/.test(k)) return draw(r, NAMES, held);
  if (/tokenizer/.test(k)) return draw(r, TOKENIZERS, held);
  if (/^dataset$/.test(k)) return draw(r, HF, held);
  if (/^(url|urls)$/.test(k)) return `https://${r.pick(["docs", "blog", "wiki"])}.${r.pick(["exemplo.com.br", "example.org", "site.dev"])}/${r.pick(["guia", "intro", "faq"])}`;
  if (/license/.test(k)) return draw(r, LICENSES, held);
  if (/model/.test(k)) return draw(r, MODELS, held);
  if (/path/.test(k)) return r.pick(["C:/dados/textos", "/home/ana/docs", "D:/corpus/pt"]);
  if (/query|^q$/.test(k)) return r.pick(WORD_POOL);
  if (/split/.test(k)) return r.pick(["train", "validation", "test"]);
  if (/config/.test(k)) return r.pick(["default", "pt", "en"]);
  if (/column/.test(k)) return r.pick(["text", "content", "body"]);
  if (/city/.test(k)) return r.pick(["Recife", "Lisboa", "Curitiba", "Porto Alegre", "São Paulo", "Belém"]);
  if (/date/.test(k)) return `2028-0${r.int(1, 9)}-${String(r.int(10, 28))}`;
  if (k === "to" && p.description?.includes("language")) return r.pick(["en", "pt", "es", "fr"]);
  if (/expression/.test(k)) return `${r.int(2, 99)} ${r.pick(["+", "-", "*"])} ${r.int(2, 99)}`;
  if (/title|subject/.test(k)) return r.pick(["Reunião", "Ideias", "Lista de compras", "Resumo da semana"]);
  return r.pick(["Olá, tudo bem?", "O jabuti é um animal calmo.", "Hello there, how are you?", "Aprender devagar também é aprender."]);
};

const filled = (v: unknown) => !(Array.isArray(v) && !v.length) && !(v && typeof v === "object" && !Array.isArray(v) && !Object.keys(v).length);

/** Arguments for any tool: every required one, some optional ones. */
const argsFor = (r: Rng, t: ToolDef, held: boolean) => {
  const a: Record<string, unknown> = {};
  for (const [k, p] of Object.entries(t.props)) {
    if (!t.required.includes(k) && !r.chance(0.25)) continue;
    if (k === "entries") a[k] = [{ source: draw(r, NAMES, held), weight: 1, tokenizer: draw(r, TOKENIZERS, held) }];
    else {
      const v = valueFor(r, k, p, held);
      if (filled(v) || t.required.includes(k)) a[k] = v;
    }
  }
  return a;
};
const asked = (a: Record<string, unknown>) =>
  Object.entries(a)
    .map(([k, v]) => `${k} ${q(v)}`)
    .join(", ");

/** Any tool, asked for by name or by what it does: the way a person who knows the tool would say it. */
const generic = (r: Rng, t: ToolDef, lang: Lang, held: boolean): Turn => {
  const a = argsFor(r, t, held),
    id = key(t),
    ar = asked(a),
    d = t.description.replace(/\.$/, "");
  const withArgs = {
    pt: [`Chame ${id} com ${ar}.`, `Use a ferramenta ${t.name}: ${ar}.`, `${d} (${ar}).`, `Preciso que você rode ${t.name} (${ar}).`],
    en: [`Call ${id} with ${ar}.`, `Run ${t.name}: ${ar}.`, `${d} (${ar}).`, `Please use ${t.name} (${ar}) for me.`],
  }[lang];
  const bare = {
    pt: [`Chame ${id}.`, `Rode ${t.name}.`, `Use ${t.name}.`, `Pode usar ${t.name}?`],
    en: [`Call ${id}.`, `Run ${t.name}.`, `Use ${t.name}.`, `Could you use ${t.name}?`],
  }[lang];
  const user = phrasing(r, Object.keys(a).length ? withArgs : bare, held);
  const read = /^(list|search|describe|get|read|tokenize|scan|check|training_status|studio_overview|recommend|governance|safety_status|performance|network|huggingface)/.test(t.name);
  const bad = r.chance(0.08);
  const result = bad ? `missing "${t.required[0] ?? "name"}"` : out(read ? (r.chance(0.5) ? [] : { items: [], total: 0 }) : r.pick([{ ok: true }, { id: r.hex() }]));
  const answer = bad
    ? lang === "pt"
      ? `A ferramenta recusou: ${result}.`
      : `The tool refused: ${result}.`
    : lang === "pt"
      ? r.pick([`Pronto, ${t.name} rodou.`, `Feito: ${t.name} respondeu sem erros.`])
      : r.pick([`Done, ${t.name} ran.`, `Finished: ${t.name} answered without errors.`]);
  return { user, tools: shown(r, [t], held), steps: [{ call: { name: id, arguments: a }, result }], answer };
};

/** A row of a dataset as the studio's listing would show it. */
const dataset = (r: Rng, held: boolean, name = draw(r, NAMES, held)) => {
  const hf = r.chance(0.35);
  return {
    id: name,
    kind: hf ? "huggingface" : "folder",
    modality: "text",
    license: draw(r, LICENSES, held),
    origin: hf ? `huggingface:${draw(r, HF, held)}` : null,
    dedup: r.chance(0.2),
    entries: r.int(1, 900),
    bytes: r.int(900, 90_000_000),
  };
};

type Maker = (r: Rng, lang: Lang, held: boolean, c: Corpus) => Turn;
const T = (name: string) => STUDIO.find((t) => t.name === name)!;
const call = (t: ToolDef, args: object) => ({ name: key(t), arguments: args });
const ask = (r: Rng, held: boolean, pt: string[], en: string[], lang: Lang) => phrasing(r, lang === "pt" ? pt : en, held);

const MAKERS: Record<string, Maker> = {
  list_datasets: (r, lang, held) => {
    const items = Array.from({ length: r.int(0, 5) }, () => dataset(r, held)).filter((x, i, a) => a.findIndex((y) => y.id === x.id) === i),
      ids = items.map((x) => x.id);
    return {
      user: ask(
        r,
        held,
        ["Quais datasets eu tenho?", "Liste os meus datasets.", "O que tem na minha biblioteca de dados?", "Me mostra os datasets que já estão no estúdio."],
        ["Which datasets do I have?", "List my datasets.", "What is in my data library?", "Show me the datasets already in the studio."],
        lang,
      ),
      tools: shown(r, [T("list_datasets")], held),
      steps: [{ call: call(T("list_datasets"), {}), result: out(items) }],
      answer: !items.length
        ? lang === "pt"
          ? "Você ainda não tem nenhum dataset."
          : "You do not have any datasets yet."
        : lang === "pt"
          ? `Você tem ${items.length} ${items.length > 1 ? "datasets" : "dataset"}: ${list(ids, lang)}.`
          : `You have ${items.length} ${items.length > 1 ? "datasets" : "dataset"}: ${list(ids, lang)}.`,
    };
  },
  list_entries: (r, lang, held, c) => {
    const name = draw(r, NAMES, held),
      items = r.sample(c.rows, r.int(1, 3)).map((x, i) => ({ name: `${String(i + 1).padStart(3, "0")}.txt`, bytes: x.text.length, preview: clip(x.text, 100) })),
      total = r.int(items.length, 400),
      bad = r.chance(0.07);
    return {
      user: ask(
        r,
        held,
        [`O que tem no dataset ${name}?`, `Mostre as entradas de ${name}.`, `Quero ver os arquivos do ${name}.`, `Dá uma olhada no que há dentro de ${name}.`],
        [`What is in the ${name} dataset?`, `Show the entries of ${name}.`, `I want to see the files of ${name}.`, `Take a look at what is inside ${name}.`],
        lang,
      ),
      tools: shown(r, [T("list_entries")], held),
      steps: [
        {
          call: call(T("list_entries"), { source: name }),
          result: bad ? "entries are only available for folder sources" : out({ items, total, bytes: items.reduce((s, x) => s + x.bytes, 0) * Math.ceil(total / items.length) }),
        },
      ],
      answer: bad
        ? lang === "pt"
          ? `${name} não é um dataset de pasta, então não consigo listar as entradas dele.`
          : `${name} is not a folder dataset, so I cannot list its entries.`
        : lang === "pt"
          ? `${name} tem ${total} entradas. A primeira é ${items[0]!.name}: "${clip(items[0]!.preview, 60)}"`
          : `${name} has ${total} entries. The first is ${items[0]!.name}: "${clip(items[0]!.preview, 60)}"`,
    };
  },
  read_entry: (r, lang, held, c) => {
    const name = draw(r, NAMES, held),
      file = `${String(r.int(1, 40)).padStart(3, "0")}.txt`,
      row = r.pick(c.rows),
      text = clip(row.text, 300),
      kind = r.pick(["first", "lang", "about"] as const),
      ln = LANG_NAME[lang][row.lang],
      fs = firstSentence(text);
    const user = {
      first: ask(
        r,
        held,
        [
          `Leia a entrada ${file} de ${name} e me diga a primeira frase.`,
          `Qual é a primeira frase de ${file} no ${name}?`,
          `Abra ${file} do dataset ${name}: como ela começa?`,
          `Me conte como começa o arquivo ${file} de ${name}.`,
        ],
        [
          `Read entry ${file} of ${name} and tell me the first sentence.`,
          `What is the first sentence of ${file} in ${name}?`,
          `Open ${file} of the ${name} dataset: how does it begin?`,
          `Tell me how the file ${file} of ${name} begins.`,
        ],
        lang,
      ),
      lang: ask(
        r,
        held,
        [
          `Em que idioma está ${file} do dataset ${name}?`,
          `Leia ${file} de ${name}: é português ou inglês?`,
          `Qual o idioma da entrada ${file} em ${name}?`,
          `Descubra a língua do arquivo ${file} de ${name}.`,
        ],
        [
          `What language is ${file} of the ${name} dataset in?`,
          `Read ${file} of ${name}: is it Portuguese or English?`,
          `What is the language of entry ${file} in ${name}?`,
          `Find out the language of the file ${file} of ${name}.`,
        ],
        lang,
      ),
      about: ask(
        r,
        held,
        [`Do que trata a entrada ${file} de ${name}?`, `Leia ${file} em ${name} e resuma em uma frase.`, `Sobre o que é ${file} no dataset ${name}?`, `Resuma o arquivo ${file} de ${name} para mim.`],
        [
          `What is entry ${file} of ${name} about?`,
          `Read ${file} in ${name} and summarize it in one sentence.`,
          `What is ${file} in the ${name} dataset about?`,
          `Summarize the file ${file} of ${name} for me.`,
        ],
        lang,
      ),
    }[kind];
    const answer = {
      lang: lang === "pt" ? `A entrada ${file} está em ${ln}.` : `Entry ${file} is in ${ln}.`,
      first: lang === "pt" ? `A primeira frase é: "${fs}"` : `The first sentence is: "${fs}"`,
      about: lang === "pt" ? `Ela começa assim: "${fs}"` : `It begins like this: "${fs}"`,
    }[kind];
    return { user, tools: shown(r, [T("read_entry")], held), steps: [{ call: call(T("read_entry"), { source: name, name: file }), result: out({ text }) }], answer };
  },
  describe_source: (r, lang, held) => {
    const name = draw(r, NAMES, held),
      tok = draw(r, TOKENIZERS, held),
      samples = r.int(1, 5000),
      tokens = samples * r.int(40, 900),
      distinct = Math.min(tokens, r.int(200, 7900)),
      res = { samples, tokens, distinct, vocab: tok.startsWith("text/") ? 256 : 8000, top: Array.from({ length: 12 }, (_, i) => ({ id: r.int(1, 255), n: 300 - i * 20 })) };
    return {
      user: ask(
        r,
        held,
        [
          `Quantos tokens tem o ${name} com ${tok}?`,
          `Dê as estatísticas de ${name} usando ${tok}.`,
          `Descreva a fonte ${name} no tokenizador ${tok}.`,
          `Preciso saber o tamanho de ${name} em tokens (${tok}).`,
        ],
        [
          `How many tokens does ${name} have with ${tok}?`,
          `Give the statistics of ${name} using ${tok}.`,
          `Describe the source ${name} under the ${tok} tokenizer.`,
          `I need to know the size of ${name} in tokens (${tok}).`,
        ],
        lang,
      ),
      tools: shown(r, [T("describe_source")], held),
      steps: [{ call: call(T("describe_source"), { source: name, tokenizer: tok }), result: out(res) }],
      answer:
        lang === "pt"
          ? `${name} tem ${samples} amostras e ${tokens} tokens com ${tok}, ${distinct} deles distintos.`
          : `${name} has ${samples} samples and ${tokens} tokens under ${tok}, ${distinct} of them distinct.`,
    };
  },
  scan_pii: (r, lang, held) => {
    const email = `${r.pick(["ana", "bruno", "contato", "vendas", "joao.silva"])}@${r.pick(["example.com", "mail.com", "empresa.com.br"])}`,
      phone = `(${r.int(11, 99)}) 9${r.int(1000, 9999)}-${r.int(1000, 9999)}`,
      none = r.chance(0.2),
      parts = none ? [] : r.chance(0.4) ? [email, phone] : [r.pick([email, phone])],
      text = none ? r.pick(["O jabuti anda devagar.", "Slow and steady wins the race."]) : `${r.pick(["Fale com", "Contato:", "Me liga no", "Write to", "Reach me at"])} ${parts.join(" ou ")}`;
    let red = text;
    const findings = parts.map((p) => {
      const kind = p === email ? "email" : "phone",
        start = text.indexOf(p);
      red = red.replace(p, kind === "email" ? "[EMAIL]" : "[PHONE]");
      return { kind, start, end: start + p.length, text: p };
    });
    return {
      user: ask(
        r,
        held,
        [`Veja se tem dado pessoal neste texto: ${text}`, `Escaneie por PII: ${text}`, `Esse texto tem informação pessoal? ${text}`, `Procure dados sensíveis aqui: ${text}`],
        [`Check this text for personal data: ${text}`, `Scan for PII: ${text}`, `Does this text have personal information? ${text}`, `Look for sensitive data here: ${text}`],
        lang,
      ),
      tools: shown(r, [T("scan_pii")], held),
      steps: [{ call: call(T("scan_pii"), { text }), result: out({ findings, redacted: red }) }],
      answer: none
        ? lang === "pt"
          ? "Não achei dados pessoais."
          : "I found no personal data."
        : lang === "pt"
          ? `Achei ${findings.length} ${findings.length > 1 ? "dados pessoais" : "dado pessoal"}: ${list(
              findings.map((f) => `${f.kind === "email" ? "e-mail" : "telefone"} (${f.text})`),
              lang,
            )}. Versão limpa: ${red}`
          : `I found ${findings.length} piece${findings.length > 1 ? "s" : ""} of personal data: ${list(
              findings.map((f) => `${f.kind === "email" ? "email" : "phone"} (${f.text})`),
              lang,
            )}. Cleaned: ${red}`,
    };
  },
  search_my_data: (r, lang, held, c) => {
    const word = r.pick(WORD_POOL),
      hits = r
        .sample(c.rows, r.int(0, 3))
        .map((x, i) => ({ source: draw(r, NAMES, held), file: `${String(r.int(1, 90)).padStart(3, "0")}.txt`, text: clip(x.text, 160), score: +(0.9 - i * 0.2 - r.next() * 0.1).toFixed(3) }));
    return {
      user: ask(
        r,
        held,
        [`Procure "${word}" nos meus dados.`, `Tem algo sobre ${word} nos meus datasets?`, `Busque ${word} nos meus textos.`, `Será que eu tenho alguma coisa sobre ${word} guardada?`],
        [`Search my data for "${word}".`, `Is there anything about ${word} in my datasets?`, `Look for ${word} in my texts.`, `Do I have anything about ${word} saved?`],
        lang,
      ),
      tools: shown(r, [T("search_my_data")], held),
      steps: [{ call: call(T("search_my_data"), { query: word }), result: out({ hits }) }],
      answer: !hits.length
        ? lang === "pt"
          ? `Não encontrei nada sobre ${word}.`
          : `I found nothing about ${word}.`
        : lang === "pt"
          ? `Encontrei ${hits.length} ${hits.length > 1 ? "resultados" : "resultado"}. O melhor está em ${hits[0]!.source}/${hits[0]!.file}: "${clip(hits[0]!.text, 70)}"`
          : `I found ${hits.length} result${hits.length > 1 ? "s" : ""}. The best is in ${hits[0]!.source}/${hits[0]!.file}: "${clip(hits[0]!.text, 70)}"`,
    };
  },
  search_huggingface: (r, lang, held) => {
    const word = r.pick(WORD_POOL),
      items = Array.from({ length: r.int(1, 3) }, () => {
        const id = draw(r, HF, held);
        return {
          id,
          license: r.pick(["cc-by-4.0", "mit", "apache-2.0", "cdla-sharing-1.0", ""]),
          downloads: r.int(100, 500000),
          likes: r.int(0, 2000),
          gated: r.chance(0.1),
          languages: r.pick([["en"], ["pt"], ["en", "pt"], []]),
          url: `https://huggingface.co/datasets/${id}`,
        };
      });
    return {
      user: ask(
        r,
        held,
        [
          `Procure no Hugging Face datasets sobre ${word}.`,
          `Tem algum dataset de ${word} no Hugging Face?`,
          `Pesquise ${word} no Hugging Face.`,
          `Quero achar dados sobre ${word} na internet, no Hugging Face.`,
        ],
        [`Search Hugging Face for datasets about ${word}.`, `Is there a ${word} dataset on Hugging Face?`, `Look up ${word} on Hugging Face.`, `I want to find data about ${word} on Hugging Face.`],
        lang,
      ),
      tools: shown(r, [T("search_huggingface")], held),
      steps: [{ call: call(T("search_huggingface"), { query: word }), result: out(items) }],
      answer:
        lang === "pt"
          ? `O primeiro resultado é ${items[0]!.id}, com ${items[0]!.downloads} downloads${items[0]!.license ? ` e licença ${items[0]!.license}` : " e sem licença informada"}.`
          : `The first result is ${items[0]!.id}, with ${items[0]!.downloads} downloads${items[0]!.license ? ` and licence ${items[0]!.license}` : " and no licence listed"}.`,
    };
  },
  import_huggingface_dataset: (r, lang, held) => {
    const name = draw(r, NAMES, held),
      ds = draw(r, HF, held),
      split = r.chance(0.4) ? r.pick(["train", "validation", "test"]) : "",
      a = { name, dataset: ds, ...(split ? { split } : {}) };
    return {
      user: ask(
        r,
        held,
        [
          `Importe ${ds} do Hugging Face como ${name}${split ? `, só o split ${split}` : ""}.`,
          `Baixe o dataset ${ds} e chame de ${name}${split ? ` (${split})` : ""}.`,
          `Traga ${ds} para cá com o nome ${name}${split ? `, split ${split}` : ""}.`,
          `Quero ${ds} no estúdio, salvo como ${name}${split ? `, usando ${split}` : ""}.`,
        ],
        [
          `Import ${ds} from Hugging Face as ${name}${split ? `, only the ${split} split` : ""}.`,
          `Download the ${ds} dataset and call it ${name}${split ? ` (${split})` : ""}.`,
          `Bring ${ds} here under the name ${name}${split ? `, split ${split}` : ""}.`,
          `I want ${ds} in the studio, saved as ${name}${split ? `, using ${split}` : ""}.`,
        ],
        lang,
      ),
      tools: shown(r, [T("import_huggingface_dataset")], held),
      steps: [{ call: call(T("import_huggingface_dataset"), a), result: out({ id: r.hex() }) }],
      answer:
        lang === "pt"
          ? `Comecei a importar ${ds} como ${name}. Ele roda em segundo plano: use list_import_jobs para acompanhar.`
          : `I started importing ${ds} as ${name}. It runs in the background: use list_import_jobs to follow it.`,
    };
  },
  create_text_dataset: (r, lang, held, c) => {
    const name = draw(r, NAMES, held),
      rows = r.sample(c.rows, r.int(2, 3)).map((x) => clip(x.text, 140)),
      text = rows.join("\n\n");
    return {
      user: ask(
        r,
        held,
        [
          `Crie um dataset chamado ${name} com estes textos:\n\n${text}`,
          `Salve isto como dataset ${name}:\n\n${text}`,
          `Faça um dataset ${name} a partir de:\n\n${text}`,
          `Guarde estes textos num dataset novo, ${name}:\n\n${text}`,
        ],
        [
          `Create a dataset called ${name} with these texts:\n\n${text}`,
          `Save this as dataset ${name}:\n\n${text}`,
          `Make a dataset ${name} from:\n\n${text}`,
          `Keep these texts in a new dataset, ${name}:\n\n${text}`,
        ],
        lang,
      ),
      tools: shown(r, [T("create_text_dataset")], held),
      steps: [{ call: call(T("create_text_dataset"), { name, text }), result: out({ id: r.hex() }) }],
      answer: lang === "pt" ? `Criei o dataset ${name} com ${rows.length} textos.` : `I created the ${name} dataset with ${rows.length} texts.`,
    };
  },
  list_mixtures: (r, lang, held) => {
    const ms = Array.from({ length: r.int(0, 2) }, (_, i) => ({
      id: draw(r, NAMES, held) + (i ? "-2" : ""),
      entries: [{ source: draw(r, NAMES, held), weight: r.pick([0.3, 0.5, 1]), tokenizer: draw(r, TOKENIZERS, held) }],
    }));
    return {
      user: ask(
        r,
        held,
        ["Quais misturas existem?", "Liste as minhas misturas de dados.", "Que mixtures eu já montei?", "Me diz quais misturas de treino estão salvas."],
        ["Which mixtures exist?", "List my data mixtures.", "Which mixtures have I already built?", "Tell me which training mixtures are saved."],
        lang,
      ),
      tools: shown(r, [T("list_mixtures")], held),
      steps: [{ call: call(T("list_mixtures"), {}), result: out(ms) }],
      answer: !ms.length
        ? lang === "pt"
          ? "Ainda não há nenhuma mistura."
          : "There are no mixtures yet."
        : lang === "pt"
          ? `Há ${ms.length} ${ms.length > 1 ? "misturas" : "mistura"}: ${list(
              ms.map((m) => m.id),
              lang,
            )}.`
          : `There ${ms.length > 1 ? "are" : "is"} ${ms.length} mixture${ms.length > 1 ? "s" : ""}: ${list(
              ms.map((m) => m.id),
              lang,
            )}.`,
    };
  },
  tokenize_text: (r, lang, held) => {
    const text = r.pick(["olá mundo", "o jabuti anda devagar", "hello world", "tartaruga", "bom dia"]),
      ids = [...new TextEncoder().encode(text)];
    return {
      user: ask(
        r,
        held,
        [`Quantos tokens tem "${text}" em text/bytes?`, `Tokenize "${text}" com text/bytes.`, `Conte os tokens de "${text}" (text/bytes).`, `Como "${text}" fica em text/bytes?`],
        [`How many tokens is "${text}" in text/bytes?`, `Tokenize "${text}" with text/bytes.`, `Count the tokens of "${text}" (text/bytes).`, `How does "${text}" look in text/bytes?`],
        lang,
      ),
      tools: shown(r, [T("tokenize_text")], held),
      steps: [{ call: call(T("tokenize_text"), { text, tokenizer: "text/bytes" }), result: out({ ids, pieces: [...text].slice(0, ids.length), count: ids.length }) }],
      answer: lang === "pt" ? `"${text}" vira ${ids.length} tokens em text/bytes.` : `"${text}" becomes ${ids.length} tokens in text/bytes.`,
    };
  },
  training_status: (r, lang, held) => ({
    user: ask(
      r,
      held,
      ["Tem algum treino rodando?", "Como está o treinamento?", "Já terminou o treino?", "Me diz o status do treino."],
      ["Is any training running?", "How is the training going?", "Has the training finished?", "Tell me the status of the training."],
      lang,
    ),
    tools: shown(r, [T("training_status")], held),
    steps: [{ call: call(T("training_status"), {}), result: "done" }],
    answer: lang === "pt" ? "Não há treino em andamento: o último terminou." : "No training is running: the last one finished.",
  }),
  list_models: (r, lang, held) => {
    const ms = Array.from({ length: r.int(1, 2) }, (_, i) => ({
      name: draw(r, MODELS, held) + (i ? "-b" : ""),
      kind: r.pick(["base", "run"]),
      bytes: r.int(2e7, 2e8),
      step: r.int(100, 20000),
      tokenizer: draw(r, TOKENIZERS, held),
      quantized: false,
      params: r.int(5e6, 5e7),
    }));
    return {
      user: ask(
        r,
        held,
        ["Quais modelos eu tenho?", "Liste os meus modelos.", "Que modelos estão treinados aqui?", "Me mostra os modelos disponíveis."],
        ["Which models do I have?", "List my models.", "Which models are trained here?", "Show me the available models."],
        lang,
      ),
      tools: shown(r, [T("list_models")], held),
      steps: [{ call: call(T("list_models"), {}), result: out(ms) }],
      answer:
        lang === "pt"
          ? `Você tem ${ms.length} ${ms.length > 1 ? "modelos" : "modelo"}: ${list(
              ms.map((m) => `${m.name} (${(m.params / 1e6).toFixed(1)}M parâmetros)`),
              lang,
            )}.`
          : `You have ${ms.length} model${ms.length > 1 ? "s" : ""}: ${list(
              ms.map((m) => `${m.name} (${(m.params / 1e6).toFixed(1)}M parameters)`),
              lang,
            )}.`,
    };
  },
  add_entry: (r, lang, held, c) => {
    const name = draw(r, NAMES, held),
      text = clip(r.pick(c.rows).text, 120);
    return {
      user: ask(
        r,
        held,
        [`Adicione ao dataset ${name} este texto: ${text}`, `Coloque em ${name} a entrada: ${text}`, `Acrescente isto em ${name}: ${text}`, `Guarde mais uma entrada no ${name}: ${text}`],
        [`Add this text to the ${name} dataset: ${text}`, `Put the entry in ${name}: ${text}`, `Append this to ${name}: ${text}`, `Save one more entry in ${name}: ${text}`],
        lang,
      ),
      tools: shown(r, [T("add_entry")], held),
      steps: [{ call: call(T("add_entry"), { source: name, text }), result: out({ name: `${String(r.int(2, 99)).padStart(3, "0")}.txt` }) }],
      answer: lang === "pt" ? `Adicionei a entrada em ${name}.` : `I added the entry to ${name}.`,
    };
  },
};

const MONTHS = {
  pt: ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"],
  en: ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"],
};
const BUILTIN_MAKERS: Maker[] = [
  (r, lang, held) => {
    const d = new Date(Date.UTC(2026 + r.int(0, 3), r.int(0, 11), r.int(1, 28), r.int(0, 23), r.int(0, 59), r.int(0, 59))),
      m = MONTHS[lang][d.getUTCMonth()];
    return {
      user: ask(
        r,
        held,
        ["Que dia é hoje?", "Qual é a data de hoje?", "Hoje é que dia?", "Me diz a data de agora."],
        ["What day is it today?", "What is today's date?", "What date is it now?", "Tell me the current date."],
        lang,
      ),
      tools: shown(r, [BUILTIN[0]!], held),
      steps: [{ call: { name: "jabuti.time", arguments: {} }, result: JSON.stringify({ iso: d.toISOString(), local: d.toString(), timeZone: "America/Sao_Paulo" }) }],
      answer: lang === "pt" ? `Hoje é ${d.getUTCDate()} de ${m} de ${d.getUTCFullYear()}.` : `Today is ${m} ${d.getUTCDate()}, ${d.getUTCFullYear()}.`,
    };
  },
  (r, lang, held) => {
    const n = r.pick(["Ana", "Bruno", "Carla", "Diego", "Elisa", "Tiago", "Vera", "Yuri"]);
    return {
      user: ask(r, held, ["Qual é o meu nome?", "Quem sou eu?", "Como você me chama?", "Você sabe meu nome?"], ["What is my name?", "Who am I?", "What do you call me?", "Do you know my name?"], lang),
      tools: shown(r, [BUILTIN[1]!], held),
      steps: [
        { call: { name: "jabuti.whoami", arguments: {} }, result: JSON.stringify({ name: `${n.toLowerCase()}@mail.com`, displayName: n, email: `${n.toLowerCase()}@mail.com`, role: "member" }) },
      ],
      answer: lang === "pt" ? `Você é ${n}.` : `You are ${n}.`,
    };
  },
  (r, lang, held) => {
    const w = r.pick(WORD_POOL),
      src = r.pick(["Wikipédia", "Guia", "Notícias"]),
      hits = [1, 2].map((i) => `${i}. ${w} - ${i === 1 ? src : r.pick(["Blog", "Fórum"])}\n${r.pick(["Tudo sobre", "Um resumo de", "Veja mais sobre"])} ${w}.\nhttps://exemplo.com/${i}`);
    return {
      user: ask(
        r,
        held,
        [`Pesquise na web: ${w}`, `Busque ${w} na internet.`, `Procure ${w} no DuckDuckGo.`, `Dá uma pesquisada na web sobre ${w}.`],
        [`Search the web for ${w}.`, `Look up ${w} online.`, `Search DuckDuckGo for ${w}.`, `Do a web search about ${w}.`],
        lang,
      ),
      tools: shown(r, [BUILTIN[2]!], held),
      steps: [{ call: { name: "jabuti.search", arguments: { query: w } }, result: hits.join("\n") }],
      answer: lang === "pt" ? `O primeiro resultado é "${w} - ${src}".` : `The first result is "${w} - ${src}".`,
    };
  },
];

const EXT_RESULT: Record<string, (a: Record<string, string>, r: Rng) => { result: string; say: { pt: string; en: string } }> = {
  "weather.forecast": (a, r) => {
    const t = r.int(12, 35);
    return {
      result: JSON.stringify({ city: a.city, days: [{ day: "hoje", max: t, rain: r.chance(0.3) }] }),
      say: { pt: `Em ${a.city} deve fazer até ${t}°C hoje.`, en: `In ${a.city} it should reach ${t}°C today.` },
    };
  },
  "weather.current": (a, r) => {
    const t = r.int(8, 38);
    return { result: JSON.stringify({ city: a.city, temp: t }), say: { pt: `Agora em ${a.city} faz ${t}°C.`, en: `Right now it is ${t}°C in ${a.city}.` } };
  },
  "calc.evaluate": (a) => {
    const v = Function(`return ${a.expression}`)() as number;
    return { result: String(v), say: { pt: `${a.expression} = ${v}.`, en: `${a.expression} = ${v}.` } };
  },
  "translate.translate": (a) => ({
    result: JSON.stringify({ text: a.text, to: a.to, translation: `[${a.to}] ${a.text}` }),
    say: { pt: `Tradução (${a.to}): [${a.to}] ${a.text}`, en: `Translation (${a.to}): [${a.to}] ${a.text}` },
  }),
  "notes.add_note": (a) => ({ result: JSON.stringify({ ok: true, title: a.title }), say: { pt: `Anotei "${a.title}".`, en: `I saved "${a.title}".` } }),
  "calendar.add_event": (a) => ({ result: JSON.stringify({ ok: true }), say: { pt: `Marquei "${a.title}" para ${a.date}.`, en: `I scheduled "${a.title}" for ${a.date}.` } }),
};

const externalTurn = (r: Rng, lang: Lang, held: boolean): Turn => {
  const t = r.pick(EXTERNAL),
    a = Object.fromEntries(Object.keys(t.props).map((k) => [k, String(valueFor(r, k, t.props[k]!, held))])) as Record<string, string>,
    k = key(t),
    known = EXT_RESULT[k]?.(a, r);
  const say: Record<string, [string[], string[]]> = {
    "weather.forecast": [
      [`Como vai ser o tempo em ${a.city}?`, `Previsão do tempo para ${a.city}.`, `Vai chover em ${a.city}?`, `Me diz o tempo em ${a.city} hoje.`],
      [`What will the weather be in ${a.city}?`, `Forecast for ${a.city}.`, `Will it rain in ${a.city}?`, `Tell me today's weather in ${a.city}.`],
    ],
    "weather.current": [
      [`Quantos graus faz em ${a.city}?`, `Temperatura agora em ${a.city}.`, `Está quente em ${a.city}?`, `Me diz a temperatura de ${a.city} neste momento.`],
      [`How many degrees is it in ${a.city}?`, `Temperature in ${a.city} now.`, `Is it hot in ${a.city}?`, `Tell me the temperature in ${a.city} right now.`],
    ],
    "calc.evaluate": [
      [`Quanto é ${a.expression}?`, `Calcule ${a.expression}.`, `Resolva: ${a.expression}`, `Me ajuda com a conta ${a.expression}?`],
      [`What is ${a.expression}?`, `Calculate ${a.expression}.`, `Solve: ${a.expression}`, `Can you help me with ${a.expression}?`],
    ],
    "translate.translate": [
      [`Traduza para ${a.to}: ${a.text}`, `Como se diz "${a.text}" em ${a.to}?`, `Passe para ${a.to}: ${a.text}`, `Preciso de "${a.text}" em ${a.to}.`],
      [`Translate to ${a.to}: ${a.text}`, `How do you say "${a.text}" in ${a.to}?`, `Put into ${a.to}: ${a.text}`, `I need "${a.text}" in ${a.to}.`],
    ],
    "notes.add_note": [
      [`Anote "${a.title}": ${a.body}`, `Salve uma nota chamada ${a.title} com o texto ${a.body}`, `Guarde esta nota (${a.title}): ${a.body}`, `Crie a nota ${a.title}: ${a.body}`],
      [`Note down "${a.title}": ${a.body}`, `Save a note called ${a.title} with the text ${a.body}`, `Keep this note (${a.title}): ${a.body}`, `Create the note ${a.title}: ${a.body}`],
    ],
    "calendar.add_event": [
      [`Marque ${a.title} no dia ${a.date}.`, `Coloque "${a.title}" na agenda em ${a.date}.`, `Agende ${a.title} para ${a.date}.`, `Quero um evento ${a.title} em ${a.date}.`],
      [`Schedule ${a.title} on ${a.date}.`, `Put "${a.title}" in the calendar on ${a.date}.`, `Book ${a.title} for ${a.date}.`, `I want an event ${a.title} on ${a.date}.`],
    ],
  };
  if (known && say[k])
    return { user: ask(r, held, say[k]![0], say[k]![1], lang), tools: shown(r, [t], held), steps: [{ call: { name: k, arguments: a }, result: known.result }], answer: known.say[lang] };
  return generic(r, t, lang, held);
};

/** A question that needs no tool even though tools are listed. */
const direct = (r: Rng, lang: Lang, held: boolean): Turn => {
  const kind = r.pick(["hello", "who"] as const),
    tools = shown(r, [r.pick(CATALOG)], held);
  const t: Record<typeof kind, Turn> = {
    hello: {
      user: ask(r, held, ["Oi!", "Olá, tudo bem?", "Bom dia!", "E aí, tudo certo?"], ["Hi!", "Hello, how are you?", "Good morning!", "Hey, all good?"], lang),
      tools,
      answer:
        lang === "pt"
          ? "Olá! Sou o Jabuti. Posso ler seus datasets e usar as ferramentas do estúdio. Como posso ajudar?"
          : "Hello! I am Jabuti. I can read your datasets and use the studio's tools. How can I help?",
    },
    who: {
      user: ask(
        r,
        held,
        ["Quem é você?", "O que você faz?", "Para que você serve?", "Me explica o que você é."],
        ["Who are you?", "What do you do?", "What are you for?", "Explain what you are."],
        lang,
      ),
      tools,
      answer:
        lang === "pt"
          ? "Sou o Jabuti, um modelo pequeno que roda na sua máquina. Leio datasets e uso as ferramentas do estúdio."
          : "I am Jabuti, a small model that runs on your machine. I read datasets and use the studio's tools.",
    },
  };
  return t[kind];
};

/** Asked for something none of the listed tools can do. */
const unable = (r: Rng, lang: Lang, held: boolean): Turn => {
  const asks = {
    pt: ["Reserve uma mesa no restaurante para sexta.", "Compre uma passagem para Lisboa.", "Ligue para o meu pai.", "Toque uma música do Caetano.", "Desligue a luz da sala."],
    en: ["Book a table at the restaurant for Friday.", "Buy a ticket to Lisbon.", "Call my dad.", "Play a song by Caetano.", "Turn off the living room light."],
  };
  return {
    user: r.pick(asks[lang]),
    tools: shown(r, [r.pick(STUDIO)], held),
    answer:
      lang === "pt"
        ? "Não tenho uma ferramenta para isso. Posso ajudar com datasets, treino e modelos do estúdio."
        : "I do not have a tool for that. I can help with the studio's datasets, training and models.",
  };
};

/** Two calls in a row: the second takes what the first returned. */
const chain = (r: Rng, lang: Lang, held: boolean, c: Corpus): Turn => {
  const kind = r.pick(["hf", "entries", "datasets"] as const),
    name = draw(r, NAMES, held);
  if (kind === "hf") {
    const word = r.pick(WORD_POOL),
      id = draw(r, HF, held),
      found = [{ id, license: "cc-by-4.0", downloads: r.int(100, 90000), likes: 3, gated: false, languages: ["en"], url: `https://huggingface.co/datasets/${id}` }],
      bytes = r.int(1e6, 5e9);
    return {
      user: ask(
        r,
        held,
        [
          `Ache um dataset de ${word} no Hugging Face e me diga o tamanho.`,
          `Procure ${word} no Hugging Face e veja os splits do primeiro.`,
          `Pesquise ${word} no Hugging Face e depois mostre os detalhes do primeiro resultado.`,
          `Quero saber o tamanho do melhor dataset de ${word} no Hugging Face.`,
        ],
        [
          `Find a ${word} dataset on Hugging Face and tell me its size.`,
          `Search ${word} on Hugging Face and look at the splits of the first.`,
          `Search ${word} on Hugging Face and then show the details of the first result.`,
          `I want to know the size of the best ${word} dataset on Hugging Face.`,
        ],
        lang,
      ),
      tools: shown(r, [T("search_huggingface"), T("huggingface_dataset_info")], held),
      steps: [
        { call: call(T("search_huggingface"), { query: word }), result: out(found) },
        { call: call(T("huggingface_dataset_info"), { dataset: id }), result: out({ partial: false, splits: [{ config: "default", split: "train", bytes }] }) },
      ],
      answer: lang === "pt" ? `${id} tem o split train com ${(bytes / 1e6).toFixed(0)} MB.` : `${id} has a train split of ${(bytes / 1e6).toFixed(0)} MB.`,
    };
  }
  if (kind === "entries") {
    const row = r.pick(c.rows),
      text = clip(row.text, 300);
    return {
      user: ask(
        r,
        held,
        [
          `Abra a primeira entrada de ${name} e diga em que idioma está.`,
          `Veja o que tem em ${name} e leia o primeiro arquivo.`,
          `Liste ${name} e me conte o conteúdo do primeiro arquivo.`,
          `Dê uma olhada em ${name}: qual o idioma do primeiro arquivo?`,
        ],
        [
          `Open the first entry of ${name} and tell me its language.`,
          `See what is in ${name} and read the first file.`,
          `List ${name} and tell me what the first file says.`,
          `Take a look at ${name}: what language is the first file in?`,
        ],
        lang,
      ),
      tools: shown(r, [T("list_entries"), T("read_entry")], held),
      steps: [
        { call: call(T("list_entries"), { source: name }), result: out({ items: [{ name: "001.txt", bytes: row.text.length, preview: clip(row.text, 100) }], total: 1, bytes: row.text.length }) },
        { call: call(T("read_entry"), { source: name, name: "001.txt" }), result: out({ text }) },
      ],
      answer:
        lang === "pt"
          ? `O arquivo 001.txt de ${name} está em ${LANG_NAME.pt[row.lang]}. Começa assim: "${firstSentence(text)}"`
          : `The file 001.txt of ${name} is in ${LANG_NAME.en[row.lang]}. It begins: "${firstSentence(text)}"`,
    };
  }
  const tok = draw(r, TOKENIZERS, held),
    samples = r.int(10, 900),
    tokens = samples * r.int(50, 400);
  return {
    user: ask(
      r,
      held,
      [
        `Veja se tenho o dataset ${name} e me diga quantos tokens ele tem com ${tok}.`,
        `Confira ${name} na lista de datasets e descreva com ${tok}.`,
        `O ${name} existe? Se existir, quero as estatísticas com ${tok}.`,
        `Me diga o tamanho de ${name} em tokens (${tok}), se ele estiver nos meus datasets.`,
      ],
      [
        `Check whether I have the dataset ${name} and tell me how many tokens it has with ${tok}.`,
        `Check ${name} in the dataset list and describe it with ${tok}.`,
        `Does ${name} exist? If it does, I want the statistics with ${tok}.`,
        `Tell me the size of ${name} in tokens (${tok}), if it is in my datasets.`,
      ],
      lang,
    ),
    tools: shown(r, [T("list_datasets"), T("describe_source")], held),
    steps: [
      { call: call(T("list_datasets"), {}), result: out([dataset(r, held, name)]) },
      { call: call(T("describe_source"), { source: name, tokenizer: tok }), result: out({ samples, tokens, distinct: Math.min(tokens, 3000), vocab: 8000, top: [] }) },
    ],
    answer: lang === "pt" ? `Sim, ${name} existe e tem ${tokens} tokens em ${samples} amostras com ${tok}.` : `Yes, ${name} exists and has ${tokens} tokens in ${samples} samples under ${tok}.`,
  };
};

const RICH = Object.keys(MAKERS);

export const toolTurn = (r: Rng, held: boolean, c: Corpus): Turn => {
  const lang: Lang = r.chance(0.55) ? "pt" : "en",
    roll = r.next();
  let t: Turn;
  if (roll < 0.5) t = MAKERS[r.pick(RICH)]!(r, lang, held, c);
  else if (roll < 0.58) t = r.pick(BUILTIN_MAKERS)(r, lang, held, c);
  else if (roll < 0.7) t = externalTurn(r, lang, held);
  else if (roll < 0.78) t = chain(r, lang, held, c);
  else if (roll < 0.9) t = generic(r, r.pick(STUDIO), lang, held);
  else if (roll < 0.97) t = direct(r, lang, held);
  else t = unable(r, lang, held);
  if (r.chance(0.12)) t.system = r.pick(SYSTEM[lang]);
  return t;
};
