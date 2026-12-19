import { expect, test } from "bun:test";
import { nativeAvailable } from "../../../tensor/app/native.ts";
import { setNativeBpe } from "./bpe.ts";
import { trainBPE, trainBPEWeighted } from "./bpe-train.ts";

const en = "the quick brown fox jumps over the lazy dog. Isn't it the best? 123 456, x = y + 2;\n\n\tindent\n".repeat(30);
const pt = "É verdade que não há nada como um bom pão de queijo! Ação, coração, informação e canção.\n".repeat(30);
const same = (f: () => ReturnType<typeof trainBPE>) => {
  setNativeBpe(false);
  const a = f();
  setNativeBpe(true);
  const b = f();
  expect(b.merges).toEqual(a.merges);
  expect(b.vocab).toEqual(a.vocab);
  return b;
};

test.skipIf(!nativeAvailable())("native BPE training learns exactly the merges the TypeScript trainer does, weighted and extending a base", () => {
  same(() => trainBPE("a", [en + pt], 600));
  same(() =>
    trainBPEWeighted(
      "w",
      [
        { texts: [en], weight: 0.37 },
        { texts: [pt], weight: 2.9 },
      ],
      500,
    ),
  );
  same(() => trainBPE("tiny", ["a"], 300)); // nothing to merge
  const base = trainBPE("base", [en], 350);
  const ext = same(() => trainBPEWeighted("ext", [{ texts: [pt] }], 450, base));
  expect(ext.merges.slice(0, base.merges.length)).toEqual(base.merges);
});
