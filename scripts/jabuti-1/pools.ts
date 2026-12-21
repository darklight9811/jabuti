// Values the examples are made of. Each pool is split: training draws from `train`, the held-out evaluation from `held`.
import type { Rng } from "./lib.ts";

export const split = (xs: string[]) => ({ train: xs.filter((_, i) => i % 5 !== 4), held: xs.filter((_, i) => i % 5 === 4) });
export const draw = <T extends { train: string[]; held: string[] }>(r: Rng, p: T, held: boolean) => r.pick(held ? p.held : p.train);

export const NAMES = split([
  "notas", "receitas", "poemas", "contos", "artigos", "diario", "livros", "noticias", "cartas", "reviews", "emails", "codigo", "docs", "wiki", "faq", "chat", "logs", "posts", "blog", "manuais",
  "recipes", "stories", "essays", "letters", "journal", "tickets", "reports", "lyrics", "speeches", "forum", "papers", "quotes", "dialogs", "reviews-en", "tutoriais", "ementas", "cronicas", "resumos", "legendas", "avaliacoes",
]);
export const HF = split([
  "roneneldan/TinyStories", "wikimedia/wikipedia", "HuggingFaceFW/fineweb-edu", "allenai/c4", "Skylion007/openwebtext", "bigcode/the-stack-smol", "HuggingFaceH4/ultrachat_200k", "tatsu-lab/alpaca",
  "databricks/databricks-dolly-15k", "rajpurkar/squad", "ag_news", "imdb", "Salesforce/wikitext", "Open-Orca/OpenOrca", "pierreguillou/lener_br", "nvidia/OpenMathInstruct-1", "cnn_dailymail", "oscar-corpus/OSCAR-2301",
  "HuggingFaceTB/cosmopedia", "mlabonne/guanaco-llama2-1k", "eduagarcia/portuguese_benchmark", "openai/gsm8k", "Anthropic/hh-rlhf", "lmsys/lmsys-chat-1m", "legacy-datasets/mc4", "bookcorpus/bookcorpus", "stanfordnlp/imdb", "nyu-mll/glue", "fka/awesome-chatgpt-prompts", "BeIR/nfcorpus",
]);
export const WORDS = split([
  "história", "futuro", "música", "cozinha", "viagem", "ciência", "floresta", "cidade", "tecnologia", "saúde", "esporte", "economia", "arte", "clima", "escola", "mercado", "rio", "montanha", "carro", "livro",
  "history", "future", "music", "kitchen", "travel", "science", "forest", "city", "technology", "health", "sport", "economy", "art", "weather", "school", "market", "river", "mountain", "car", "book",
]);
export const TOKENIZERS = split(["text/bytes", "bpe/jabuti8k", "bpe/ptbr", "bpe/mix", "bpe/base", "text/bytes", "bpe/jabuti16k", "bpe/code", "bpe/en8k", "bpe/ptbr-4k"]);
export const LICENSES = split(["MIT", "CC-BY-4.0", "CC-BY-SA-3.0", "Apache-2.0", "CDLA-Sharing-1.0", "CC0-1.0", "ODbL-1.0", "GPL-3.0"]);
export const MODELS = split(["jabuti-base", "jabuti-base-v0", "jabuti-chat", "jabuti-qa-v1", "meu-modelo", "pt-small", "tiny-lm", "jabuti-1", "experimento-3", "poetas"]);
export const SPLITS = ["train", "validation", "test"];
export const NAMES_PEOPLE = ["Ana", "Bruno", "Carla", "Diego", "Elisa", "Felipe", "Gabi", "Hugo", "Iara", "João", "Lia", "Marcos", "Nina", "Otávio", "Paula", "Rafael", "Sofia", "Tiago", "Vera", "Yuri"];
export const DOMAINS = ["example.com", "mail.com", "empresa.com.br", "exemplo.org", "uni.edu.br", "corp.io"];

export const CAPITALS: [string, string, string][] = [
  ["Brasil", "Brazil", "Brasília"], ["Argentina", "Argentina", "Buenos Aires"], ["Portugal", "Portugal", "Lisboa"], ["França", "France", "Paris"], ["Alemanha", "Germany", "Berlim"], ["Itália", "Italy", "Roma"],
  ["Espanha", "Spain", "Madri"], ["Japão", "Japan", "Tóquio"], ["China", "China", "Pequim"], ["Canadá", "Canada", "Ottawa"], ["México", "Mexico", "Cidade do México"], ["Chile", "Chile", "Santiago"],
  ["Peru", "Peru", "Lima"], ["Egito", "Egypt", "Cairo"], ["Índia", "India", "Nova Délhi"], ["Rússia", "Russia", "Moscou"], ["Austrália", "Australia", "Camberra"], ["Uruguai", "Uruguay", "Montevidéu"],
  ["Colômbia", "Colombia", "Bogotá"], ["Cuba", "Cuba", "Havana"],
];
