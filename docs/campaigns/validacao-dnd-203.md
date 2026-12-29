# DND-203 · Composição incremental da mesa e câmera

## Conferido nesta entrega

| O quê | Como | Resultado |
|---|---|---|
| Plano igual em TypeScript e Rust nativo | `compose.test.ts` e `compose_vectors.rs`, com os mesmos vetores | Idêntico |
| Interface do binário, em Rust nativo | `meridiano-wasm`: `compose` e `abi` | Verde |
| Respostas inválidas, binário sem a capacidade, falha só da composição | `compose.test.ts`, `runtime.test.ts` e `engine-compose.test.ts`, com binário de mentira | Verde |
| Quadro incremental igual ao refeito inteiro, pixel a pixel | `map-composition.test.ts`, em um Canvas simulado | Idêntico |
| O limite de cada peça, desenho, medida e aviso cobre tudo o que ele pinta | `layer-boxes.test.ts`, com a largura do texto estimada | Verde |
| Token, luz e cobertura mudam no mesmo quadro, com o instante fixado uma vez | `vision-renderer.test.ts` e `player-drag.test.ts` | Verde |
| Lembranças trocadas, removidas ou de outra perspectiva são refeitas | `exploration-renderer.test.ts` | Verde |
| Região que chega refaz só o trecho dela | `map-progressive-loader.test.ts` | Verde |
| Perda de qualquer um dos dois Canvas | `map-interaction.test.ts` | Verde |
| Erro passageiro ou persistente em uma camada, sem novo gesto | `map-interaction.test.ts` e `map-viewport.test.tsx` | Verde |
| Divisa de blocos de luz em zoom de 16×, com interpolação simulada | `light-seams.test.ts` | Idêntico ao inteiro |
| O marcador acompanha a câmera sem o ponteiro se mover | `table-tool-marker.test.tsx` | Verde |
| Contagem local e `campaigns.table.render` sem duplicação | `engine-compose-telemetry.test.ts` e `table-signals.test.ts` | Verde |

## Ainda não conferido

- **Binário WASM real:** tamanho, memória e equivalência ficam para o job **Motor da mesa (Rust)** no GitHub Actions. O alvo WASM não está instalado no servidor. O limite de 72 KiB não mudou, e o binário já tinha 71.086 bytes antes desta entrega: se não couber, a decisão é do dono.
- **TypeScript do projeto** e suíte completa: GitHub Actions.
- **Aparência em navegador, PWA e desktop.** Nenhuma tela foi aberta. O Canvas simulado não tem suavização de bordas nem fontes reais.
- **Desempenho.** Nenhum ganho foi medido. Compare os motores pelo Diagnóstico, com a mesma cena e os mesmos gestos. `campaigns.table.render` guarda só o pior quadro de cada minuto, e o Diagnóstico mostra a distribuição: os dois não são a mesma medida.

## Limitações

- O zoom e o deslocamento fracionário refazem a tela inteira. O arraste só aproveita o quadro anterior quando anda pixels físicos inteiros.
- Com vídeo, o fundo é sempre refeito.

## Roteiro manual

Use uma cena com mapa grande, grade, desenhos, tokens com nome e condições, luz, paredes e exploração.

1. Em **Diagnóstico → Composição da mesa**, escolha **Rust** e zere a amostra.
2. Arraste o mapa em todas as direções e volte à origem. Não pode haver rastro, fresta nem borda repetida.
3. Aproxime e afaste com roda e pinça. O ponto sob o cursor não sai do lugar, e a imagem termina nítida.
4. Arraste um token com luz. A luz e a visão andam junto com ele.
5. Peça a outra pessoa que mova tokens e o cursor enquanto você arrasta o mapa.
6. Meça, aponte, chame a atenção e desenhe. Cancele cada um com Esc e procure restos na tela.
7. Selecione um grupo, gire e redimensione um token, mude a vida e as condições dele.
8. Repita como jogador e em **Ver como**, trocando de personagem. Nada do anterior fica na tela.
9. Redimensione a janela, mude o zoom do navegador, minimize e restaure.
10. Repita com um mapa em vídeo e com a tela em densidade fracionária (125% ou 150%).
11. Troque de cena e volte.
12. Troque entre **Clássico**, **Automático** e **Rust** com a mesa aberta. A aparência não muda.
13. Confira divergências e falhas em 0 e, no Rust, área aproveitada acima de zero depois do arraste.
14. Com a mesa parada, os quadros param de aumentar.
15. Bloqueie `/engine/` e recarregue: a mesa funciona no clássico.
