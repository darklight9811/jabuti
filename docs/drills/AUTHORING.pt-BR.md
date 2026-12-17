# Guia de autoria de cenários de simulação (drills)
> Rascunho. Versão de esquema 1. Inglês: `AUTHORING.md` (mesmas seções, verificado por teste).

## 1. O que é um drill
Ensaio determinístico de um ataque (ou de algo inofensivo parecido) em relógio virtual. As regras e respostas de `src/identity/abuse` rodam sobre os eventos; o executor mede detecção, contenção e dano colateral. Todo ataque precisa de um gêmeo benigno para medir falsos positivos.

## 2. Comece pela descrição da ameaça
Um parágrafo: quem ataca, com qual objetivo, e como o comportamento normal se parece. Exemplo: "Um patrocinador convida 40 pessoas que rodam na mesma máquina e não fazem nada, em dez minutos; uma turma de escola também entra rápido pelo mesmo roteador."

## 3. Gerar o esqueleto
`bun packages/server/src/cli.ts drill new burst-one-box --kind attack` imprime um modelo para colar em `CATALOG`. Preencha: nomes neutros (nunca `attacker1`: as regras não podem ler a resposta), `labels` para todos os atores, `build` usando só o `r()` recebido, `expect`, `gaps` honestos.

## 4. Rótulos e gêmeo benigno
Rotule cada ator `honest | attacker | victim | benign-anomaly`. O gêmeo é um cenário benigno parecido; deve ficar em atrito ou menos.

## 5. Limiares
Escolha a partir dos prazos do plano de resposta (`docs/response/PLAYBOOK.md`), não do que o código faz hoje. Limiar frouxo exige uma frase em `gaps`.

## 6. Validar, explicar, executar
`drill validate <id>`, `drill explain <id>`, `drill run --scenario <id> --seeds 1,2,3`.

## 7. Exemplo completo (do zero até passar)
Ameaça acima -> `drill new` -> `build`: 40 aceites do patrocinador `s1` no mesmo `fp`, rótulos `{ s1: "attacker", ... }`, gêmeo `benign-school-hour` -> `validate` aponta C2 se o patrocinador se chamar `attacker1` e B2 se usar `Math.random()` -> corrigido -> `run` dá aprovado. A partir de uma revisão pós-incidente, "convites aceitos segundos após a criação" vira novo cenário.

## 8. Mudando o formato
Aumente `SCHEMA_VERSION` e registre a migração neste guia no mesmo PR; o validador acusa A1 em cenários de esquema antigo.
