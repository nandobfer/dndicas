# DND-184 · Iniciativa, teste e PV no menu do token

O funcionamento está em [Combate](../../aicontext/modules/campaign-combat.md), [Testes](../../aicontext/modules/campaign-checks.md) e [Tokens](../../aicontext/modules/campaign-tokens.md). Aqui fica o que foi ou não provado.

## O que é simulado e o que falta ver

| Evidência | Origem |
|---|---|
| Regras do servidor, transações e disputas | Vitest com MongoDB em memória (replica set) |
| Menu, formulário, cartão do jogador e campo de PV | **Simulada.** Vitest com happy-dom, que não mede leiaute nem camadas |
| Posição do campo sobre o token, zoom, toque e teclado do celular | **Pendente.** Não há navegador instalado no servidor. Conferir na prévia |

## Critérios de aceite

Caminhos a partir de `tests/`.

| Critério | Evidência automática |
|---|---|
| Rolar iniciativa entra na ordem só quando está pendente | `frontend/campaigns/combat-batch.test.tsx` |
| Solicitar iniciativa: só o mestre, só personagem de jogador, só o responsável recebe | `backend/campaigns/initiative-requests.test.ts`, `backend/campaigns/realtime-room.test.ts` |
| O pedido não rola nem altera a ordem; a resposta grava uma única vez | `backend/campaigns/initiative-requests.test.ts` |
| O pedido é encerrado quando a luta o invalida, e o aviso chega sem depender da ordem visível | O mesmo arquivo e `backend/campaigns/realtime-room.test.ts` |
| Token ocultado depois do pedido: a resposta é recusada | `backend/campaigns/initiative-requests.test.ts` |
| Tokens sobrepostos: as quatro ações valem para o da frente; ficha e combate, para o selecionado | `frontend/campaigns/token-workspace.test.tsx` |
| Solicitar teste chega com o personagem marcado | `frontend/campaigns/checks.test.tsx` |
| Sinal obrigatório no ajuste de PV | `backend/campaigns/hp-delta.test.ts` |
| 12/20 com 3 temporários: -2, -5, +5 e +15 | `backend/campaigns/combat-state.test.ts` |
| Campo focado, Enter aplica uma vez e fecha | `frontend/campaigns/token-workspace.test.tsx` |

## Roteiro da prévia

Com o mestre em uma janela e dois jogadores em outras:

1. Botão direito em um personagem na ordem, com iniciativa pendente: **Rolar iniciativa** preenche a posição para todos. Repetir: o menu avisa que o total vai só para o histórico.
2. **Solicitar iniciativa** em outro personagem: só o jogador dele vê o pedido (desde a DND-187, em diálogo central). A ordem não muda até ele rolar.
3. Com um pedido aberto, digitar a iniciativa no painel de Combate: o pedido do jogador é encerrado.
4. Botão direito em uma criatura: não há **Solicitar iniciativa** nem **Solicitar teste**.
5. **Solicitar teste**: a janela Testes abre em **Novo teste** com o personagem marcado. Repetir com outro token e com a janela já aberta.
6. **Ajustar PV** em um personagem com 12/20 e 3 temporários, voltando ao estado inicial a cada caso: `-2` → 12/20 e 1; `-5` → 10/20 e 0; `+5` → 17/20 e 3; `+15` → 20/20 e 3. Digitar `5`: o campo pede o sinal.
7. Com o campo aberto, mudar o zoom, mover a câmera e mover o token por outra janela: o campo acompanha e não muda de tamanho. Repetir com o token junto a cada borda e com uma janela da mesa aberta por cima.
8. Esc e Enter devolvem o foco ao mapa: os atalhos do mapa voltam a funcionar. Repetir com a ficha aberta ao lado.
9. No celular: toque longo, **Ajustar PV**. O teclado oferece "+" e "-" e não cobre o campo.
10. Com um token selecionado, parar outro na frente dele e clicar com o botão direito na área comum: as quatro ações levam o nome do token da frente, e **Abrir ficha** abre a do selecionado.
11. Como jogador: ajustar os próprios PV. Em um token sem permissão, a ação não aparece.
