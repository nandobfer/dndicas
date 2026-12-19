# DND-109 · Editor da mesa publicada

## Laboratório

`node dev/campaign-maps/table.cjs --editor` usa o ambiente do laboratório da DND-110 e executa `table-editor.cjs` com três contextos de Chromium. O cenário consulta a mesa por HTTP para conferir as gravações. Um observador separado verifica as requisições da página durante o movimento e a colagem do grupo e ao desfazer e refazer. Foram zero requisições da página aos endpoints monitorados nesse intervalo.

- [Vídeo do mestre](dnd-109/editor.webm) · [prévia com encaixe em arestas](dnd-109/regua.jpg) · [raio de 6 m selecionado](dnd-109/area.jpg) · [visão do jogador](dnd-109/jogador.jpg).
- [Escolha entre token e medição](dnd-109/sobrepostos.jpg) · [seleção mista](dnd-109/grupo.jpg). O roteiro move o conjunto, copia, cola, confere os dois tokens e dois desenhos, desfaz, refaz e recarrega a cena.
- [Barra com rolagem em 460 × 550](dnd-109/estreita.jpg) · [seis modalidades](dnd-109/medicoes.jpg) · [outro zoom](dnd-109/zoom.jpg) · [origem pelo menu](dnd-109/origem.jpg). O roteiro verifica os limites do menu perto dos quatro cantos e o fechamento por Esc.

Com `--editor --no-video --rtt150`, o token de Lia e a área de 6 m aparecem no mesmo destino [ao soltar](dnd-109/grupo-ao-soltar.jpg) e [após a confirmação](dnd-109/grupo-confirmado.jpg). O roteiro espera o botão Desfazer voltar a ficar disponível antes de copiar, pois o banco local já pode mostrar a gravação enquanto a resposta ainda está em trânsito.

## Testes de regressão

`table-selection.test.ts` cobre `candidates`, `selectHit`, `marquee`, geometria das medições e deslocamento do conjunto. `tool-snapping.test.ts` exercita `snapPoint` e `createProjector` com grade rotacionada, coordenadas negativas, escala CSS e zoom de 0,05, 1 e 16. A troca da prioridade dos preenchimentos, a remoção da atração para cruzamentos e a omissão de `rect.left` provocaram quatro falhas nos dois arquivos. As mutações foram revertidas.

`tokens.test.ts` exercita a transação em replica set isolado: cinco operações intercaladas, reversão, topo incorreto, reenvio, autorização do conjunto, vínculo do NPC, retenção de 50 operações e falha injetada na gravação das alterações. `table-history.test.ts` cobre edições independentes e conflitantes. `table-editor.test.tsx` verifica menu, teclado e opções da régua em happy-dom.

O vídeo cobre a grade padrão. Grade rotacionada, ausência de grade, conflitos de terceiros e isolamento da preparação têm cobertura automatizada separada; o roteiro do editor não demonstra esses cenários visualmente.
