# Onboarding / Entrando na rede
**EN** A node takes minutes. Studio -> Onboarding walks through: welcome, hardware and connection check (never promises more than your machine can do), limits and schedule (conservative defaults, only on power, only when idle), optional data (local PII preview and a licence per source), join, first task, done. Leave at any time.

**PT-BR** Entrar leva poucos minutos. Studio -> Onboarding: boas-vindas, verificação de hardware e conexão (sem prometer mais do que sua máquina consegue), limites e horários (padrões conservadores, só na tomada, só quando ociosa), dados opcionais (prévia local de dados pessoais e licença por fonte), entrar, primeira tarefa, pronto. Sair a qualquer momento.

## What leaves your machine / O que sai da sua máquina
Model updates and metrics; connectivity records (NAT class, reachable addresses) to your parent; nothing else. / Atualizações do modelo e métricas; registros de conectividade para o seu pai na rede; nada além disso.

## Troubleshooting / Problemas comuns
- **NAT symmetric / CGNAT / UDP blocked**: you will connect through a volunteer relay; nothing to configure (`packages/server/src/features/network/README.md`).
- **Firewall**: outbound TLS on 443 is enough.
- **GPU**: no GPU or unsupported drivers means CPU/adapters mode or receiver-only; WebGPU is async-only today (limitation #26).
