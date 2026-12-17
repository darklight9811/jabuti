# Onboarding / Entrando na rede
**EN** A node takes minutes. Studio -> Onboarding walks through: welcome, identity (key created locally, back it up), terms (draft, pending legal review; separate consents for compute, data, public credit, relay), hardware and connection check (never promises more than your machine can do), limits and schedule (conservative defaults, only on power, only when idle), optional data (local PII preview and a licence plus a confirmation per source), join (signed jobs only), first verified task, done. Leave at any time: one click stops jobs, optionally deletes keys/caches/contributed data and files a deletion request.

**PT-BR** Entrar leva poucos minutos. Studio -> Onboarding: boas-vindas, identidade (chave criada localmente, faça backup), termos (rascunho aguardando revisão jurídica; consentimentos separados para computação, dados, crédito público e relay), verificação de hardware e conexão (sem prometer mais do que sua máquina consegue), limites e horários (padrões conservadores, só na tomada, só quando ociosa), dados opcionais (prévia local de dados pessoais, licença e confirmação por fonte), entrar (somente tarefas assinadas), primeira tarefa verificada, pronto. Sair a qualquer momento: um clique para tarefas, opcionalmente apaga chaves/caches/dados e abre pedido de remoção.

## What leaves your machine / O que sai da sua máquina
Signed model updates and metrics you opted into; connectivity records (NAT class, reachable addresses) to your parent; nothing else. No telemetry without opt-in. / Atualizações assinadas do modelo e métricas que você aceitou; registros de conectividade para o seu pai na rede; nada além disso. Sem telemetria sem consentimento.

## Troubleshooting / Problemas comuns
- **NAT symmetric / CGNAT / UDP blocked**: you will connect through a volunteer relay; nothing to configure (`src/network/README.md`).
- **Firewall**: outbound TLS on 443 is enough.
- **GPU**: no GPU or unsupported drivers means CPU/adapters mode or receiver-only; WebGPU is async-only today (limitation #26).
- **Lost key**: without a recovery key (`bun packages/server/src/cli.ts recovery`) the identity cannot be recovered; join again with a new invite.

## Measured walkthrough / Medição
Not measured: the "under 10 minutes on a fresh machine" target needs a real walkthrough; the flow itself is exercised end to end in `src/onboarding/onboarding.test.ts` (invite -> flow -> tree -> first task, weak hardware, symmetric NAT, declined data, declined terms, spent and expired invites). No screenshots are included yet.
