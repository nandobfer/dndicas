# Módulo: Preparação de sessões (DND-130)

Área "Sessões" da [central de preparação](campaign-preparation.md): cada sessão da [linha do tempo](campaign-timeline.md) ganha um roteiro
que o mestre lê, edita e usa para conduzir. A IA escreve começo, cenas e fim; o mestre muda, trava, reordena e pede de novo só um trecho.
Só o mestre vê. Usa a fila, as referências, as origens e o agente da [estruturação](campaign-structure.md) (DND-128) e o trecho das fontes
dos [capítulos](campaign-chapters.md) (DND-129).

**O resultado entra direto no roteiro, sem etapa de aplicar.** O que protege o mestre são as cópias automáticas e as regras de mesclagem.
**Só as sessões pedidas mudam.** Nada vai para o diário sozinho, e nenhuma cena da mesa é criada, ativada ou mostrada.

## Dados

| Onde | O que é |
|---|---|
| `campaign_plans` | Dono das **cenas** (`PlanNode` `scene`): nome, resumo, ordem, `involved`, `sceneId` e `imageId`. Mover uma cena no roteiro e na linha do tempo é o mesmo comando |
| `campaign_session_preps` (`models/session-prep.ts`) | Uma por sessão (`_id` = id da sessão): escolhas, estado, `revision`, `generation`, posse, lote, contexto congelado e `wrote` (as cenas como a IA as escreveu) |
| `campaign_session_blocks` | Um documento por trecho do roteiro. O da cena é achado pelo `sceneId`, então vai com ela para outra sessão; o da sessão tem `sceneId` nulo |
| `campaign_session_versions` | Cópias do roteiro, com as cenas como estavam: 30 automáticas e 30 com nome por sessão. As usadas numa [partida](campaign-shield.md) (`play`) não contam nem são apagadas |
| `campaign_plans.houseRules` | Regras da casa, **uma só para as três preparações**, fora do conteúdo versionado. Sem o campo, vale o texto que estava na estruturação (`server/plan/house-rules.ts`) |

- Tipos de trecho e onde cada um cabe: `session-prep/constants.ts` (`SESSION_BLOCKS`, `SCENE_BLOCKS`). O conteúdo é uma união por `kind`
  em `session-prep/schema.ts`. Os textos seguem a gramática do diário.
- `ref` aponta para um registro **desta campanha** (`entry`) ou para um modelo do **catálogo**. Três goblins são uma linha com quantidade 3;
  as fichas, os retratos e os tokens saem do [elenco da sessão](campaign-cast.md) (DND-135), e o mapa e a imagem de cada cena, da
  [preparação do lugar](campaign-scene-prep.md) (DND-136). Dificuldade, posições e reforços são do
  [encontro](campaign-encounters.md) (DND-137).
- O trecho "Recompensa ou documento" só diz o que se promete: moedas, itens e o tipo de cada linha. Entregar e revelar ficam em
  [recompensas](campaign-rewards.md), e o que falta para jogar, na [conferência](campaign-ready.md) (DND-138).
- Remover um trecho o marca (`removed`): ele pode ser restaurado, e a IA não o traz de volta.

## Regras puras (`session-prep/`)

- `merge.ts`: nova rodada. O intocado é trocado; o editado fica, com a versão nova ao lado; o travado não muda; o removido não volta. O que
  o mestre muda **enquanto a IA escreve** conta como editado.
- `scenes.ts`: a cena que o mestre criou, mudou, ligou à mesa ou cujo roteiro editou nunca sai. Só a que está como a IA escreveu pode sair.
- `timing.ts` soma os minutos no servidor; a IA só estima por cena. `spotlight.ts` conta quem apareceu pouco nos acontecimentos que os jogadores leem.
- `resources.ts`: cena da mesa, imagem, NPCs, criaturas e documentos de cada cena, comparados pelo nome, sem IA. "Roteiro pronto" e "Mesa: 2
  de 5 recursos" são coisas diferentes.
- `arrange.ts`: ordem dos trechos e sessões unidas.

## Geração (`server/session-prep/`)

- Etapas: `scope` (lê as páginas escolhidas) → `outline` (cenas, minutos e pistas) → `scene` (um pedido por cena) → `frame` (recapitulação,
  começo e fim) → `check` (só no modo Fiel).
- **O sigilo é por separação, não por instrução.** A recapitulação é um pedido próprio, que recebe só o que já aconteceu e o grupo todo lê (`masterOnly` nunca entra);
  o que é "Só mestre" ou de alguns jogadores não chega a ele, e texto sem apoio num acontecimento que o grupo conhece é descartado. A história da
  ficha vai marcada como privada e só chega à etapa das oportunidades (`frame`). Leitura em voz alta não ganha link para pista, segredo nem encontro.
- Sem páginas escolhidas, a fonte é a própria campanha: acontecimentos, situação atual e sessões anteriores, que o modo Fiel pode citar
  (`livedTexts`, em `stages.ts`). O que só o mestre sabe não sustenta leitura em voz alta. Só para com "vazio" se não houver nada disso.
- Pista importante precisa de duas formas que não dependam da mesma pessoa. Com uma só, há um pedido complementar; se não bastar, fica o aviso.
- Nome que não existe fica sem vínculo; com mais de um registro igual, o trecho avisa e o mestre escolhe.
- **Ler e conferir as fontes é reaproveitado entre rodadas; escrever, só dentro da mesma** (`FRESH`, em `job.ts`). "Refazer" sem orientação
  repete o pedido, e sem isso devolveria o mesmo texto. Continuar depois de uma falha é a mesma rodada: não paga de novo.
- Lote de até 10 sessões. Cada uma espera as do lote que vêm antes, e parte do que saiu delas; se uma falha ou é parada, a seguinte anda e
  avisa (`alone`). Se o lote pula sessões, o roteiro da última preparada entra à parte do da vizinha no plano.
- **Nada é cortado por tamanho**: valem as [regras comuns](campaign-structure.md#tamanho-dos-pedidos-dnd-161) e o congelamento dos
  [capítulos](campaign-chapters.md). Cada cena recebe inteiros os fatos que citou e, do resto, o resumo. O roteiro das cenas vai todo a quem escreve o começo e o
  fim. O que só o mestre sabe é resumido em pedido à parte, e a recapitulação continua sem recebê-lo.
- O bloco com mais do que aceita continua em outro, em vez de perder o excedente. Ao refazer um trecho também: o resto entra logo depois dele ou, se o texto
  é do mestre, espera na sugestão (`more`) e entra quando ele a usa.
- Se a resposta da lista de cenas, de uma cena ou do fechamento não couber, ela é pedida em partes (`inSlices`).
- Pista escrita em mais de uma resposta (`joinClues`): na mesma cena, os textos se somam; de outra cena, só entra o trecho com origem que ainda não estava
  na pista, porque cada cena a reconta com outras palavras. `splitClue` divide no fim o que passa do bloco, com a origem de cada trecho.
  O mesmo texto vindo de várias páginas aparece uma vez, com **todas** as origens (`gathered`): o limite de 6 por trecho vale para cada resposta, não
  para a soma. O pedido de novos caminhos e o de cada cena levam a pista resumida quando ela é longa; o texto inteiro continua no rascunho.
- Preparar de novo parte dos trechos de fonte da última vez, inclusive nenhum. Só "Usar o que a sessão cita" volta aos citados.
  O trecho guarda a **versão** do material: a mais nova só entra se o mestre pedir, trecho a trecho: dois trechos
  do mesmo livro podem ler versões diferentes. Se a versão saiu da campanha (`lost`), ele escolhe de novo antes.
- O contexto é congelado no começo da rodada. Ao gravar, a transação confere posse, geração, acesso, campanha ativa e se a sessão ainda está
  no plano e não aconteceu.
- Rotina `campaign-sessions-recovery` (1 min), subida do servidor e leitura da tela retomam as paradas.
- Consumo: origem `campaign-sessions`, com o agente `campaign-structurer`. O gasto aparece por rodada e por etapa.

## One-shot (DND-169)

- O roteiro sabe qual sessão é (`placeOf`: "sessão N de M"), congelado no contexto. Um capítulo seguinte ainda sem sessões também é continuação.
- Sessão que não é a última termina numa **pausa**, com gancho para a próxima. A última traz os três desfechos, e o gancho é opcional.
- `timing.slack` guarda a [folga](campaign-structure.md#one-shot-dnd-169): as cenas obrigatórias precisam caber sem ela.
- Sem a duração, `timing.fit` é `unknown`: a soma aparece, a tela diz que não dá para comparar e nenhum pedido presume uma noite comum.
- Cada item de `<previsto>` vai com os minutos e a prioridade que o mestre deixou no capítulo (`covers`): o que é "se der tempo" vira cena opcional.
  Se a lista não couber no pedido, só os textos são resumidos: código, nome, minutos e prioridade vão sempre inteiros (`plannedFor`).
- Se nem os códigos e nomes couberem, `<previsto>` vai em partes, uma depois da outra (`divide` em `prepare`). Cada parte recebe as cenas já prontas
  e pode somar minutos e resumo a uma delas ou pôr uma nova no lugar certo (`joinOutline`). Só somam cenas da **mesma prioridade**: a essencial e a
  opcional de mesmo nome continuam duas, mesmo que a resposta cite o código da outra. A mesma pista em duas partes é uma só, com todas as origens.
- Nessas partes, a pista diz as cenas prontas pelo código; o título vale para as da própria resposta. Se o título serve a mais de uma cena, nada é
  escolhido por prioridade nem ordem: a pista não entra no pedido de nenhuma, é gravada na primeira delas com o aviso `scene`, mesmo sem ser
  importante, e o mestre a leva para a certa. Levar para outra cena, ou editar, tira o aviso.
- Enquanto a pista tem o aviso `scene`, a forma de descobrir que a IA sugere sem um código de cena válido fica **sem cena**, em vez de herdar a
  provisória: mover a pista não muda a cena das formas dela. Refazer só a pista segue a mesma regra e mantém o aviso.
- Usar uma sugestão traz os avisos dela, inclusive o `scene`: aceitar o texto não escolhe a cena. Levar a pista para outra cena responde ao aviso
  dela e ao da sugestão que já esperava (`settledPlace`); editar no roteiro a pista que tem o aviso também. Editar uma pista sem o aviso não
  responde à dúvida que só a sugestão trouxe, e uma rodada futura pode trazer uma dúvida nova. Os Ajustes da preparação e a incorporação de um
  improviso mudam o texto sem mexer na sugestão pendente: ela e os avisos dela ficam como estavam, também depois de desfazer.
- Os pedidos ficam em `server/session-prep/one-shot.ts`; os da campanha convencional não mudam.

## Edição e versões

- `If-Match` de um trecho leva a revisão **do trecho**: mexer no vizinho não atrapalha. Cena leva a do plano; início, parada, refação e
  recursos, a da preparação. Em 409 a tela guarda o que o mestre digitou e mostra o que está salvo.
- A revisão enviada é a de **quando a edição começou**, mesmo que a tela se atualize no meio. Trocar o texto de outra janela pede "Salvar
  por cima". Parar também leva a revisão vista: atrasado, não derruba a rodada seguinte.
- A cópia automática sai antes de rodada, refação, remoção e restauração, na primeira mudança depois da IA e após 10 minutos parado.
- Restaurar vale para a sessão ou para um trecho. **Cena já jogada nunca muda**, e a que foi para outra sessão fica lá, assim como
  o trecho. A cena removida volta com a cena da mesa e a imagem que tinha, se ainda existirem.
- `follow.ts` roda dentro de `storePlan`: unir sessões, por qualquer tela, junta os dois roteiros, mesmo sem cenas: o comando
  `remove` leva o destino em `into`. Dividir leva o das cenas que vão.
- O trecho que muda de sessão lembra onde nasceu (`home`). Se a sessão dele volta ao plano, ele volta como está agora, com o que foi editado
  depois; o que o mestre pôs numa cena fica com a cena.
- `joins`, no plano e em **cada versão dele**, diz qual sessão foi unida a qual, sem pular etapas (C a B, B a A). Restaurar põe cada trecho onde
  aquela versão o tinha, inclusive numa união intermediária (`joinsAfter` e `holderIn`, em `arrange.ts`).
- Editar soma uniões às do plano; **restaurar troca todas** pelas da versão. Toda cópia nova guarda `joins`, mesmo vazio; só as de antes da
  DND-130 não têm, e nelas valem as do plano atual. O trecho cuja sessão não existe nem foi unida naquela versão sai do
  roteiro e fica guardado na sessão dele, para quando ela voltar.
- Uma nova divisão do capítulo **não aplica** se tirar do plano uma sessão com roteiro: `chapters/preview.ts` diz qual é.
- `records.ts` cria no diário, como "Só mestre", o que só existe no roteiro. Quem já tem registro de mesmo nome é ligado em vez de repetido,
  menos nos documentos: cada linha ganha o seu ([recompensas e documentos](campaign-rewards.md)).

A [comparação de durações](campaign-timing.md) (DND-180) também grava aqui: só o trecho `pace`, de várias sessões de uma vez, com a cópia de antes nas versões.

## API (`/api/campaigns/[id]/session-prep/[[...path]]` → `server/session-prep/route.ts`)

`GET /`, `GET :id`, `GET :id/versions[/:n]`, `POST estimate`, `start`, `house-rules`, `:id/retry`, `:id/cancel`, `:id/rewrite`, `:id/blocks`,
`:id/blocks/:trecho`, `:id/scenes`, `:id/scenes/:cena/resource`, `:id/records`, `:id/versions` e `:id/versions/:n/restore`.

## Acesso e sigilo

Sem chave nova no [Perfix](perfix.md): `campaigns.play`, vínculo ativo e propriedade da campanha em toda chamada. O curinga não dá acesso,
simulação de usuário recebe 404 e campanha arquivada é só consulta. `campaigns.session-prep.changed` vai só ao canal do mestre, com
`{ campaignId }`. Auditoria (`PreparacaoSessao`) e logs levam ação, contagens e códigos, nunca textos.

## Tela (`components/preparation/sessions/`)

- `area=sessoes` lista as sessões por capítulo e prepara uma ou várias; `roteiro=<id>` abre o roteiro: cenas à esquerda, texto no centro,
  apoio à direita (no celular, em folha).
- A duração começa pela do plano ou, sem ela, pela prevista na [campanha](campaigns.md#formato-e-previsto-para-o-jogo-dnd-167).
- Arrastar tem alça, teclado e "Mover para" no menu. Reordenar vale na hora; texto espera Salvar.
- Os textos aceitam imagem, galeria, cartões e ficha do diário (`entryBlocks="images"`), sem os blocos "Só para o mestre" e "Revelar depois":
  o roteiro inteiro já é só do mestre. O servidor recusa imagem de fora da campanha.
- Quando o trecho inteiro veio do mesmo lugar, a origem aparece uma vez no fim (`sharedOrigin`), não em cada campo.
- **Caminhos** abre, no lugar do roteiro, a comparação entre Essencial, Planejado e Estendido ([caminhos de duração](campaign-routes.md), DND-175).
- A linha do tempo, o painel do capítulo e "Próxima sessão", na visão geral, abrem o roteiro.

## Edição dentro de outra transação

`openScript` e `rewritten` (`server/session-prep/edit.ts`) servem a quem já tem uma transação aberta, como os [ajustes](campaign-reconcile.md) (DND-134),
que gravam várias sessões e o plano juntos. A versão `reconcile` guarda o roteiro de antes e não sai na limpeza das automáticas.

## Testes

`tests/backend/campaigns/session-prep/` (regras, servidor, one-shot e o trecho grande em `all-facts.test.ts`, com a IA simulada em `mocks.ts`) e `tests/frontend/campaigns/sessions/`.
Conferência no navegador em `docs/campaigns/validacao-dnd-130.md`.
