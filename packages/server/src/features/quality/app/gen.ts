// Regenerate the loss-curve fixture after an intentional numerical change: bun packages/server/src/features/quality/app/gen.ts
import { lossCurve } from "./check.ts";
await Bun.write(new URL("../fixtures/curve.json", import.meta.url), JSON.stringify(lossCurve().map((v) => +v.toFixed(6))));
console.log("fixture written");
