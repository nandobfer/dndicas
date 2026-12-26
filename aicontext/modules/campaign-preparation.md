# Módulo: Preparação da campanha (DND-124)

Central do mestre nas campanhas com mestre humano: visão geral, mundo da campanha e as áreas de Personagens, NPCs, Mapas,
Cenas e Biblioteca num lugar só, com a [linha do tempo](campaign-timeline.md) do plano (DND-126), os
[materiais](campaign-materials.md) do mestre (DND-127) e a [estruturação](campaign-structure.md) da campanha a partir deles (DND-128). A
[preparação de capítulos](campaign-chapters.md) (DND-129) fica dentro da linha do tempo, e o [roteiro das sessões](campaign-sessions.md) (DND-130) tem área própria, assim como o [atlas](campaign-atlas.md) (DND-140), que a IA [monta](campaign-atlas-assembly.md) a cada aprovação (DND-155), a [rede de relacionamentos](campaign-network.md) (DND-139), [Arcos e tempo](campaign-arcs.md) (DND-141) e a [Coerência](campaign-coherence.md) (DND-143), com a simulação "E se…" por cima de qualquer área. A campanha que já estava em andamento começa pelo [histórico](campaign-history.md) (DND-145). Uma área só entra em `PREPARATION_AREAS` quando funcionar.

## Uma identidade, três camadas

O registro do mundo **é** a entrada do [diário](campaign-journal.md) (`campaign_journal_entries`, `_id` = identidade). Não há
coleção nem cópia do mundo. Escrever, versionar e excluir continuam em `server/journal/entries.ts`.

| Camada | Onde fica |
|---|---|
| Catálogo (o modelo) | `draft.catalog` (`{kind: "monster" \| "item", id}`), ou a origem da ficha vinculada |
| Indivíduo da campanha | a entrada do diário |
| Ficha jogável | personagem ou NPC da mesa, em `draft.subject` |

- Tipos do mundo (`WORLD_KINDS`): personagem, NPC, facção, local, item, missão, acontecimento, **encontro**, **pista** e **segredo**. Todos
  nascem "Só mestre" e salvar já vale para quem estiver em "Quem vê" ([regra](campaign-journal.md#salvar-já-vale-dnd-153)). Pista e segredo aparecem em Anotações no diário. Eles e o encontro (só
  participantes e descrição, DND-125) ficam fora de `wikiGroups`: a análise das sessões não os propõe.
- Os campos próprios de cada tipo ficam em `details`, privados até o mestre marcar "Jogadores veem": ver
  [Texto, blocos e menções](campaign-journal.md#texto-blocos-e-menções-dnd-125).
- `draft.catalog` é privado. `publicContent` o remove da cópia dos jogadores, a versão guardada não o leva e só o texto do mestre o
  devolve; restaurar uma versão mantém a origem de hoje (ou nenhuma, se não combina com o tipo restaurado). Todo
  campo novo do `draft` que não for do jogador segue essa regra, com teste que inspeciona a resposta inteira.
- `applyProposal` (análise) e a restauração de versões refazem o `draft` campo a campo: um campo privado novo precisa ser
  preservado ali.

## Vínculos e nomes

- **Uma ficha, um registro.** Criar, editar, restaurar versão, aprovar proposta e `POST links` recusam um segundo vínculo com a
  mesma ficha: 409 `SUBJECT_LINKED` com o id do registro existente. A checagem é feita na transação que incrementa
  `campaign.revision`, para duas gravações simultâneas conflitarem. Não há índice único: duplicatas antigas continuam
  editáveis e o card avisa. Comparar e procurar vínculos passa por `server/journal/subjects.ts`: o contrato grava ids em
  minúsculas, mas registros antigos podem ter outra grafia.
- **Homônimos** (nome ou apelido, sem acento) são mostrados e quem decide é o mestre: "Vincular a este" ou "É outra". Nada é
  fundido, e fichas fora do mundo nunca viram registro sozinhas. Só instâncias da mesma origem são cópias; as demais ficam em
  linhas separadas, distinguidas pela origem específica (`originName`: "do catálogo de monstros: Goblin"), ND, dono, classe,
  nível, retrato, número e data de criação. Se nada disso as distingue, entra o código da ficha (final do id, ou o id inteiro
  se o final se repetir): duas linhas nunca têm a mesma descrição. "Ver ficha" (`WorldSheetDialog`) abre a ficha só para
  consulta antes de vincular.
- **Referência removida** que já estava no texto não impede salvar outra alteração; uma referência nova inválida é recusada.
  O mestre vê "Registro removido" ou "Ficha removida"; o jogador não vê nada.
- **Renomear a ficha** (ou trocar o retrato dela) muda o registro na hora, também para os jogadores, só quando os dois nomes eram iguais.
  Se quem mudou foi o jogador, na própria ficha, só o texto do mestre acompanha: os outros leem o nome novo quando o mestre salvar.
  "O Encapuzado" ligado à ficha do Duque não muda, e ligar a ficha a ele deixa a entrada pendente: o rosto do Duque só chega aos jogadores
  quando o mestre salvar. Renomear o registro não muda a ficha: o nome dela aparece nos
  tokens e para quem a controla, então isso exige "Usar este nome na ficha", com confirmação.
- **O jogador nunca recebe o vínculo com a ficha** de um registro que vê, nem sinal de que ele existe (`subject` é sempre
  `null`): só o título e o retrato (`portraitUrl`). A única exceção é o tooltip (DND-125): quem já pode ler a ficha
  recebe o atalho para ela, e só se o nome da ficha é o título ou um apelido público do registro.
- Nomes escritos à mão no texto não acompanham a mudança.

## Acesso

Sem chave nova no Perfix: `campaigns.play` + vínculo ativo + propriedade da campanha, validados no servidor em toda chamada.
O curinga `*` não dá poder de mestre, e simulação de usuário recebe 404. Campanha arquivada é só consulta. Jogador não recebe
contagem, nome ou qualquer sinal do que está oculto; o botão e as áreas só existem para o dono.

## API (`/api/campaigns/[id]/world/[[...path]]` → `server/world/route.ts`)

`GET overview`, `GET records` (`kind`, `status`, `audience`, `q`, `cursor`; com contagem por tipo), `GET records/:id`
(relações nos dois sentidos, referências removidas e camadas), `GET unlinked` (fichas fora do mundo, cópias da mesma
origem agrupadas), `GET matches?name=` e `POST links` (`X-Operation`). Respostas `private, no-store`.

- `overview`: "Próxima sessão" vem do [plano](campaign-timeline.md); cada bloco falha sozinho e aparece em `failed`; os demais continuam na tela.
- "Reaproveitar a preparação" guarda, traz e ajusta para o grupo: ver [biblioteca de aventuras](campaign-adventures.md) (DND-146).
- Próxima ação (`world/next-action.ts`, módulo puro): vale a primeira regra que se aplica, nesta ordem: convidar, revisar a
  última partida (com ou sem gravação, enquanto houver item pendente ou aprovado para os jogadores e nada publicado; DND-132), atualizar a situação ou salvar as entradas pendentes, criar cena, criar registro, entrar na mesa.

## Tela (`components/preparation/`)

- A one-shot tem barra de abas e Visão geral próprias: ver [One-shot](campaign-oneshot.md) (DND-174).
- Página `/campanhas/[id]/preparacao` (`PreparationPage`, posição na URL) e a mesma central em janela na mesa
  (`CampaignTable`, posição em `sessionStorage` por usuário e campanha). Os dois entregam `navigation` ao
  `CampaignPreparation`; sem ela (lobby e combate) ficam as cinco abas de sempre, sem consulta ao mundo.
- Área ou registro novo cria passo no histórico do navegador; busca e filtro, não. Na janela nada tira o mestre do jogo: o que
  mora em outra página abre em outra aba do navegador.
- `world/PreparationLinks.tsx` traduz os links do diário: tipos do mundo abrem na central, os demais no diário.
- "Abrir na preparação" no card do diário usa `world/open-preparation.ts`: a mesa ou a página atendem; sem ninguém para
  atender, o link navega.
- `SheetWorldButton` ("Adicionar ao mundo" / "Ver no mundo") só monta dentro da central.
- As consultas ficam sob a chave do diário (`campaignWorldKey`), então `campaigns.journal.changed` já as invalida. Mudanças de
  ficha as invalidam em `useCampaignRealtime` e `usePreparation`. A visão geral também depende de cena, gravação, partida e análise:
  esses eventos e as mutações locais correspondentes invalidam `preparationOverviewKey`.
- A situação atual da visão geral é o rascunho do mestre com o estado de publicação (`JournalStateAside` com `preparing`); no
  diário o mesmo card mostra a versão publicada.

## Testes

`tests/backend/campaigns/world/` (registros, vínculos, nomes, sigilo e visão geral) e
`tests/frontend/campaigns/world/world.test.tsx` (áreas, retomada, estados, homônimo, conflito e atalhos do mestre).
