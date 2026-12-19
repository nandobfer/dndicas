# DND-92 · Validação do combate na mesa publicada

## Ambiente e reprodução

O laboratório `dev/campaign-maps/table.cjs --combat --no-video` executa `table-combat.cjs` em Chromium com contextos independentes para mestre e jogador. Requer as dependências do laboratório de mapas, Chromium e `LAB_HOCUS_FILE` apontando para o arquivo da chave de prévia. A conexão usa a sala `dndicaspreview` em loopback na porta 3011. Rode `node dev/campaign-maps/table.cjs --combat --no-video` na raiz do worktree com essas dependências disponíveis.

Foram usados o controlador Hocuspocus real, o Canvas, os componentes React, os handlers de campanha, o motor de dados e um replica set MongoDB descartável. O servidor local substitui o shell do Next.js, a autenticação, o armazenamento e as notificações Pusher (eventos locais por SSE). A simulação de indisponibilidade descarta esses eventos durante a edição externa. As imagens e [medições](dnd-92/resultados.json) são da execução em laboratório. As rolagens variam a cada execução.

## Resultados observados

| Cenário | Verificação |
|---|---|
| A · Montagem | Herói, pet delegado e dois goblins posicionados pelos comandos da cena. Inclusão pelo painel. Três iniciativas públicas em lote e uma manual. Ao revelar o quarto participante, os dois clientes mostram a mesma vez. [Mestre](dnd-92/mesa-0.jpg) · [Jogador](dnd-92/mesa-1.jpg) |
| B · Fichas | Ataque, dano, salvaguarda de Sabedoria e Percepção da heroína; ataque, dano fixo e dano com dados do goblin. O histórico contém dez lançamentos contando as iniciativas. Com 2 PV temporários e 4 de dano, um goblin ficou com 3/5 e o outro com 5/5. Cegueira e concentração chegaram ao jogador sem o texto privado. [Bloco da instância](dnd-92/npc.jpg) |
| C · Recuperação | O navegador descartou o ACK e fechou o WebSocket após o dano. A consulta por UUID recuperou a revisão 2. De 15/25 + 3 temporários, 7 de dano deixaram 11/25. Cura de 5 em paralelo ao avanço da vez: [16/25 e zero temporários](dnd-92/ficha.jpg). O PATCH externo pela API de preparação levou a ficha a 17/25 no painel mesmo com os avisos do lobby suprimidos. |
| D · Condução | Avanço e retorno de rodada, reordenação manual, remoção do ativo e encerramento confirmado. O estado final preservou os 17 PV e a concentração do goblin. Cargas e espaços após encerramento são conferidos pelo teste transacional `combat.test.ts`. |
| E · Sigilo | A [vez oculta](dnd-92/turno-oculto.jpg) deixou três linhas e nenhum destaque público. O roteiro verifica o nome oculto no snapshot e nos pacotes `combat-state` antes da revelação, procura o marcador de notas privadas e confere o histórico. Revogar o controle do pet com o editor aberto retirou a janela e a chave de acesso na projeção HTTP. |

## Regressões da rodada 1

- Com a nova admissão bloqueada no navegador, o GET de combate retirou a chave do pet revogado e o editor saiu do DOM.
- Na ficha real, digitar 30 em **Atual** com máximo 25 resultou em 25 no campo. A alteração externa seguinte chegou ao mesmo campo com valor 17.
- Enquanto o dano aguardava confirmação, o cabeçalho manteve o valor 7 e bloqueou a segunda ação de cura. O teste de preparação no replica set verificou os mesmos saldos de dano e cura pelo endpoint do lobby.
- O navegador descartou a confirmação da segunda rolagem de dano do goblin e simulou HTTP 503 na recuperação. Com a janela do NPC sobre o painel, o mestre avançou e voltou de turno pelo teclado. A iniciativa permaneceu bloqueada para novas rolagens.
- O histórico registrou `5 perfurante` com total 5 e `1d6 + 2 de dano perfurante` com total entre 3 e 8.

## Limites

O roteiro abre os editores pela iniciativa. A montagem dos tokens e a edição externa usam a API. Não foram reproduzidos em navegador todos os atalhos do menu sobreposto, o arraste fora da vez, o descarte de rascunho em conflito ou a edição pela interface do lobby. O desempate determinístico é verificado no Vitest; no navegador os totais são aleatórios. A inspeção automática de sigilo cobre os eventos e respostas indicados acima, sem captura integral do tráfego de produção.
