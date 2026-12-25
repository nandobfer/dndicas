# Character Sheets

Na [mesa humana](campaign-combat.md) o `SheetForm` usa sempre `layoutMode="desktop"`, o mesmo desenho da página, em [escala](campaign-combat.md#ficha-na-mesa-dnd-165). Nesse modo nenhum bloco pode depender da largura da tela: ponto novo com `sm:` ou `lg:` precisa respeitar `forceDesktopLayout`. O Owlbear também usa `desktop`, mas mantém o próprio cabeçalho e as notas responsivas. `SheetRollContext` fornece as ações de dados e `adjustHp` encaminha dano e cura relativos. `campaignSheetClient` mantém o controle de revisão por ficha ao alternar entre alterações de recursos e edição geral por HTTP.

**DND-85:** assistente, cards e busca ficam em `src/features/character-sheets/components`. `AssistedSheetCreationModal.save` injeta o destino da criação. O `CharacterSheetClientProvider` usa contexto React local: `sheetApi` e `sheetKeysFor` isolam transporte e cache. A campanha humana fornece transporte serializado, retrato privado e invalidação por campanha, sem canal de snapshot pessoal. `loadLevelUpContext` aceita ficha e magias locais; `applyLevelUp` com `local` usa o mesmo cálculo e devolve os ganhos, deixando persistência, auditoria e eventos para a transação da campanha. Os fluxos pessoais e Maddox usam a persistência padrão.

## Features

### Assistente de criação de ficha
A tela `Minhas Fichas` oferece o menu `Criar ficha` com criação em branco e assistente guiado. A criação em branco preserva o fluxo antigo de nome aleatório + persistência imediata; o assistente abre um modal com abas não lineares para info, raça, origem, classe e atributos.

O assistente mantém uma ficha temporária local compatível com os componentes da ficha, sem usar auto-save e sem persistir nada enquanto o usuário preenche. O salvamento usa `POST /api/character-sheets/assisted`, que cria a ficha, aplica os campos assistidos em uma operação lógica e retorna o `slug` para navegação. Itens e magias ficam fora do assistente nesta versão.

As abas mostram status por ícone: warning enquanto incompletas e check verde quando concluídas. `info` exige apenas nome; aparência e história são opcionais. Raça, origem e classe usam seleção de catálogo com preview — clicar numa linha seleciona o item e clicar novamente o desseleciona, limpando os campos correspondentes da ficha. Quando nenhum item está selecionado, um `EmptyState` contextual é exibido abaixo da tabela. A origem aplica proficiências de perícia, e a classe impede selecionar perícias já concedidas pela origem. Atributos aceitam point buy, standard array ou rolagem 4d6 removendo o menor dado, com o sexto valor calculado por `72 - soma das cinco rolagens`.

Na aba de atributos, os blocos de atributo são apenas leitura; cada método possui controles próprios. A compra de pontos reinicia atributos para 8 e mostra pontos disponíveis. Valores padrão e rolagem de dados usam seletores desselecionáveis com cores por atributo. A rolagem de dados usa o painel de dados em modo travado, sempre com `4d6` e sem controles de dado, combinação, modificador ou modo.

#### Tabelas de catálogo no modal (raça, origem, classe)
As abas raça, origem e classe do modal exibem os componentes reais de filtros (`RaceFilters`, `BackgroundFilters`, `ClassesFilters`) e tabelas (`RacesTable`, `BackgroundsTable`, `ClassesTable`) em modo de seleção. As tabelas suportam infinite scroll e seleção por linha (props `selectedId`, `onSelect`, `hideActions`). Os filtros permitem busca por texto e por fontes, atributos sugeridos, perícias e talentos. `ClassesFilters` aceita `hideStatus` para ocultar o chip de status no modal (status fixo em `"active"`). Os inputs `CompactRichInput` de raça, origem e classe foram ocultados; os valores ainda são setados programaticamente ao selecionar.

#### Bônus de atributos da origem
Quando a origem selecionada possui `suggestedAttributes`, a aba origem exibe uma UI de distribuição de **3 pontos livres** entre os atributos sugeridos, com máximo de 2 pontos por atributo. O contador de pontos distribuídos é exibido e a aba só é marcada como concluída quando todos os 3 pontos forem distribuídos. Os bônus são somados aos atributos base **apenas no momento do salvamento** (em `handleSave`), evitando double-counting ao trocar de método de atributos.

### Menções compactas e autofill de combate
Os inputs compactos da ficha abrem a lista de menções ao focar quando estão vazios, sem exigir digitar `@`. Isso vale para identidade, itens, magias e ataques, mantendo editores longos com o comportamento antigo.

As menções da ficha respeitam filtros por contexto: itens aceitam apenas entidades `Item`, ataques aceitam magias e itens do tipo `arma`, e subclasses podem ser filtradas pela classe atual. Truques com dano usam o `dado base` e escalam apenas a quantidade de dados nos níveis 5, 11 e 17. Truques adicionados na lista de magias criam um ataque automático sem duplicar ataques existentes da mesma magia. O bônus e o dano do catálogo são usados como preenchimento inicial ao vincular o ataque; edições posteriores nesses campos são autoritativas e não são sobrescritas pela sincronização.

Na lista de magias, os containers de espaços de magia são derivados da `progressionTable.spellSlots` da classe ou subclasse conjuradora ativa no nível atual. Círculos sem slots garantidos pela progressão não são renderizados, incluindo dados legados com total `0`; quando não há espaços disponíveis, a ficha mostra um estado vazio discreto em pt-BR. A rolagem horizontal dessa lista deve usar a scrollbar glass padronizada do projeto. A ficha resolve separadamente a fonte do atributo de conjuração e a fonte dos slots: uma subclasse pode fornecer o atributo conjurador sem apagar a progressão de slots da classe, como ocorre com Bruxo e Magia do Pacto. Quando a subclasse é conjuradora mas não define um atributo, a ficha herda o atributo de conjuração da classe. A sincronização (`resolveSyncedSpellcastingAttribute` em `hooks/use-sheet-mention-sync.ts`) só preenche o atributo de conjuração pelo catálogo quando o campo está vazio e nunca o troca por "nenhum" por falta de fonte: a escolha manual do jogador prevalece ao reabrir a ficha e ao mudar nível ou atributos, inclusive no personagem sem classe conjuradora que ganhou magia pela origem ou por talento (Ladino com Iniciado em Magia). O valor só acompanha uma troca de classe quando foi preenchido automaticamente na mesma sessão da ficha.

Cada linha de magia exibe uma bolinha compacta `GlassCheckbox` sem cabeçalho para alternar `CharacterSpell.prepared`, com tooltip `Preparada`. As flags de concentração, ritual e material são botões/letras compactas `C`, `R` e `M`: apagadas quando falsas, coloridas quando ativas, e continuam persistindo os campos booleanos `concentration`, `ritual` e `material`. Alterações de magia usam patch otimista no cache local e continuam sincronizadas em outras abas/sessões via eventos realtime da coleção `spells`.

### Sincronização de PV nível 1
Quando a ficha está no nível 1 e possui uma classe mencionada, a vida máxima é sincronizada com o dado de vida máximo da classe mais o modificador de Constituição. Níveis acima de 1 permanecem manuais.

O PV atual nunca é reposto pela sincronização (DND-64, regra pura `levelOneHitPointsPatch` em `utils/sheet-rules.ts`): ele é preenchido com o máximo quando ainda é nulo (ficha nova), acompanha o novo máximo quando a ficha estava cheia (12/12 → 14/14 ao subir a Constituição na criação) e só é rebaixado quando passa do novo máximo. Abrir a ficha, inclusive durante um combate do Maddox, não altera o dano gravado; com dano, trocar de classe ou de Constituição muda o máximo e mantém o número do PV atual (decisão do dono: 12/30 → 12/24). O hook `useSheetMentionSync` tem teste próprio (`tests/frontend/character-sheets/use-sheet-mention-sync.test.tsx`) garantindo que o patch não leva `hpCurrent` com dano.

### Maestrias de arma (`weaponMasteries`, DND-49)
A ficha guarda `weaponMasteries: [{ catalogItemId, mastery }]` (chaves `nick | vex | sap | topple | graze | push | slow | cleave`): as
armas do catálogo cuja maestria o personagem usa, no limite da classe. Quem grava é o Agente Maddox (consolidação da entrevista e
preparação do combate, com fonte no catálogo); não há edição no editor da ficha. Detalhes em `aicontext/modules/maddox.md` (seção DND-49).

### Fluxo de subir nível no cabeçalho (servidor, DND-56)
A ficha mostra a tabela de progressão da classe abaixo do escudo de Classe de Armadura (popover com `ClassProgressionTable`). Em modo editável, abaixo de XP aparece o botão `Subir de nível` (cor `colors.rarity.uncommon`), indisponível no nível 20. A XP é numérica (`experience: Number`, migração `sheet-experience-number` converte o texto antigo) e o cabeçalho mostra quanto falta para o próximo nível pela tabela do D&D 2024 (`XP_BY_LEVEL`/`xpToNextLevel` em `utils/sheet-rules.ts`).

A subida é feita pelo motor do servidor em `src/features/character-sheets/level-up/`, usado igualmente pelo wizard e pelo Personagem Opex do Maddox:

- `level-up-options.ts` (`buildLevelUpOptions`): opções do próximo nível pelo catálogo — dado de vida e média (`ceil(lados/2) + CON`, a mesma `averageHpGain` do wizard antigo), subclasse no nível em que a classe a oferece (o traço de subclasse do catálogo, não o nível 3 fixo), talento ou melhoria de atributo pelo nível em que a classe dá o traço (`featSlots`), traços novos da classe/subclasse/raça, magias e truques pela `progressionTable` (quantidade nova, círculo máximo, lista da classe sem as conhecidas), espaços e recursos que mudam. A troca de uma magia conhecida só aparece quando o resolvedor (Maddox, `server/spell-swap.ts`, cacheado por classe em `maddox_spell_swap_rules`) lê permissão nos traços de conjuração.
  As menções dos traços novos entram por `appendMentionParagraphs` (`utils/sheet-rules.ts`, pura: uma menção por parágrafo, sem repetir as que o campo já cita), com a mesma saída do sync do navegador. O motor é só servidor e nunca importa de `utils/mention-sync.ts` (`"use client"`): no bundle do Next essa chamada lança "Attempted to call … from the server" (o teste `tests/backend/server-client-boundary.test.ts` barra a regressão).
- `level-up-apply.ts` (`applyLevelUp`): valida as escolhas (`level-up-schemas.ts`, mensagens em pt-BR por `LevelUpError`) e grava nível, PV máximo (CON maior pela melhoria sobe também os níveis anteriores) e PV atual, que sobe o mesmo tanto que o máximo, preservando o dano (`levelUpHpCurrent`, DND-64: nulo continua nulo, 0 continua 0; antes/depois do PV atual vão na auditoria), subclasse (menção + `subclassRef`), talento em `featuresNotes` com os atributos, traços nas notas, magias/truques (`CharacterSpell`, ataque automático de truque de dano), espaços e cargas. Auditoria `FichaPersonagem` e `publishSheetPatched`. O dado da rolagem vem da tela; para o Opex, é rolado no servidor.
- `level-up-service.ts`: `GET|POST /api/character-sheets/[id]/level-up` (e a mesma rota no Owlbear). Ficha de campanha Maddox com nível só sobe com a subida pendente da campanha (`campaign.stepId`); o PATCH da ficha recusa `level` (e `experience` no modo Experiência) com `campaignPatchRefusal`. Ficha fora de campanha sobe livre.

O wizard (`components/level-up/level-up-wizard.tsx`) só junta escolhas (`level-up-form.ts`) e mostra o erro do servidor. Etapas: PV (média ou rolagem com `HpDicePanel`; nenhuma vem marcada, o preview mostra `PV -> ?` e o Confirmar exige a escolha: pedido do dono na DND-64, porque com a média pré-marcada o jogador na mesa do Maddox não percebia que podia rolar), subclasse, talento/melhoria (+2 ou +1/+1 com teto), traços (cards `TraitPreview`), magias e truques (com a troca opcional), recursos e espaços. `LevelUpBanner` + `useAutoOpenLevelUp` (uma vez por subida, `sessionStorage`) ficam na ficha e na mesa do Maddox.

### Configuração de Classe de Armadura
O escudo de Classe de Armadura no cabeçalho exibe uma engrenagem no lugar do antigo input direto de bônus. A engrenagem abre um modal glass com a lista de **bônus de CA nomeados** (`armorClassBonuses`, DND-66: `ArmorClassBonusesEditor`) e as opções de `Defesa sem Armadura`.

`armorClassBonuses[]` (`utils/armor-class-bonuses.ts`, módulo puro): cada bônus tem `id`, `name` (único por ficha, sem acento/caixa), `value` (−10 a +10, ≠ 0), `origin` (`spell|item|feat|situation|other`), `duration` (`permanent`, `rounds`, `combat`, `concentration`, `short-rest`, `long-rest`, `moment`), `source?`, `campaignId?` e `addedBy` (`player|maddox`). O total soma todos (`getArmorClass(..., namedBonuses)`), e o tooltip mostra cada um pelo nome. No modal, o jogador adiciona/remove (durações permanente, descanso e momento; as de combate só o Maddox grava). O PATCH valida com `armorClassBonusListSchema` (máx. 20, nomes únicos). O antigo `armorClassBonus` (número) foi migrado para "Bônus manual" (permanente) pela migração `sheet-armor-class-bonuses` (idempotente pelo filtro, sem marca: ficha antiga devolvida por retrato do Maddox é convertida no boot seguinte). `computeSheetArmorClassCalc` devolve a conta com as parcelas. Vencimento automático e ferramentas do Maddox: seção DND-66 de `aicontext/modules/maddox.md`.

`checkEffects[]` (DND-69, `Mixed`, sem edição na tela da ficha nem no PATCH): efeitos que somam dados aos testes pedidos pelo
Maddox (Orientação +1d4), gravados e encerrados só pelo servidor do Maddox. Regra em `aicontext/modules/maddox.md` › "Efeitos de teste".

`unarmoredDefense` guarda `{ enabled, base, attributes }`, com base padrão `10` e lista de atributos opcionais. Quando ativo e nenhuma armadura base está equipada, o cálculo usa a base configurada, mantém o modificador de Destreza normal e soma o modificador de todos os atributos escolhidos. Quando uma armadura base está equipada, a Defesa sem Armadura é ignorada e a armadura prevalece, mas os bônus nomeados (`armorClassBonuses`) e os bônus de itens continuam sendo aplicados.

Ao abrir o modal glass de subir nível, o cabeçalho faz preview de `nível atual -> próximo nível`, `PV máximo atual -> novo PV máximo` e das traits novas da classe, subclasse e raça que entram exatamente no novo nível usando cards de preview de trait consistentes com o restante da interface. O ganho pela média usa `ceil(dado de vida / 2) + modificador de Constituição` e precisa ser escolhido explicitamente; o usuário também pode clicar em um botão dedicado com `GlassDiceValue` para abrir um `DiceRollerPanel` fixo em `1dX + CON`; a abertura/fechamento é animada e, após a rolagem, o painel fecha mantendo o resultado aplicado ao preview.

O modal também lista mudanças de totais em `resourceCharges`, quando houver, e exige escolhas obrigatórias de progressão: no nível 3, uma `Subclasse` filtrada pela classe atual; no nível 4, um `Talento`. Ao confirmar, o fluxo persiste `level` e `hpMax`; se subir para o nível 3, também salva a subclasse escolhida, e se subir para o nível 4, anexa o talento selecionado em `featuresNotes`. O sincronizador existente continua responsável por inserir traits, recalcular derivados e refletir recursos após a mudança de nível.

### Imagem e biografia da ficha
A ficha usa `photo` como imagem principal do personagem. No cabeçalho editável, `GlassImageUploader` salva, remove e sempre oferece a ação de gerar com IA para o retrato, usando como contexto apenas os campos atualmente expostos relevantes para visual (`name`, `class`, `subclass`, `race`, `origin`, `level`, `size`, `appearance`, `history`) e também a lista de itens marcados como `equipped`; `notes` e `notePages` são enviados como `undefined` para não influenciarem o retrato. A URL proxy `/api/upload?key=...` gerada pela IA é persistida imediatamente no auto-save da ficha. O fluxo não envia mais campos antigos de aparência/personalidade que não aparecem na UI ativa da ficha. Quando já existe uma foto, o cabeçalho editável também mostra o botão `Ver foto`, que abre a imagem ampliada no mesmo viewer do `GlassImage`. Em modo somente leitura, `GlassImage` exibe a imagem sem controles de upload. Os cards de `Minhas Fichas` também mostram `photo` na coluna visual à esquerda e permitem ampliar a imagem sem propagar o clique para abrir a ficha.

A área de texto livre da ficha possui `appearance` para Aparência, `history` para História e um sistema paginado de Notas. Aparência e História ficam na primeira linha do container; Notas fica em uma linha própria abaixo, ocupando a largura total. A primeira página de Notas é sempre o campo legado `notes`, preservando compatibilidade com fichas antigas e integrações existentes. Páginas adicionais ficam em `notePages`, uma lista de páginas com `id`, `content`, `createdAt` e `updatedAt`. A UI de notas usa navegação por setas, botão `+` para criar páginas extras e transições com `framer-motion`; em modo somente leitura, a navegação continua disponível, mas criação e edição ficam bloqueadas.

Alterações em `notes` ou `notePages` usam o patch normal da ficha e continuam sincronizadas em outras abas/sessões pelo evento realtime existente `sheet.patched`, que publica o snapshot completo da ficha.

Ao sincronizar páginas extras de notas, páginas vazias são descartadas automaticamente. A primeira página (`notes`) nunca é removida, mesmo quando estiver vazia.

### Lista admin com foto e nível
Na listagem administrativa de fichas, o bloco do personagem usa `GlassImage` com `photo` quando a ficha possui imagem, e o subtítulo abaixo do nome mostra o nível do personagem em vez de texto de avatar ausente. O clique na imagem preserva a ampliação do `GlassImage` sem propagar para a navegação do card/linha da ficha.

A rota `/sheets` é protegida por guard server-side usando `getCurrentUserFromDb`, evitando redirects client-side prematuros enquanto `/api/auth/session` ainda está carregando. A listagem administrativa usa um único componente responsivo de cards com `useInfiniteAdminSheets` em todos os tamanhos de tela, sem bifurcar por `useIsMobile`; os cards reutilizam `GlassSheetCard` em variante admin, sem ação de exclusão, e o carregamento incremental usa `InfiniteScrollSentinel`.

### Métricas de uso no dashboard
O dashboard usa `GET /api/stats/entity-usage?entityType=...` para exibir uso real de entidades em vez de crescimento temporal nos cards do catálogo. A rota deriva uso em fichas a partir de `classRef`, `raceRef`, `originRef`, `catalogSpellId`, `catalogFeatId`, `catalogTraitId`, `catalogItemId` e `resourceCharges.source.entityType`, retornando `{ active, usage }` para preservar o contrato visual do `EntityCard`.

## Exaustão e descanso (DND-58)

- Campo `exhaustion` (0–6, padrão 0) no model, nos tipos e no `PatchSheetSchema` (`z.number().int().min(0).max(6)`). A linha
  "Exaustão" fica no card "Dado de Vida / Salvaguarda Contra Morte" (`sheet-header.tsx`, 6 marcadores; clicar no nível atual desce um).
  Na mesa Maddox, cada nível tira 2 de todo teste de d20 e o nível 6 mata o personagem (ver `aicontext/modules/maddox.md`).
  O PATCH que grava `exhaustion` 6 (`patchSheet`/`patchSheetWithAccess`) também mata o personagem de campanha Maddox ligado à ficha.
- A ficha **não tem mais descanso longo**: o botão, o hook `use-long-rest`, `useTriggerLongRest`/`triggerLongRest`,
  `applyLongRest`/`applyLongRestWithAccess` e as rotas `POST /api/character-sheets/[id]/long-rest` e
  `POST /api/owlbear/character-sheets/[id]/long-rest` foram removidos. O descanso é conduzido pelo Maddox (`start_rest`).

## Regras dos métodos de atributos

`src/features/character-sheets/utils/ability-score-rules.ts` (módulo puro, sem "use client") concentra o conjunto padrão
(15, 14, 13, 12, 10, 8), a compra de pontos (27 pontos, 8–15, `POINT_BUY_COSTS`) e a rolagem (4d6 descartando o menor; a sexta
pontuação é 72 − a soma das cinco). `assisted-creation.ts` reexporta essas funções para a criação assistida, e a entrevista de
personagem do Maddox as usa no servidor. O `PointBuyControls` (`components/point-buy-controls.tsx`) é compartilhado pelo modal de
criação assistida e pelo card de atributos do Maddox.

## Regras puras da ficha (`utils/sheet-rules.ts`)

Módulo sem DOM e sem "use client", usado pela ficha no navegador e pelo servidor (a ficha montada pela entrevista do Maddox):
menções (`buildMentionHtml`, `parseMentionsFromHtml` — mesmo resultado do `extractMentionsFromHtml` com DOMParser —,
`collectTraitMentionsUpTo`), `mapSpellSlotsForLevel`, `mapHitDiceToSheetHitDice`, `mapCatalogAttributeToSheetAttribute`,
`getLevelOneHpMax`, `averageHpGain` (média do assistente de subir de nível: ⌈lados/2⌉ + CON, mínimo 1), `rolledHpGain`,
`resolveCatalogItemType`, `buildWeaponAttackAutofill`, `buildSpellAttackAutofill` e as cargas (`buildBoundResourceCharge`,
`resolveChargesTotal`). `mention-sync.ts`, `attack-autofill.ts`, `resource-charges.ts`, o hook `use-sheet-mention-sync.ts` e o
cabeçalho (subir de nível) reexportam/usam daqui, para a regra existir em um lugar só.
