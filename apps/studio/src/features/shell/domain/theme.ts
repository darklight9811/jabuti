import type { CSSProperties } from "react";

export type IconName = "dataset" | "inference" | "training" | "entries" | "mixtures" | "models" | "generate" | "train" | "annotation" | "evals" | "performance";
/** One page of a category. Its gradient runs from `a` to `b`, both inside the category's colour family. */
export interface Service {
  path: string;
  label: string;
  /** one sentence for the services page (the same words as the page's own header where it has them) */
  desc: string;
  icon: IconName;
  a: string;
  b: string;
}
export interface Category {
  id: "dataset" | "inference" | "training";
  label: string;
  /** the category's own colour: buttons, links and focus rings on its pages */
  color: string;
  icon: IconName;
  services: Service[];
}

/** The three areas of the studio. Dataset is green, inference violet, training amber; each page inside has its own gradient within its area's colour. */
export const CATEGORIES: Category[] = [
  {
    id: "dataset",
    label: "Dataset",
    color: "#34d399",
    icon: "dataset",
    services: [
      {
        path: "/entries",
        label: "Entries",
        desc: "Browse and import the datasets your models learn from. Each entry is one file and one training sample.",
        icon: "entries",
        a: "#bef264",
        b: "#22c55e",
      }, // lime to green
      { path: "/mixtures", label: "Mixtures", desc: "How much of each dataset the model sees during training.", icon: "mixtures", a: "#34d399", b: "#14b8a6" }, // emerald to teal
    ],
  },
  {
    id: "inference",
    label: "Inference",
    color: "#a78bfa",
    icon: "inference",
    services: [
      {
        path: "/models",
        label: "Models",
        desc: "Everything you can chat with or generate from: finished training runs, base models and adapters. Import, shrink, merge and share them here.",
        icon: "models",
        a: "#818cf8",
        b: "#a855f7",
      }, // indigo to purple
      {
        path: "/generate",
        label: "Generate",
        desc: "Write a prompt and let a model continue it. Compare two models on the same prompt to see what training changed.",
        icon: "generate",
        a: "#c084fc",
        b: "#f472b6",
      }, // purple to pink
    ],
  },
  {
    id: "training",
    label: "Training",
    color: "#fbbf24",
    icon: "training",
    services: [
      { path: "/training", label: "Training", desc: "Train a model on a mixture, alone or together with other machines, and keep the finished runs.", icon: "train", a: "#fde047", b: "#f59e0b" }, // yellow to amber
      {
        path: "/annotation",
        label: "Annotation",
        desc: "People write and judge the examples that teach a model to follow instructions and stay safe. Approved instructions can be exported as a dataset.",
        icon: "annotation",
        a: "#fbbf24",
        b: "#f97316",
      }, // amber to orange
      {
        path: "/evals",
        label: "Evaluation",
        desc: "Scores of each model on the evaluation tasks. Finished training runs are scored automatically; the best per task is starred. Add your own tasks, or compare two models head to head.",
        icon: "evals",
        a: "#fdba74",
        b: "#ea580c",
      }, // peach to burnt orange
      { path: "/performance", label: "Performance", desc: "Throughput of each training run, and what it was bound by.", icon: "performance", a: "#fb923c", b: "#dc2626" }, // orange to ember
    ],
  },
];

/** Pages outside the three areas (the import page belongs to Entries). */
const ALIAS: Record<string, string> = { "/datasets": "/entries" };

/** The category and service a path belongs to, or null (home, chat, settings...). */
export const themeOf = (pathname: string) => {
  const p = ALIAS[pathname] ?? pathname;
  for (const category of CATEGORIES) {
    const service = category.services.find((s) => p === s.path || p.startsWith(`${s.path}/`));
    if (service) return { category, service };
  }
  return null;
};

/** CSS variables that recolour everything under them: buttons, links, rings, borders, and the page-title gradient (`--glow-3` to `--glow-2`). */
export const themeVars = (t: ReturnType<typeof themeOf>) =>
  (t
    ? {
        "--primary": t.category.color,
        "--ring": t.category.color,
        "--accent": `${t.category.color}1f`,
        "--border": `${t.category.color}2e`,
        "--input": `${t.category.color}40`,
        "--glow-3": t.service.a,
        "--glow": t.service.a,
        "--glow-2": t.service.b,
        "--a": t.service.a,
        "--b": t.service.b,
      }
    : {}) as CSSProperties;
