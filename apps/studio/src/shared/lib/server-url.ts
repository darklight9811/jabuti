const KEY = "jabuti-url";

/** The model server URL the user chose in onboarding (or VITE_JABUTI_URL at build time); "" when there is none yet. */
export const getServerUrl = () => (typeof localStorage === "undefined" ? "" : (localStorage.getItem(KEY) ?? (import.meta.env.VITE_JABUTI_URL as string | undefined) ?? "")).replace(/\/+$/, "");
export const setServerUrl = (url: string) => localStorage.setItem(KEY, url.trim().replace(/\/+$/, ""));
export const clearServerUrl = () => localStorage.removeItem(KEY);

/** The session with the chosen server; kept per URL, so one server never sees another's token. */
export const getToken = () => (typeof localStorage === "undefined" ? "" : (localStorage.getItem(`jabuti-token:${getServerUrl()}`) ?? ""));
export const setToken = (token: string) => (token ? localStorage.setItem(`jabuti-token:${getServerUrl()}`, token) : localStorage.removeItem(`jabuti-token:${getServerUrl()}`));
export const authHeaders = (): Record<string, string> => (getToken() ? { authorization: `Bearer ${getToken()}` } : {});
