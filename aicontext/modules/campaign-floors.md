# Andares e passagens da mesa · DND-107

Um **lugar** agrupa cenas da campanha em andares. Cada andar continua sendo uma cena comum, com mapa, tokens, [paredes](campaign-barriers.md), [luz](campaign-vision.md), desenhos e [exploração](campaign-exploration.md) próprios. **Passagens** ligam dois andares e levam os tokens de um para o outro. Cena sem lugar funciona como antes.

## Modelo

- `campaign_places`: nome, unidade (`m` ou `ft`) e `floors[]` (`sceneId`, nome, elevação), de baixo para cima. Até 20 andares; uma cena fica em um lugar só (índice único).
- `campaign_passages`: tipo, nome, `mode` (`free`, `request`, `master`), `direction` (`both`, `forward`), `locked`, `secret` e as pontas `a` e `b` em pixels do mapa. Até 100 por lugar.
- `campaign_floor_seats`: andar em que cada participante está. Fica fora do vínculo para trocar de andar não exigir a escrita dele.
- `campaign_floor_transitions`: pedidos e trocas, por UUID, com a cópia dos tokens antes da troca. `departure` e `returnDeparture` guardam o contador do andar de saída na ida e na volta: é o que ordena a troca entre as outras mudanças (a cópia de preparação usa). Índice único parcial: um pedido em aberto por participante e versão, mesmo com duas abas.
- `campaign.table`: `activeScene` é o andar inicial; `floors[]`, `placeId` e `unit` só existem quando o lugar tem mais de um andar. Ativar um andar de um lugar fora da mesa leva todos juntos e aumenta `version`; se ele já está nela, só muda o andar inicial. Andar acrescentado ao lugar em jogo espera ser ativado; nome, ordem e altura dos outros valem na hora ([cenas](campaign-scenes.md)). Trocar de andar **não** muda `version`: ninguém mais reconecta.

## Qual andar vale

`server/floors/access.ts` é o único ponto que decide isso. **Nunca leia `table.activeScene` para saber em que cena uma pessoa está**: em mesas com andares, ele é só o inicial.

- `requireFloor(campaign, member, wanted, session)`: devolve o andar do pedido. O cliente informa a cena que está mostrando (`X-Scene`, ou `?scene=` em arquivos). Se não for mais a dele, a resposta é 409 `FLOOR_CHANGED` (“Você mudou de andar.”), em vez de aplicar o comando em outro mapa. O mestre pode pedir qualquer andar publicado.
- `seating`: o jogador só abre andares com token do próprio personagem ou de NPC delegado a ele. Sem nenhum, fica no inicial.
- `sequenceOf` e `advance`: cada andar tem o próprio contador, `campaign.revision - floor.skipped`. Alteração que só existe em alguns andares chama `advance(campaign, ...sceneIds)`; as demais seguem com `campaign.revision++`. Assim, mover um token no térreo não invalida o arraste de quem está no mirante. Com uma cena só, os dois números são iguais.
- `seatedAt` e `floorUsers`: quem recebe avisos de um andar.

Dentro de transação, leia os vínculos em sequência: o MongoDB não aceita consultas paralelas na mesma sessão.

## Travessia

`server/floors/transitions.ts` faz tudo em uma transação com leitura consistente:

1. Refaz a projeção de quem pede. A passagem precisa estar visível, aberta, utilizável naquele sentido e ao alcance do token (`PASSAGE_REACH`, 1,5 célula da borda). O alcance é de cada token do jogador e não atravessa parede nem porta fechada, mesmo que outro token dele enxergue a passagem. O mestre não tem esse limite.
2. `carry` muda `sceneId` **do mesmo registro** do token. PV, condições, controle, iniciativa e ficha não são por cena e não são tocados.
3. `arrive` procura espaço livre em volta da chegada: dentro do mapa, sem sobrepor criaturas e sem parede no caminho. Ou todos chegam, ou ninguém se move (`FLOOR_FULL`).
4. Personagem que já tem token no destino é recusado (`FLOOR_REPEATED`). O editor do lugar avisa antes, em `repeated`.
5. Atualiza o andar de quem controla os tokens, registra a exploração dos dois lados e grava a operação.

Regras que não podem se perder:

- O pet que vai sozinho não tira o herói do jogador: ele continua onde o personagem está e pode alternar entre os dois andares.
- Quem atravessa sai do grupo de tokens. Um grupo que ficaria com um só membro se desfaz.
- A travessia não entra no Ctrl+Z, e as operações anteriores desses tokens saem do histórico. O mestre usa **Trazer de volta**, que devolve cada token à posição guardada ou ao espaço livre mais próximo.
- O mesmo UUID devolve o resultado gravado (`repeated`), mesmo que a mesa já tenha mudado. Outro conteúdo com o mesmo UUID é recusado.
- `request` grava um pedido por jogador. Ao aprovar, `passageFor` refaz a projeção **de quem pediu**: passagem trancada, secreta, só do mestre ou fora do alcance recusa a liberação, como recusaria um pedido novo. O pedido continua aberto; para levar o token mesmo assim, o mestre usa a transferência.
- A preparação pendente viaja com o token e com a própria `base`. Trocar a base pelo estado da mesa faria a publicação desfazer o que só mudou nela.

## Sigilo

`passageViews` monta a lista do destinatário. O jogador só recebe passagens que enxerga agora, com “sobe”, “desce” ou “mesmo nível”, e **nunca** o destino. Passagens secretas, exclusivas do mestre e a chegada das de mão única não aparecem para ele. `FloorState` do jogador traz só os andares que ele pode abrir; `from`, `to`, `recent` e `members` são do mestre. No combate, `floor` (“Em Mirante”) também é só do mestre.

## Tempo real

Cada andar tem a própria [sala](hocuspocus.md), identificada pela cena. `announceMove` encerra gestos e conexões dos dois andares depois do commit. A escolha no seletor não fecha a sala: `announceChoice` limpa os gestos do jogador e desliga só as conexões dele nos outros andares (`departMember`, em `server/floors/hub.ts`). O mestre mantém as abas que tiver em outros andares. `campaigns.floors.changed` leva só `campaignId`, e cada um relê a própria situação.

Rolagens, testes, som, materiais e chamada são da mesa inteira. A sala que gravou uma rolagem ou um teste repassa às demais por `server/floors/hub.ts`, e cada uma aplica a mesma regra de leitura.

No cliente, as chaves de cache da mesa incluem a cena. Consulta nova da mesa precisa fazer o mesmo, senão mostra dados do andar anterior.

## API

| Rota | Uso |
|---|---|
| `GET/POST /places`, `PATCH/DELETE /places/:id` | lugares, só do mestre |
| `POST /places/:id/passages`, `PATCH/DELETE /places/:id/passages/:id` | passagens, só do mestre |
| `GET/POST /table/floor` | situação do participante e andar que ele quer ver |
| `POST /table/transitions` | `cross`, `approve`, `refuse`, `cancel`, `return`, `transfer` |

Caminhos sob `/api/campaigns/[id]`. Lugares e passagens usam `X-Operation` e `If-Match`. As transições levam o UUID no corpo, `If-Match` com a versão da publicação e `X-Scene`. Tudo usa `campaigns.play` com vínculo ativo; os poderes de mestre vêm da propriedade da campanha. Não há chave nova no [Perfix](perfix.md).

## Tela

- **Preparação > Cenas:** `CampaignPlaces` lista os lugares; `PlaceEditorWindow` edita andares e passagens, com as pontas marcadas no mapa.
- **Mesa:** `FloorSwitcher` (mestre, e jogador com mais de um andar), `PassageBar` (atravessar e escolher quem vai junto), `FloorRequests` (pedidos, em qualquer andar) e `FloorCurtain` (nome do andar na chegada, sem animação com movimento reduzido).
- **Elevação do token:** número opcional exibido no token (`+3 m`), editado em Propriedades. É informativo: não muda visão, colisão nem distância.

## Testes

`tests/backend/campaigns/floors.test.ts` (replica set descartável) e `tests/frontend/campaigns/floors.test.tsx`. No navegador: `node dev/campaign-maps/table.cjs --floors --no-video`. Veja a [validação](../../docs/campaigns/validacao-dnd-107.md).
