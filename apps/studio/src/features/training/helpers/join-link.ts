/** A join link is the host's address with its join key as `?key=`: what the host shares, and what a joiner pastes. */
export const joinLink = (address: string, key: string) => `${address.replace(/\/+$/, "")}?key=${encodeURIComponent(key)}`;

/** Take a pasted link apart. An address without a key comes back as typed. */
export const splitJoinLink = (text: string): { url: string; key?: string } => {
  const [url = "", query] = text.trim().split("?");
  const key = new URLSearchParams(query).get("key");
  return key ? { url: url.replace(/\/+$/, ""), key } : { url: text.trim() };
};
