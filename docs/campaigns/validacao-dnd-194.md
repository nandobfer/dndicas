# DND-194 · Movimentação incremental de tokens e grupos

## Conferido nesta entrega

| O quê | Como | Resultado |
|---|---|---|
| Cena, grupos, encaixe e interpolação em Rust nativo | `movement` e `movement_vectors` | Verde |
| Interface do binário, em Rust nativo | `meridiano-wasm`: `abi` e `movement` | Verde |
| Referência em TypeScript e adaptador, com binário de mentira | `movement.test.ts` | Posições idênticas nos vetores |
| Arraste, grupo, acompanhante travado, Shift, Esc, seleção mista, troca de motor e falha no gesto | `engine-movement.test.ts`, nos dois motores | Verde |
| Mesa montada: posições pintadas no arraste, na soltura, ao desfazer e depois de uma nova admissão | `engine-movement-table.test.tsx` | Verde |
| Um desfecho por arraste e tempo até o desenho | `engine-movement-telemetry.test.ts` | Verde |
| Quadro atrasado, repetido ou de gesto encerrado | `realtime-session.test.ts` e `vision-perspective.test.ts` | Verde |
| Numeração por destinatário, sem denunciar o que é oculto | `realtime-room.test.ts` | Verde |
| Seleção mista: confirmada só com as duas revisões ou com a retirada no lote do comando; sem confirmação no prazo, em **Ver como** e no primeiro lote da reconexão, antes do roster | `table-editor.test.tsx` | Verde |
| Núcleo de quem só observa em dia com a confirmação e o desfazer | `movement.test.ts` | Verde |
| Mover um token não percorre nem refaz a lista da cena | `drawn-tokens.test.ts` | Verde |

Doze defeitos provocados de propósito, um por vez, deixaram os testes vermelhos: ordem de entrega ignorada, gesto encerrado que volta, perspectiva antiga aceita, ordem mantida na reconexão, revisão antiga que apaga prévia, numeração que conta quadro oculto, estado mantido na troca de cena, conferência desligada, lista congelada, desfecho em dobro, seleção mista presa e conta refeita por camada.

Na revisão, outros catorze: gesto superado aceito, quadro repetido aceito, gesto que volta depois do lote que o encerrou, observador sem quadro oficial, mesa que não entrega o quadro, revisão antiga aplicada, posição pendente ignorada, confirmação só com o ACK, prazo sem desfecho, lista refeita a cada movimento, posição que não volta, projeção perdida na soltura, desfazer que não aparece e prévia que sobrevive à reconexão.

## Ainda não conferido

- **Binário WASM real**, com tamanho (limite de 64 KB), memória e equivalência: job **Motor da mesa (Rust)** no GitHub Actions. Aqui não há o alvo `wasm32-unknown-unknown`.
- **TypeScript do projeto** e suíte completa: GitHub Actions.
- **Desempenho.** Não há medição em aparelho real, e nada aqui afirma que o Rust é mais rápido.

## Roteiro manual (web e PWA)

1. Como mestre, arraste um token solto e depois um grupo com um membro travado: todos andam juntos e o token pego encaixa na grade. No segundo arraste, o **Diagnóstico** mostra **Rust (WASM)** na movimentação.
2. Repita com Shift, com Esc no meio e soltando no lugar de origem: só o primeiro grava.
3. Selecione tokens e um desenho e arraste: andam como um conjunto, também depois de soltar.
4. Com dois participantes em motores diferentes, confira o arraste de um na tela do outro, sem saltos nem volta à origem ao soltar.
5. Como jogador, arraste um token enquanto o mestre arrasta outro para dentro e para fora da visão.
6. Troque de andar e entre em **Ver como** durante um arraste: nada da cena anterior aparece.
7. Desligue a rede ao soltar e religue: a mesa volta à posição oficial e avisa se não houve confirmação.
8. Troque a movimentação para **Clássico** e repita: o comportamento é o mesmo.
9. Compare **Do ponteiro ao desenho** nos dois motores, zerando a amostra entre rodadas. Confira **diferentes: 0**.
10. Bloqueie `/engine/` e recarregue: o arraste funciona no clássico.
