/** The pages are written in English, and the English text is the key; {0}, {1} stand for values. Each entry is [Portuguese, Chinese]. */
const WORDS: Record<string, [string, string]> = {
  "jabuti community": ["comunidade jabuti", "jabuti 社区"],
  "jabuti community · data": ["comunidade jabuti · dados", "jabuti 社区 · 数据"],
  "All the data": ["Todos os dados", "全部数据"],
  Overview: ["Visão geral", "概览"],
  "Learning rate": ["Taxa de aprendizado", "学习率"],
  Layers: ["Camadas", "层数"],
  Width: ["Largura", "宽度"],
  Heads: ["Cabeças", "注意力头数"],
  Window: ["Janela", "窗口"],
  Batch: ["Lote", "批大小"],
  Backend: ["Backend", "后端"],
  Strategy: ["Estratégia", "策略"],
  Codec: ["Codec", "编码"],
  "trainings shared": ["treinos compartilhados", "次分享的训练"],
  "every one anonymous": ["todos anônimos", "全部匿名"],
  "extra workers lent": ["workers extras emprestados", "个出借的工作进程"],
  "helping on someone else's run": ["ajudando no treino de outra pessoa", "协助他人的训练"],
  "tokens trained": ["tokens treinados", "个训练过的 token"],
  approximate: ["aproximado", "约数"],
  "total training time": ["tempo total de treino", "总训练时长"],
  "{0} per run on average": ["{0} por treino em média", "平均每次 {0}"],
  "waiting for the first run": ["esperando o primeiro treino", "等待第一次训练"],
  "lowest loss reached": ["menor perda alcançada", "达到的最低损失"],
  "{0} tokenizer, from scratch": ["tokenizador {0}, do zero", "{0} 分词器，从零开始"],
  "{0} heads": ["{0} cabeças", "{0} 个注意力头"],
  "median loss {0} over {1} run(s)": ["perda mediana {0} em {1} treino(s)", "{1} 次训练的损失中位数 {0}"],
  "Train together,": ["Treinem juntos,", "一起训练，"],
  "learn together.": ["aprendam juntos.", "一起学习。"],
  "Real training runs of jabuti, an LLM grown from scratch, shared anonymously so the next person can start from settings that already work.": [
    "Treinos reais do jabuti, um LLM criado do zero, compartilhados anonimamente para que a próxima pessoa comece com ajustes que já funcionam.",
    "jabuti（从零训练的大语言模型）的真实训练记录，匿名分享，让下一个人从已经有效的设置开始。",
  ],
  "See what helps": ["Veja o que ajuda", "看看什么有效"],
  "Use it yourself": ["Use você mesmo", "自己动手"],
  "Browse every run": ["Ver todos os treinos", "浏览所有训练"],
  "Recipes to borrow": ["Receitas para aproveitar", "可借鉴的配方"],
  "Runs from scratch that reached a low loss with the {0} tokenizer. Copy their settings as a starting point.": [
    "Treinos do zero que chegaram a uma perda baixa com o tokenizador {0}. Copie os ajustes como ponto de partida.",
    "使用 {0} 分词器从零训练并达到较低损失的记录。可直接复制其设置作为起点。",
  ],
  "Runs from scratch that reached a low loss. Copy their settings as a starting point.": [
    "Treinos do zero que chegaram a uma perda baixa. Copie os ajustes como ponto de partida.",
    "从零训练并达到较低损失的记录。可直接复制其设置作为起点。",
  ],
  "No recipes yet. The first shared run helps everyone after it.": [
    "Nenhuma receita ainda. O primeiro treino compartilhado ajuda todos que vierem depois.",
    "还没有配方。第一次分享的训练会帮助之后的所有人。",
  ],
  "Best settings so far": ["Melhores ajustes até agora", "目前最好的设置"],
  "The value with the lowest median loss. Runs train on different data, so treat it as a hint.": [
    "O valor com a menor perda mediana. Os treinos usam dados diferentes, então é só uma pista.",
    "损失中位数最低的取值。各次训练数据不同，仅供参考。",
  ],
  "Nothing to compare yet: it takes runs with different settings.": ["Nada para comparar ainda: são precisos treinos com ajustes diferentes.", "还无法比较：需要不同设置的训练。"],
  "Most trained on": ["Mais usados no treino", "训练最多的数据"],
  "Public Hugging Face datasets.": ["Conjuntos públicos do Hugging Face.", "公开的 Hugging Face 数据集。"],
  "Lend a hand": ["Dê uma força", "搭把手"],
  "Tick “Share my training runs” when you create your jabuti account, or turn it on in Settings, then finish a run. You can also lend your machine to a friend's run with their join key.": [
    "Marque “Compartilhar meus treinos” ao criar sua conta no jabuti, ou ative em Configurações, e conclua um treino. Você também pode emprestar sua máquina ao treino de um amigo com a chave de entrada dele.",
    "创建 jabuti 账户时勾选“分享我的训练”，或在设置中开启，然后完成一次训练。也可以用朋友的加入密钥，把你的机器借给他的训练。",
  ],
  "Get jabuti": ["Baixar o jabuti", "获取 jabuti"],
  "Train your own model on your own machine. Free and open source.": ["Treine seu próprio modelo na sua máquina. Grátis e de código aberto.", "在自己的电脑上训练自己的模型。免费开源。"],
  "Download and run": ["Baixar e rodar", "下载运行"],
  "Get the file for your system from the": ["Pegue o arquivo do seu sistema na", "获取适合你系统的文件："],
  "latest release": ["versão mais recente", "最新版本"],
  "(Windows, macOS or Linux).": ["(Windows, macOS ou Linux).", "（Windows、macOS 或 Linux）。"],
  "Run it. On macOS and Linux, first allow it with": ["Execute. No macOS e no Linux, antes permita com", "运行它。在 macOS 和 Linux 上需先授权："],
  Open: ["Abra", "打开"],
  "and create your account.": ["e crie sua conta.", "并创建账户。"],
  "Or from source": ["Ou pelo código-fonte", "或从源码运行"],
  "With Git and Bun 1.5:": ["Com Git e Bun 1.5:", "需要 Git 和 Bun 1.5："],
  "first terminal": ["primeiro terminal", "第一个终端"],
  "second terminal": ["segundo terminal", "第二个终端"],
  "Only model shape, settings, losses, duration and public dataset names are collected.": [
    "Só são coletados o formato do modelo, ajustes, perdas, duração e nomes de conjuntos públicos.",
    "仅收集模型结构、设置、损失、时长和公开数据集名称。",
  ],
  "Finished training runs, shared anonymously to help each other. Sorted by loss: lower is better.": [
    "Treinos concluídos, compartilhados anonimamente para ajudar uns aos outros. Ordenados pela perda: menor é melhor.",
    "已完成的训练，匿名分享以互相帮助。按损失排序：越低越好。",
  ],
  Tokenizer: ["Tokenizador", "分词器"],
  "Starting point": ["Ponto de partida", "起点"],
  "From scratch": ["Do zero", "从零开始"],
  "Fine-tuned": ["Ajuste fino", "微调"],
  Dataset: ["Conjunto", "数据集"],
  "All data": ["Todos os dados", "全部数据"],
  "own data": ["dados próprios", "自有数据"],
  "Shared runs": ["Treinos compartilhados", "分享的训练"],
  "Which settings work best": ["Quais ajustes funcionam melhor", "哪些设置最有效"],
  "Median final loss per value.": ["Perda final mediana por valor.", "各取值的最终损失中位数。"],
  "Runs train on different data: pick a dataset above for a fairer comparison.": [
    "Os treinos usam dados diferentes: escolha um conjunto acima para comparar de forma mais justa.",
    "各次训练数据不同：在上方选择数据集可更公平地比较。",
  ],
  "Read small differences as noise.": ["Trate diferenças pequenas como ruído.", "微小差异视为噪声。"],
  "No runs here yet.": ["Nenhum treino aqui ainda.", "这里还没有训练记录。"],
  Runs: ["Treinos", "次数"],
  "Median loss": ["Perda mediana", "损失中位数"],
  Best: ["Melhor", "最佳"],
  Loss: ["Perda", "损失"],
  Model: ["Modelo", "模型"],
  LR: ["TA", "学习率"],
  Steps: ["Passos", "步数"],
  Tokens: ["Tokens", "Token 数"],
  Workers: ["Workers", "工作进程"],
  Helpers: ["Ajudantes", "协助者"],
  Time: ["Tempo", "时长"],
  Data: ["Dados", "数据"],
  Date: ["Data", "日期"],
  Language: ["Idioma", "语言"],
};

export const LANGS = { en: "English", pt: "Português", zh: "中文" } as const;
export type Lang = keyof typeof LANGS;
export const HTML_LANG: Record<Lang, string> = { en: "en", pt: "pt-BR", zh: "zh-CN" };
const known = (l: string | null | undefined): l is Lang => !!l && Object.hasOwn(LANGS, l);

/** `?lang=` if the reader chose one, else the browser's first language that the pages have. */
export const langOf = (q: URLSearchParams, accept: string | null) => [q.get("lang"), ...(accept ?? "").split(",").map((x) => x.trim().slice(0, 2).toLowerCase())].find(known) ?? "en";

export const translator =
  (lang: Lang) =>
  (en: string, ...values: (string | number)[]) =>
    (lang === "en" ? en : WORDS[en]![lang === "pt" ? 0 : 1]).replace(/\{(\d+)\}/g, (_, n) => String(values[+n]));
