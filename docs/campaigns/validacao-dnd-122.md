# Validação · DND-122 · Grupos de tokens e régua no arraste

> Desde a DND-152 não há `terrain-preview`. A luz de um membro oculto segue o condutor no navegador do jogador. Para conferir a luz, use o [protocolo da DND-152](validacao-dnd-152.md).

Roteiro para conferir na prévia, com o mestre em uma janela e um jogador em outra. As regras estão em [tokens da mesa](../../aicontext/modules/campaign-tokens.md).

## Testes automatizados

- `tests/backend/campaigns/token-groups.test.ts`: agrupar, fundir, desagrupar, permissões, membro oculto, parede, trava, exclusão, cópia, preparação e publicação.
- `tests/backend/campaigns/realtime-room.test.ts`: prévia do grupo na sala, com a luz do membro oculto.
- `tests/frontend/campaigns/token-groups.test.ts`: menu, contorno do grupo, prévia, seleção mista e movimentos seguidos.
- `tests/frontend/campaigns/token-workspace.test.tsx`: membros do grupo em **Propriedades**.
- `tests/frontend/campaigns/token-drag-ruler.test.ts`: régua com Ctrl e ⌘.

## Grupos

1. Mestre: selecione dois tokens, abra o menu com o botão direito e escolha **Agrupar**. Arraste um deles: os dois andam juntos e mantêm a distância.
2. Agrupe esse par com um terceiro token. Os três passam a andar juntos. Desfaça: volta o par anterior.
3. Trave um membro. Ele não inicia o arraste, mas acompanha os outros.
4. Gire e redimensione um membro. Os demais não mudam.
5. Selecione um token e um desenho com outro token: **Agrupar** aparece desabilitado com o motivo.
6. Desagrupe por qualquer membro. O grupo inteiro se desfaz.
7. Copie e cole o grupo inteiro: a cópia anda junta e separada do original. Copie só um membro: a cópia fica solta.
8. Exclua membros até sobrar um: ele não mostra mais **Desagrupar**.
9. Recarregue a página e troque de cena e volte: o grupo continua.
10. Mestre: selecione só um membro. O grupo inteiro ganha contorno tracejado, e **Propriedades** lista os membros. O jogador não vê nenhum dos dois.
11. Mestre: selecione um membro e um desenho e arraste pelo token. Na janela do jogador, os membros visíveis andam durante o arraste e não voltam à origem ao soltar; o desenho muda na soltura.

## Membro oculto com luz

1. Agrupe o personagem do jogador com um token oculto que tenha luz.
2. Jogador: arraste o personagem. A luz acompanha durante o arraste e depois de soltar, e o token oculto não aparece.
3. Jogador: confira nas mensagens do WebSocket que o id do token oculto não aparece.
4. Jogador: encoste em uma parede. O grupo inteiro para com o personagem.
5. Jogador: desfaça. Os dois voltam em uma única ação.
6. Jogador: mova de novo. Mestre: desagrupe. Jogador: desfaça. O pedido é recusado e nada se move.
7. Mestre: agrupe dois tokens ocultos, só um com luz, perto do personagem. Arraste pelo que não tem luz: o jogador vê a claridade acompanhar, sem ver os tokens.
8. Jogador: arraste uma tocha e segure-a parada. Mestre: arraste um grupo oculto cuja luz tem intensidade zero ou não chega à tela do jogador. A prévia da tocha continua estável e, na aba de rede do jogador, os `terrain-preview` não aumentam de frequência.
9. No escuro, sobreponha a tocha do jogador e a luz de um grupo oculto. Arraste as duas para longe ao mesmo tempo, uma em cada janela: a área só escurece quando as duas saem.

## Régua

1. Comece a arrastar e aperte Ctrl (⌘ no Mac). A régua sai da posição de origem e chega ao destino encaixado.
2. Compare o valor com a ferramenta **Régua** entre os mesmos pontos, em linha reta e na diagonal.
3. Solte e aperte a tecla com o ponteiro parado: a régua some e volta.
4. Com Shift, a medida segue a posição livre.
5. A outra janela não mostra a régua, e nada fica desenhado depois de soltar.
6. Ctrl + clique sem arrastar continua alternando a seleção.

## Pendências

- Roteiro na prévia, com navegador: pendente. Os testes cobrem as regras, mas não a aparência do menu, da régua e da luz em movimento.
