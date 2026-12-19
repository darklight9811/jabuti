/** B sequences of T tokens; y is x shifted by one. */
export interface Batch {
  x: Int32Array;
  y: Int32Array;
  B: number;
  T: number;
}
