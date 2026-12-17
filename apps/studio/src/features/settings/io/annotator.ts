const KEY = "jabuti-who";
/** The name that goes on annotations and reviews, kept in this browser. */
export const annotatorName = () => localStorage.getItem(KEY)?.trim() ?? "";
export const setAnnotatorName = (name: string) => (name.trim() ? localStorage.setItem(KEY, name.trim()) : localStorage.removeItem(KEY));
