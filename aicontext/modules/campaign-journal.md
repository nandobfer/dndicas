# Módulo: Diário da campanha (DND-102)

Diário vivo e wiki editável das campanhas com mestre humano (`/campanhas`), mais o agente de consulta. O Diário Maddox
continua em `src/features/maddox`; as peças sem regra de negócio dos dois ficam em `src/features/campaign-shared/journal/`.

## Peças comuns (`campaign-shared/journal`)

- `search.ts`: `foldAccents`, `accentInsensitivePattern`, `excerptAround`, `plainText` (busca sem acento).
- `navigation.tsx`: provedor, navegação local (janela) e por URL (página), `TargetLink` e `useAnchor`, parametrizados por um
  locator. O Maddox continua expondo `journalLocation`/`journalHref` em `journal-links.ts` e os adaptadores `JournalTargetLink`
  e `useJournalAnchor`; o diário das campanhas usa `journal/links.ts` e `components/journal/journal-navigation.tsx`.
- `SearchResults`, `JournalLayout`, `JournalWindowShell` (+ `JournalWindowFrame`, `journalErrorStatus`), `StateCard`,
  `ChapterCard`, `GalleryGrid`, `use-journal-hash-target`.
- `src/components/ui/opex/markdown-links.tsx`: `MarkdownLinkContext` opcional do `Markdown`. Sem o contexto o renderizador
  é idêntico ao anterior; com ele, links internos viram `TargetLink` (navegação local dentro da janela).

Alterar essas peças exige rodar os testes do Diário Maddox (`tests/frontend/maddox/maddox-journal*.test.tsx`,
`tests/backend/maddox/journal-search.test.ts`) sem mudar nenhum deles.

## Acesso

- Ler: `campaigns.play` + vínculo `joined` (`requireCampaignMember`), sem simulação do Perfix (identidade real ≠ efetiva = 404).
- Escrever entradas, estado e versões: dono validado (`requireCampaignOwner`). O curinga `*` não dá poder de mestre.
- Campanha arquivada: só leitura (`canEdit: false`, escritas 409).
- Agente de consulta: chave `campaigns.journal.agent` ("Consultar o diário com o Agente Opex", grupo Campanhas), concedida
  uma única vez pela migração `grant-campaigns-journal-agent` a perfis com `campaigns.play` explícito (marca em
  `migration_marks`; revogação posterior é respeitada). Sem a chave, a aba "Consultar" some e a API responde 403.

## Modelo (`models/journal.ts`)

- `campaign_journal_entries`: `kind` (chapter, character, npc, location, faction, quest, item, event, relation, reference),
  `draft` (cópia de trabalho do mestre), `publication` (snapshot lido pelos jogadores, com `version`/`publishedAt`),
  `visibility {mode: party|members|master, memberIds}`, `revision`, `dirty`, `deletedAt` (exclusão lógica), `operation`
  (idempotência). O conteúdo tem `status`, `title`, `body` (Markdown), `tags`, `relations`, `attachments` (ids da Biblioteca
  da campanha), `subject` (personagem/NPC), `sources` (`{kind: "recording", recordingId, at, lineId}` — extensível para
  conquistas no futuro), `timeline` e `search` (texto sem acento).
  A publicação guarda o próprio `kind` e uma cópia do nome e do retrato do vínculo: mudar o tipo no rascunho ou o NPC na
  preparação só chega ao jogador ao publicar de novo.
- `campaign_journal_entry_versions`: um registro por publicação, com `correction` (nota da correção). A numeração segue o
  histórico e não reinicia ao despublicar.
- `campaign_journal_state`: situação atual da campanha (cena, local, situação, decisão pendente), rascunho + publicado para o grupo.
- `campaign_journal_notes`: notas pessoais (`memberId`, `entryId?`, `sharedWithMaster`).

## Regra única de leitura (`server/journal/visibility.ts`)

`journalVisibilityFilter(viewer)` entra no próprio filtro Mongo de toda leitura (lista, detalhe, busca, contagens,
cronologia, galeria, anexos, relações, links e ferramentas do agente):

- mestre: tudo que não foi excluído, inclusive rascunhos;
- jogador: `publication != null`, `deletedAt == null` e (`party` ou `members` contendo o seu `memberId`). `master` nunca.

O DTO do jogador (`dto.ts`) sai de lista explícita de campos a partir de `publication`; o `master` (visibilidade, `dirty`,
versão e `revision`) só vai para o mestre. Links `#diario:<tipo>:<id>` e relações para algo invisível viram texto puro no servidor;
os trechos (busca, cronologia, notas e ferramentas) e o
índice `search` são montados sem o destino dos links internos. Fontes gravadas só aparecem se a sessão puder ser aberta pelo
leitor. Mudar a visibilidade vale na hora também para a
versão publicada. Sair ou ser removido da campanha faz `$pull` do `memberId` em `visibility.memberIds` na mesma transação
(voltar por convite não devolve as concessões).

Notas: só o autor lê e edita; o mestre lê (somente leitura) as compartilhadas. Uma nota não se vincula a entrada que o
autor não vê.

## API (`/api/campaigns/[id]/journal/[[...path]]` → `server/journal/route.ts`)

`summary`, `entries` (GET com `kind`, `status`, `cursor`; POST com `X-Operation`), `entries/:id` (GET, PATCH, DELETE),
`entries/:id/{draft,publish,unpublish,versions,versions/:v/restore,attachments/:assetId,portrait}`, `timeline`, `gallery`,
`subjects`, `search?q=` (2–80 caracteres), `state` (GET, PUT), `state/publish`, `notes`, `notes/:id`.
Escritas usam `If-Match` (revisão; 409 em conflito), transação e auditoria `EntradaDiarioCampanha`/`NotaDiarioCampanha`
sem título nem corpo. Arquivos: `private, no-store`, revalidação depois de abrir o objeto (acesso revogado = 404 e o
corpo é descartado).

Tempo real: `campaigns.journal.changed` com só `{campaignId}`, nos canais `private-campaigns-u-{userId}` dos afetados
(rascunho → só o mestre; publicação/visibilidade → destinatários atuais e os que perderam acesso; nota → autor, e o mestre
se compartilhada). `useCampaignRealtime` invalida `["campaigns", userId, campaignId, "journal"]`.

## UI (`components/journal/`)

- Página `/campanhas/[id]/diario` (`JournalPage.tsx`, URL compartilhável) e janela de vidro (`JournalWindow.tsx`) no lobby
  (`CampaignPage`) e no cabeçalho da mesa (`CampaignTable`). A janela navega em estado local e volta à aba padrão ao fechar.
- Abas (`CAMPAIGN_JOURNAL_TABS`, primeira = padrão; `parseJournalTab` cai no padrão para valor desconhecido): Capítulos,
  Cronologia, Galeria, Personagens, NPCs, Locais, Facções, Missões, Itens, Anotações (evento/relação/referência), Minhas
  notas (Notas para o mestre) e Consultar. Situação atual e missões ativas no painel lateral.
- Mestre: `JournalEntryEditor` (`GlassModal`, `GlassSelector` de visibilidade, `Checkbox` por jogador, relações, anexos,
  fontes, cronologia), 409 mantém o texto e oferece "Usar a versão atual como base", descarte pede confirmação. Publicar,
  publicar correção, despublicar, versões (restaurar no rascunho) e excluir. Conflito (409) nessas confirmações mantém o
  diálogo e a nota, e o botão passa a "Carregar a versão atual" antes de confirmar de novo.
- Fontes: `SourcePicker` no editor vincula uma sessão gravada real a uma entrada nova ou existente, com momento opcional.
- Sessão gravada (`recordings/SessionPage.tsx`): "Documentar no diário" (só mestre) abre o editor com a fonte preenchida.

## Agente de consulta

- Escopo: `OpexServerScope.campaign = {id, memberId, owner}` (`server/journal/agent-scope.ts`); `IOpexSession.campaignId`
  prende a sessão ao usuário e à campanha (`sessionFilterOf`), então conversas do diário nunca aparecem no Agente Opex global.
- API própria `/api/campaigns/[id]/journal/agent/[[...path]]` (status, sessions, messages, stream, interrupt), revalidando
  usuário ativo, `campaigns.play`, `campaigns.journal.agent` e vínculo em cada chamada, em cada ferramenta e nos follow-ups.
  Perder o vínculo interrompe o turno em andamento (`removeMember`).
- Lista fechada de ferramentas `read` (`server/journal/agent-tools.ts`): `search_campaign_journal`,
  `get_campaign_journal_entry`, `list_campaign_journal`, `get_campaign_state`, `search_campaign_transcripts` e, do catálogo,
  `search_catalog`/`get_entity`. Nenhuma ferramenta administrativa, de memória, job ou arquivo; o `campaignId` vem sempre do
  escopo. O mestre também vê rascunhos (marcados como tal).
- Toda ferramenta registra em `context.journalRefs` tudo de que o resultado depende, não só os itens listados: destinos dos
  links do corpo, o item que sustenta `haMais` e cada entrada ou nota contada (`visibleSources`). Ferramenta nova segue a
  mesma regra. Consequência: despublicar, restringir ou excluir uma entrada contada redige as respostas que usaram a contagem.
- Links internos no servidor são lidos por `server/journal/markdown.ts`, com a mesma gramática da tela (`remark-parse` + GFM):
  título opcional, referência, escapes e entidades contam. Não use expressão regular para coletar, filtrar ou remover
  destinos. O link do diário que fica na resposta do agente também entra em `journalRefs`.
- `journalRefs` em cada resposta (`agent-refs.ts`) soma as fontes das ferramentas às herdadas do histórico e do resumo
  enviados ao modelo; título automático e resumo da sessão guardam as suas e voltam ao padrão, já na lista, quando uma se
  perde (gravação condicionada aos metadados lidos: uma renomeação simultânea prevalece). O stream e o retrato conferem acesso e fontes antes de cada entrega: fonte perdida esvazia a resposta e interrompe
  o turno; acesso perdido fecha a conexão. O que já foi entregue antes da revogação não tem como ser recolhido.
- Na retomada, mensagem que depende de fonte perdida vira "Conteúdo
  indisponível: seu acesso a esta fonte mudou." na tela e no histórico do modelo; links inventados viram texto puro antes
  de gravar. Ressalva: texto do modelo que não veio de ferramenta não é rastreável.
- Auditoria das conversas (`AgenteOpex`): criar, renomear, arquivar e excluir gravam só o id da sessão e da campanha, os
  campos alterados, a situação de arquivada e a contagem de mensagens. Nunca o título nem outro texto da conversa: quem tem
  `audit.view` pode não ter vínculo com a campanha, e a revogação de uma fonte não alcança a auditoria.
- UI: `CampaignOpexScopeProvider` sobrescreve `apiBase`, `queryPrefix`, `tabsKey` e canal; o `OpexPanel` aparece embutido
  na aba "Consultar". O painel embutido precisa do `OpexUploadsProvider` (mesmo sem aceitar arquivos) e do `useOpexRealtime`,
  que no Agente Opex global vêm do `OpexFab`; aqui quem monta os dois é a própria aba. `endUser` = id do usuário; origem de consumo `opex-agent-campaign`.

## Testes

- `tests/backend/campaigns/journal/journal.test.ts`: visibilidade (rascunho, grupo, destinatários, só mestre), busca sem
  acento, correção/versões, links e relações invisíveis, eventos só para afetados, fontes gravadas, idempotência e 409,
  isolamento entre campanhas, arquivada, exclusão, anexos (inclusive revogação durante a leitura), saída da campanha,
  estado e notas.
- `tests/backend/campaigns/journal/agent.test.ts`: lista fechada de ferramentas, 403/404 do escopo, sessões isoladas,
  ferramentas filtradas, revogação no meio da conversa, redação na retomada, links inventados e a migração do Perfix.
- `tests/backend/campaigns/journal/agent-turn.test.ts`: turnos reais pela rota com o modelo simulado (herança de fontes,
  lista antes do detalhe, revogação com a geração pausada, perda do vínculo com o stream aberto, pista citada só por link, contagem revogada, renomeação durante a limpeza do título e auditoria gravada sem títulos).
- `tests/frontend/campaigns/journal/journal-agent.test.tsx`: a aba "Consultar" com o painel real (sem mock) e o tempo real.
- `tests/backend/campaigns/journal/links.test.ts` e `tests/frontend/campaigns/journal/journal.test.tsx` (janela, navegação
  local, agente embutido, editor do mestre com conflito, descarte e destinatários).
