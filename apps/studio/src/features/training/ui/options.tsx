/** <option>s for a list of plain strings. */
export const opt = (xs: string[]) => xs.map((x) => <option key={x}>{x}</option>);
