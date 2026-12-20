# DND-111 · Rolagens e histórico na mesa

## Comparação com o FAB

[Vídeo lado a lado](dnd-111/compare.webm) · [Normal](dnd-111/normal.png) · [Vantagem](dnd-111/advantage.png) · [Desvantagem](dnd-111/disadvantage.png)

Ensaio local no Chromium 161 do Playwright. À esquerda, o `DiceVisualStage` usado pelo FAB com a superfície 3D real. À direita, `TableDiceResults` com a mesma resposta de ensaio e revelação no `onRollComplete` do palco. O primeiro lançamento mostra 12 + 3. O segundo mantém 20 e descarta 1, com sucesso crítico e total 23. O terceiro mantém 1 e descarta 20, com falha crítica e total 4. Os resultados controlados ficaram restritos ao ensaio. A comparação usa os componentes isolados do aplicativo.

## Mesa em laboratório local

Ensaio específico sobre o laboratório da [DND-91](validacao-dnd-91.md), com MongoDB e S3 descartáveis, Hocuspocus em loopback e participantes de teste. O primeiro roteiro de regressão da DND-91 encontrou apenas um cartão na hora do arraste. Uma segunda tentativa excedeu o tempo para observar os dois cartões. Na execução final, a verificação de destino do ponteiro ocorreu assim que os dois cartões entraram no DOM, antes do arraste com o botão central. Nas duas páginas, o ponto livre da faixa de resultados atingiu o canvas do mapa. Não houve medição do deslocamento da câmera.

- [Mestre, 1366 × 768](dnd-111/result0.png) e [jogador, 1920 × 1080](dnd-111/rolling1.png): Lia manteve 7 e descartou 2 em vantagem; Rui manteve 3 e descartou 9 em desvantagem. Os dois clientes exibiram os mesmos valores e autores.
- Histórico com a barra recolhida: [mestre](dnd-111/history0.png) e [jogador](dnd-111/history1.png). Fechamento via Escape, expansão da barra, nova jogada e consulta pelo relógio. Após recarga com movimento reduzido o jogador obteve o total sem iniciar animação física.
- Sem WebGL: [360 × 844](dnd-111/mobile360.png), [390 × 844](dnd-111/mobile390.png) e [460 × 550](dnd-111/mobile460.png). O cabeçalho quebra em linhas e o cartão mantém o total visível. As capturas do laboratório incluem a margem superior da página e podem cortar a parte inferior da barra.

A mesa do Opex não tinha prévia publicada durante a implementação. A conferência no ambiente publicado, incluindo o FAB aberto pela página normal, permanece pendente. Os extremos, empates, recusa de acesso, mesa sem cena e indicador de rodada têm cobertura automatizada.

## Revisão 1 · Gestos e halo com cartões simultâneos

Ensaio local em Chromium com `MapViewport`, `TableDiceResults` e resultados controlados. Em 360 × 550, com dois cartões empilhados, o arraste com o botão central começou sobre o texto **Desvantagem** do segundo cartão. A leitura de `control.camera()` confirmou os deslocamentos:

| Estado do segundo cartão | Câmera inicial (x; y) | Câmera final (x; y) |
| --- | --- | --- |
| Rolando | 16,2; 152,15 | 56,2; 169,15 |
| Concluído | 56,2; 169,15 | 96,2; 186,15 |

Os dois arrastes moveram a câmera 40 px para a direita e 17 px para baixo, com zoom constante. Passar o ponteiro sobre o total abriu o detalhamento. Com seis cartões empilhados a faixa passou a permitir rolagem. Ao retornar a dois cartões lado a lado em 1100 × 460, o navegador voltou a pintar o [halo do sucesso crítico além da faixa](dnd-111/halo-simultaneo.png), até os limites do mapa.

## Revisão 2 · Acesso à pilha durante os lançamentos

No Chromium local, em 360 × 550, os seis cartões estavam em “Rolando…” quando a [faixa exibiu as setas](dnd-111/rolagens-em-andamento.png). A roda sobre a seta inferior levou `scrollTop` de 0 a 100 px. Enter avançou até 230 px e um clique na seta superior voltou a 72 px. O zoom permaneceu em 40,95% e a câmera ficou na mesma posição durante os três comandos.

Com os seis cartões ainda pendentes, o arraste central sobre **Desvantagem** moveu a câmera em 40 px na horizontal e 17 px na vertical. Ao reduzir a pilha a dois cartões que cabiam na faixa, as setas desapareceram.

## Revisão 3 · Roda sobre os cartões e largura da faixa

No Chromium local em 360 × 550 com seis lançamentos pendentes, a roda sobre **Vantagem** e depois sobre **Lia** levou `scrollTop` de 0 a 45 px em cada ensaio. A câmera ficou em (16,2; 152,15), com zoom de 40,95%. No intervalo entre os cartões a roda alterou o zoom para 38,57% e a faixa ficou em 0. Após restaurar o zoom, arrastar sobre **Desvantagem** deslocou a câmera em (40; 17) px. As [setas agora ocupam uma linha própria](dnd-111/rolagens-em-andamento.png).

Em 582 × 320, os dois cartões tinham cerca de 10 px de folga na largura integral. Ao passar de dois para seis e voltar a dois, as setas apareceram e desapareceram. [Os cartões terminaram lado a lado](dnd-111/largura-integral.png), ambos em y = 8 px, como no início, com `overflow-y: visible`.

## Roteiro de aceite na prévia

1. Abrir a mesma mesa como mestre e jogador e o FAB em outra página. Comparar em movimento normal, vantagem e desvantagem. Verificar modo e autor durante “Rolando…”, depois total, descarte riscado e detalhamento. Conferir selo, pulso, giro e borda nos dois críticos.
2. Conferir 15 e 1 em vantagem, 8 e 20 em desvantagem e 15 + 5 sem crítico. Em dois 1 com vantagem ou dois 20 com desvantagem, conferir a cor do crítico e a permanência do rótulo do modo.
3. Jogar simultaneamente, arrastar o mapa entre os cartões e conferir a retirada individual cinco segundos após o repouso. Repetir com movimento reduzido e sem WebGL.
4. Recolher a barra, consultar pelo topo, fechar com Escape, expandir, jogar e consultar pelo relógio. Comparar os registros, recarregar, trocar e remover a cena. Verificar os dois atalhos na mesa vazia.
5. Conferir ícones de cursores, Cenas, Fichas e Combate com rodada, incluindo as diferenças entre perfis. Inspecionar o cabeçalho e os totais em 1920 × 1080, 1366 × 768, 390 × 844, 360 × 844 e 460 × 550.
