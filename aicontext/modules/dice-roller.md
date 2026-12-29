# Modulo: Dice Roller

[Campanhas com mestre humano](campaign-dice.md) usam `rollDice` diretamente no servidor e uma `mountSharedSurface` por mapa publicado. A opção `table` ativa escala e acabamento da mesa. A preparação usa `mountPreview` em outro motor do pool: `standby()` limparia os grupos em andamento. `DiceFactory.create` cria somente os modelos da cena local, sem registrar corpos, tocar sons ou sortear. As transições por unidade usam quadros sob demanda; o modo reduzido aplica logo a posição final. Ao desmontar, cancelar o quadro, remover modelos, liberar materiais individuais e restaurar o tema. Geometrias e texturas pertencem ao motor; contexto perdido invalida a instância.

`resolveDiceAppearance` usa luminância sRGB e escolhe preto/branco para contraste nominal mínimo de 4,5:1. O Lambersond fornece o material base; `matte` aplica acabamento opaco de luz difusa em espaço de câmera apenas nos materiais da mesa. O cache distingue versão, cor e numeração. A barra usa máscaras de corpo, sombra e algarismos em `public/dice/engine/`. Para regenerar após mudar a pose ou atualizar o Lambersond, execute `node dev/campaign-maps/dice-thumbnails.cjs` com Playwright, Chromium e esbuild do laboratório. O gerador renderiza cada modelo sobre fundo transparente com duas cores de inscrição e extrai a diferença. O botão d100 combina os modelos de dezenas e unidades.

## Objetivo

O dice roller fornece rolagens manuais e originadas de ficha/Owlbear com resultado autoritativo no backend e visualizacao 3D no frontend.

## Arquitetura

- `src/features/dice-roller/server/dice-engine.ts` calcula resultados oficiais, aplica modificador, vantagem/desvantagem e overrides.
- `src/app/api/dice/rolls/route.ts` expoe a rolagem geral e exige `diceSessionId` para usuarios anonimos.
- `src/features/dice-roller/components/dice-roller-panel.tsx` monta a UI, chama a API e passa o resultado para a stage visual.
- `components/dice-visual-stage.tsx` usa `hooks/use-dice-surface.ts` e `visual/shared-surface.ts`. O motor do site é `@lambersond/3d-dice-engine` 0.4.0, carregado dinamicamente no cliente.
- `src/features/dice-roller/dice-box-notation.ts` converte `DiceRollResponse` em notacao predeterminada da lib.

## Regras De Resultado

- O backend e sempre a fonte oficial do resultado.
- A Dice Box nao recalcula total nem substitui resultado do servidor.
- A stage 3D usa notacao com `@`, por exemplo `1d20@14` ou `1d20+1d20@18,7`, apenas para rolagens oficiais.
- Rolagens oficiais usam boost moderado `!!` na notacao da Dice Box para prolongar a animacao visual.
- Antes de rolar, a stage renderiza meshes estaticos da propria Dice Box usando a face maxima de cada dado; standby nao chama `box.roll`.
- O standby cria os meshes sem iniciar `animateThrow` e alinha a normal de cada face máxima por quaternion (base no d4).
- Depois de fixar a face maxima, o standby reposiciona os meshes em grade estatica da esquerda para a direita, quebrando linha quando necessario.
- Os assets de textura necessarios da Dice Box ficam em `public/textures/` para atender ao `assetPath: "/"` usado pela lib.
- **Preload global e pool de motores (DND-61):** o `DiceBoxPreloader` do root layout (`src/app/layout.tsx`) aquece os motores `DiceBox` em background no boot do app inteiro (site e Owlbear), e os palcos reaproveitam os motores já aquecidos de um pool. Detalhes na seção "Preload global e pool de motores 3D".
- Ao voltar para standby depois de uma rolagem, a stage limpa o canvas 3D anterior sem iniciar nova fisica/animacao.
- A Dice Box usa `baseScale: 67` para manter os dados menores dentro da janela do roller.
- Vantagem/desvantagem em `1d20` renderiza dois d20 visuais com papeis `kept` e `discarded`.
- DND-69: o motor aplica vantagem/desvantagem quando há um **d20 principal** (`hasPrimaryD20` em `dice-utils.ts`: o primeiro termo
  é 1d20 e nenhum outro termo é d20), então `1d20 + 1d4` com vantagem rola dois d20 e o d4 (visual: `kept`, `discarded` e os
  extras). O painel manual segue só com 1d20 exato; com `primaryD20Mode` (o teste do Maddox com Orientação) o painel mantém o modo
  e o crítico vale no d20 principal (`getDiceCriticalState(result, { primaryD20: true })`).
- `expandVisualResult` expande o d100 em dois d10 lógicos. `physicalNotation` usa um mesh de dezenas e um de unidades (`1d100+1d10@40,2!!` para 42; `100,10` imprime 00 e 0). Agrupa tipos e valores juntos, pois os parsers juntam tipos não adjacentes. O resumo exibe 1 a 100.
- Falhas de WebGL ou inicializacao da lib mostram mensagem na stage, mas nao bloqueiam o resumo numerico da rolagem.

## Testes

- Testes frontend do roller ficam em `tests/frontend/dice-roller/`.
- Use `happy-dom` e o loader falso do pool nos testes de componente. Para a superfície, injete um `Lease` falso. Não importe Three/Cannon reais nos testes.
- Cubra helpers puros de notacao separadamente para preservar regras como vantagem e `d100`.
- Testes backend de motor e rotas ficam em `tests/backend/dice/` e devem continuar autoritativos para regras de jogo.

## Features

### Owlbear shared dice tab and player-targeted overrides
Quando o roller roda dentro da action do Owlbear, a request pode enviar `owlbearPlayerId` para que overrides sejam resolvidos pelo identificador tecnico do jogador, em vez de depender apenas de `userId`, `diceSessionId` ou do nome visivel na sala. O contrato global `window.diceResult` aceita tanto a assinatura antiga (`diceResult.min("d20", 20)`) quanto a assinatura direcionada por jogador (`diceResult.min("player-id", "d20", 20)`), e dentro do Owlbear a assinatura curta passa a mirar o proprio `playerId` atual da sala.

### Owlbear embedded panel reuse
`src/features/dice-roller/components/dice-roller-panel.tsx` pode ser usado tanto no modal do site quanto embutido em outras superficies, aceitando contexto opcional de rolagem Owlbear, callback de sucesso e replay de resultado remoto. Isso permite que a mesma UI base alimente a nova aba compartilhada sem duplicar a logica principal do roller.

### Rolagem feita por outro serviço (testes do Maddox)
O `DiceRollerPanel` aceita `rollRequest` (função que faz a rolagem oficial; padrão `requestDiceRoll` → `/api/dice/rolls`), `rollButtonLabel` (padrão `JOGAR`) e `hideRollButton` (só repete um resultado externo via `externalResult`). Os testes pedidos pelo Maddox (Maddox 5) usam o painel com `hideConfigurationControls`, o botão "Rolar" e `rollRequest` apontando para a rota da campanha, que rola no servidor com `rollGeneralDice` (o cliente não envia dado nem modificador); os outros jogadores recebem a rolagem pelo stream da mesa e o painel repete a animação sem botão. Detalhes em `maddox.md` › "Fichas e testes (Maddox 5)". Props opcionais de aparência (sem elas, o painel é o de sempre): `appearance="inline"` (sem o cartão de vidro, o gradiente, o padding e o `DiceResultSummary`), `stageVariant="bare"` e `stageSize="compact"` (repassados ao `DiceVisualStage` como `variant`/`size`: só a tela do 3D, sem moldura, brilhos, selo de crítico nem etiquetas, em 240×190), `stageVisibility="roll"` (o palco só existe durante uma rolagem ou com um resultado, local ou externo) com `stageHideDelayMs` (o palco sai com `AnimatePresence` N ms depois do fim da animação e não volta para aquele resultado), `rollButtonClassName` (botão pequeno), `onRollSettled` (fim da animação de qualquer rolagem; `onRollResolved` continua avisando só as locais) e `onStageHidden` (o palco daquele resultado terminou de sair). O card do teste da mesa do Maddox usa todas. O destaque animado do crítico (brilho radial, gradiente cônico girando e borda pulsando, `CRITICAL_STAGE_CONFIG` com as cores e o selo) fica em `components/critical-highlight.tsx` (`CriticalHighlight`, `criticalBoxShadow`), usado pelo palco com moldura e pelo card do teste do Maddox. A entrevista de personagem do Maddox também usa o painel (4d6, "Rolar 4d6") com `rollRequest` para `POST …/interviews/character/ability-scores/roll`, que rola os atributos no servidor (`maddox.md` › "Atributos na entrevista de personagem").

### HP dice panel reuse
`src/features/dice-roller/components/hp-dice-panel.tsx` encapsula o `DiceRollerPanel` com preset travado e sem controles de configuração para rolagens de pontos de vida. `src/features/dice-roller/utils/hp-dice.ts` parseia fórmulas simples como `2d8 + 2`, agrega termos por dado e separa modificador fixo. O modal de subir nível da ficha e a aba `NPCs` do Owlbear usam esse componente para evitar duas implementações de rolagem de PV.

### Dice panel responsive controls layout
O painel usa uma grade de 4 colunas em `Adicionar dados`. Em superficies largas, `Combinação` e `Modificador` compartilham uma linha responsiva; as linhas de combinacao seguem o padrao do controle numerico, com remover/adicionar nas pontas e o valor centralizado. O botao principal de rolagem usa o label `JOGAR` quando esta disponivel e preserva `Rolando...` durante a execucao.

### Dice sound effects and physics tuning
O rolar de dados 3D utiliza efeitos sonoros do pacote original (copiados para `public/sounds/` e servidos no root). A física dos dados foi ajustada para proporcionar maior dinamismo e consistência: a força de arremesso (`strength`) foi configurada em `2.0` e a gravidade (`gravity_multiplier`) reduzida para `280`. Além disso, o método `startClickThrow` foi sobrescrito para garantir que a coordenada de destino (`t`) seja posicionada de forma angular a uma distância mínima de 75% da dimensão máxima da tela, evitando lançamentos "fracos" ou muito próximos do centro da tela.

### Lançamentos independentes e reutilização na T08 (DND-90)

Sem override aplicável ao d20 principal, `rollDice` sorteia duas vezes em [1,20] e guarda máximo/mínimo e descartado (inclusive empate). Só um override do principal fixa o mantido e condiciona o descartado. Um override de d4 continua disponível para o primeiro d4. O teste exaustivo percorre os 400 pares por modo.

O botão mantém a folga de 500 ms depois da resposta e o limite de 1 s de bloqueio da animação. `pendingRolls` inclui todos os resultados ainda em animação. O painel deduplica por `rollId`, publica as criações locais imediatamente e avisa cada conclusão; só a mais recente revela o resumo. O palco padrão ocupa a largura disponível; o compacto sugere 240×190 limitado pelo pai. No painel cada grupo sai 5 s após resolver, ou antes se o consumidor desmontar o palco.

Para a T08, monte `mountSharedSurface(host, { settled, error })` uma vez em um elemento posicionado, com dimensões dadas pelo pai e `pointer-events: none`. Passe `surface.roll(resultadoOficial, { color: "#287cff", dwellMs: 5000 })` para cada evento recebido, sem chamar a API de rolagem novamente. Sem `dwellMs`, retire com `remove(rollId)`; para repetir explicitamente, retire antes de reapresentar. `clear()` cancela todos e `dispose()` desconecta o observador e libera a instância. Cabe ao consumidor mostrar o número mesmo se `settled` vier sem faces. Rejeição ou timeout da animação (7,5 s desde a entrega à superfície; laboratório: 30 s) retira só os corpos daquele `rollId` e emite `settled` sem faces uma única vez. Falha de inicialização ou perda de contexto invalida o motor inteiro. A recuperação não sorteia dados.

O Lambersond adiciona cada dado à cena antes de chamar `onSpawned`. Se a criação falhar no meio, o adaptador identifica os novos meshes por referência em `diceList` antes de liberar a fila de criação. Assim, a retirada do lote incompleto preserva os dados dos outros lançamentos.

`visual/adapters.ts` serializa apenas tema e criação, guarda referências de meshes por grupo e usa `removal.style = none` para controlar a retirada. Confere a face real ao repousar e reorienta divergências antes do callback. `placement.ts` procura uma posição livre próxima quando grupos isolados se sobrepõem. O `ResizeObserver` preserva as paredes durante a trajetória pré-calculada e reencaixa os corpos no repouso. Rever esses internals ao atualizar o fork.

`/dados/laboratorio` é público, usa `requestDiceRoll` com a sessão de visitante, e carrega os candidatos isolados do pool. O modo Comparar distribui a mesma resposta aos três motores. A rota fica em `src/app/dados/`, fora de `(dashboard)`, e por isso tem `layout.tsx` próprio com `<ViewAsBanner />` (exigido por `tests/frontend/perfix/view-as-banner-placement.test.tsx` para toda rota fora do dashboard). Ver `docs/dice-roller/benchmark-dnd-90.md`.

### Indicador de preparação e início da animação (DND-48)
O indicador `dice-loading-ellipsis` só aparece na preparação do motor ou na espera da resposta, sem cobrir a animação. Com `stageVisibility="roll"` e `stageHideDelayMs`, o painel espera todas as conclusões antes de programar a saída. `onStageHidden(result)` avisa ao fim da saída (`AnimatePresence onExitComplete`); os cards de combate do Maddox esperam esse aviso para liberar o passo.

### Delayed result display until animation completes
O resumo do resultado numérico (`DiceResultSummary`), os destaques de sucesso ou falha crítica (incluindo cores e banners na stage visual), bem como os valores numéricos exibidos nos chips individuais de dados na base da stage, permanecem ocultos/inativos durante o período em que a animação 3D dos dados está rodando. Eles só aparecem/são ativados assim que a promessa da animação de rolagem do ThreeJS se resolve, garantindo sincronia entre o visual 3D e a exibição textual dos dados. O callback `onRollResolved` permanece postergado até a conclusão da animação para consumidores visuais, enquanto `onRollCreated` é emitido imediatamente após a resposta autoritativa da API e alimenta o histórico compartilhado do Owlbear sem depender do stage. Se o visual 3D falhar ou estiver indisponível, os resultados visuais e `onRollResolved` são revelados/executados imediatamente como fallback.

### Multitasking window refactoring (GlassWindow integration)
O dice roller foi refatorado de um modal convencional para uma janela flutuante e interativa (`GlassWindow`) perfeitamente integrada ao gerenciador de janelas global (`WindowProvider`). O gerenciador foi estendido para suportar IDs customizados e "upserts": ao tentar abrir um painel de dados com o ID `"dice-roller"` que já está aberto (por exemplo, ao clicar em outro preset de dado ou abrir pelo FAB), o gerenciador atualiza seu conteúdo e preset, restaura-o caso esteja minimizado e traz a janela para o topo, sem duplicar o elemento visual na tela. A janela do roller oferece suporte completo para redimensionamento manual, arraste até as quatro bordas da tela, inclusive por cima do header, e maximizar em tela inteira (DND-163; camadas e limites em "Janelas glass" de `aicontext/use-componentes-ui.md`) e minimização para a barra de tarefas global. A janela inicializa com tamanho compacto (`width: min(400px, 90vw)` e `height: min(620px, 85vh)`) e possui limite mínimo de redimensionamento em `400px` de largura, com a stage 3D de dados limitada a no mínimo `350px` de largura.

### Responsive container query layout
O painel do roller (`DiceRollerPanel`) monitora sua própria largura de contêiner usando um `ResizeObserver`. Se a largura do contêiner for menor que `800px` (como no tamanho padrão inicial ou quando o usuário redimensiona a janela para dimensões mais estreitas), os controles de seleção e modificadores são empilhados verticalmente abaixo da stage 3D e do resumo de resultados. Se o contêiner for mais largo que `800px`, os elementos mudam dinamicamente para um layout de duas colunas lado a lado.

### Preload global e pool de motores 3D (DND-61)
Fonte: `src/features/dice-roller/dice-box-loader.ts`.

- **Boot:** `DiceBoxPreloader` (`components/dice-box-preloader.tsx`) fica montado em `src/app/layout.tsx` e chama `preloadDiceBoxAssets()` uma vez por documento, o que cobre `(dashboard)`, `owlbear/*` e as outras rotas. Nem o `DiceRollerProvider` nem as superfícies do Owlbear chamam o preload por conta própria.
- **Agendamento:** o aquecimento espera o `load` da página, depois `DICE_BOX_PRELOAD_DELAY_MS` (1500 ms) e então um `requestIdleCallback` com `timeout: DICE_BOX_IDLE_TIMEOUT_MS` (2000 ms; sem a API, cai num `setTimeout`). Assim ele não disputa as requisições iniciais.
- **Ordem:** aquece um motor (o que baixa módulo, Three, Cannon WASM, texturas e sons) e, em outro idle, o de reserva. Nunca roda dois `initialize` ao mesmo tempo.
- **Quando não roda:** chamadas repetidas não agendam outra vez. O preload fica desligado no servidor, nos testes (`__DNDICAS_DICE_BOX_LOADER__`) e na entrada direta pelo laboratório.
- **Pool:** guarda motores parados (fora da tela, 450×260), motores aquecendo e motores em uso.
  - O alvo é `DICE_BOX_WARM_TARGET = 2` motores parados ou aquecendo.
  - O teto é `DICE_BOX_MAX_IDLE = 2` motores parados.
- **`acquireWarmDiceBox()` (síncrona):** tira um motor parado ou devolve `null`.
- **`getSharedDiceBox()`:** busca nesta ordem e, em todos os casos, agenda a reposição da reserva em idle:
  1. um motor parado;
  2. um motor que está aquecendo (pega a mesma promise, sem criar outro);
  3. um motor criado **na hora**, sem esperar o idle.
- **`releaseSharedDiceBox()`:** limpa os dados, devolve o container ao `body` fora da tela e põe o motor de volta no pool. Liberar duas vezes não o duplica. Acima do teto, o motor é descartado (`renderer.dispose`/`forceContextLoss` quando existem, mais `container.remove()`) para não acumular contextos WebGL.
- **Palco:** `useDiceSurface` adquire e redimensiona o motor quente em `useLayoutEffect`, antes da primeira pintura. Sem motor quente, usa `getSharedDiceBox()` assíncrono. Motores ocupados ao desmontar ou com contexto perdido são descartados.
- **Superfície sob demanda (DND-205):** `mountSharedSurface` aceita `idleMs`: pega o motor na primeira rolagem e o devolve depois desse tempo vazio. `rest()` descarta o motor parado, `conclude()` revela tudo o que está no ar, e `roll(..., { economic: true })` tira as sombras. O motor volta ao pool com sombras e cores originais. Só a [mesa](campaign-dice.md) usa isso; sem as opções, FAB, Maddox, Owlbear e laboratório seguem como antes.
- **Quando o "..." (`dice-loading-ellipsis`) ainda aparece:**
  - enquanto o painel espera a resposta do servidor (`awaitingResult`; mantido por decisão do DND-61, cobre a latência da requisição);
  - quando o usuário rola antes de o preload do boot terminar;
  - quando há mais de 2 superfícies com palco ao mesmo tempo (a terceira cria um motor na hora, já com módulo e assets em cache);
- **Testes:** `tests/frontend/dice-roller/dice-box-preloader.test.tsx` garante que o `DiceBoxPreloader` agenda o aquecimento uma vez e que o boot constrói os 2 motores. Os testes usam o loader falso (`__DNDICAS_DICE_BOX_LOADER__`) e chamam `resetDiceBoxPoolForTests()` no `beforeEach`/`afterEach`.
  - O reset sobe uma geração: motor de um teste anterior que termina de aquecer ou é liberado depois é descartado, nunca volta ao pool.
  - Com o loader falso, a reposição automática fica desligada (`resetDiceBoxPoolForTests({ autoReplenish: true })` liga).
  - `warmDiceBoxPool(n)` aquece o pool de forma explícita e `getDiceBoxPoolStats()` expõe as contagens.

### CLI TUI de gerenciamento de overrides (scripts/dice-override-cli.ts)
Script de terminal interativo para criar e consultar dice overrides diretamente, sem precisar do browser. Conecta ao MongoDB via Mongoose (igual ao `search-cli.ts`) e usa `terminal-kit` para renderizar duas colunas permanentes:

- **Coluna esquerda**: fluxo de criação de overrides por jogador
  - `player-list`: lista de jogadores armazenados em memória durante a sessão. `Ctrl+N` adiciona um jogador (name + owlbear player ID).
  - `method-list`: após selecionar um jogador, escolhe o método: `min`, `max`, `range`, `exact`, `clear` ou `list`.
  - `param-dice`: seleção do dado (d4–d100), pré-selecionado em d20.
  - `param-value`: input numérico do valor (dois campos sequenciais para `range`).
  - `confirm-clear`: confirmação antes de remover overrides.
  - `ESC` em qualquer tela volta à etapa anterior.

- **Coluna direita**: todos os overrides ativos no banco (`DiceRollOverride.find({})`), agrupados por `targetId`, com nome legível quando o player está em memória. Auto-refresh a cada 5s e `Ctrl+R` manual. Ao persistir ou limpar um override, a lista é atualizada imediatamente sem aguardar o próximo ciclo.

- O `DiceTarget` gerado é sempre `{ scope: 'owlbear', targetId: 'player:<id>' }`, compatível com a assinatura do `window.diceResult` no browser.

- Executar com: `pnpm dice-override-cli`

## Botão flutuante (DND-20)

O `DiceRollerFab` fica no grupo de botões flutuantes do canto inferior direito (`GlobalFabGroup`), reordenável por arraste junto com o Agente Opex e a Busca; ordem padrão **Dados → Agente Opex → Busca**, salva no `localStorage` (`dndicas:fab-order`). Não aparece no Owlbear (SDK disponível ou catálogo embutido via `useIsOwlbearCatalogEmbed`). Regras completas em [use-componentes-ui.md › Layout do app](../use-componentes-ui.md#layout-do-app-header-translúcido-e-botões-flutuantes-dnd-20).

## Tooltip com a conta da rolagem (DND-47)

Todo total de rolagem exibido no app abre a conta completa em `DiceResultTooltip` (`components/dice-result-tooltip.tsx`). A conta é montada sem React em `dice-breakdown.ts` (`buildDiceBreakdown`):

- **Cabeçalho**: `label`, modo (Normal/Vantagem/Desvantagem), fórmula (`1d20 + 5`) e horário (`createdAt`, pt-BR).
- **Dados rolados**: uma linha por termo (`2d6 →`) com um chip por dado na cor do tipo (`diceColors`).
- **Vantagem/desvantagem**: com `selectedD20.discarded`, os dois d20 lado a lado — o mantido em verde ("mantido") e o descartado riscado ("descartado").
- **Modificadores**: linha `Dados (1d20)` com `diceTotal` e uma linha por parcela de `modifierParts` (nome, sinal e a cor do `CalcPart` da ficha). Sem parcelas, uma linha "Modificador ±N"; com modificador 0, "Sem modificador".
- **Total**: a conta explícita (`15 + 3 + 2 = 20`) e o total do servidor em destaque. Se `diceTotal + Σ parcelas` não bater com `total` (dado antigo), a diferença vira a linha "Ajuste do servidor": a conta sempre fecha.
- **Crítico**: selo "Sucesso crítico"/"Falha crítica" (padrão `getDiceCriticalState`; a prop `criticalState` sobrescreve, `null` esconde — ex.: dano).
- **4d6 dos atributos** (`dropLowest`, via `DiceRollerPanel resultDropLowest` → `DiceResultSummary dropLowest`): o menor dado aparece riscado e o tooltip mostra a pontuação sem ele.

Comportamento: Radix Popover controlado (âncora `span role="button" tabIndex=0`, conteúdo `role="tooltip"` com `aria-describedby` no gatilho enquanto aberto). Abre no hover do mouse (atraso de 120 ms), no foco por teclado e no Enter/Espaço; no toque, o tap alterna (o foco vindo do toque não abre sozinho) e tocar fora fecha; `Esc`, sair o mouse ou perder o foco fecham. Portal com `avoidCollisions` (troca de lado quando falta espaço), `z-[9999]` acima das janelas, largura `min(20rem, 90vw)`. Cada consumidor escolhe o `side` para não cobrir o botão "Rolar".

Onde é usado: `DiceResultSummary` (modal/FAB, Owlbear, PV da ficha e do Owlbear, atributos e PV da entrevista do Maddox, criação assistida), histórico da aba de dados do Owlbear (`history-total-tooltip-<id>`), `GameCheckCard` (`check-roll-total`), `CombatCards` (`combat-step-total` só quando o passo tem `roll` e `step.total === roll.total`; dano fixo sem dado não tem tooltip; `enemy-initiative-total`; `combat-roll-total`) e `LiveNpcRolls` (`live-roll-total`). O `ReplayDie` só anima: o resultado do replay aparece nesses pontos.

### Parcelas do modificador (`modifierParts`)

`DiceRollResponse.modifierParts?: DiceModifierPart[]` (`{ label, value, color? }`) é opcional: sem ele, a resposta é idêntica à anterior e o tooltip mostra "Modificador". Quem rola pode mandar `modifierParts` no `DiceRollRequest` (rota `/api/dice/rolls` valida com `DiceModifierPartSchema`: até 12, rótulo 1–60, inteiro −100…100) ou no `DiceRollPreset` (o painel repassa; o modificador digitado à mão descarta as parcelas do preset). O motor (`rollDice`) grava as parcelas passadas por `alignModifierParts(parts, modifier)`: tira as de valor 0 e, se a soma não bater com o modificador, acrescenta a diferença ("Outros" ou o rótulo do contexto) — a soma das parcelas é sempre igual a `modifier`. `partsFromCalc` converte o `CalcPart` da ficha (`"+3"`, `"−1"`). O parser da sala do Owlbear (`owlbear/sdk.ts`) preserva as parcelas válidas. O `HpDicePanel` aceita `modifierParts` (estabilizadas por conteúdo, para o preset não reiniciar o painel): a ficha manda "Constituição" ao subir de nível e o Owlbear manda "Constituição (pelos dados de vida)" no PV de NPC. As parcelas do Maddox estão em `maddox.md` › "Parcelas das rolagens (DND-47)".
