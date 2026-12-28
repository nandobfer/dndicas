# Módulo: Diário da campanha (DND-102)

Diário vivo e wiki editável das campanhas com mestre humano (`/campanhas`), mais a consulta pelo Agente Opex. O Diário Maddox
continua em `src/features/maddox`; a [preparação do mestre](campaign-preparation.md) usa estas mesmas entradas como registros do mundo; as peças sem regra de negócio dos dois ficam em `src/features/campaign-shared/journal/`.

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
- Consulta pelo Agente Opex: chave `campaigns.journal.agent` ("Consultar o diário com o Agente Opex", grupo Campanhas), concedida
  uma única vez pela migração `grant-campaigns-journal-agent` a perfis com `campaigns.play` explícito (marca em
  `migration_marks`; revogação posterior é respeitada). Sem a chave, o agente não recebe as ferramentas do diário.

## Modelo (`models/journal.ts`)

- `campaign_journal_entries`: `kind` (chapter, character, npc, location, faction, quest, item, event, encounter, relation, reference, clue, secret, document),
  `draft` (o texto do mestre), `publication` (a cópia limpa que os jogadores leem, refeita a cada gravação, com `version`/`publishedAt`),
  `visibility {mode: party|members|master, memberIds}`, `happened`, `revision`, `dirty`, `deletedAt` (exclusão lógica), `operation`
  (idempotência). O conteúdo tem `status`, `title`, `body` (Markdown), `tags`, `relations`, `attachments` (ids da Biblioteca
  da campanha), `subject` (personagem/NPC), `aliases` (`{name, secret}`; o secreto sai da lista, da busca e do texto da cópia, DND-103), `sources` (`{kind: "recording", recordingId, at, lineId}` ou, sem gravação, `{kind: "play"}` com a sessão jogada, que só o mestre vê; DND-132), `timeline` e `search` (texto sem acento).
  `draft.catalog` (origem no catálogo, DND-124) é privado: nunca entra em `publication` nem nas versões, e restaurar
  mantém a origem atual. Cada ficha se vincula
  a uma única entrada (409 `SUBJECT_LINKED`).
  A cópia guarda o próprio `kind` e um arquivo próprio do retrato do vínculo (`portraitSource` diz de que imagem ele veio). O vínculo (`subject`) é só do mestre (DND-124): até a existência da ficha pode revelar
  quem é. O jogador recebe apenas o retrato, em `portraitUrl`, salvo quando o nome da ficha é apelido secreto.
- `draft.details` / `publication.details` (DND-125): campos próprios por tipo, em `journal/details.ts` (NPC e personagem: local,
  relação com o grupo, motivação, interpretação; facção: motivação (DND-128); missão: etapas, recompensa, importância (`scope`, DND-129); item: raridade, posse; local: mapa; encontro:
  participantes). Cada campo nasce só do mestre; a cópia dos jogadores leva apenas os que estão em `details.shared`, e o mapa nunca.
- `draft.relations` (DND-139): além do destino e do rótulo, natureza, contexto, sessões e "Só mestre". Copie sempre com `relationOf`; veja a [rede](campaign-network.md).
- `refs`: ids das entradas citadas no texto, para a "última aparição".
- `images`: ids dos anexos e das imagens do texto. A galeria e a contagem do resumo consultam este campo, sem ler o corpo, e conferem
  na biblioteca quais são imagens prontas da campanha. Quem grava corpo ou anexos grava também `bodyIndex` (`search`, `refs`,
  `images`). A migração `journal-entry-refs` preenche `refs` e `images` onde faltam.
- `publication.sealed`: só do mestre. É o texto que os jogadores leem com os blocos ainda ocultos, de onde "Revelar" parte numa entrada pendente.
- `campaign_journal_entry_versions`: o texto **anterior** a cada salvamento do mestre que muda o conteúdo, até 50 por entrada
  (`JOURNAL_LIMITS.versions`; as mais antigas saem). Restaurar também guarda o texto de agora. `correction` só existe nas de antes da DND-153.
- `campaign_journal_state`: situação atual da campanha (cena, local, situação, decisão pendente), rascunho + publicado para o grupo.
- `campaign_journal_notes`: notas pessoais (`memberId`, `entryId?`, `sharedWithMaster`).
- `campaign_journal_knowledge`: o que cada pessoa sabe sobre uma entrada. Ver [conhecimento por jogador](campaign-knowledge.md) (DND-142).

## Salvar já vale (DND-153)

Não existe publicar entrada por entrada. O único controle é **Quem vê** (`visibility`), e toda entrada nasce "Só mestre".

- **O jogador nunca lê o `draft`**: ele tem apelidos secretos, blocos do mestre, detalhes não marcados, a origem no catálogo e a
  ficha. `nextPublication` (`server/journal/publication.ts`) monta a cópia limpa na mesma transação de **toda** gravação: criar,
  editar, restaurar, blocos, vincular ficha, renomear ficha, análise, estruturação e capítulos. Um caminho novo de escrita passa por ela,
  de preferência por `createEntryIn`/`updateEntryIn`. "Só mestre" = `publication: null`.
- Não dá para limpar com segurança (apelido secreto no título, bloco malformado): 400 só se a entrada for de jogadores. "Só mestre"
  salva sempre.
- **Pendente** (`dirty`, `master.pending`): os jogadores ainda leem o texto anterior. Só acontece quando quem escreveu não foi o mestre
  ao salvar: entradas publicadas com alterações antes da DND-153, ficha ligada a uma entrada de outro título, nome de ficha que a limpeza
  recusa, nome ou retrato trocado pelo **jogador** na própria ficha e retrato aplicado pelo [elenco](campaign-cast.md). Abrir e salvar resolve, mesmo sem mudar nada. O mestre vê o selo
  "Jogadores ainda leem o texto anterior" na entrada; não há filtro nem lista disso.
- **Aprovar uma proposta da estruturação** (`review: true`) vale na hora numa entrada visível, sem os segredos e avisando quem a lê. O retrato
  não muda. Numa entrada pendente, `approvedDraft` (`server/journal/approval.ts`) leva aos jogadores só o que a proposta mudou, por cima do
  que eles já leem, e ela continua pendente: aprovar não libera o que o mestre não salvou. Se a limpeza recusar, se a
  cópia limpa passar do limite de tamanho ou se não der para saber em que ponto do texto deles a mudança entra (parágrafo repetido,
  ou a mesma frase em outra seção), nada chega a eles. O
  trecho é procurado primeiro pela seção, com a hierarquia inteira de títulos: mover outra seção sem salvar não atrapalha.
  Se a sequência de parágrafos vizinhos, repetidos ou não, apontar para outra seção (blocos trocados de lugar), nada muda.
  Vizinho que só está repetido, e continua nas mesmas outras seções nos dois textos, não conta como troca. Seção que só mudou
  de título é reconhecida pelos parágrafos dela, sob o mesmo título de cima, se não houver empate nem parágrafo que tenha
  ido para outra seção (o que a outra já tinha nos dois textos é só repetição; se não der
  para saber qual ela é nos dois, conta como troca). Títulos vêm da leitura do Markdown. O
  compartilhamento dos detalhes é o da cópia que eles leem (`publication.sharedFields`), não o marcado depois sem salvar: a proposta é
  montada também sobre `readersInput`.
- **Já aconteceu na história** (`happened`, só do mestre): marca própria, independente de quem vê. É o que o
  [plano](campaign-timeline.md) conta como acontecido. Nasce ligada em capítulo, acontecimento e item com cronologia criados no Diário ou vindos da
  análise de uma sessão; no Mundo, no `@`, na estruturação e nos capítulos nasce desligada. Salvar sem informar mantém o valor.
- **Retrato**: `syncPortrait` copia o arquivo depois do commit e só quando a imagem de origem muda. Virar "Só mestre" apaga a cópia. Se
  falhar, a entrada fica sem retrato para os jogadores, o cartão avisa o mestre (`portraitFailed`) e salvar de novo tenta outra vez.
- Mudança que não altera o que os jogadores leem nem quem lê não os avisa e mantém `publishedAt` (a ordem da lista deles).
- Migração `journal-live-entries` (a cada boot, idempotente, sem mexer em `updatedAt`): a nunca publicada marcada para jogadores
  vira "Só mestre", com a revisão somada para um editor aberto antes do deploy receber 409; a publicada com alterações fica pendente;
  `happened` começa ligado no que o plano já contava.

## Na época × hoje (DND-132)

`campaign_journal_moments` guarda como a entrada estava ao fim de cada sessão revisada: o texto do mestre, a cópia limpa dos jogadores e
quem a via. O cartão troca entre "Hoje" e "Na sessão de…".

- Escrita só por `recordEpoch` (`server/analysis/epochs.ts`), na transação da revisão. Revisar uma sessão antiga parte de como a entrada
  estava antes da seguinte, sem trazer fatos posteriores. Só há época do que foi revisado desta entrega em diante.
- O jogador recebe uma época só se via a entrada naquele momento **e** ainda a vê hoje. Apelidos, links e anexos passam pelas regras de agora.
- Restringir fecha as épocas anteriores para os jogadores (`closeIfNarrowed`): menos gente vendo, apelido que virou secreto, detalhe
  desmarcado ou trecho ocultado. Um caminho novo que esconda algo precisa chamá-la. Mostrar de novo não reabre, e corrigir
  a sessão também não: a época que já existe mantém quem a via e continua fechada. O mestre também pode escondê-las à mão.

## Regra única de leitura (`server/journal/visibility.ts`)

`journalVisibilityFilter(viewer)` entra no próprio filtro Mongo de toda leitura (lista, detalhe, busca, contagens,
cronologia, galeria, anexos, relações, links e ferramentas do agente):

- mestre: tudo que não foi excluído;
- jogador: `publication != null`, `deletedAt == null` e (`party` ou `members` contendo o seu `memberId`). `master` nunca.

O DTO do jogador (`dto.ts`) sai de lista explícita de campos a partir de `publication`; o `master` (visibilidade, `pending`,
`happened` e `revision`) só vai para o mestre. Links `#diario:<tipo>:<id>` e relações para algo invisível viram texto puro no servidor;
os trechos (busca, cronologia, notas e ferramentas) e o
índice `search` são montados sem o destino dos links internos. Fontes gravadas só aparecem se a sessão puder ser aberta pelo
leitor. Sair ou ser removido da campanha faz `$pull` do `memberId` em `visibility.memberIds` na mesma transação
(voltar por convite não devolve as concessões).

`?as=<vínculo>` nas leituras é o "Ver como" do mestre: a mesma leitura, com o jogador no lugar dele ([conhecimento por jogador](campaign-knowledge.md)).

## Texto, blocos e menções (DND-125)

O corpo continua uma string Markdown. `journal/blocks.ts` é a gramática (módulo puro, a mesma na tela, no editor e no servidor):

| Conteúdo | Markdown |
|---|---|
| Entrada da campanha | `[Nome](#diario:npc:<id>)` |
| Catálogo | `[Nome](#mention:Magia:<id>)` |
| Imagem, galeria | `![legenda](#diario-imagem:<assetId>)`, agrupadas em `> [!galeria]` |
| Leitura em voz alta | `> [!leitura] Título` |
| Só para o mestre | `> [!segredo] Título` |
| Revelável | `> [!revelar:<código>] Título`; depois de liberado, `> [!revelado:<código>]` |
| Cartões, ficha | `> [!cartoes]`, `> [!ficha]`, com menções dentro |
| Tarefas, tabela | GFM |

- **Privacidade.** `publicText` (`server/journal/blocks.ts`) retira os blocos ocultos antes de gerar corpo, busca e `refs`, e
  recusa salvar para jogadores (400 `HIDDEN_BLOCK`) se sobrar um marcador. Toda leitura nova dos jogadores parte de `publication`,
  nunca de `draft` nem de `sealed`. Anexo citado em bloco oculto (ou em definição e nota de rodapé que só ele usa) sai da cópia, da galeria e da rota de
  arquivos, a menos que a imagem apareça mesmo no texto visível (`bodyImages`): o código dela solto no texto ou num link não conta.
  Definições (`[x]: …`, notas de rodapé) que o texto visível não cita saem junto, e definição sem uso não conta como imagem.
  Definição repetida sai junto com o bloco: ela não pode passar a valer porque a primeira estava no trecho oculto.
  Destinos e marcadores são decididos pelo que o parser leu, nunca por busca literal no Markdown: escapes e entidades também valem.
- **Revelar, ocultar e marcar tarefa** valem na hora. Numa entrada pendente, revelar e ocultar partem de `sealed`, sem levar junto o
  texto que ainda espera, e a tarefa fica para quando o mestre salvar. `shown` na resposta diz se chegou aos jogadores. Tudo com `If-Match`.
- **Apelido secreto** usado como rótulo vira o título que os jogadores veem do alvo. Se for o apelido da própria entrada, o link cai junto.
- **Alvo que o leitor não vê** vira texto. `master.unseen` lista esses nomes, e o editor avisa ao salvar.
- **Ao salvar** (`normalizeBody`): referência nova que não existe na campanha ou no catálogo (`catalogEntities`, tipo e id) vira
  texto, com aviso; no catálogo, rótulo diferente do nome vira o nome. A que já estava no texto fica, mesmo apagada.
- **Notas e situação atual** aceitam menções, tarefas e tabelas, mas o servidor recusa blocos do mestre ali.
- **Identificar nomes** (DND-128): o mestre pede ao editor os nomes citados que ainda não são links, escolhe os homônimos e aplica. Ver
  [estruturação](campaign-structure.md#identificar-nomes).
- A resposta de cada entrada já traz `mentions` (tipo, título, situação, retrato): os badges não fazem consulta própria.
  `catalogImages` (`Tipo:id` → miniatura) faz o mesmo pelas menções do catálogo; sem miniatura, o badge usa o ícone do tipo.
- **Tooltip** (`entries/:id/preview`, `server/journal/preview.ts`): o DTO do leitor com o texto resumido, a última aparição
  (capítulo ou acontecimento visível mais recente) e a ficha. O jogador só recebe a ficha que já pode ler e cujo nome é o título
  ou um apelido público.

Notas: só o autor lê e edita; o mestre lê (somente leitura) as compartilhadas. Uma nota não se vincula a entrada que o
autor não vê.

## API (`/api/campaigns/[id]/journal/[[...path]]` → `server/journal/route.ts`)

`summary`, `entries` (GET com `kind`, `status`, `cursor`; POST com `X-Operation`), `entries/:id` (GET, PATCH, DELETE),
`entries/:id/{draft,happened,versions,versions/:v/restore,attachments/:assetId,portrait,preview,blocks}`, `mentions?q=&kind=`, `chronology?cursor=`, `gallery`,
`subjects`, `recollection` (GET), `entries/:id/moments` (GET), `entries/:id/moments/hide` (POST, só o mestre), `search?q=` (2–100 caracteres), `state` (GET, PUT), `state/publish`, `notes`, `notes/:id`.

`GET search?q=…&limit=…&offset=…` aceita limite inteiro de 1 a 100 por grupo (padrão 8) e deslocamento
não negativo (padrão 0) entre resultados legíveis. O FAB acumula páginas de 8 enquanto houver mais.
Ao retirar o compartilhamento ou excluir uma nota compartilhada, o mestre recebe `noteRevoked`.
Antes de atualizar o cache, o cliente cancela leituras pendentes do resumo, entradas, Histórico e
Encerramento, inclusive o primeiro GET. Assim, uma resposta anterior ao aviso não repõe dados revogados.
No Encerramento, só após a releitura bem-sucedida a seleção é reconciliada com as notas disponíveis,
liberando as vagas das notas removidas e mantendo o resumo e os demais ajustes.
O GET de `plays/:id/closing` aceita `shared` repetido (IDs das escolhas locais, com o mesmo limite
da gravação). Aplica o filtro de visibilidade também a essas escolhas fora das 100 notas recentes.
Se a escolha ocorreu durante o GET e ficou fora da lista, o cliente a reconfirma antes de removê-la.
Se a releitura falhar, o formulário mantém o resumo e a seleção e oferece “Tentar de novo” para
recuperar as notas ainda acessíveis.
O cliente descarta notas, buscas e análise e oculta as fontes do Encerramento e do Histórico sem desmontar
os formulários. Se a rodada do Histórico usa notas, os textos das propostas ficam ocultos até a releitura:
só o servidor conhece todas as dependências. As alterações locais do mestre permanecem nos formulários.
O resumo oculta a contagem de notas enquanto atualiza. Listas e entradas abertas são relidas para que links
revogados virem texto simples, sem recarregar os rascunhos. `GET notes/:id` reaplica `noteVisibilityFilter` e `noteDtos`; id inválido e
nota inacessível (inclusive após retirar compartilhamento) devolvem o mesmo 404. Ambos exigem `campaigns.play`
e vínculo ativo. A consulta pelo agente mantém permissões e limites próprios.

No FAB, `JournalSearchGroups` abre um item por `GlassWindow`. A navegação local abre outras entradas e notas
sem mexer na URL. Cada montagem, inclusive restauração, usa uma chave nova sob `campaignJournalKey`, sem
reaproveitar os dados da página. `JournalWindowsGuard` observa também as minimizadas para retirar títulos
revogados, minimiza ao posicionar tokens ou abrir registros na Preparação e fecha tudo ao sair do contexto
da conta/campanha. A situação atual usa a visão de preparação do mestre e a publicação do jogador.

`entries/:id/knowledge` (GET, POST), `…/knowledge/preview`, `…/knowledge/:id` (PATCH, DELETE) e `…/knowledge/:id/revoke` são só do mestre (DND-142).
`entries/:id/{reveal,withdraw,present}` são dos documentos da sessão ([recompensas e documentos](campaign-rewards.md), DND-138).
Escritas usam `If-Match` (revisão; 409 em conflito), transação e auditoria `EntradaDiarioCampanha`/`NotaDiarioCampanha`
sem título nem corpo. Arquivos: `private, no-store`, revalidação depois de abrir o objeto (acesso revogado = 404 e o
corpo é descartado).

Tempo real: `campaigns.journal.changed` com só `{campaignId}`, nos canais `private-campaigns-u-{userId}` dos afetados
(só o que é do mestre → só ele; o que os jogadores leem ou quem vê → destinatários atuais e os que perderam acesso; nota → autor, e o mestre
se compartilhada). `useCampaignRealtime` invalida `["campaigns", userId, campaignId, "journal"]`. Quem perdeu acesso recebe também
`revoked`: Diário, análises e Atlas são descartados antes de reler, para o texto antigo não ficar na tela se a releitura falhar. Quem ganhou uma
informação recebe `news`, que só mostra "Há algo novo no seu diário.". Nenhum dos dois diz qual entrada mudou.

## UI (`components/journal/`)

- Página `/campanhas/[id]/diario` (`JournalPage.tsx`, URL compartilhável) e janela de vidro (`JournalWindow.tsx`) no lobby
  (`CampaignPage`) e no cabeçalho da mesa (`CampaignTable`). A janela navega em estado local e volta à aba padrão ao fechar.
- Abas (`CAMPAIGN_JOURNAL_TABS`, primeira = padrão; `parseJournalTab` cai no padrão para valor desconhecido): Capítulos,
  Recordação ([final da história](campaign-conclusion.md), só para quem tem o que ler), Cronologia ([sessão por sessão](campaign-knowledge.md)), Galeria, Personagens, NPCs, Locais, Facções, Missões, Itens, [Atlas](campaign-atlas.md), [Rede](campaign-network.md), Anotações (evento/relação/referência/pista/segredo), Minhas
  notas (Notas para o mestre), Sessões (análises publicadas, feitos e ganchos, DND-103). Situação atual e missões ativas no painel lateral.
- Mestre: `JournalEntryEditor` (`GlassModal`, `GlassSelector` de visibilidade, `Checkbox` por jogador, relações, anexos,
  fontes, cronologia), 409 mantém o texto e oferece "Usar a versão atual como base", descarte pede confirmação. "Salvar" vale na hora e a
  dica abaixo de "Quem vê" diz para quem. Versões anteriores (restaurar) e excluir têm confirmação. Conflito (409) nelas mantém o
  diálogo, e o botão passa a "Carregar a versão atual" antes de confirmar de novo.
- **Editor visual** (`editor/`, carregado sob demanda por `JournalMarkdownEditor`): TipTap sobre o conversor próprio
  `journal/markdown-doc.ts`. Bloco de primeiro nível que não mudou volta idêntico; HTML cru ou sintaxe sem representação vira
  "Trecho mantido como texto". Não troque pelo `@tiptap/markdown`: ele usa outro parser e descarta o que não conhece. Se o
  editor não carregar ou o texto não couber no esquema, fica o campo de texto simples ("Editar como texto").
- **`@`** (`MentionSuggestion`): Campanha e depois Catálogo, cada um com a própria falha. Homônimos se distinguem por tipo,
  situação e, no empate, pelo fim do id. "Criar" pede só o tipo e o registro nasce privado. Enquanto a busca não alcança o
  termo digitado, as opções do termo anterior ficam desativadas (`stale`), no clique e no teclado. O foco que volta
  ao texto com a lista já aberta não a fecha.
- **Badge, tooltip e menu** (`entity/`): `JournalMentionBadge` sobre o `EntityPopover` das regras. Detalhes, ficha e edição
  abrem em janelas empilhadas no `JournalMasterProvider`, que também atende o jogador, sem as ações do mestre. O editor de baixo
  continua montado, com texto e seleção. No editor, com a menção selecionada: seta para baixo abre a prévia, Enter os detalhes e
  Shift+F10 o menu; Escape volta ao texto.
- **Arrastar**: a menção leva `application/x-campaign-mention` e pode ser solta no texto, nas relações e nos campos de
  detalhe; com ficha vinculada, também na mesa. Todo destino tem um item equivalente no menu.
- Fontes: `SourcePicker` no editor vincula uma sessão gravada real a uma entrada nova ou existente, com momento opcional.
- Sessão gravada (`recordings/SessionPage.tsx`): "Documentar no diário" (só mestre) abre o editor com a fonte preenchida.

## Consulta pelo Agente Opex

- Não há aba nem API própria: quem consulta o diário é o Agente Opex do botão flutuante. Com uma campanha aberta na tela
  (`campaignIdOfPath`: lobby, mesa, diário e demais telas de `/campanhas/[id]`), cada mensagem leva `campaignId` e o turno
  ganha as ferramentas do diário, direto na lista do modelo, somadas às outras do usuário. Fora dela, somem.
- `withCampaignContext` (`opex-agent/server/scope.ts`) monta `campaign = {id, memberId, owner}` no turno depois de conferir
  usuário ativo, `campaigns.play`, `campaigns.journal.agent`, identidade real e vínculo. Cada ferramenta confere de novo.
- `journalRefs.campaigns` guarda as campanhas consultadas: a mesma conversa pode passar por mais de uma. A mensagem do
  assistente guarda `campaignId`, que resolve os links do diário no chat (`ChatJournalLinks`): no lobby e na mesa abrem a
  janela no item, nas demais telas levam à página, sem campanha viram texto.
- A migração `opex-journal-refs-campaigns` preenche `journalRefs.campaigns` nas conversas da antiga aba "Consultar", que
  passam a aparecer na lista do Agente Opex.
- Ferramentas `read` (`server/journal/agent-tools.ts`): `search_campaign_journal`, `get_campaign_journal_entry`,
  `list_campaign_journal`, `get_campaign_timeline`, `get_campaign_state`, `search_campaign_transcripts`, `list_campaign_sessions` e
  `get_campaign_session_analysis` (só o publicado, ver [Análise das sessões](campaign-session-analysis.md)). O `campaignId` vem sempre do escopo, nunca do
  modelo. O mestre também lê o que é só dele (`soMestre`, `mestre.quemVe`) e sabe quando os jogadores leem outro texto.
- `journalRefs.blocks` (`<entrada>/<bloco>/<hash do conteúdo>`) guarda os blocos revelados que o jogador recebeu: ocultar de novo, ou
  salvar outro texto no mesmo bloco, redige as respostas que os leram e interrompe o turno em andamento, mesmo com a entrada
  visível. O hash (`revealedBlocks`) inclui as definições e notas de rodapé que o bloco cita e sai do mesmo documento da resposta.
- `journalRefs.knowledge` (`<informação>/<hash do que a pessoa recebeu>`) faz o mesmo pelo que o jogador sabe: retirar ou corrigir redige as respostas
  que usaram a informação. O mestre guarda só o id.
- Toda ferramenta registra em `context.journalRefs` tudo de que o resultado depende, não só os itens listados: destinos dos
  links do corpo, o item que sustenta `haMais` e cada entrada ou nota contada (`visibleSources`). Ferramenta nova segue a
  mesma regra. Consequência: restringir ou excluir uma entrada contada redige as respostas que usaram a contagem.
- Links internos no servidor são lidos por `server/journal/markdown.ts`, com a mesma gramática da tela (`remark-parse` + GFM):
  título opcional, referência, escapes e entidades contam. Não use expressão regular para coletar, filtrar ou remover
  destinos. O link do diário que fica na resposta do agente também entra em `journalRefs`.
- `journalRefs` em cada resposta (`agent-refs.ts`) soma as fontes das ferramentas às herdadas do histórico e do resumo
  enviados ao modelo; título automático e resumo da sessão guardam as suas e voltam ao padrão, já na lista, quando uma se
  perde (gravação condicionada aos metadados lidos: uma renomeação simultânea prevalece). O stream e o retrato conferem acesso e fontes antes de cada entrega: fonte perdida, ou vínculo perdido com
  a campanha consultada, esvazia a resposta e interrompe o turno. O que já foi entregue antes da revogação não tem como ser recolhido.
- Na retomada, mensagem que depende de fonte perdida vira "Conteúdo
  indisponível: seu acesso a esta fonte mudou." na tela e no histórico do modelo; links inventados viram texto puro antes
  de gravar. Ressalva: texto do modelo que não veio de ferramenta não é rastreável.
- Auditoria (`AgenteOpex`): conversa que passou por uma campanha grava só ids, campos alterados e contagens, nunca o título:
  quem tem `audit.view` pode não ter vínculo com a campanha, e a revogação de uma fonte não alcança a auditoria.
- O mestre também tem as ferramentas de [improviso](campaign-improvisation.md) (DND-144), as únicas que escrevem no diário, sempre com confirmação. O
  que foi dito em outra campanha não vai ao modelo: ver [isolamento](opex-agent.md#isolamento-entre-campanhas-dnd-144).
- Origem de consumo com campanha no escopo: `opex-agent-campaign`; `endUser` = id do usuário.

## Testes

- `tests/backend/campaigns/journal/journal.test.ts`: visibilidade (grupo, destinatários, só mestre), salvar já vale, pendência, "Já aconteceu", busca sem
  acento, versões, links e relações invisíveis, eventos só para afetados, fontes gravadas, idempotência e 409,
  isolamento entre campanhas, arquivada, exclusão, anexos (inclusive revogação durante a leitura), saída da campanha,
  estado e notas.
- `tests/backend/campaigns/journal/live-entries.test.ts`: a migração, repetida e com editor aberto antes do deploy.
- `tests/backend/campaigns/journal/markdown-doc.test.ts` (ida e volta do texto e blocos) e `mentions.test.ts` (blocos ocultos em
  todas as leituras, revelar, menções, detalhes, tooltip e migração).
- `tests/frontend/campaigns/journal/editor.test.tsx` (`@`, criação, colar, arrastar, janela empilhada, revelar) e
  `tests/frontend/rules/entity-popover.test.tsx` (mouse, teclado, toque, limite de níveis e ciclo).
- `tests/backend/campaigns/journal/agent.test.ts`: ferramentas só com campanha no escopo, acesso negado, conversa única dentro e
  fora da campanha, ferramentas filtradas, revogação no meio da conversa, redação na retomada, links inventados e a migração do Perfix.
- `tests/backend/campaigns/journal/agent-turn.test.ts`: turnos reais pelas rotas do chat com o modelo simulado (ferramentas conforme
  a tela, herança de fontes, revogação com a geração pausada, perda do vínculo, pista citada só por link, contagem revogada,
  renomeação durante a limpeza do título e migração das conversas antigas).
- `tests/backend/opex-agent/dynamic-tools.test.ts`: núcleo, busca, proxy, confirmação e máscara da ferramenta real.
- `tests/backend/campaigns/journal/links.test.ts` e `tests/frontend/campaigns/journal/journal.test.tsx` (janela, navegação
  local, links do diário no chat, editor do mestre com conflito, descarte e destinatários).
