# DND-205 · Dados 3D e efeitos com qualidade adaptativa

## Conferido nesta entrega

Tudo com relógio simulado e motor 3D de mentira. Nenhuma tela foi aberta.

| O quê | Como | Resultado |
|---|---|---|
| Lentidão sustentada reduz um nível por vez; tranco isolado, tela de 30 Hz e mapa lento sem dados não reduzem | `engine-dice-effects.test.ts` | Verde |
| Quadros de 700 ms a 2,5 s também reduzem; trancos separados não somam | `engine-dice-effects.test.ts` | Verde |
| Quadros lentos da composição reduzem a rolagem seguinte no palco oficial | `table-dice-visual-failure.test.tsx` | Verde |
| À espera do motor, os quadros do mapa não contam como dos dados | `engine-dice-effects.test.ts` e `table-dice-visual-failure.test.tsx` | Verde |
| Quadro que atravessa a entrada ou a saída dos dados não conta, mesmo com a conferência entre motores no meio | `engine-dice-effects.test.ts`, `engine-compose.test.ts` e `map-composition.test.ts` | Verde |
| Reduzir movimento com a mesa aberta conclui a rolagem e troca a prévia | `table-dice-visual-failure.test.tsx` | Verde |
| Motor que chega depois do descarte não volta ao pool | `dice-preview-surface.test.ts` e `dice-surface.test.ts` | Verde |
| Volta gradual, com espera maior quando a lentidão retorna | `engine-dice-effects.test.ts` | Verde |
| Limite de lançamentos e de dados, sem dividir um lançamento | `engine-dice-effects.test.ts` e `table-dice-visual-failure.test.tsx` | Verde |
| Cada resultado conclui e conta uma vez, com o motivo certo | `engine-dice-telemetry.test.ts` | Verde |
| Falha forçada da coleta não para a rolagem nem o desenho | `engine-dice-telemetry.test.ts` e `engine-compose.test.ts` | Verde |
| Motor pego na primeira rolagem e devolvido limpo, com sombras e cores originais | `dice-surface.test.ts` e `table-dice-visual-failure.test.tsx` | Verde |
| Qualidade Baixa no meio da rolagem revela o total sem repetir | `table-dice-visual-failure.test.tsx` | Verde |
| Falta de memória: a prévia cede, o que está no ar é poupado e nenhum motor parado fica | `table-dice-visual-failure.test.tsx` | Verde |
| Falha de inicialização, animação rejeitada, prazo e palco desmontado | `table-dice-visual-failure.test.tsx` e `dice-surface.test.ts` | Verde |
| `present()` antes do evento, eco e resultado além do limite | `table-dice.test.tsx` | Verde |
| Cartão econômico e numérico sem brilho animado nem desfoque | `table-dice-results.test.tsx` | Verde |

## Ainda não conferido

- **TypeScript do projeto** e suíte completa: GitHub Actions.
- **Aparência e fluidez** em navegador, PWA e desktop.
- **Ganho de desempenho.** Nenhum foi medido. Os limites de `engine/dice-effects.ts` partem dos valores do motor (16,67, 33,33 ms) e precisam de calibração em aparelhos reais.

## Limitações

- O nível econômico tira as sombras e deixa um lançamento por vez. A resolução do Canvas não muda: ele já usa um pixel por pixel de CSS, e menos que isso prejudicaria a leitura das faces.
- A fluidez só é medida quando a mesa desenha. Com o mapa parado, não há sinal para reduzir.
- A diferença por quadro no Diagnóstico é uma estimativa. O tempo do Canvas 2D não mede todo o trabalho da placa de vídeo.
- A memória dos dados é estimada pelos pixels do Canvas. Texturas, sombras e geometria ficam fora.

## Roteiro manual

1. Abra uma mesa publicada e, em **Diagnóstico → Dados e efeitos**, zere a amostra.
2. Role dados enquanto arrasta e aproxima o mapa. O mapa acompanha o gesto, e cada resultado aparece uma vez.
3. Peça a outras pessoas que rolem junto. Confira cor, nome, vantagem, crítico e o histórico.
4. Faça cinco rolagens quase simultâneas: a que não couber mostra o total na hora.
5. Compare **Alta**, **Média** (sem sombras, um lançamento por vez), **Baixa** (só o total) e **Automática**.
6. Troque para **Baixa** com um dado no ar: o total aparece na hora e o dado não recomeça.
7. Com a mesa aberta e um dado no ar, ligue "reduzir movimento" no sistema: só o total, e miniaturas na barra.
8. Repita com a composição em **Clássico**, **Automático** e **Rust**.
9. Pare por 10 s e confira em **Memória** que a estimativa de Canvas volta ao valor anterior às rolagens. Troque de cena e confira de novo.
10. Durante uma rolagem, chame `WEBGL_lose_context.loseContext()` no Canvas dos dados: o total aparece sem aviso, e a próxima rolagem anima.
11. Role no FAB, no Maddox e no laboratório logo depois de usar a mesa na **Média**: as sombras e as cores são as de sempre.
12. Repita no PWA e no aplicativo de Windows.
