# Validação · DND-143 · Coerência e "E se…"

O contrato está em [Coerência](../../aicontext/modules/campaign-coherence.md) e, para o que é encaminhado, em
[Ajustes da preparação](../../aicontext/modules/campaign-reconcile.md#pedidos-do-mestre-dnd-143).

## Coberto por testes

- Regras (`tests/backend/campaigns/coherence/rules.test.ts`): cada tipo com caso positivo, negativo, intencional, duvidoso e sem dados.
- Simulação (`simulate.test.ts`): cada hipótese, cadeias, ciclos, caminhos alternativos, texto condicional e base intacta.
- Servidor (`server.test.ts`): acesso, ignorar e reabrir, leitura por IA (simulada), retomada, encaminhamento, desfazer e a comparação de todas as coleções antes e
  depois de verificar, simular e sair.
- Telas (`tests/frontend/campaigns/coherence/` e `tests/frontend/campaigns/reconcile/`).

## Conferido no navegador

Com as telas e as regras reais e a API simulada em memória, em Chromium, a 1366×850 e 390×844: lista, encaminhar, montar a hipótese, ver consequências e sair. Sem sobra
lateral nem erro no console.

## Pendente: na aplicação, com uma campanha de verdade

| Passo | Esperado |
|---|---|
| Preparação › Coerência, numa campanha com sessões preparadas | A lista aparece sem pedir IA, com o resumo por gravidade |
| Marcar como morto, no diário, um NPC que tem papel numa cena futura | O achado aparece; os pontos com a mesma causa ficam num grupo só |
| **Abrir trecho** em cada tipo de prova | Abre o item, o registro, a data ou o relógio certo |
| **Ignorar** com motivo e depois mudar o texto da cena | O achado volta com o motivo de antes |
| **Encaminhar para ajustes** e abrir a linha do tempo | O pedido aparece no cartão do item, com a origem |
| Aceitar e aplicar o ajuste; **Verificar novamente** | O problema aparece como resolvido |
| "E se…" pelo registro no Mundo, com filtros e rolagem mudados antes | Ao sair, a tela está como antes |
| Simular a morte de um NPC, sair e conferir o diário e o plano | Nada mudou |
| **Ler com IA**, com o Estruturador configurado (**cobrado**) | Mostra a quantidade antes, o andamento e o consumo; dá para parar |
| Entrar como jogador da campanha | Não há Coerência nem simulação |

## Limitações

- A IA não foi chamada de verdade: a qualidade das leituras ainda precisa ser avaliada.
- Viagem só é conferida quando a duração do trajeto está registrada em Arcos e tempo. O mapa não tem escala.
- Uma hipótese por vez, por campanha.
