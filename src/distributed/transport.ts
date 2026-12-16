/** Wire-level contract. HTTP and WebSocket both implement it, so strategies never know which. */
export type Message =
  | { type: "join"; worker: string }
  | { type: "weights"; step: number; data: Float32Array }
  | { type: "grads"; step: number; worker: string; data: Float32Array };

export interface Transport {
  send(msg: Message): Promise<void>;
  onMessage(handler: (msg: Message) => void): void;
  close(): Promise<void>;
}
