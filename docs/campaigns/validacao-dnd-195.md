# DND-195 · Luz e sombras do mestre em Rust/WASM

## Conferido nesta entrega

| O quê | Como | Resultado |
|---|---|---|
| Sombra por fonte, cone, porta, orla, piso e resolução reduzida em Rust nativo | `meridiano-core`: `light` | Verde |
| Equivalência do Rust nativo com o TypeScript | `light_vectors`, 35 casos | Idêntico em cada canal de cada ponto |
| Interface do binário, em Rust nativo | `meridiano-wasm`: `light` e `abi` | Verde |
| Contrato clássico, adaptador, memória, recuperação e divergência | `light.test.ts`, com binário de mentira | Verde |
| Mesmo quadro do token, porta, ambiente, troca de motor e falha no desenho | `engine-light.test.ts` (Campanhas) | Verde |
| Mesa montada: motor do contexto, posição do token e porta recebida da sala, sem remontar | `engine-table.test.tsx` | Verde |
| Composição e valores RGBA históricos do mestre e do jogador | `master-lighting.test.ts` e `light-reference.test.ts`, valores intactos | Verde |
| Contagem local | `engine-light.test.ts` (telemetria) e `engine-diagnostics.test.tsx` | Verde |

Defeitos provocados de propósito, um por vez, deixaram os testes vermelhos: porta que não refaz a luz, blocos do Rust mantidos depois da divergência, conferência ignorada, geometria de outro mapa, paredes antigas presas no núcleo, faixa apagada no meio do recorte, mesa sem repassar o motor ou a porta, sombra que não apaga a fonte e arredondamento trocado.

`master-lighting.test.ts` passou a fixar o relógio: a luz do mestre agora reduz a resolução quando um quadro passa de 8 ms, e o tempo real da máquina mudaria o que esses testes contam. O limite é conferido em `light-surface.test.ts`.

## Ainda não conferido

- **Binário WASM real**, com tamanho, memória, a mesma equivalência e a recusa de recortes cuja área dá a volta em 32 bits: job **Motor da mesa (Rust)** no GitHub Actions (`wasm.test.ts`). Até lá, a equivalência está provada só no Rust nativo.
- **TypeScript do projeto**, suíte completa e orçamento da telemetria: GitHub Actions.
- **Aparência em navegador e PWA.** Nenhuma tela foi aberta. O risco é visual: orla, emenda entre blocos e troca de resolução.
- **Desempenho.** Não há medição, e nada aqui afirma que o Rust é mais rápido. Use o roteiro.

## Roteiro manual (web e PWA)

1. Como mestre, abra uma cena escura com duas tochas de cores distintas. Em **Diagnóstico**, a iluminação carrega na primeira luz acesa.
2. Arraste uma tocha diante de uma parede: luz e token andam juntos, e a sombra acompanha.
3. Com outra tocha livre do outro lado da parede, confira que ela não escurece nem deixa vazar a primeira.
4. Abra e feche uma porta, parado e durante um arraste. A sombra muda na hora.
5. Repita com parede invisível e beirada de vazio: não há sombra.
6. Gire um token com luz em cone.
7. Aproxime e afaste durante o movimento. Ao parar, a luz ganha nitidez; grade, tokens e ferramentas nunca perdem.
8. Troque só a iluminação entre **Clássico**, **Automático** e **Rust**: a imagem não muda.
9. Peça a um jogador para mover uma tocha e confira a sincronia na tela do mestre.
10. Repita com mapa em vídeo e com um mapa grande, carregado por etapas.
11. Troque de cena e de andar e entre e saia de **Ver como jogador**: nada da luz anterior fica.
12. Bloqueie `/engine/` e recarregue: a luz funciona no clássico e o Diagnóstico oferece **Tentar novamente**.
13. Zere a amostra, repita o mesmo arraste em cada motor e anote custo por região, quadros lentos, aparelho e navegador. **Divergências** deve ficar em 0.
14. Confira a seção **Iluminação** em tela ampla e compacta.
