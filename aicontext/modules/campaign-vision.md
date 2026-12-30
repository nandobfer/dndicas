# Iluminação e visão · DND-96

A [exploração persistente](campaign-exploration.md) reutiliza `rasterVisibility` para gravar o terreno observado. Preserve a separação entre a autorização atual e a lembrança ao modificar a iluminação ou os observadores. `empty` descreve a ausência de visão atual e ainda permite consultar lembranças.

## Quem calcula o quê (DND-152)

O navegador de cada jogador calcula luz, sombra, visão e cobertura a cada quadro, na posição em que os tokens aparecem. O servidor continua decidindo quais tokens, desenhos e portas cada um recebe, e continua validando todo movimento.

**Decisão do dono (23/12/2026):** paredes, portas secretas e fontes de luz ocultas vão ao navegador do jogador, e ele pode extraí-las de lá. A proteção desses dados fica para outra tarefa. Isso substitui a regra anterior de nunca enviar paredes e fontes. Continuam filtrados no servidor: tokens (id, nome, imagem e notas), desenhos, portas acionáveis (`barriers.doors`) e notas do mestre.

**Mudança de regra:** a visão agora acompanha o token durante o arraste. O jogador pode arrastar, ver uma área e voltar sem soltar. O terreno explorado só é gravado ao soltar; um arraste cancelado não deixa lembrança.

## Edição

`campaigns.play`, campanha ativa e vínculo atual são pré-requisitos. Somente o proprietário com papel de mestre escreve luz, capacidades e ambiente ou solicita `observe`. A observação é local ao WebSocket e mantém a identidade original. O servidor confere o vínculo do jogador observado a cada projeção.

`vision/schema.ts` define `daylight` e `normal`. A cena antiga inicia em luz plena individual. `ambient` é opcional no grafo privado das barreiras: acompanha `base`, `draft`, `live`, `stamp`, cópia, exclusão e histórico. O comando publicado é `{kind:'vision',cmd:{action:'ambient',stamp,ambient}}`. Na preparação, o comando passa pelo mesmo serviço de barreiras. O merge é por campo e o editor de paredes preserva o ambiente. A revisão de tokens isolada não identifica uma perspectiva.

`light` e `sight` ficam no token. Alcances usam a unidade da cena, com `grid.size / grid.distance` mesmo sem grade; penumbra é uma extensão. Direção soma a rotação. A visão comum padrão alcança 60 unidades; `dark` vale zero até ser configurado. `suspended` interrompe a contribuição sem apagar os valores. `member` do NPC só vale enquanto coincidir com o delegado atual. Permitir movimento não concede visão. A união compartilhada usa fontes públicas elegíveis de membros vinculados, mesmo offline.

### Painel (DND-148)

`VisionTools` guarda no rascunho só os campos mexidos e aplica sobre o ambiente mais recente. **Aplicar** mantém o painel aberto. Se for recusado, o que mudou durante o envio continua no rascunho, e o resto é comparado com o ambiente mais recente, não com o do clique. Editar um campo nunca tira outro do rascunho. Com rascunho, **Ver como**, **Adicionar luz invisível** e a lista de fontes ficam desabilitados com o motivo escrito, porque saem do painel. Iluminação e névoa abrem num contêiner dentro do palco (`host`), ao lado da barra; não volte a usar portal no `body`.

## Projeção

`server/vision-projection.ts` usa vínculos em lote e segmentos sólidos da T12. `vision/geometry.ts` intersecta raios para pontos e limita os pixels de cada linha por semiplanos de sombra. `vision/perception.ts` resolve alcance, abertura, contribuição luminosa e visão no escuro. O centro determina a percepção do ocupante. O próprio personagem público fica identificável mesmo no escuro. Sem observadores, a região fica coberta.

O arquivo do mapa (imagem ou vídeo) vai inteiro ao jogador por HTTP autorizado (DND-107), só no andar em que ele está.

### Cena do jogador

`vision/scene.ts` define o que a sala acrescenta a `board.vision`, também em **Ver como**:

- **`walls`:** segmentos de `resolveSightSegments`, só com coordenadas (`[ax, ay, bx, by]`). Tapam a visão e a passagem. Nada indica qual segmento é porta secreta.
- **`voids`:** beiradas de vazio e paredes invisíveis (`resolveVoidSegments`), no mesmo formato e sem distinção: o jogador não sabe se é abismo ou telhado. Só impedem a passagem; `solidWalls` junta as duas listas para a colisão no navegador. O reaproveitamento da percepção em `projectScene` compara só as paredes que tapam a visão: trocar o tipo sem mexer nas coordenadas refaz a percepção de quem está parado (DND-162).
- **`scene.ambient`:** nível, cor e intensidade.
- **`scene.sources`:** todas as luzes acesas da cena e os observadores do jogador. `key` é opaco e estável enquanto a sala existir. `id` só acompanha tokens que ele já vê. `lead` liga uma fonte oculta ao membro visível do grupo que a conduz, com a distância entre os dois.

`sceneDelta` só reenvia o campo que mudou, e `mergeScene` conserva o anterior quando o campo não vem. Abrir uma porta reenvia só `walls`. Um arraste não reenvia nada disso. O quadro HTTP não traz a cena: `live` marca o quadro que já a recebeu da sala, para uma resposta HTTP atrasada não apagá-la.

### Luz na tela do jogador

- **Uma regra só:** `vision/raster.ts` (`rasterVisibility`, `maskRaw`) serve ao navegador e à exploração no servidor. Nunca crie outra conta de luz. Na mesa, alcance, união dos observadores e mistura saem do [motor escolhido](vtt-engine.md) (DND-199), com resultado idêntico; `composeMask` monta os pixels nos dois casos.
- **Cálculo:** `vision/player-light.ts` relê as posições desenhadas uma vez por quadro (`read`), refaz só as fontes que se moveram e pinta três camadas da superfície: luz, cobertura e escuro sem cor. `locate` posiciona cada fonte pelo token desenhado, pelo condutor ou pelo movimento anônimo.
- **Orçamento:** `budget` limita os pontos por quadro e `limit` (8 ms) reduz a resolução do quadro seguinte. Com tudo parado, a resolução volta ao total.
- **Ordem no Canvas:** `terrain` lê e desenha o mapa sob a luz; `mask` pinta a cobertura e as lembranças por cima de tokens, desenhos e seleção. As duas camadas usam o mesmo cálculo, feito uma vez por quadro na descrição da camada, antes de pintar (DND-203).
- **Vídeo:** cada quadro é composto sob a mesma luz já calculada, sem reler posições.
- **Tokens:** `conceals` esconde, no próprio quadro, o que saiu da visão durante um arraste. O arraste vale até a confirmação, mesmo que o token volte à origem no meio. Com tudo parado, vale a lista do servidor.
- **Desenhos e prévias de ferramentas:** `hides` aplica no quadro a regra da sala (`vision/visibility.ts`, a mesma de `visibleShape` no servidor): o traço só aparece inteiro. `covers` aprova de uma vez o traço cuja área inteira está ao alcance, sem parede no caminho, e percorre só os galhos do índice espacial que tocam esse caminho. Ela vale para grupos de traços vizinhos, divididos só onde falha, e é sempre refeita na posição do quadro: os 500 desenhos que a sala aceita cabem no tempo em área aberta, já no primeiro quadro (`expects` recebe a lista antes das consultas). Uma prova de grupo pode usar todo o tempo dos grupos; se ele acaba sem resposta, os grupos menores ainda têm uma reserva própria, dividida ao meio a cada prova. A de um traço usa poucos passos. Sem resposta, cedem a vez à menor ou aos próximos. Luzes e observadores que não alcançam a área são descartados antes, sem gastar passos; um olhar esparso descarta barato o que saiu; o resto passa pela conferência completa. As três etapas, inclusive a varredura de paredes, dividem 1,5 ms por quadro entre todos os traços e continuam de onde pararam. A lista do quadro passa primeiro pela parte barata, e só depois vêm os pontos, que gastam no máximo metade: um traço incerto, em qualquer posição da lista, não tira o tempo de aprovar os que estão em área livre, que seguem visíveis no arraste. Um cone de visão entre 180° e 360° não tem aprovação de uma vez: todos os traços dependem dos pontos, e, se todos os observadores são assim, ela nem é tentada. A parte barata não conta no limite dos pontos, só no total do quadro. **Enquanto ela não termina, o traço fica oculto**, mesmo que aparecesse antes: a aprovação anterior era de outra visão. Por isso um traço longo perto de paredes pode sumir por alguns quadros durante o movimento. Na edição, só o desenho editado escapa da regra. O navegador só esconde ou volta a mostrar o que a sala já entregou.
- **Por que não um Web Worker ou a GPU:** o worker entregaria a luz quadros depois do token, e um shader exigiria uma segunda regra de luz.

`tests/backend/campaigns/light-scenes.ts` guarda valores RGBA literais do cálculo que rodava no servidor antes da DND-152. `player-light.test.ts` e `light-reference.test.ts` comparam com eles. Não recalcule esses valores para fazer o teste passar.

### Luz na tela do mestre (DND-121)

O mestre recebe o mapa original e compõe a luz no Canvas (ramo `graph` de `mountVision`, em `vision/renderer.ts`). A regra é a mesma do jogador: a luz **multiplica** o mapa, nunca soma cor por cima.

- **Ordem:** o slot `vision` é pintado logo depois de `terrain`. Grade, desenhos, tokens, portas e seleção ficam acima da luz, sempre nítidos.
- **Mistura única:** `vision/light-channels.ts` (`lightChannels`) soma cores, pesos e maior potência de cada ponto. A luz do jogador (`maskRaw`, em `vision/raster.ts`) e a do mestre (`paintMaster`) usam essa mesma função. Na mesa, a conta do mestre sai do [motor escolhido](vtt-engine.md) (DND-195), com resultado idêntico; estas funções são a referência e o caminho de recuperação. Dentro da luz, com intensidade parcial, penumbra ou várias fontes em qualquer ordem, os dois veem a mesma cor.
- **Piso (`masterFloor`):** fora das luzes, cada canal vale ao menos `ownerFloor` (0,42). O mestre distingue claro, penumbra e escuridão sem perder o mapa de vista. Dentro da luz vale o fator do jogador, mesmo abaixo do piso: uma luz fraca fica mais escura que o mapa em volta.
- **Orla:** o piso volta aos poucos onde a queda da luz (`falloff`, sem a intensidade) fica abaixo dele e, com penumbra curta ou zero, nos últimos 10% do raio (`rim`). Só nessa faixa o mestre vê mais claro que o jogador; sem ela, toda luz teria um anel escuro.
- **Composição:** `vision/light-surface.ts` é a superfície por blocos do mestre e do jogador. A luz fica num Canvas que cobre só os blocos visíveis (256 px), aplicado uma vez por quadro com `multiply`. Só os blocos cujas luzes mudaram são recalculados, inclusive ao abrir uma porta, que não remonta a superfície. Se um quadro de cálculo passa de 8 ms (`LIGHT_LIMIT`), o seguinte sai em resolução menor e é refinado quando a luz para; ao mover ou aproximar o mapa, `place` leva os prontos para o novo trecho. Sem fontes acesas, basta o piso; em luz plena branca, nada é pintado.
- **Tamanho do Canvas:** `surface` limita a área a 8 milhões de pixels e reduz a escala acima disso. O Safari do iOS não desenha Canvas com mais de 16.777.216 pixels, e o mapa pode ter 32 milhões: não crie um Canvas do tamanho do mapa aqui.
- **Desempenho:** `budget` limita os pontos calculados por quadro. Uma luz grande em movimento sai em resolução menor e é refinada quando para.
- **Contorno:** raio, abertura, direção, paredes e portas vêm de `field().raster()`, também usado na luz do jogador.

`tests/frontend/campaigns/master-lighting.test.ts` compara o mestre com `perception().sample()` e fixa valores RGBA do que o jogador vê, anteriores à DND-121. Não recalcule esses valores para fazer o teste passar.

## Transporte

`server/realtime/vision-scene.ts` lê uma cena comum na transação de cada mudança espacial. Após o commit, a sala projeta o quadro e o combate para cada destinatário e revalida o acesso. Desenhos isolados reutilizam a perspectiva confirmada. O campo `document` é opcional: sua ausência preserva o conjunto anterior; qualquer alteração do conjunto visível entrega um documento Yjs independente, inclusive para esvaziá-lo. `vision/reconciliation.ts` reúne os fragmentos antes da aplicação, e `TableSession` aplica o lote de uma vez.

Somente conexões com projeção confirmada recebem gestos. O documento comum fica sem desenhos e a concessão proíbe coordenadas de Awareness. Cursores, gestos e finalizações passam pelo controlador. O Pusher não anuncia gestos de ferramentas e filtra prévias legadas de tokens por origem e destino. Em **Ver como**, combate e dados ficam suspensos e comandos recebem recusa explícita.

Antes de calcular a percepção, a sala compara por membro o ambiente, a grade, os observadores autorizados, os ocupantes no alcance, as luzes incidentes e a geometria local. Paredes e vãos abertos são comparados separadamente. Quando nada relevante mudou, a percepção é reutilizada (`objects: 0`), mas o carimbo de colisão, as portas e os controles dos tokens vêm da cena atual.

`cover` escurece a mesa até o lote chegar. Só é enviado quando os observadores mudam ou quando o jogador perde toda a visão. Abrir uma porta não cobre a mesa.

### Percepção durante o arraste

- **Posições validadas:** `server/realtime/drags.ts` guarda em memória o último ponto aceito de cada arraste. Nunca grave uma posição intermediária.
- **Percepção provisória:** `Perspective.during(moves)` troca observadores e luzes pelas posições do arraste e devolve o que entrou na visão em `revealed()`. Uma posição só vale enquanto a revisão do token for a atual.
- **`glimpse`:** tokens e desenhos revelados pelo arraste, no máximo um cálculo a cada `GLIMPSE_INTERVAL` (100 ms) por sala, sempre com um cálculo final. Só é enviado quando algo entra, sai ou muda. O lote `perspective` também o leva, para uma porta aberta no meio do arraste não apagar o que já aparecia.
- **Quadro de movimento:** `gone` lista os tokens que saíram da visão do destinatário, e `sources` move as luzes que ele não acompanha como token.
- **Imagem do token:** `server/realtime/glimpses.ts` libera a rota de imagem enquanto o token estiver revelado, com validade curta.
- **Fim:** soltar, cancelar, expirar, desconectar, trocar de aba ou entrar em **Ver como** retira o arraste e volta à percepção confirmada. `ended`, no lote, lista os arrastes que terminam nele: o cliente descarta a prévia deles, inclusive a que só tem `sources`, e mantém a dos que continuam.
- **Paredes que mudam:** a sala guarda o caminho aceito de cada arraste de jogador (`route`) e o confere de novo antes de montar qualquer perspectiva. O arraste que não passa mais sai na hora. Num movimento recusado, a percepção e a tela dos demais voltam ao último ponto aceito.
- **Portas e passagens** ficam na posição confirmada até a soltura.

No cliente, `FrameOrder` descarta quadros atrasados ou de outra perspectiva ([motor da mesa](vtt-engine.md), DND-194) e `TableSession.motion` suaviza por `GLIDE` (65 ms) os quadros de outra pessoa. Token e luz usam o mesmo relógio e a mesma posição em cada quadro, também quando o token sai da visão e passa a andar só como luz. A sala desloca todo o quadro pelo mesmo delta, então tokens, acompanhantes e luzes anônimas partem com o mesmo atraso: a tocha oculta mantém a distância até quem a conduz. Esse atraso vem de um item que já se movia na tela; sem nenhum, da posição confirmada; e só por último da posição do `glimpse`, que chega antes do quadro já com o destino e, usada como origem, anularia a suavização dos demais. Se a reta entre dois quadros de algum token visível, ou de uma luz sem condutor no quadro, cruza uma parede, o conjunto inteiro vai direto ao destino, sem suavizar. A luz conduzida não entra nesse teste, porque quem só acompanha o grupo atravessa paredes. Na soltura, a posição autorizada permanece até o lote novo ser aplicado; nada volta à origem.

No arraste de um grupo (DND-122), os membros ocultos ficam em `perspective.carried`, que só existe no servidor. Uma luz oculta com condutor visível segue por `lead`; sem condutor visível, vai em `sources`. Fonte apagada, sem intensidade ou de ficha ausente não existe para o jogador e não gera mensagem (`litLamp`).

### Medições

`loggerFor({ module: "campaign-vision", campaignId })` registra `campaign.vision.rebuild` em `info` a cada reconstrução, sem coordenadas nem conteúdo: `totalMs`, `perspectiveMs`, `objects`, `sendMs` e `bytes`. O servidor não rasteriza nem comprime imagens de luz. O pool de workers e as variáveis `VISION_POOL_SIZE` e `VISION_TASK_TIMEOUT_MS` deixaram de existir.

Os testes usam o replica set descartável em `tests/backend/campaigns`, e happy-dom em `tests/frontend/campaigns`. O protocolo de conferência no navegador está em [validação da DND-152](../../docs/campaigns/validacao-dnd-152.md).

## Mapa aberto por etapas (DND-192)

A miniatura e as regiões passam por `drawMap`, no mesmo lugar em que a imagem inteira era desenhada: sob a luz e sob a cobertura. Sem visão recebida, nada do mapa é pintado, em nenhuma etapa. O refinamento só muda a nitidez: não altera percepção, máscara nem o que o servidor entrega. [Abertura por etapas](campaign-maps.md).
