# Motor da mesa: Meridiano (DND-190, DND-191, DND-192, DND-194, DND-195, DND-199, DND-200, DND-201, DND-203, DND-205, DND-207)

Migração do motor da mesa para Rust (épico DND-189): grade, encaixe, régua e trajetória (DND-190), colisão dos tokens (DND-191), planejamento de regiões de mapas grandes (DND-192), movimentação de tokens e grupos (DND-194), luz do mestre (DND-195), visão do jogador (DND-199), névoa de guerra (DND-201) e composição da mesa (DND-203). O TypeScript continua inteiro, como referência e como caminho de recuperação. O motor só calcula: autorização, persistência e resultados oficiais seguem no servidor, e nenhum comando ou gesto leva qual motor foi usado. Quem está no Rust e quem está no clássico jogam juntos.

## Onde fica

| Lugar | Papel |
|---|---|
| `engine/crates/meridiano-core` | Matemática em `f64`, compilável para nativo e WASM |
| `engine/crates/meridiano-wasm` | Interface numérica com o navegador, sem JSON |
| `src/features/vtt-engine` | Contrato, carregador, adaptador, escolha do motor, preferências e amostras. Não conhece Campanhas |
| `src/features/campaigns/engine` | `classic.ts` (as funções da mesa pelo mesmo contrato), `measurement.ts` (`TableEngine`, um por mesa), `collision.ts` (paredes da mesa), `movement.ts` e `classic-movement.ts` (tokens em movimento), `map.ts` (`MapEngine`, abertura de mapas), `light.ts` (`TableLight`, luz do mestre), `sight.ts` (`TableSight`, visão do jogador), `fog.ts` e `classic-fog.ts` (`TableFog`, lembranças), `compose.ts` e `classic-compose.ts` (`TableCompose`, o que se aproveita do quadro anterior), `fields.ts` (geometria preparada por núcleo, comum aos dois), `telemetry.ts` (contagens), `map-telemetry.ts` (aberturas) `light-telemetry.ts` (luz), `sight-telemetry.ts` (visão), `fog-telemetry.ts` (névoa) e `compose-telemetry.ts` (composição), `frame-profiler.ts`, `frame-context.ts`, `frame-samples.ts` e `frame-memory.ts` (custo de cada quadro por etapa) |
| `src/features/vtt-engine/server` · `src/features/campaigns/server/engine` | O mesmo binário no Node, a colisão das prévias da sala e as contas oficiais da exploração (`fog.ts`) |
| `hooks/useTableEngine.ts` · `components/table/EngineDiagnostics.tsx` | Ciclo de vida na mesa e janela **Diagnóstico** |

## Capacidades e escolha

`grid`, `measurement`, `collision`, `map`, `movement`, `light`, `sight`, `fog` e `compose` têm preferência, estado e falha independentes. A preferência (`dndicas:vtt-engine`) fica só no aparelho:

- **Automático** (padrão): Rust quando pronto, clássico enquanto carrega ou depois de falha.
- **Clássico**: nunca usa Rust. Com todos os recursos assim, nada é baixado.
- **Rust**: pede o carregamento ao ser escolhido.

Regras do `EngineRuntime`:

- O download começa na primeira medição, no primeiro arraste de token, ao refinar um mapa grande, na primeira luz acesa no mapa do mestre, no primeiro mapa com visão de jogador (inclusive **Ver como**), no primeiro movimento da câmera na mesa publicada ou pelo Diagnóstico. Fora isso, abrir a mesa, o lobby ou a Preparação não baixa nada, e medição recebida de outra pessoa também não. O marcador sob o ponteiro usa `engine.hover`, que aproveita o Rust pronto sem pedir carregamento.
- O motor é fixado no início do gesto, só nas capacidades que o gesto usa: `begin`/`end` recebem a lista. O mapa segue a câmera, a luz e a visão também mudam com portas e movimentos alheios, e nenhum dos três é de gesto (`gestureCapabilities`): medir ou arrastar não inicia trabalho de mapa, e a falha de um não mexe no outro. Troca de preferência e fim de carregamento valem no gesto seguinte.
- Falha durante o gesto refaz a mesma conta no clássico, na hora, com os mesmos pontos. O recurso fica em falha até **Tentar novamente**: não há nova tentativa automática.
- O clássico também guarda o acumulado por vértice: mover a ponta custa um trecho, e refazer depois de uma falha custa uma passagem.
- Sair da mesa solta o núcleo. Um carregamento que termine depois é ignorado.

Livre, Shift, mapa sem grade no encaixe e valor não finito vão direto à função clássica. Cone, raio, linha e quadrado usam só o encaixe do motor. A régua auxiliar do arraste de tokens e as demais ferramentas continuam em TypeScript.

## Colisão dos tokens (DND-191)

A capacidade `collision` responde duas perguntas: quantos deslocamentos seguidos um grupo consegue fazer (`prefix`) e se um segmento cruza uma parede (`crosses`). `prepare(segmentos)` devolve o índice daquela geometria. O Rust recebe só coordenadas: não sabe o que é porta, porta secreta ou vazio.

**Navegador**

- `engine.collision.walls(walls, voids)` monta o índice uma vez por conjunto de paredes. Listas iguais, mesmo recebidas de novo, devolvem o mesmo objeto; qualquer mudança troca o índice inteiro.
- O `tokenTool` prende o motor na primeira consulta do gesto e solta em `reset` ou no desmonte (`release`). Clicar sem arrastar não carrega nada, e mover sem paredes ou como mestre não usa a colisão.
- `crosses` serve à animação dos arrastes alheios e responde **sempre no clássico**. Quase na mesma linha de uma parede (1e-8), a resposta depende da metade do índice em que ela caiu, e isso vem do desempate da ordenação do JavaScript, com um comparador que arredonda. O Rust repete a comparação e passa nos vetores com mais de 12 paredes (`indexed`), mas não garante o mesmo desempate em todos os casos. Só troque de motor aqui depois de tornar a ordem do índice igual por construção. A passagem do token não depende disso: a região dela tem folga.
- Essas consultas aparecem no Diagnóstico como **Animação dos arrastes de outras pessoas**, com índice próprio na conta. Não mudam o motor em uso nem entram na conferência.
- Uma vez por segundo, no máximo, a resposta do Rust é conferida com a do clássico. Se divergirem, **vale o clássico**, e a colisão sai do Rust (`divergence`) até **Tentar novamente**. Grade e régua continuam.
- Prévia de cena fora da mesa usa `classicWalls`: não há motor a escolher.

**Servidor**

- `RoomCollision` (uma por sala) valida as prévias do arraste. O código é compilado uma vez por processo; cada sala tem instância e memória próprias. Sem binário, com falha ou enquanto carrega, a sala responde no clássico, com um aviso no log por motivo.
- **Quem grava é o TypeScript.** `checkMovement` e `blockedPrefix` não usam o Rust: a transação continua sendo a referência independente. Um erro no binário não autoriza atravessar parede.
- Passagem e visão usam conjuntos diferentes: parede comum, parede invisível e beirada do vazio barram o token; só a comum tira a visão.

**Binário**: as paredes e a consulta entram por um buffer que cresce conforme o pedido, com teto. O endereço muda quando ele cresce, então o adaptador o pede a cada escrita. Uma geometria recusada apaga a anterior. O núcleo guarda um conjunto de paredes por vez, e o adaptador repõe o dele se outro tomou o lugar.

## Mapas grandes (`map`)

O motor recebe tamanho do mapa, câmera, tela e densidade, e devolve o nível de resolução e as regiões, com as visíveis primeiro, do centro para fora. **Nenhum pixel entra no WASM**: baixar, decodificar e recortar continuam com o navegador. A referência é `maps/regions.ts`; o carregamento está em [Mapas](campaign-maps.md).

- **Automático**: por etapas a partir de `LARGE_MAP` (2 milhões de pixels), com o Rust se estiver pronto e o TypeScript enquanto não estiver. Abaixo disso, caminho direto.
- **Clássico**: sempre o caminho direto, com a imagem inteira.
- **Rust**: por etapas em qualquer tamanho. Vídeo fica sempre no fluxo próprio.

A preferência é lida ao abrir e vale até o mapa fechar (`runtime.use` e `runtime.kind` recebem a fixada). Se o Rust fica pronto durante o refinamento, o plano é refeito nele, mesmo com a câmera parada; as regiões prontas continuam valendo. Na mesa, `MapEngineContext` entrega o `MapEngine` do `TableEngine`, também para a Preparação aberta sobre ela. Fora da mesa vale `standaloneMaps`, que solta o núcleo quando o último mapa fecha.

## Movimentação de tokens e grupos (DND-194)

A capacidade `movement` diz onde desenhar quem é arrastado, aqui ou por outra pessoa. O núcleo guarda **uma cena em memória** e recebe só o que mudou. Ela vem do quadro que o servidor já filtrou para este participante, com números deste aparelho no lugar dos ids. O que sai do motor é desenho e proposta de comando: nunca altera o quadro confirmado.

**Quem guarda o quê**

| Estado | Dono |
|---|---|
| Confirmado | Cache da mesa (`Board`), só pelo servidor |
| Pendente | `PendingMoves` (tokens) e a seleção retida de `useTableEditor` (seleção mista) |
| Provisório | `tokenTool` (arraste daqui) e `TableSession.motion` (arrastes alheios) |

**Cena em memória**

- `engine.movement.view(escopo)` identifica campanha, publicação, andar, participante, perspectiva, acesso e conexão. Trocar qualquer um esvazia tudo, e `discard` faz o mesmo no desmonte. Ao criar algo que muda o que a pessoa vê, inclua no escopo, em `TokenWorkspace`.
- `TokenWorkspace` entrega cada quadro oficial a `confirm`, **também para quem só observa**, sem carregar o Rust. O primeiro vai inteiro (`replace`); os seguintes, só com quem entrou, mudou ou saiu. O lote leva a revisão do quadro e uma ordem dentro dela (`lot`), porque a perspectiva muda sem revisão nova. Lote repetido ou mais antigo é ignorado; lote inválido é recusado sem alterar nada.
- Posição que espera confirmação **nunca** entra na cena: vai só em `grab`, como origem daquele gesto. Se a lista da mesa e o quadro oficial não têm os mesmos tokens e grupos, a conta é feita direto, sem o núcleo.
- `grab` recebe os condutores e os acompanhantes pendentes na origem do gesto e devolve quem anda junto. `carry` aplica o mesmo deslocamento a todos desde a origem, sem acumular arredondamento. `land` encaixa pelo primeiro condutor.
- `follow`/`sample` animam os arrastes alheios. Todas as camadas do quadro usam a mesma lista (`TableSession.motion`).
- `DrawnTokens` (`tokens/reconciliation.ts`) monta a lista do Canvas uma vez e, ao mover, troca só a entrada de quem andou, **na mesma lista**. Não a guarde de um quadro para o outro.

**Gesto**

- `tokenTool` prende o motor ao passar o limiar do arraste e solta em `reset` ou `release`, como na colisão. Receber arraste de outra pessoa usa o motor pronto, sem baixar nada.
- Falha no meio refaz a mesma conta no clássico, com a mesma origem: o token não salta e o comando é um só.
- Uma vez por segundo, no máximo, cada conta do Rust é conferida com a clássica. Divergência tira só a movimentação do Rust.

**Ordem dos quadros recebidos**: a sala manda `delivery` (contagem por autor e **por destinatário**) e `generation` (lote da perspectiva) em cada `frame`. `FrameOrder` descarta o repetido, o atrasado e o de perspectiva já trocada, então um gesto encerrado não reaparece. Quadro que o destinatário não vê não conta, para a numeração não denunciar nada: envie `frame` sempre por `sendFrame`. Os dois campos são opcionais. Sem eles, vale a sequência da sessão, sempre crescente, e uma sessão nova aposenta a anterior do participante. As sessões vistas ficam guardadas até a conexão cair: não limite esse histórico, porque uma sessão esquecida voltaria como nova.

**Confirmação**: `CONFIRM_WITHIN` (9 s) é o prazo único. Passado ele, a projeção sai, a pessoa é avisada e a mesa é relida, também na seleção mista. No Diagnóstico, a seleção mista só conta como confirmada quando o quadro oficial traz as revisões novas de todos os alvos; o ACK sozinho não basta. Alvo ausente só confirma se o lote já inclui o comando (`sequence` maior ou igual à do ACK), na mesma conexão e perspectiva do envio (`TableSession.presentation`, que muda já na queda; `admission` só muda no roster, depois do primeiro lote). Se elas mudaram, conta como sem confirmação.

## Luz do mestre (DND-195)

O motor calcula a luz por recorte do mapa: alcance, cone e sombra de cada fonte, mistura das cores e o fator que multiplica o mapa, com piso e orla ([regra](campaign-vision.md)). A sombra é resolvida **em cada fonte, antes da soma**. O Rust recebe só números: não sabe o que é tocha, porta ou token, e nenhum pixel do mapa entra nele.

- **Contrato**: `light.prepare(segmentos)` devolve um `LightField`. `master(fontes, ambiente, recorte, passo)` entrega os bytes RGBA do mestre. `channels(...)` entrega a mistura sem ambiente nem piso, a parte comum a mestre e jogador.
- **Mesma hora do token**: `mountVision` lê as posições desenhadas no quadro e calcula ali mesmo, sem worker. Um worker entregaria a luz atrasada.
- **Só o que muda**: o adaptador reescreve as paredes quando a geometria muda e as fontes quando alguma muda. Trate `Lamp` como imutável: a preparação é guardada pelo objeto, no clássico, e pelos valores, no Rust. Mover uma fonte não refaz as outras.
- **Porta, parede e ambiente** entram por `vision.update(view, graph)`, na mesma superfície. Só refazem blocos as fontes que alcançam um trecho que saiu ou entrou. Cena, andar ou perspectiva nova remonta tudo.
- **Falha** no meio do quadro refaz o mesmo recorte no clássico, antes de pintar. O recorte do Rust é copiado para fora da memória do núcleo e recusado se algum ponto não for opaco. Trocar as paredes mantém os buffers de trabalho do núcleo; o quadro sem nenhuma luz acesa (`rest`), o fechamento da cena e uma troca de paredes que falha soltam tudo.
- **Conferência**: no máximo uma vez por segundo, um trecho de até 64 × 64 pontos **do próprio recorte que vai à tela** é comparado com o clássico; a posição dele muda a cada vez. Se diferir, o clássico calcula o recorte inteiro para confirmar, porque a outra origem do trecho pode mudar um arredondamento. Na divergência vale o clássico, e tudo o que o Rust pintou é refeito (`era`).
- `classicLight` serve a Preparação aberta fora da mesa, sem motor a escolher.

## Visão do jogador (DND-199)

A capacidade `sight` responde, por recorte, o que os observadores alcançam e a luz de cada ponto. Vale para o jogador e para **Ver como**, com preferência, falha e conferência separadas das de `light`. **Só acelera o desenho**: quem decide o que cada pessoa recebe é o servidor, em TypeScript ([regra](campaign-vision.md)).

- **Contrato**: `sight.prepare(segmentos)` devolve um `SightField`, e `area(observadores, fontes, recorte, passo)` devolve `mask` e `channels`. A máscara tem `HIDDEN` (0), `SEEN` (1) ou `DARK` (2) por ponto. É a união dos observadores, e a visão no escuro prevalece em qualquer ordem. Ponto oculto sai sem luz nenhuma.
- **O que fica no TypeScript**: `composeMask` (`vision/raster.ts`) junta a resposta de qualquer motor ao ambiente e monta os pixels. Há uma composição só, e o binário não cresce com ela. É ali que a visão comum sem luz vira oculta.
- **Quem são os observadores** o servidor já resolveu: o Rust recebe números, sem saber de dono, compartilhamento ou personagem.
- **Mesmo quadro**: `playerLight` lê as posições desenhadas e calcula na hora, também no arraste alheio, na porta e na perda de compartilhamento. Trate `Watcher` e `Lamp` como imutáveis: a preparação é guardada pelo objeto.
- **Núcleo**: a visão tem geometria própria. A luz do mestre e a visão não disputam as paredes uma da outra. Trocar as paredes solta observadores e fontes: nada da perspectiva anterior sobra.
- **Falha** refaz o recorte no clássico antes de pintar. Se nem ele responder, a mesa fica coberta até um quadro válido. Resposta com endereço ou valor de máscara desconhecido é recusada.
- **Conferência**: como na luz do mestre, um trecho por segundo, na máscara e nos canais. Na divergência, tudo o que o Rust pintou é refeito no mesmo quadro (`era`).
- **Falha**: qualquer uma (exceção, resposta recusada ou divergência) troca `era`, e os blocos já pintados pelo Rust são refeitos no clássico no mesmo quadro.
- **Repouso**: `rest` solta os Canvas, a geometria e os buffers da visão no motor. O quadro seguinte refaz tudo com a mesma cena.
- `classicSight` serve a quem monta a visão fora da mesa. No repouso, também solta as paredes preparadas.

## Memória e ciclo de vida (DND-200)

## Névoa de guerra (DND-201)

A capacidade `fog` faz as contas da [exploração](campaign-exploration.md) sobre fragmentos de 256 × 256 pontos, um bit por ponto. Não guarda nada entre operações e não sabe de quem é o histórico.

- **Contrato**: `discover` (máscara da visão → fragmento), `merge` (somar ou tirar), `shape` (pincel ou polígono → fragmentos), `alpha` (fragmento → RGBA) e `darken` (mapa → lembrança). Nenhuma altera a entrada, e a resposta é sempre uma cópia. O fragmento cortado pela borda mantém o passo de 256: é o formato gravado no banco.
- **Servidor** (`server/engine/fog.ts`, `officialFog`): o que vai para o banco é **sempre a resposta do clássico**, e toda conta do Rust é conferida por inteiro com ela. Falha ou divergência tira o Rust de uso até o processo reiniciar, com um aviso no log (`campaign.exploration.classic`, só o motivo). Por isso o Rust ainda **não economiza tempo no servidor**: ele roda para ser conferido. O carregamento nunca segura uma transação.
- **Uma perspectiva só**: a descoberta sai de `projectScene`. `geometry()` entrega ao Rust as mesmas paredes, observadores e luzes, e `dim` (`vision/raster.ts`) é a única regra do escuro.
- **Navegador** (`TableFog`): só `darken`, quando um bloco chega ou é refeito com o mapa original. Câmera, vídeo e repintura não calculam nada. Vale para o jogador, para **Ver como** e para a prévia do mestre.
- **Falha no navegador**: o bloco é refeito no clássico, e todos os que o Rust compôs antes saem da tela e são pedidos de novo (`origin` e `holds`). Em **Tentar novamente**, a camada aberta solta o núcleo substituído na hora, mesmo que uma medição em curso ainda o use. Um ponto opaco fora da máscara autorizada invalida a resposta.
- **Conferência no navegador**: um bloco inteiro, no máximo uma vez por segundo.
- **Tamanho**: o binário fica abaixo de 72 KiB (`wasm.test.ts`). O limite era de 64 KiB e subiu com a névoa (DND-201); interface e núcleo seguem otimizados para velocidade.

`TableResources` (`engine/resources.ts`) é o dono da memória da mesa e da Preparação aberta sobre ela. É TypeScript: o binário não mudou e não há capacidade nova para escolher. Admissão, reserva, expulsão e liberação passam só por ele.

- **Dono:** cada abertura de mapa tem um `Scope`. Fechado, ele não aceita mais nada, e fechar de novo não alcança o dono seguinte, mesmo em A → B → A. O que ainda está sendo decodificado ocupa lugar até chegar e é fechado na chegada.
- **Orçamento:** o de `deviceBudget()` (64 blocos, ou 24 em aparelho modesto), agora **um só** para todos os mapas abertos. Disputam por ele as regiões e as lembranças da exploração. Imagens, Canvas, luz, retratos e vídeo entram como estimativa, fora do teto: a mesa não funciona sem eles.
- **Quem sai primeiro** (`Rank`): parado, em volta da tela, Preparação, visível na mesa. Um pedido só tira quem vale **menos** que ele. Entre iguais, quem chegou fica e o outro espera uma vaga: trocar empates faria os dois se expulsarem sem fim.
- **Lembranças:** o lugar é reservado **antes** do pedido ao servidor. Elas procuram ocupar até metade do orçamento, baixando a resolução (1, 2 e 4). Na tela valem mais que as regiões, que ainda têm o original. O bloco que não cabe não é pedido nem guardado e fica **coberto**. Feita da miniatura, a lembrança guarda também a máscara, e as duas contam na cota até o original chegar. Um bloco com pedido em andamento mantém o lugar reservado até a resposta. `control.track` devolve `undefined` quando a lembrança não cabe, e `resize` devolve `false`.
- **Janela minimizada:** na falta de memória, um mapa sem área na tela entrega Canvas, luz, retratos (`control.onRest`) e a imagem decodificada. A miniatura, a câmera e a edição ficam. A leitura do original em andamento é cancelada, mesmo antes do primeiro quadro. Na volta, `wake` (`ResizeObserver` do `MapViewport`) ou o próximo desenho lê o original de novo; até lá, `whole` é `false` e o editor não salva.
- **Falta de memória** (`resource-budget.ts`): heap acima de 85%, região que não pôde ser preparada ou Canvas perdido. Primeiro sai o que ninguém vê. Se não bastar, ou se voltar em 10 s, cai um nível (metade e depois um quarto do orçamento). Heap a 95% vai direto ao mínimo.
- **Recuperação:** um nível por vez, após 30 s estáveis e com o heap abaixo de 70%. Aperto logo depois da volta dobra a espera, até 4 min.
- **Regiões recusadas:** o mapa passa ao desenho direto do original. Volta a preparar quando o orçamento sobe de nível ou, se ele não chegou a cair, após 30 s, dobrando a cada recusa seguida até 4 min. O original segue na tela até as novas ficarem prontas. Só um navegador que ignora o tamanho pedido encerra as tentativas naquele mapa.
- **Qualidade:** o nível limita os efeitos de `table/quality.ts` sem tocar na preferência salva. Câmera, grade, encaixe, visão e comandos não mudam.
- **Volta rápida** (`maps/region-store.ts`): as regiões dos três últimos mapas da mesa ficam guardadas, em até metade do orçamento. Só voltam à tela depois de um **304** da rota da imagem, que confere o acesso antes de responder. Mudança de pessoa, papel ou `accessVersion`, perda da mesa e saída apagam tudo. As regiões nunca vão para o disco, e a Preparação não guarda. No Dndicas Desktop, o **arquivo** publicado tem [cache próprio](desktop.md#cache-de-mapas-e-motor-nativo) (DND-202), e a leitura dele já traz a confirmação das regiões: não há um segundo pedido.
- **Nunca guardados entre cenas:** tokens, posições, paredes, índices de colisão, máscaras de luz e lembranças.

Recurso novo que ocupa memória no mapa usa `control.track(tipo, bytes, soltar?)` e chama `release` ao sair.

## Composição da mesa (DND-203)

A capacidade `compose` responde uma pergunta: o que do quadro anterior ainda serve. Recebe só números (tamanho do Canvas, câmera, resolução e regiões alteradas) e devolve o deslocamento e os retângulos a refazer, sem sobreposição. Quem pinta é o Canvas 2D, nos dois Canvas que já existiam: **fundo** (mapa, `terrain`, `vision`) e **frente** (o resto). Não há Canvas por camada nem leitura de pixels.

- **Modos:** no **Clássico**, todo quadro é desenhado inteiro, como antes. É a referência visual e a recuperação. No **Automático** e no **Rust**, o quadro é incremental enquanto o núcleo responde. Preparação, editor de mapas e prévias desenham sempre inteiro.
- **Quando aproveita:** mesmo tamanho, zoom e resolução, com deslocamento inteiro em pixels **físicos**. Deslocamento fracionário, zoom, salto maior que a tela e área alterada a partir de 75% do Canvas refazem tudo.
- **Quadro** (`maps/renderer.ts`): `begin` escolhe o motor, cada camada **descreve** o que mostra, o plano é feito e só então algo é pintado, em um único recorte. A descrição roda uma vez por quadro inteiro, na ordem das camadas: é nela que ficam `room.beginFrame()`, a leitura das posições, a luz e a visão. A pintura não calcula nada.
- **Pedidos** (`maps/invalidation.ts`): `control.invalidate()` refaz tudo. `"camera"`: só a vista. `"described"`: algo que as camadas sabem descrever. `{ surface, boxes }`: uma superfície ou parte dela. Pedidos se somam até o quadro; os que chegam durante o desenho valem para o seguinte.
- **Camada nova:** `register(slot, pintar, descrever)`. `traces` lista cada elemento com `parts` (o que define a aparência) e `box` (tudo o que ele pinta, com sombra, nome e alças, no zoom do quadro). Onde estava e onde está são refeitos. Um `box` curto deixa rastro. Sem `descrever`, a superfície é refeita a cada mudança de conteúdo: é seguro, só não economiza.
- **Vídeo e editor:** quadro do vídeo refaz só o fundo, com a luz do último quadro inteiro. Com vídeo, o fundo nunca é aproveitado.
- **Recuperação:** quadro interrompido por erro, Canvas perdido (qualquer um dos dois), janela em repouso, troca de motor ou de núcleo e falha no meio da conta descartam o anterior, e o próximo quadro é inteiro. Outra cena, perspectiva ou acesso remonta ou refaz tudo. Sem visão válida, a mesa do jogador fica coberta.
- **Erro no desenho:** o controle pede até 3 quadros inteiros seguidos, sem esperar um gesto. Se todos falharem, o mapa mostra a falha com **Tentar novamente**; o próximo quadro inteiro que der certo o devolve. O avanço da leitura do arquivo não esconde esse aviso. Não conta como falta de memória.
- **`contextlost`:** nunca chame `preventDefault()`. No Canvas 2D, ao contrário do WebGL, isso impede o navegador de restaurar o contexto.
- **Luz ampliada:** a suavização leva a mudança de um bloco para dentro do vizinho. `smoothed` (`vision/light-surface.ts`) alarga a região em 2 pontos de luz, na escala da superfície, e a borda do recorte que mudou de lugar também é refeita.
- **Conferência:** um plano por segundo, no máximo, contra o TypeScript. Em todo plano, o adaptador recusa retângulo fora do Canvas ou sobreposto, faixa descoberta ou região alterada que ficou de fora e deslocamento que a câmera não fez.

### Dados sobre a mesa (DND-205)

`TableCompose` entrega cada quadro válido a um observador (`ComposeObserver`): motor, duração, espera, se a câmera andou e se foi completo. `TableEngine.dice` usa isso para decidir o [efeito dos dados](campaign-dice.md#efeito-conforme-a-capacidade-dnd-205). A decisão é TypeScript e vale nos três modos: não há capacidade nova no Rust nem outra preferência de motor. Os Canvas dos dados não invalidam os da mesa e entram na estimativa por `control.track`.

### Custo por etapa (DND-207)

`FrameProfiler` (`engine/frame-profiler.ts`) mede cada quadro da mesa publicada, do pedido ao fim, com ou sem o Diagnóstico aberto. Pertence ao `TableEngine`, entra e sai com a mesa e não desenha nada a mais.

- **Etapa:** `stage("fog", () => …)` dá o trecho a uma etapa. O que outra etapa fizer dentro dele é só dela: a soma das etapas é o tempo do desenho. O renderizador já abre a etapa de cada posição (`work`, em `maps/renderer.ts`), na descrição e na pintura. **Camada nova que faz outro trabalho na mesma posição precisa dizer qual.** Fora de um quadro medido, `stage` só executa.
- **Conferência:** comparação com o clássico passa por `checking(…)`. Vira a etapa `checks` e nunca conta como trabalho da etapa nem do motor.
- **Gesto:** `mark("tokens" | "drawing" | "light" | "exploration")` anuncia o que a pessoa faz. Câmera e zoom saem da comparação com o quadro anterior. Luz e exploração só dão nome ao quadro sem gesto; dois gestos juntos vão para **Atividade simultânea**.
- **Contexto:** atividade, complexidade (a maior faixa entre mapa, Canvas, tokens e paredes), qualidade em vigor e número local da cena. No máximo 16 contextos; o usado há mais tempo sai, e os quadros dele contam como perdidos.
- **Motor:** vale o que respondeu na etapa, não o escolhido. Etapa sem conta de motor fica sem nome de motor.
- **Quadro inteiro:** é comparado sem a conferência e pelo motor que planejou. Rust escolhido sem planejar (`idle`), os dois no mesmo quadro (`mixed`) e volta ao Clássico no meio (`recovery`) ficam à parte: só Clássico e Rust formam par.
- **Vídeo de fundo:** quadro que só redesenha o fundo é medido em separado, fora do FPS.
- **Zerar amostra:** quadro, plano ou leitura começados antes não entram na amostra nova.
- **Intervalo:** só entre quadros do mesmo movimento. O quadro pedido até 1 s depois do anterior continua o movimento, mesmo que demore: página travada é pausa, repouso não. Aba oculta e erro no desenho contam como perda.
- **WASM** (`vtt-engine/bridge.ts`): `measured` envolve cada capacidade depois da conferência de abertura e separa preparo e escrita, execução e leitura com conferência. Preparo e escrita são um número só, assim como leitura e conferência: os adaptadores fazem os dois juntos. Buffer novo em `wasm-*.ts` chama `sent` e `received`.
- **Aplicativo:** `nativePlan` informa cada plano antecipado (aproveitado, atrasado, só conferido, divergente ou sem resposta), com o cálculo e a ida e volta.
- **Memória:** `FrameMemory` lê no máximo a cada 5 s, e só com a mesa desenhando. As fontes nunca são somadas.
- **Envio:** `TableEngine.collection` junta os mesmos quadros em séries por minuto e os manda ao servidor, no ambiente de teste do épico ([contrato](../../docs/campaigns/dnd-207/contrato-agregados.md)) e, com a opção ligada, em produção ([contrato](../../docs/campaigns/dnd-208/contrato-producao.md)). Etapa, atividade ou métrica nova entra em `engine/diagnostic-catalog.ts`; o servidor recusa o que não está lá. A página só envia para a publicação que a serviu (`usePublication`).
- **Falha:** erro da medição não chega ao desenho. O quadro entra como perdido.
- **Fora do alcance:** o tempo interno da placa de vídeo. O tempo de um comando do Canvas é o que o navegador levou para aceitá-lo.

## Equivalência

`tests/fixtures/vtt-engine/geometry.json` guarda as respostas do TypeScript e é conferido, com igualdade exata, em três lugares: TypeScript (`equivalence.test.ts`), Rust nativo (`meridiano-core/tests/vectors.rs`) e binário real (`wasm.test.ts`). `collision.json` faz o mesmo com passagem, repouso, travessia e recorte de portas (`collision.test.ts`, `collision_vectors.rs` e `wasm.test.ts`), sem folga nas decisões. O seno e o cosseno da rotação são calculados pelo chamador, para não depender da biblioteca matemática de cada alvo.

`map.json`, ao lado, faz o mesmo com as regiões (`map-equivalence.test.ts`, `meridiano-core/tests/map.rs` e `wasm.test.ts`).
`movement.json` cobre grupos deslocados, encaixe e interpolação (`movement.test.ts`, `movement_vectors.rs` e `wasm.test.ts`).

`light.json` guarda cada canal de cada ponto da luz (`light.test.ts`, `light_vectors.rs` e `wasm.test.ts`), sem folga. O Rust soma em precisão simples e arredonda o empate para o par, como `Float32Array` e `Uint8ClampedArray`.

`sight.json` guarda a máscara inteira e uma amostra dos canais (`sight.test.ts`, `sight_vectors.rs` e `wasm.test.ts`), também sem folga.

`fog.json` guarda fragmentos e pixels inteiros, em sequências `[valor, quantos]` (`fog.test.ts`, `fog_vectors.rs` e `wasm.test.ts`), sem folga. Mudar um valor dele muda o que já está gravado.

`compose.json` guarda os planos inteiros (`compose.test.ts`, `compose_vectors.rs` e `wasm.test.ts`), sem folga. `map-composition.test.ts` compara, pixel a pixel e em um Canvas simulado, o quadro incremental com o refeito inteiro.

`map.json` também é conferido pelo aplicativo (`desktop/src-tauri/tests/native_engine.rs`), que compila o mesmo `meridiano-core`. O nativo só adianta contas de `map`; o caminho síncrono do quadro continua sendo WASM ou TypeScript.

Regrave com `pnpm engine:vectors` **só ao acrescentar casos**. Um valor existente que mude é regressão.

## Binário e distribuição

`pnpm engine:build` gera `public/engine/manifest.json` e `meridiano.<hash>.wasm`, fora do git. O manifesto é lido sem cache; o binário muda de nome com o conteúdo. O carregador usa `withBasePath`, confere versão do contrato, funções e uma conta curta de cada capacidade. No `Dockerfile`, um estágio Rust compila antes do `next build`; no CI, o job **Motor da mesa (Rust)** testa o núcleo, compila e confere o binário, e o deploy espera por ele.

Sem o binário (desenvolvimento local comum), a mesa funciona no clássico e o Diagnóstico informa que o motor não está disponível.

## Diagnóstico

Botão **Diagnóstico** no cabeçalho, ao lado de Qualidade, para mestre e jogador. Não exige permissão nova: mostra só dados técnicos do próprio aparelho.

- Os quadros vêm do `onDraw` do Canvas, que aceita vários ouvintes. O vídeo de fundo não conta.
- A amostra só corre enquanto a régua muda. Repouso e aba oculta a encerram, sem temporizador pendente.
- FPS vem do intervalo entre quadros desenhados; o tempo de desenho é outro valor. Pausa é intervalo acima de 100 ms com quadro pedido.
- Cada mudança da régua vale **um** quadro: o primeiro que pinta a prévia dela (`preview` liga a prévia à mudança, `paint` consome). Mudança é a ponta andar ou um vértice entrar ou sair (F, Backspace, Desfazer); sem mover a ponta, ela não herda o motor do encaixe anterior. Prévia republicada com os mesmos pontos e o ponteiro parado (pinça, soltar o dedo, trajetória cheia) não é mudança. Ping, cursor ou qualquer outro redesenho fica fora da amostra e do intervalo.
- O quadro entra no grupo do motor que **trabalhou** naquele movimento, e não do escolhido. Com Livre, Shift ou mapa sem grade, o encaixe não conta. Sem nenhuma conta de motor (área com encaixe Livre), vai para "Sem operação de motor".
- Percentis usam uma janela limitada de observações; o pior valor e as contagens cobrem a amostra toda.
- Em grade e régua, os dois motores nunca rodam juntos. Para comparar em um teste controlado, meça, troque o motor e repita. Em partida real, não: cada pessoa fica com um motor, e a comparação é feita depois ([roteiro](../../docs/campaigns/validacao-dnd-208.md)).
- Colisão: custo por consulta separado por motor e por faixa de obstáculos (0, até 50, até 250, até 1.000 e acima), preparação do índice à parte, conferências, divergências e falhas. O tempo da conferência não entra na amostra. **Zerar amostra** limpa tudo.
- Iluminação: custo por região, por motor e por faixa de fontes e de paredes; luz e desenho por quadro; intervalos acima de 16,67 e 33,33 ms, no total e por faixa (a da região mais complexa do quadro, uma vez por fontes e uma por paredes); resolução menor, refinamentos, conferências e falhas. Um quadro conta uma vez, pelo motor que calculou a última região, e só se calculou alguma: repouso, aba oculta e vídeo ficam fora.
- Visão: custo por recorte e por quadro que a calculou, sem a conferência; quadros acima de 8 ms; resolução menor e refinamentos; da mudança recebida da sala ao desenho; períodos com visão individual, compartilhada (o `vision.shared` do servidor) e no escuro; a mudança que só cobre a tela conta como atraso do motor que a pintou, ou como medida perdida; conferências, falhas e medidas perdidas. O movimento do próprio ponteiro já é medido em Movimentação. Nenhum dado diz quem enxerga ou onde.
- Névoa: custo por bloco composto, sem a conferência; blocos refeitos com o mapa original; períodos de uso; conferências, divergências, falhas e composições sem medida.
- Composição: interações concluídas e interrompidas (uma por período de desenho, encerrada por 1 s parado, no motor que a abriu), tempo por quadro sem a conferência, pausas (mais de 100 ms do pedido ao fim do quadro), quadros completos e incrementais, regiões refeitas, área aproveitada, conferências e falhas. No Clássico, a área aproveitada é zero. Aba oculta conta em **Registros perdidos**.
- Quadros por etapa (DND-207), dentro de Composição: atividade e cena à escolha, FPS, espera, desenho, custo e participação de cada etapa, chamadas ao WASM, comparação entre motores no mesmo contexto, contas fora do quadro, planos do aplicativo e memória por fonte. Com menos de 30 quadros, a amostra é insuficiente. Sem os dois motores no mesmo contexto, **Sem referência comparável**. Mostra também a situação do envio ao Opex; **Recebimento confirmado** só aparece depois que o Opex grava.
- Dados e efeitos: resultados recebidos e como cada um apareceu (3D, preferência, capacidade, falha, interrompido), lançamentos e dados em movimento com pico, reduções e recuperações. Compara o tempo do pedido ao fim dos quadros com e sem dados rolando, só com a câmera em movimento, na mesma cena, no mesmo motor e no mesmo tipo de quadro; com menos de 20 de cada lado, mostra **Amostra insuficiente**. É uma estimativa.
- Movimentação: arrastes por motor com um desfecho cada (confirmado, recusado, sem confirmação, falha, cancelado, solto no mesmo lugar), custo por conta e **do ponteiro ao desenho**, que vai do último movimento ao quadro que o mostra. Movimento trocado por outro antes do quadro é contado à parte.
- Memória: heap do JavaScript (só onde o navegador informa) e memória linear reservada pelo WASM. Nenhuma é a RAM do aparelho. A leitura é refeita quando o núcleo entra ou sai.
- No aplicativo de Windows, a seção **Dndicas Desktop** soma versão, capacidades e memória dos processos ([desktop.md](desktop.md)). O motor é o mesmo WASM.

### Recursos da mesa

Em **Memória**, contagem do `engine.memory` (`engine/memory-telemetry.ts`): nível, bytes em uso, em preparo e guardados, pico, estimativa gráfica, liberações por motivo, reaproveitamento, cancelamentos, trocas de cena e o que restou na última saída. Uma troca conta uma vez, quando a cena aceita a primeira ação; republicar ou reconectar não conta. O pico fica com o motor que atendia naquele momento, mesmo que a cena tenha ficado utilizável por outro (nesse caso, com zero conclusões). Liberações, reduções e recuperações aparecem também por faixa de cena: a liberação é da faixa do mapa de onde o recurso veio. Falha na contagem soma em **Registros perdidos** e não chega à mesa. São bytes administrados pela mesa, e não a memória do aparelho. O heap e a reserva do WASM seguem em linhas próprias.

### Mapas

Uma linha por lugar (mesa ou Preparação) e por caminho (direto, TypeScript, Rust). Cada abertura conta uma vez, no motor que planejou por último; zoom e regiões novas não abrem outra. O tempo com a página oculta não entra. Falha do original com a miniatura na tela aparece em Falhas na hora, mas não encerra a abertura: se a nova tentativa der certo, ela conclui e guarda os tempos desde o início. Até lá, o painel mostra **Aguardando nova tentativa** no lugar de **Abrindo…**. O pico soma as regiões guardadas e reservadas pela mesa: a imagem decodificada pelo navegador e a placa de vídeo ficam fora. `mapUsage` é uma contagem por página e zera junto com **Zerar amostra**.

## Telemetria

**Nada do `engine.memory`, do `engine.grid`, do `engine.collision`, do `engine.map`, do `engine.move`, do `engine.light`, do `engine.sight`, do `engine.fog`, do `engine.compose`, do `engine.dice` nem dos quadros por etapa vira série do SDK.** Os agregados da mesa vão ao Opex por outro caminho ([telemetry.md](telemetry.md#diagnóstico-detalhado-em-produção)). Com o transporte do navegador em uso, o processo já ocupa as 1.629 séries permitidas, como `budget.test.ts` confere. Tentativas, conclusões (`finished`), conclusões no clássico de gestos abertos no Rust (`recovered`), cancelamentos, falhas e voltas ao clássico são contados por gesto em `EngineUsage` e aparecem só no Diagnóstico. A conclusão é do motor que respondeu pelos **pontos finais**: se a ferramenta soltou antes de o Canvas medi-los, `end` faz essa conta. O Prognóstico não recebe essas contagens por gesto. `MovementUsage` conta os arrastes da mesma forma, com o comando enviado como chave: reenvio e resposta repetida não contam de novo. Para a colisão, o que já existe é `table.move`: a soltura barrada conta como recusa, uma vez por operação, mesmo reenviada (`firstOutcome("move-blocked")`). A conta usa `once`, de `measureCampaign`: a recusa sai sem esperar o banco, porque a sala segura os quadros de todos até ela. Publicar exige abrir espaço na cota ([telemetry.md](telemetry.md)); os contadores saem dali.

## Como estender

1. Acrescente a capacidade em `contracts.ts`, no fim da lista: a ordem é o código no binário. Repita em `scripts/engine/build-wasm.mjs`.
2. Matemática em `meridiano-core`, exportação em `meridiano-wasm`, adaptador em `wasm-adapter.ts`, com a verificação curta.
3. Referência clássica e vetores novos antes de ligar na mesa.
4. Mudou a assinatura ou o sentido de uma função existente: suba a versão do contrato nos dois lados.

Validação e roteiro: [grade e régua](../../docs/campaigns/validacao-dnd-190.md) · [colisão](../../docs/campaigns/validacao-dnd-191.md) · [mapas](../../docs/campaigns/validacao-dnd-192.md) · [movimentação](../../docs/campaigns/validacao-dnd-194.md) · [luz](../../docs/campaigns/validacao-dnd-195.md) · [visão](../../docs/campaigns/validacao-dnd-199.md) · [névoa](../../docs/campaigns/validacao-dnd-201.md) · [memória](../../docs/campaigns/validacao-dnd-200.md) · [composição](../../docs/campaigns/validacao-dnd-203.md) · [custo por etapa](../../docs/campaigns/validacao-dnd-207.md)
