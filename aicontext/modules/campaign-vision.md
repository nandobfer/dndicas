# Iluminação e visão · DND-96

A [exploração persistente](campaign-exploration.md) reutiliza `rasterVisibility` para gravar o terreno observado. Preserve a separação entre a autorização atual e a lembrança ao modificar a iluminação ou os observadores. `empty` descreve a ausência de visão atual e ainda permite consultar lembranças.

Na soltura, a sala processa o encerramento do gesto depois do comando de movimento correspondente. Se houver nova perspectiva, ela substitui a prévia de luz. O observador conserva a posição autorizada de tokens ainda visíveis cuja revisão avançou até `TokenWorkspace` aplicar os recortes e sinalizar a revisão em `renderedTokens`. Um cancelamento sem comando continua imediato.

Se o mesmo jogador iniciar outro arraste durante a decodificação, `TableSession` mantém separadas a prévia em confirmação e a mais recente do novo gesto. `projected` usa a posição da revisão exibida. A luz do novo gesto aguarda a aplicação dos recortes oficiais pelo `TokenWorkspace`.

O cancelamento identifica o membro e a sessão do gesto. Se o jogador cancelar o segundo arraste, a limpeza de luz (`terrain-preview` vazio) invalida a luz seguinte, inclusive se ainda estiver decodificando. A posição e a luz da primeira soltura permanecem até a apresentação do quadro oficial.

Na sala, `gesturesSeen` guarda por destinatário a sessão do último gesto visível de cada membro. Se outra aba iniciar um arraste fora da visão desse destinatário, o quadro vazio encerra a sessão que ele viu. A publicação da perspectiva limpa esse registro para preservar a prévia em confirmação.

Na mesa publicada (DND-113), `TableSession` mantém a perspectiva apresentada durante a montagem de fragmentos da mesma sessão. `TerrainFrame` reaproveita máscaras por coordenada e conteúdo, decodifica os novos WebP e publica o quadro completo com desenhos e ocupantes. Cada geração invalida a preparação anterior. `mountVision` mantém os Canvas registrados e atualiza terreno e máscara na mesma passagem, cobrindo também os recortes removidos. Troca de observador e desconexão invalidam imagens e prévias; falha de decodificação protege a mesa e provoca reconexão.

## Edição

`campaigns.play`, campanha ativa e vínculo atual são pré-requisitos. Somente o proprietário com papel de mestre escreve luz, capacidades e ambiente ou solicita `observe`. A observação é local ao WebSocket e mantém a identidade original. O servidor confere o vínculo do jogador observado a cada projeção.

`vision/schema.ts` define `daylight` e `normal`. A cena antiga inicia em luz plena individual. `ambient` é opcional no grafo privado das barreiras: acompanha `base`, `draft`, `live`, `stamp`, cópia, exclusão e histórico. O comando publicado é `{kind:'vision',cmd:{action:'ambient',stamp,ambient}}`. Na preparação, o comando passa pelo mesmo serviço de barreiras. O merge é por campo e o editor de paredes preserva o ambiente. A revisão de tokens isolada não identifica uma perspectiva.

`light` e `sight` ficam no token. Alcances usam a unidade da cena, com `grid.size / grid.distance` mesmo sem grade; penumbra é uma extensão. Direção soma a rotação. A visão comum padrão alcança 60 unidades; `dark` vale zero até ser configurado. `suspended` interrompe a contribuição sem apagar os valores. `member` do NPC só vale enquanto coincidir com o delegado atual. Permitir movimento não concede visão. A união compartilhada usa fontes públicas elegíveis de membros vinculados, mesmo offline.

### Painel (DND-148)

`VisionTools` guarda no rascunho só os campos mexidos e aplica sobre o ambiente mais recente. **Aplicar** mantém o painel aberto. Se for recusado, o que mudou durante o envio continua no rascunho, e o resto é comparado com o ambiente mais recente, não com o do clique. Editar um campo nunca tira outro do rascunho. Com rascunho, **Ver como**, **Adicionar luz invisível** e a lista de fontes ficam desabilitados com o motivo escrito, porque saem do painel. Iluminação e névoa abrem num contêiner dentro do palco (`host`), ao lado da barra; não volte a usar portal no `body`.

## Projeção

`server/vision-projection.ts` usa vínculos em lote e segmentos sólidos da T12. `vision/geometry.ts` intersecta raios para pontos e limita os pixels de cada linha por semiplanos de sombra. `vision/perception.ts` resolve alcance, abertura, contribuição luminosa e visão no escuro. O centro determina a percepção do ocupante. O próprio personagem público fica identificável mesmo no escuro. Sem observadores, a região fica coberta.

O servidor conhece emissores privados e retorna ao jogador somente o efeito agregado. A máscara cobre inclusive ferramentas e seleção.

### Mapa inteiro e máscara de luz (DND-107)

Por decisão do dono, o arquivo do mapa (imagem ou vídeo) vai **inteiro** ao jogador por HTTP autorizado. Isso vale só para os pixels do mapa do andar em que ele está. Tokens, portas secretas, paredes, fontes de luz e notas continuam filtrados no servidor.

- **O que a sala envia:** `maskRaw` (`server/vision-raster.ts`) gera, por bloco de 256 px, a máscara `luz` ou `luz.escuro` em WebP. Na luz, RGB é o fator que multiplica o mapa e o alfa separa o que é visto (255) do que não é (0). `escuro` marca os pontos alcançados só pela visão no escuro, que perdem a cor. A máscara não tem nenhum pixel do mapa.
- **Compressão:** a luz viaja com perda (erro médio menor que 1 nível em 255) e o contorno é exato. Sem perda, os blocos ficavam bem maiores do que os recortes antigos.
- **No navegador:** `vision/light-mask.ts` (`shade`, `cut`) multiplica o mapa pela máscara com as operações do Canvas, por isso serve para imagem e para vídeo. `maskRaw` e `shade` fazem a mesma conta do recorte antigo: mude os dois juntos.
- **Vídeo:** cada quadro é redesenhado sob a mesma máscara. O servidor não calcula nada por quadro.

### Luz na tela do mestre (DND-121)

O mestre recebe o mapa original e compõe a luz no Canvas (ramo `graph` de `mountVision`, em `vision/renderer.ts`). A regra é a mesma do jogador: a luz **multiplica** o mapa, nunca soma cor por cima.

- **Ordem:** o slot `vision` é pintado logo depois de `terrain`. Grade, desenhos, tokens, portas e seleção ficam acima da luz, sempre nítidos.
- **Mistura única:** `vision/light-channels.ts` (`lightChannels`) soma cores, pesos e maior potência de cada ponto. A máscara do jogador (`server/vision-raster.ts`) e a luz do mestre (`masterTile`) usam essa mesma função. Dentro da luz, com intensidade parcial, penumbra ou várias fontes em qualquer ordem, os dois veem a mesma cor.
- **Piso (`masterFloor`):** fora das luzes, cada canal vale ao menos `ownerFloor` (0,42). O mestre distingue claro, penumbra e escuridão sem perder o mapa de vista. Dentro da luz vale o fator do jogador, mesmo abaixo do piso: uma luz fraca fica mais escura que o mapa em volta.
- **Orla:** o piso volta aos poucos onde a queda da luz (`falloff`, sem a intensidade) fica abaixo dele e, com penumbra curta ou zero, nos últimos 10% do raio (`rim`). Só nessa faixa o mestre vê mais claro que o jogador; sem ela, toda luz teria um anel escuro.
- **Composição:** a luz fica num Canvas que cobre só os blocos visíveis (256 px), aplicado uma vez por quadro com `multiply`. Só os blocos cujas luzes mudaram são recalculados; ao mover ou aproximar o mapa, `place` leva os prontos para o novo trecho. Sem fontes acesas, basta o piso; em luz plena branca, nada é pintado.
- **Tamanho do Canvas:** `surface` limita a área a 8 milhões de pixels e reduz a escala acima disso. O Safari do iOS não desenha Canvas com mais de 16.777.216 pixels, e o mapa pode ter 32 milhões: não crie um Canvas do tamanho do mapa aqui.
- **Desempenho:** `budget` limita os pontos calculados por quadro. Uma luz grande em movimento sai em resolução menor e é refinada quando para.
- **Contorno:** raio, abertura, direção, paredes e portas vêm de `field().raster()`, também usado na máscara do jogador.

`tests/frontend/campaigns/master-lighting.test.ts` compara o mestre com `perception().sample()` e fixa valores RGBA do que o jogador vê, anteriores à DND-121. Não recalcule esses valores para fazer o teste passar.

## Transporte

`server/realtime/vision-scene.ts` lê uma cena comum na transação de cada mudança espacial. Após o commit, a sala projeta o quadro e o combate para cada destinatário e revalida o acesso. As chaves dos recortes incluem apenas observadores, emissores e segmentos relevantes, além da luz ambiente efetiva. Desenhos isolados reutilizam a perspectiva confirmada. O campo `document` é opcional: sua ausência preserva o conjunto anterior; qualquer alteração do conjunto visível entrega um documento Yjs independente, inclusive para esvaziá-lo. `vision/reconciliation.ts` reúne os fragmentos antes da aplicação.

Somente conexões com projeção confirmada recebem gestos. O documento comum fica sem desenhos e a concessão proíbe coordenadas de Awareness. Cursores, gestos e finalizações passam pelo controlador. O Pusher não anuncia gestos de ferramentas e filtra prévias legadas de tokens por origem e destino. Em “Ver como”, combate e dados ficam suspensos e comandos recebem recusa explícita.

Antes de calcular a percepção, a sala compara por membro o ambiente, a grade, os observadores autorizados, os ocupantes no alcance, as luzes incidentes e a geometria local. Paredes e vãos abertos são comparados separadamente. Quando nada relevante mudou, a percepção é reutilizada (`objects: 0`), mas o carimbo de colisão, as portas e os controles dos tokens vêm da cena atual.

`terrain-preview` substitui temporariamente os fragmentos afetados pela luz em movimento, com a máscara de pixels já autorizados. O autor pode levar uma luz identificada e controlável para um destino escuro após validação do movimento. Para os demais o destino precisa continuar visível. Cada contribuição pertence à conexão e à sessão do gesto. Saída, expiração, cancelamento ou troca de sessão retiram a contribuição e recompõem as restantes. Observadores e ocupantes permanecem confirmados até o commit. Não gravar posições intermediárias.

No arraste de um grupo (DND-122), a sala obtém os membros ocultos por `perspective.carried`, que só existe no servidor. Cada destinatário recebe as posições apenas dos tokens que já vê. A luz de um membro oculto entra na prévia de quem pode acompanhar o token pego (`lead` em `movingLight`), e só como efeito nos pixels já autorizados. `lead` nunca vai no quadro enviado. Com emissor e condutor ocultos, a luz também entra na prévia. A sala só envia `terrain-preview` quando algum pixel autorizado muda (`lit` em `Peer`): um recorte vazio avulso denunciaria o movimento oculto. Fonte com intensidade zero não abre prévia. Com vários gestos, o que o destinatário não acompanha (`followed`) só entra na composição se ela mudar com ele: a sala compara os recortes com e sem o gesto na mesma área (`frame` em `rasterPreview`), nunca o gesto sozinho, porque duas luzes sobrepostas só escurecem a área se ambas saírem. Um recorte idêntico ao último enviado só sai a pedido de um gesto acompanhado ou depois de `LIGHT_RENEWAL`, para a prévia não expirar no cliente (1,5 s).

Durante comandos espaciais e trocas de perspectiva, a sala mantém a recomposição luminosa pendente. Quando o último comando termina, a sala revalida os gestos antes de entregar o recorte. Uma nova projeção da própria conexão invalida a prévia antiga.

## Rasterização fora do processo da sala (DND-118)

- `server/vision-raster.ts` tem as funções puras: `sceneOf(view)` serializa a perspectiva (base, tom, observadores e luzes com os segmentos locais de `field().segments()`; cache por `WeakMap`), `hydrate` refaz os campos com `fieldOf`, `rasterVisibility`/`maskRaw` geram a máscara e `previewRegion` monta a prévia. `segments()` é função para ficar fora do JSON de `scopeKey`/`tileKey`.
- `vision/geometry.ts`: `raster(..., step)` amostra a grade exata de pixels inteiros (`sample(i, step, size) = min(i·step + ⌊step/2⌋, size-1)`). `step = 1` é o resultado de antes; com `step > 1` cada ponto é idêntico ao da resolução total.
- `server/vision-pool.ts`: pool único em `globalThis` (`min(2, núcleos-1)`, mínimo 1; `VISION_POOL_SIZE` sobrescreve e `0` roda no processo), workers `server/vision-worker.ts` em `unref()`. A prévia de luz passa na frente dos blocos; a reconstrução vai em lotes de 8 blocos. Desde a DND-107 o worker não recebe a imagem do mapa, só as dimensões e a perspectiva. `register` identifica a sala e `tileCache().dispose()` → `release` retira e rejeita as tarefas dela ainda na fila, e o despacho pula tarefas inválidas até achar uma executável, para a sala fechada não travar os lotes das outras. O worker só conta como pronto depois da mensagem `ready` do próprio módulo (o evento `online` da thread não basta, porque a falha ao importar uma dependência vem depois dele). Tarefa que passa de `VISION_TASK_TIMEOUT_MS` encerra e recria o worker; worker que cai duas vezes antes de `ready` leva o pool para o processo, com `logger.error` uma vez. O log `campaign.vision.rebuild` conta os blocos efetivamente incluídos no lote enviado (no lote completo, todos). Máscaras preparadas pela exploração vão como buffers transferíveis.
- Continua no processo: `discoveryMask` (exploração, dentro da transação), com `step = 1`.
- Nos testes, `tests/setup.ts` fixa `VISION_POOL_SIZE=0`; `vision-pool.test.ts` cobre os workers com `node:worker_threads` falso.

### Prévia de luz reduzida

`rasterPreview` calcula, para cada bloco cuja `tileKey` mudou, a região bloco ∩ caixa das luzes que mudaram. No worker, recorta confirmado e novo nessa região na grade de `previewStep(area)` (2, ou 4 acima de `PREVIEW_AREA_BUDGET`), com `allowed` lido do alfa confirmado no mesmo ponto, e devolve só a caixa dos pontos alterados, em pixels crus com um `hash`; bloco sem mudança não é enviado. A sala compara as prévias pela `signature` (retângulos e hashes), guarda só o recorte da composição candidata, reaproveita-o se luzes, área e grade coincidirem (`known`) e só então chama `encodePreview` (tarefa `encode` do worker): composição descartada ou igual ao último envio não passa pelo WebP. Formato: `terrain-preview` com `{ "x:y": { r: [x, y, w, h], d: base64 | "" } }`; `{}` limpa. O cliente preenche `r` com o fundo escuro e desenha a imagem esticada (`drawImage(img, x, y, w, h)`); a máscara confirmada continua cobrindo o restante. Ao soltar, a reconstrução entrega os blocos em `step = 1`. Falha da prévia só descarta a atualização (`campaign.vision.light-failed` em `warn`).

### Medições

`loggerFor({ module: "campaign-vision", campaignId })` em `info`, sem coordenadas, chaves de bloco nem conteúdo: `campaign.vision.light` a cada prévia entregue (`rasterMs`, `encodeMs`, `queueMs`, `sendMs`, `tiles`, `bytes`, `step`, `pixels`, `mode`) e `campaign.vision.rebuild` a cada reconstrução (`totalMs`, `perspectiveMs`, `objects`, `rasterMs`, `encodeMs`, `queueMs`, `sendMs`, `tiles`, `rendered`, `cached`, `bytes`, `mode`). `mode: "process"` em produção indica que o worker não subiu.

Os testes usam o replica set descartável em `tests/backend/campaigns`, e happy-dom em `tests/frontend/campaigns`. Para a prévia e os limites medidos, consulte [validação](../../docs/campaigns/validacao-dnd-96.md) e o protocolo de [fluidez do jogador](../../docs/campaigns/validacao-dnd-118.md).
