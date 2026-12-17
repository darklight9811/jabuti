# Checklist de revisão de drills (v1.0.0)
> Rascunho. Itens automáticos: `bun packages/server/src/cli.ts drill review <id>`; bloqueadores impedem o merge, dispensas (waivers) são registradas, expiram e aparecem no relatório.

| id | gravidade | método | critério |
|---|---|---|---|
| **A1** Versão de esquema atual | blocker | auto | scenario.version equals SCHEMA_VERSION |
| **A2** Id em kebab-case | minor | auto | /^[a-z][a-z0-9-]*$/ |
| **B1** Id único | blocker | auto | no other scenario has this id |
| **B2** Determinístico | blocker | auto | same seed, same events |
| **B3** Constrói sem erros | blocker | auto | build() does not throw |
| **C1** Rótulos de verdade | blocker | auto | attackers/victims/benign anomalies are labelled |
| **C2** Sem vazamento de rótulo | blocker | auto | identifiers do not reveal the answer |
| **C3** Gêmeo benigno | blocker | auto | attack has an existing benign twin |
| **D1** Limiares justificados | major | auto | loose thresholds explained in gaps |
| **D2** Metas declaradas | major | auto | containment deadline and rules named |
| **D3** Teto benigno declarado | major | auto | benign scenario names the highest acceptable level |
| **F1** Sem dados pessoais reais | blocker | auto | no emails, CPF, phones |
| **G1** Texto em PT e EN | major | auto | both titles present |
| **H1** Cobertura listada | minor | auto | rules/runbooks in covers |
| **E1** Atacante realista | major | manual | behaviour matches the threat description; skill and patience plausible |
| **E2** Gêmeo benigno plausível | major | manual | the twin is something that really happens |
| **I1** Lacunas honestas | minor | manual | gaps names what reality has that the simulation lacks |

## Fluxo
O autor nunca revisa nem dispensa o próprio cenário. Níveis 1-2: um revisor; **nível 3** (adaptativo, combinado, comprometimento de chave): dois revisores. Itens manuais E1, E2 exigem um sim explícito. Dispensas: motivo obrigatório, 30 dias, listadas no relatório. Cenários instáveis entram em quarentena automática.

## Histórico
- 1.0.0: lista inicial (14 itens automáticos, 3 manuais).
