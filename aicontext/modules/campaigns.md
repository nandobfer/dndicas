# Campanhas com mestre humano

Uma campanha pode ser uma [aventura](campaign-adventures.md) (`kind: "adventure"`, DND-146): só preparação, que não é jogada. Toda entrada de jogo chama `requirePlayable`, e toda coleção `campaign_*` nova precisa de uma decisão em `adventures/registry.ts`.

O convite e o lobby mostram a [apresentação da aventura e a prontidão do grupo](campaign-lobby.md) (DND-171).

O lobby e a mesa abrem o [diário da campanha](campaign-journal.md) numa janela de vidro (página própria em `/campanhas/[id]/diario`).

O lobby e a mesa compartilham as [sessões gravadas](campaign-recordings.md). Uma sessão aberta ou em finalização impede arquivar a campanha. Depois da transcrição, a [análise da sessão](campaign-session-analysis.md) fica pronta para o mestre revisar e publicar.

A [biblioteca](campaign-media.md) é privada por campanha. Saída e remoção retiram o membro das concessões na mesma transação. A escolha de retrato usa `If-Match` e a fila de gravação da ficha.

O [combate](campaign-combat.md) pertence à campanha e sobrevive à troca de cena. A preparação e a mesa editam as mesmas instâncias. Ao desvincular, retire a referência do encontro na transação. Depois da confirmação, `refreshCombat` atualiza a sala mesmo sem Pusher.

O [histórico de dados](campaign-dice.md) é da campanha e sobrevive à troca ou exclusão de cenas. Exige `campaigns.play` e vínculo ativo. O arquivamento impede novos lançamentos.

Na publicação, [Hocuspocus](hocuspocus.md) mantém a presença e os gestos. Invalide a sala quando o vínculo mudar, inclusive se o Pusher estiver fora do ar. Preparação e lobby mantêm seus transportes.

O card [Voz e vídeo](livekit.md) fica entre participantes e preparação no lobby ativo. `CampaignScope` no layout de `[id]` compartilha a consulta e mantém `CampaignCallProvider` para a campanha, o usuário e seu vínculo. A entrada é voluntária no lobby ou na mesa. Alternar `?mesa`, mudar cena, cor ou descrição preserva a sessão. Mudanças de `accessVersion` renovam a admissão com dispositivos desligados. Sair da chamada ou da campanha, perder acesso e arquivar liberam a mídia. Após recarregar a página é preciso entrar de novo. As configurações da chamada (`CallSettingsWindow`, DND-148) reúnem dispositivos, modo de participar e participantes; silenciar o microfone de alguém só aparece para o mestre.

As [ferramentas da mesa](campaign-tools.md) usam `campaigns.play`. Remover um membro invalida os gestos e conserva seus desenhos sob administração do mestre.

Os [tokens de cena](campaign-tokens.md) usam a instância da campanha e a cor atual do membro responsável. `permissions.move` funciona independentemente de `read` e `edit`. Preserve a invalidação dos tokens ao trocar controle, remover um vínculo ou alterar um retrato.

O lobby e a [mesa](campaign-table.md) compartilham `CampaignPage`. O parâmetro `mesa=1` entra na mesa de uma campanha ativa. Sair para o lobby libera a presença específica da mesa; apenas a ação de desvinculação altera o membro. A quarta aba da preparação, Cenas, pertence ao mestre.

Só a mesa (`/campanhas/[id]?mesa=1`) oculta o cabeçalho e o rodapé do site e libera o espaço do cabeçalho (`isCampaignTable`). O lobby, a Preparação, o Diário e as sessões mostram a navegação do site, como a lista e os convites. Nelas, o layout publica `--site-header-height` e `--site-header-bottom`: altura de tela cheia e elemento `sticky` da página descontam essas variáveis (com `0px` de reserva), para nada ficar atrás do cabeçalho. A mesa desconta da altura da tela apenas o padding do conteúdo e as faixas de simulação e termos quando visíveis (`campaign-shared/layout.ts`).

## Preparação no lobby

O mestre tem a aba [Mapas](campaign-maps.md) após Personagens e NPCs. A mudança de campanha, vínculo ou estado de arquivamento recria a preparação.

A [central de preparação](campaign-preparation.md) (`/campanhas/[id]/preparacao` e janela da mesa, só para o mestre) usa este mesmo componente com `navigation` e acrescenta Visão geral, [Linha do tempo](campaign-timeline.md) e Mundo. O lobby e o combate não passam `navigation` e ficam com as abas abaixo.

Desde a DND-116, as cinco abas (Personagens, NPCs, Mapas, Cenas e Biblioteca; Mapas e Cenas só para o mestre) seguem o mesmo padrão em `components/preparation/`:

- **Abas montadas.** Cada aba é montada na primeira visita e depois só fica oculta (`PreparationPanel`, `role="tabpanel"`, `aria-labelledby="integration-tab-{id}"`, `hidden`), preservando busca, filtros, página, prévia, gerador e janelas de editor. O `IntegrationTabs` é só a barra: o painel interno dele recria o conteúdo a cada troca, então fica vazio e oculto por CSS, e cada instância de `CampaignPreparation` gera IDs próprios (`useId`): as abas são renomeadas para `{escopo}-tab-{id}` e o `aria-controls` aponta para o `{escopo}-panel-{id}` montado na mesma instância, porque a mesa pode manter duas Preparações montadas (Cenas e combate, uma minimizada). Nos testes, localize o painel por `data-preparation-panel`. Com falha transitória e dados em cache, NPCs mostra o alerta com nova tentativa acima da lista e mantém as linhas (e seus rascunhos) montadas; só sem dados o estado vira erro. A entrada do painel usa o movimento das abas da central (opacidade e x ±10, 0,2 s) sob `MotionConfig reducedMotion="user"`.
- **Sem polling oculto.** `usePreparation`, `useCampaignMaps`, `useCampaignScenes` e `useMedia` recebem `active`/`visible`: a aba oculta para a consulta periódica e, ao voltar, atualiza em segundo plano (`useRefreshOnShow`) sem trocar o conteúdo por skeleton.
- **Skeletons.** `PreparationSkeletons.tsx` reproduz cada aba (card de ficha, linha do `RoomNpcRow`, cards `aspect-video` de mapa e cena, grade `aspect-square` da Biblioteca) dentro de `role="status"`/`aria-busy` com nome "Carregando …". Valem como fallback de `Suspense` (com a barra), no primeiro carregamento da consulta e no lobby (`PreparationSkeleton` no carregamento do `CampaignPage`). Não use texto solto ("Carregando…") nessas telas.
- **Estados.** `PreparationState` troca carregando, erro (com "Tentar novamente"), vazio (com a ação de criar quando a pessoa pode criar), sem resultado ("Limpar busca"/"Limpar filtros") e conteúdo. `preparationStatus` decide: erro e carregando só sem dados; vazio é diferente de sem resultado.
- **Barra.** `PreparationToolbar`: ícone, título e contagem; busca e filtros; ação principal à direita. Ao limpar a busca por fora do `SearchInput` (botão do estado sem resultado), troque a `key` do campo: o debounce do `SearchInput` reenviaria o texto antigo.
- **Cards.** Mapas e Cenas usam `PreparationThumbnail` (skeleton até o `onLoad`, ícone de reserva na falha) com o `CardMenuTrigger` (⋯) em posição absoluta no canto superior direito e a ação principal no rodapé. Personagens levam "Alterar retrato" no `footer` do `GlassSheetCard`; NPCs levam no `footer` do `RoomNpcRow` o chip de controle, "Editar NPC" e o menu "Mais ações" (Gerenciar controle, Alterar retrato pelo `ImageSourceDialog`). Os slots `footer` são opcionais: Minhas Fichas e a sala Owlbear continuam iguais.

Com texto alterado no `SheetInput`, Escape conclui a edição pelo blur e mantém a ficha aberta para salvar. Rascunhos não salvos exigem confirmação de descarte.

Na vinculação, projete os campos do bloco persistido sem revalidá-los pelo formulário de criação. Na edição da instância, `instanceChangesSchema` valida somente os campos alterados no formulário e na API. O PATCH mescla esses campos com o bloco salvo, sem substituir valores herdados nem aceitar troca do retrato pelo bloco.

Ao remover um deslocamento da instância, o formulário envia `null` para esse campo no PATCH. Campos omitidos permanecem intactos. Ao reabrir, o deslocamento terrestre removido não recebe o padrão de 9 m da criação.

Cada instância copia o retrato externo HTTP(S) por domínio com IPv4 público fixado na conexão, sem proxy ou redirecionamento, com validação do tipo e limite de 5 MB. A transação final revalida a origem. Se a cópia remota falhar (`PORTRAIT_UNAVAILABLE`), o mestre pode voltar ou confirmar **Vincular sem retrato** (`skipPortrait: true`), mantendo `operation`, PV e `rollId`. A imagem pode ser anexada depois em Editar NPC.

No navegador, gere `operation` com `randomId()` de `@/lib/random-id`: a prévia HTTP por IP não disponibiliza `crypto.randomUUID()`. Prepare o rascunho antes de fechar o seletor. Reutilize o UUID nas rolagens, na confirmação e nos reenvios do mesmo rascunho; gere outro para cada novo exemplar.

Durante uma pausa, ajustes já iniciados aguardam na fila da ficha. Na retomada, a fila processa o `X-Revision` da escrita em voo antes de comparar a revisão do card e enviar o próximo ajuste com `If-Match`. Em conflito, fechar exige confirmar o descarte. A perda do vínculo cancela a fila. Nas rolagens sobrepostas, só a animação da última tentativa (`roll.rollId`) pode confirmar a prévia correspondente (`rollId`).

Use sempre `String(campaign._id)` da campanha resolvida nos agregados, na revogação e nos eventos. Falhas transitórias de atualização pausam a gravação sem desmontar editores; 401/403/404 descartam os dados. A ficha aguarda também os controles numéricos com emissão pendente antes de fechar.

O seletor de PV envia `method: "roll", preview: true` no POST de NPCs. Só a rolagem fica em `campaign_hp_previews` (TTL de 30 minutos). Ao fim da animação, a confirmação usa a mesma operação e `rollId`; fechar ou escolher outro método não aplica essa rolagem. Alterações de PV máximos são locais até **Salvar máximo**.

`CampaignPreparation` reúne Personagens e NPCs. O mestre vê e edita todas as fichas da campanha. Cada jogador vê seus próprios personagens e NPCs com leitura concedida. A permissão global continua sendo `campaigns.play`; nem `*` substitui o vínculo ativo. A campanha arquivada fica somente para leitura.

- `campaign_characters`: agregado com ficha e itens, magias, traços, talentos e ataques embutidos. A criação assistida não escreve em Minhas Fichas. Importar exige propriedade da origem; a primeira vinculação copia a ficha e as cinco coleções na transação, com novos IDs. Desvincular inativa a cópia; selecionar a mesma origem reabre a evolução da campanha. O índice parcial inclui campanha, membro e origem. O acesso geral por slug ou ID não consulta esse agregado.
- `campaign_npcs`: uma instância por operação, com bloco copiado do catálogo ativo, NPC pessoal ativo ou formulário local. `npcAccess` distingue leitura, edição (requer leitura) e movimento independente. Só o mestre pode delegar a um jogador `joined` da mesma campanha. `removeMember` apaga na mesma transação os controles, inclusive os do elenco ainda sem ficha, e tudo o que foi mostrado só àquela pessoa (diário, atlas, exploração); reentrada não os recupera. **Coleção nova com `memberIds` ou `memberId` entra ali.** `masterNotes` é separado e sai apenas no DTO do mestre.
- Rotas `GET/POST /api/campaigns/[id]/{characters,npcs}` e `GET/PATCH/DELETE .../[recurso]`. Nos personagens, subrotas de coleções e `level-up`; nos NPCs, `PATCH hp` (delta e valores de máximo/temporários) e `PUT control`. `GET/POST/DELETE portrait` nos dois tipos. Retratos locais são copiados para `campaigns/`; o GET exige acesso à instância. Upload é validado antes da escrita e arquivos descartados são limpos. Nunca excluir o arquivo de origem.
- Enviar UUID `operation` na criação e `If-Match` com a revisão na edição, exceto ajustes atômicos de PV. O servidor retorna `X-Revision`; conflito gera 409. A transação escreve também na campanha para serializar com remoção e arquivamento. Auditoria e publicação só depois do commit. O cliente serializa o autosave e preserva o rascunho em conflito.
- Eventos `campaigns.characters.changed`, `campaigns.npcs.changed` e `campaigns.control.changed` enviam só `{campaignId}` aos canais individuais, incluindo o antigo controlador na troca. O cliente invalida os dados e limpa a consulta de NPCs do jogador na troca de controle. Reconexão e polling recompõem o estado. Nada de snapshots das fichas no Pusher.
- Testes: `tests/{backend,frontend}/campaigns/preparation.test.{ts,tsx}`. O backend usa replica set isolado. As capacidades de movimento serão consumidas pela T05; não há canvas ou iniciativa nesta etapa.

`/campanhas` lista os vínculos ativos por atualização, com filtros Ativas e Arquivadas e, dentro deles, por formato. Criar abre `/campanhas/[id]` diretamente. `/campanhas/convite/[token]` preserva o destino no login. Estas páginas não resolvem links antigos do Maddox. O Maddox usa exclusivamente `/campanhas-maddox` para navegação.

## Personagens preparados (DND-168)

O mestre monta um banco de personagens e oferece os que quiser. O jogador compara, confirma e recebe uma ficha só dele. Cada personagem fica com uma pessoa por vez.

- **Coleção própria, `campaign_pregens`** (`models/pregens.ts`, `server/pregens.ts`). Combate, Diário, IA, recompensas e dificuldade leem `campaign_characters`: um modelo guardado ali apareceria como personagem do grupo. A cópia e a edição da ficha são as mesmas dos dois lados (`server/sheet-aggregate.ts`).
- **Banco:** `GET/POST /api/campaigns/[id]/pregens`, `GET/PATCH/DELETE .../[pregenId]`, subrotas da ficha e `portrait`, e `PATCH .../available` com `{ available }`. Criar e copiar (`sourceSheetId`) nascem como rascunho. Só o mestre escreve. O jogador recebe só os disponíveis, com a **ficha inteira** em leitura, inclusive história e anotações. Rascunho não aparece na lista, na ficha, no retrato nem nos eventos.
- **Escolha:** `POST /characters` com `{ operation, pregenId, replaces? }`. A vaga só é gravada com o modelo ativo, disponível e livre, na transação que cria a ficha. Índices únicos garantem uma vaga por jogador e uma cópia por jogador e modelo. Vaga ocupada responde 409 (`PREGEN_TAKEN`); modalidade desligada, 403 (`OPTION_DISABLED`). Repetir a mesma `operation` devolve a mesma ficha, mesmo com a modalidade desligada depois; pedido novo sempre passa pelas opções. A retomada guarda a `operation` dela em `reopenedBy`: repetir um pedido atendido depois de a vaga ser liberada responde 409 (`PREGEN_CHANGED`) e não a reocupa. Na troca, o atual só sai se o novo entrar, e `replaces` que já não está com o jogador também responde `PREGEN_CHANGED`: nunca vira escolha simples.
- **Liberação por um caminho só:** devolver e **Liberar vaga** usam `DELETE /characters/:id`. Sair e ser removido também guardam a cópia e soltam a vaga (`removeMember`). Quem escolhe de novo o mesmo personagem livre retoma a própria evolução; outra pessoa começa do modelo. Um personagem com alguém não pode ser removido do banco.
- **Opções da campanha:** `characterOptions` `{ create, link, pregens, swap }` (`character-options.ts`), pelo `PATCH [id]`. Campo ausente vale ligado, sem migração: leia sempre com `characterOptionsOf`. Valem só para os jogadores e são conferidas no servidor.
- **Retrato:** o modelo e cada cópia têm arquivo próprio, inclusive quando a ficha original usa um endereço externo. Se ele não puder ser copiado, o preparado não é criado (502, `PORTRAIT_UNAVAILABLE`) ou a vaga não é ocupada. Imagem “Só mestre” responde `MASTER_ONLY` até o mestre confirmar (`X-Confirm-Exposure: true`, `useExposure` na tela).
- **Tempo real:** `campaigns.pregens.changed` leva só `{campaignId}`. Mudança em rascunho avisa apenas o mestre.
- **Tela:** `components/preparation/pregens/`. `PregenBank` (mestre) e `PregenPicker` (jogador) ficam na aba Personagens; sem personagem próprio, o jogador vê os preparados primeiro. `PregenClaimDialog` monta o pedido uma vez, ao abrir, para que **Tentar de novo** nunca escolha duas vezes. No conflito, a lista é atualizada antes do aviso e recebe o foco. Se a atualização falhar com a lista na tela, as fichas continuam para consulta, a escolha espera e aparece **Tentar de novo**. A confirmação já aberta também espera e oferece **Atualizar lista**; só o reenvio de um pedido sem resposta continua liberado.
- **Com IA (DND-170):** o mestre também pode pedir o grupo à IA. O personagem nasce com `review: true`, que impede disponibilizar até ser aprovado, e leva um guia (`brief`) com leitores separados. Veja [Personagens preparados com IA](campaign-pregens-ai.md).
- **Acesso:** `campaigns.play` mais vínculo e papel, sem chave nova no Perfix. Aventuras guardadas não levam o banco (`adventures/registry.ts`).
- Testes: `tests/{backend,frontend}/campaigns/pregens.test.{ts,tsx}`. Sinais em [Telemetria](telemetry.md).

## Limites e acesso

`src/features/campaigns` não depende de configuração de IA. `campaign-shared` contém apenas apresentação, usada também pelos adaptadores do Maddox. A nova modalidade termina no lobby. O Agente Opex não tem ferramenta de operação dessas campanhas (dentro de uma campanha ele só consulta o diário, com `campaigns.journal.agent`); uma ferramenta futura exigirá `campaigns.play` no catálogo, na execução e na confirmação, além dos mesmos serviços de acesso.

Páginas, API e canais exigem a identidade efetiva do Perfix e `campaigns.play` (grupo Campanhas). `grant-campaigns-play` copia uma vez a concessão explícita de `maddox.play` e respeita revogações posteriores. Mesmo `*` não dá acesso a campanhas alheias. `requireCampaignMember` exige participação `joined`; `requireCampaignOwner` exige também `ownerId`, papel `owner` e campanha ativa. O registro de auditoria usa o contexto de simulação do Perfix.

## Formato e previsto para o jogo (DND-167)

Uma one-shot é a mesma campanha com `format: "one_shot"`. Sem o campo, é uma campanha convencional: não há migração. `kind: "adventure"` é
outra coisa, o modelo privado da biblioteca: ele guarda o formato e o previsto da campanha de onde veio e os mostra
([aventura one-shot](campaign-adventures.md#aventura-one-shot-dnd-182)), mas não os edita (`ADVENTURE_FORMAT`).

- `defaults` guarda `{ sessions, minutes, players, level, experience }`, cada um com valor ou `null` ("Não sei"). Sessões não têm teto. O total
  de horas só aparece quando sessões e duração são conhecidas (`playTimeText`).
- **O previsto preenche o que está vazio e nunca sobrescreve.** É aplicado na leitura (`server/defaults.ts`) e não é gravado no plano nem no
  grupo previsto:

| Onde | Vale primeiro | Sem ele |
|---|---|---|
| Duração ao preparar capítulo e sessão (`pacingOf`) | `campaign_plans.pacing`, mesmo com "Não sei" | `defaults.minutes`, ritmo normal |
| Dificuldade dos encontros (`groupOf`) | Fichas dos jogadores, depois `expectedParty` | `players` e `level`, se houver os dois, com a dificuldade de cada encontro |
| "Quantos capítulos" na estruturação | A última estruturação | 1, só na one-shot |
| Níveis na estruturação | A última estruturação | `level`, só na one-shot: numa campanha longa a IA entenderia que o grupo nunca evolui |

- **Na one-shot, o tempo confirmado ao estruturar ou ao preparar um capítulo passa a ser o previsto** (`savePlayTime`, DND-169), com auditoria e
  aviso às outras janelas. Se o plano já tinha outra duração, ela acompanha. A sala aberta continua aberta.
- A duração escolhida ao preparar uma sessão vale no roteiro dela, mesmo com "Não sei". Sem preparo, a lista e o roteiro usam a do plano ou a
  prevista.
- Na edição, `defaults` leva só os campos mudados, aplicados ao que está salvo na hora: duas janelas não se desfazem.
- Quando a escolha guardada difere do previsto, a tela mostra o previsto com um atalho para usá-lo.
- Mudar o formato ou o previsto não toca em mais nada, não chama a IA e não fecha a mesa aberta. Mudar nome ou descrição fecha.
- O formato vai para todos os participantes; `defaults`, só para o mestre. Sem chave nova no Perfix: `campaigns.play` e propriedade.
- Regras puras em `format/`; campos em `components/FormatFields.tsx`, usados ao criar, ao editar e na cópia da biblioteca. A duração usa o
  `DurationField` da preparação: um valor pela metade bloqueia o envio, em vez de salvar o anterior.
- Confirmar "Outra" leva o foco ao campo (`use-other-focus.ts`, `onConfirm` do `OptionTabs`); as setas ficam no seletor.
- A conta do tempo da one-shot fica em `format/budget.ts` ([estruturação](campaign-structure.md#one-shot-dnd-169)).
- "Virar campanha", no [final da história](campaign-conclusion.md) (DND-173), troca o formato pela mesma regra (`setPlanning`) e não conta em `format.save`.
- Telemetria: `format.save` e `dndicas_campaign_format_saves_total` ([telemetria](telemetry.md)). Reenviar o que já está salvo não conta.

## Dados e concorrência

- `campaigns`: D&D (`system: dnd`), nome, descrição, capa, mestre imutável, status `active` ou `archived`, convite, revisão de escrita e `accessVersion` (começa em 1). Arquivar mantém consulta para participantes e bloqueia edições e convites.
- `campaign_members`: índice único `(campaignId, userId)`. Mestre criado atomicamente com a campanha; não pode sair nem ser removido. O jogador sai para `left` e volta por convite vigente com a mesma participação e cor. `removed` é definitivo, inclusive após renovação. Desconectar só muda presença.
- `primaryColor`: `#rrggbb` minúsculo por vínculo, inclusive do mestre. Entrada escolhe uma das cores menos usadas. Cores podem se repetir. Não use a cor como identificador.
- Transações exigem MongoDB com replica set. Aceites escrevem na campanha sob condição de token e estado antes de criar/reativar o vínculo. Conflitos de escrita provocam nova leitura na repetição da transação. Aceite repetido é idempotente, sem segunda auditoria. Publicação só depois do commit.

## API `/api/campaigns`

| Caminho relativo | Operações |
|---|---|
| raiz | GET minhas campanhas, POST `{name, description?, format?, defaults?}` |
| `[id]` | GET lobby, PATCH `name`, `description`, `format`, `defaults` e/ou `characterOptions`. Em `defaults` vão só os campos alterados: o omitido fica como está e `null` limpa. `characterOptions` leva só as opções de personagem. Sem nenhum campo, inclusive com `defaults: {}`, 400 |
| `[id]/pregens` | [Personagens preparados](#personagens-preparados-dnd-168) |
| `[id]/pregen-drafts` | [Personagens preparados com IA](campaign-pregens-ai.md) |
| `[id]/presence` | GET presença da versão atual ou `null` se indisponível; exige permissão e vínculo ativo |
| `[id]/archive` | POST arquivar |
| `[id]/cover` | GET imagem privada sem cache, POST multipart `file` PNG/JPEG/WebP até 5 MB, DELETE remover |
| `[id]/invite` | GET token vigente ou nulo, POST gerar/renovar imediatamente (somente mestre) |
| `[id]/presentation`, `[id]/readiness`, `[id]/members/me/ready` | [Apresentação e prontidão](campaign-lobby.md) |
| `invites/[token]` | GET resumo mínimo, com a apresentação publicada e os caminhos para ter um personagem, POST aceitar com nova validação |
| `[id]/members/me/color` | PATCH `{primaryColor}` |
| `[id]/leave` | POST sair |
| `[id]/members/[memberId]` | DELETE remover jogador |

Token aleatório de 32 bytes em base64url, `select: false`, índice único parcial. Não incluir em DTOs gerais, eventos, logs ou auditoria. A capa usa prefixo privado `campaigns/` no storage central; troca e exclusão limpam o objeto anterior após commit. Na criação, erro de envio permite tentar novamente em Editar sem criar outra campanha.

## Tempo real

`private-campaigns-u-{userId}` recebe apenas `{campaignId}` nos eventos `campaigns.campaign.changed`, `campaigns.members.changed`, `campaigns.member.color-changed`, `campaigns.pregens.changed` e `campaigns.access.revoked`. Este último é individual e descarta o cache do lobby. Saída e remoção incrementam `accessVersion` na mesma transação; os demais reconsultam e trocam a assinatura. Não publicar conteúdo no canal de presença.

Cada conta assina somente `presence-campaigns-c-{campaignId}-{accessVersion}-u-{userId}` com vínculo ativo, identidade efetiva e versão atual. Assim uma assinatura antiga ainda aberta não recebe eventos automáticos de entrada ou saída de outras contas. Abas da mesma pessoa ocupam o mesmo canal. A cada 3 segundos o lobby consulta a API, que agrega canais ocupados da versão vigente e revalida o acesso após consultar o Pusher. Presença não altera a campanha. Revalidar o lobby após reconectar e a cada 30 segundos, inclusive sem Pusher. Indisponibilidade não significa offline.

Os links diretos dos lobbies humano e Maddox preservam o destino canônico no `callbackUrl` do login e revalidam a permissão da modalidade ao voltar.

Testes: `tests/backend/campaigns` (replica set isolado, integrações simuladas) e `tests/frontend/campaigns` (happy-dom).
