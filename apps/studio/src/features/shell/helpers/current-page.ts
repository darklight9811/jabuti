import { PAGES } from "../domain/pages";

/** The help entry of the page being shown (Import belongs to Entries). */
export const currentPage = (path: string) => PAGES.find((p) => path === p.to || path.startsWith(p.to + "/") || (p.to === "/entries" && path.startsWith("/datasets")));
