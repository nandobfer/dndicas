# DND-191 · Colisão dos tokens em Rust/WASM

## Conferido nesta entrega

| O quê | Como | Resultado |
|---|---|---|
| Segmentos, índice e passagem em Rust nativo | `segments`, `spatial`, `collision` e `collision_vectors`, um alvo por vez | Verde |
| Interface do binário, em Rust nativo | `meridiano-wasm`: `abi` e `collision` | Verde |
| Referência em TypeScript | `collision.test.ts`, com os vetores compartilhados | Decisões idênticas |
| Adaptador, índice, troca de geometria, conferência e divergência | `collision.test.ts`, com binário de mentira | Verde |
| Carregador e sala no Node | `server-collision.test.ts` e `realtime-room.test.ts`, no clássico e no Rust de mentira | Verde |
| Arraste, grupo, vazio, encaixe, Esc, troca de motor e falha no gesto | `engine-collision.test.ts`, nos dois motores | Verde |
| Diagnóstico | `engine-diagnostics.test.tsx` | Verde |
| Travessia com o índice dividido, inclusive com empate na ordenação | `collision.test.ts` e `collision_vectors` | Decisões idênticas nos vetores |
| Recusa e quadros da sala com a escrita da coleta pendente e depois rejeitada | `tokens.test.ts`, com sala e banco | Verde |
| Recusa reenviada conta uma vez, soltura encurtada grava uma vez | `tokens.test.ts`, com MongoDB em memória | Verde |

Defeitos provocados de propósito, um por vez, deixaram os testes vermelhos: tolerância trocada, índice antigo mantido no navegador e na sala, conferência desligada, motor solto do gesto, vazio ignorado, recusa contada em dobro e sala sem usar o Rust.

## Ainda não conferido

- **Binário WASM real**, com tamanho, memória e a mesma equivalência: job **Motor da mesa (Rust)** no GitHub Actions (`wasm.test.ts`). Aqui não há o alvo `wasm32-unknown-unknown`, e nada foi instalado.
- **TypeScript do projeto**, suíte completa e orçamento da telemetria: GitHub Actions.
- **Desempenho.** Não há medição em aparelho real, e nada aqui afirma que o Rust é mais rápido. Use o roteiro abaixo.
- **Travessia em Rust na mesa.** A animação dos arrastes alheios fica no clássico: o desempate do índice não é igual por construção.

## Roteiro manual (web e PWA)

1. Como jogador, abra uma cena com paredes. Em **Diagnóstico**, a colisão diz que carrega no primeiro arraste.
2. Arraste o token contra uma parede: ele para nela, contorna e grava no último ponto permitido. No segundo arraste, o motor em uso é **Rust (WASM)**.
3. Repita com token retangular e girado, com um grupo, numa parede invisível e na beirada de um vazio.
4. Peça ao mestre para abrir e fechar uma porta durante o arraste e entre dois arrastes.
5. Troque só a colisão para **Clássico** e repita: o comportamento é o mesmo.
6. Compare o custo por faixa em mapas com poucos e com muitos obstáculos. Zere a amostra entre rodadas e anote aparelho e navegador.
7. Confira **divergências: 0**. Se aparecer alguma, anote a cena e o movimento.
8. Bloqueie `/engine/` e recarregue: a colisão funciona no clássico e o Diagnóstico oferece **Tentar novamente**.
9. Com dois jogadores em motores diferentes, confira o arraste de um na tela do outro.
10. Como mestre, atravesse uma parede: o movimento é livre.
