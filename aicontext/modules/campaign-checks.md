# Pedidos de teste na mesa · DND-104

O mestre pede um teste de perícia, atributo ou salvaguarda a um ou mais jogadores na mesa publicada. Cada jogador responde pela própria ficha e o servidor calcula. Usa a mesma gravação dos [dados da mesa](campaign-dice.md) e as mesmas regras de quem vê o resultado.

## Dados

`campaign_check_requests` (`models/check-requests.ts`) guarda o pedido e um alvo por personagem. Cada alvo tem `status` (`pending`, `done`, `cancelled`) e um **UUID de operação criado pelo servidor**. Todas as abas e reconexões respondem com esse UUID, então clique duplo ou perda de confirmação nunca gera outro resultado. A rolagem guarda `check` com o id do pedido.

O tipo `initiative` (DND-184) usa a mesma coleção, com `encounter` preenchido e um alvo só. `CheckKind` continua com os três tipos do formulário; o pedido gravado e o DTO usam o tipo mais amplo. Por isso **Iniciativa** não aparece em **Novo teste**, e `check-open` a recusa.

Limites: 12 personagens e 6 modificadores por pedido, motivo de 200 caracteres, CD de 1 a 99, 60 pedidos abertos por campanha. Ao atingir esse limite, `expireOrphans` grava o cancelamento dos alvos que ninguém mais pode responder antes de recusar.

## Regras

- Só o dono validado da campanha pede e cancela. O acesso continua em `campaigns.play`; não há chave nova no Perfix.
- `resolveAnswer` (`server/checks.ts`) roda dentro da transação de `commitRoll`: a rolagem e a conclusão do alvo são gravadas juntas. Entre cancelar e responder vale quem gravar primeiro.
- O cálculo usa `compose` com a ficha **atual**, somando os modificadores do pedido. O cliente não envia valores.
- A visibilidade é a da rolagem. Em **Secreta**, o teste é às cegas: o jogador rola e só vê "Resultado enviado ao mestre".
- **A CD fica só no pedido.** Nunca vai para a rolagem, a auditoria ou o log. O jogador só a recebe com `showDc`; sem isso, `dc`, `dcShown` e `success` não aparecem no DTO dele, nem como aviso de que existem. O sucesso é `total >= CD`, sem regra automática para 20 ou 1 natural.
- O jogador recebe apenas os próprios alvos, e a `revision` dele conta só as mudanças deles: não revela que outras pessoas responderam.
- O motivo e o nome dos modificadores são visíveis ao jogador. O formulário avisa.
- Se o jogador sai, ou a ficha é desativada ou troca de responsável, o alvo aparece como cancelado e a resposta é recusada.
- O pedido sobrevive à troca de cena e nada na mesa espera por ele.

## Pedido de iniciativa (DND-184)

O mestre pede pelo menu do token (**Solicitar iniciativa**). O pedido não rola nem mexe na ordem: a posição só é preenchida pela resposta do jogador.

- **Quem pode receber:** personagem ativo de jogador participante, na ordem do encontro atual com iniciativa pendente, com token público na cena e sem outro pedido igual em aberto. `initiativeBlock` (`server/initiative-requests.ts`) confere tudo dentro da transação e disputa a escrita com a luta. Criatura não recebe.
- **Sempre** pública, em modo normal, sem CD nem modificadores.
- **Resposta:** o mesmo `check-roll`. `resolveAnswer` relê a ordem e exige o token público que o jogador enxerga (`rollTarget`, a mesma regra da rolagem direta): se o mestre o ocultou depois do pedido, a resposta é recusada e o pedido continua aberto. Depois calcula com a ficha atual e grava rolagem, alvo e total juntos. O alvo é concluído **antes** de `saveFight`; na ordem inversa, a limpeza cancelaria o pedido que está sendo respondido.
- **Encerramento:** `saveFight` é a única escrita da luta e chama `closeInitiativeRequests`. Fim ou troca do encontro, saída da ordem e valor informado por outro caminho cancelam o pedido. Não grave `fight` por fora dela.
- **Aviso:** depois da transação, `closeAll` entrega o encerramento às salas (`shareTable`), e o responsável e o mestre recebem `check-state`. Não dependa da ordem para isso: o jogador pode não enxergar nenhum combatente. `CombatProvider` ainda consulta os pedidos quando a ordem visível muda, para cobrir um aviso perdido.

## Tempo real

Entrada: `check-open`, `check-initiative`, `check-cancel`, `check-roll`, `check-dismiss`. Saída: `check-state` (estado para o mestre e os alvos afetados, cada um com a própria visão), `check-ack` e `check-refused`. Tudo por `link.send` depois de `verify`; nada em Yjs, Awareness ou Pusher. No "Ver como" as cinco entradas são recusadas. Quando a resposta preenche a iniciativa (`ordered`), a sala também redistribui o combate.

`GET /api/campaigns/[id]/table/checks` devolve os pedidos abertos e os 20 mais recentes de quem lê. Com `known`, devolve também os que a tela ainda mostra em aberto, mesmo fora dos recentes: sem isso, um pedido encerrado durante a queda continuaria pendente. O jogador recebe ainda todo teste às cegas respondido cuja confirmação não fechou, por mais antigo que seja; por isso, ao reconectar, a tela retira a confirmação que não volta na resposta, já fechada em outra aba. `useCampaignChecks` consulta na entrada e em cada reconexão, junta os eventos por maior `revision` e reenvia a mesma operação enquanto não houver confirmação.

## Interface

- `CheckPanel`: botão **Testes** ao lado de Fichas e Combate, só para o mestre, com o total de pendentes. Duas abas (DND-148): **Novo teste** (`CheckRequestForm`) e **Em andamento** (`CheckProgress`). **Solicitar teste**, no menu do token, abre **Novo teste** com só aquele personagem marcado e preserva os outros campos (`preset`); fechar a janela descarta a escolha, e a confirmação de um envio anterior não a apaga. O formulário fica montado ao trocar de aba; pedido aceito leva a **Em andamento**, pedido recusado mantém tudo preenchido. O cancelamento em lote informa quantos testes serão cancelados e quantos resultados serão mantidos.
- `CheckPrompt`: cards do jogador no canto do mapa, recolhíveis. Pedidos encerrados antes da entrada não reaparecem; o resultado fica no histórico. A exceção é o teste às cegas respondido: como não aparece no histórico do jogador, "Resultado enviado ao mestre" volta após recarregar, até a pessoa fechar. O fechamento (`dismissCheck`) grava `dismissedAt` no alvo, no servidor: vale para todas as abas e aparelhos, e fechar cartões diferentes ao mesmo tempo não desfaz nenhum. Só o jogador do alvo recebe `dismissed`.
- `CheckModifierChips` (`campaign-shared/components/check-modifiers.tsx`) é compartilhado com o `GameCheckCard` do [Maddox](maddox.md).

Roteiros de validação: [DND-104](../../docs/campaigns/validacao-dnd-104.md) e [DND-184](../../docs/campaigns/validacao-dnd-184.md).
