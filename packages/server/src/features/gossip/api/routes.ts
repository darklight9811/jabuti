import { peer } from "../../simulator/index.ts";
import { Swarm } from "../index.ts";
import { json, type Ctx } from "../../../context.ts";

/** HTTP routes of the gossip feature; `undefined` means "not mine". */
export const routes =
  (c: Ctx) =>
  async (key: string, q: URLSearchParams, body: any): Promise<Response | undefined> => {
    const { st, store, registry, GROUP_TEXT, swarmState, names } = c;
    switch (key) {
      case "POST /api/gossip/start": {
        const names = (body.groups as string[] | undefined)?.length ? (body.groups as string[]) : ["abc", "xyz"];
        st.swarm = await Swarm.create({
          groups: names.map((name) => ({ name, text: (GROUP_TEXT[name] ?? `${name} `).repeat(80) })),
          peers: Math.min(32, Math.max(2, +body.peers || 6)),
          model: { ctx: 16, dim: +body.dim || 16, heads: 2, layers: 1 },
          lr: +body.lr || 1e-2,
          local: +body.local || 1,
          topology: body.topology === "ring" ? "ring" : "random",
          dropRate: +body.drop || 0,
          publishEvery: +body.publishEvery || 0,
          store,
        });
        st.seenPub = 0;
        return json(swarmState());
      }
      case "POST /api/gossip/run": {
        if (!st.swarm) throw new Error("start a swarm first");
        for (let i = 0; i < Math.min(100, +body.rounds || 1); i++) await st.swarm.step();
        for (const p of st.swarm.published.slice(st.seenPub)) await registry(p.ref, { name: `swarm-${p.step}`, kind: "base" });
        st.seenPub = st.swarm.published.length;
        return json(swarmState());
      }
      case "POST /api/gossip/peer": {
        if (!st.swarm) throw new Error("start a swarm first");
        if (body.action === "add") await st.swarm.addPeer(String(body.group || st.swarm.o.groups[0]!.name));
        else st.swarm.remove(String(body.id));
        return json(swarmState());
      }
      case "GET /api/gossip":
        return json(swarmState() ?? { peers: [] });
    }
  };
