# Tokens da mesa · DND-88

`replaceImage` troca apenas `assetId` de uma peça avulsa do mestre, com alvo e revisão, na preparação ou na mesa. Carregue o novo asset no `tokenAccess` antes do comando. `mediaId` identifica originais da [biblioteca](campaign-media.md); sua remoção deve verificar cenas e históricos dos dois modos.

Na soltura (DND-113), `sameDrop` compara o destino final com a origem na grade, respeitando Shift, tamanho e rotação. Voltar à mesma casa encerra a prévia sem comando nem histórico. Com barreiras, o comando conserva a trajetória bruta e a posição pretendida; a projeção local usa o destino encaixado. Uma obstrução conhecida limita o percurso à parte válida. `PendingMoves` espera a confirmação e a revisão dos alvos no cache da sala antes de liberar dependentes. Recusa ou ajuste incompatível descarta movimentos dependentes; os demais continuam. A posição antecipada não alimenta a visão do jogador.

`light` e `sight` pertencem à representação. `visible` verifica apenas a publicação estática. A [projeção de visão](campaign-vision.md) determina o conjunto final por destinatário, inclusive para imagens e gestos.

`elevation` (DND-107) é um número opcional exibido no token, na unidade do lugar, de −1.000 a 1.000. Não altera visão, colisão nem distância. A troca de [andar](campaign-floors.md) muda a cena do mesmo registro: não crie um token novo para isso.

Consulte [barreiras](campaign-barriers.md) antes de alterar posição, snap ou histórico. `path` contém deslocamentos mundiais relativos à posição oficial. Preserve `stamp` desde o começo do gesto, inclusive na recuperação HTTP. O jogador só vê a criatura nas prévias autorizadas; o contorno pontilhado indica sua intenção.

`TableSession.indicators` associa o ID de cada token à [projeção de combate](campaign-combat.md). `drawCombat` desenha sobre a posição exibida em `drawToken`. A habilidade de mover continua independente de ler, editar e rolar.

DND-110: com `TableContext`, o arraste mostra `local` livre e `destination` encaixado. `PendingMoves` serializa grupos com alvos em comum. O controlador envia posições somente para quem recebeu o objeto em seu `Board`. `tokenService` valida a soltura. O protocolo HTTP de gestos descrito abaixo permanece para compatibilidade.

Edições de rascunho preservam a sala e seus gestos. Na publicação, alterações estruturais pelo socket reconstroem o quadro privado de cada destinatário. A escrita do editor de Cenas na cena da mesa avisa a sala, que relê e redistribui sem cair (DND-159). Ao cair a conexão, `TableSession.disconnect` cancela a captura pelo controle do Canvas e recupera por UUID os comandos enviados sem confirmação. A troca de nome ou cor atualiza os membros da sessão e repinta os cursores sem recriar o provider.

`TokenWorkspace` também monta as [ferramentas colaborativas](campaign-tools.md) na publicação. Registre primeiro os tokens e componha as demais interações com `addTool`. O token continua visível quando a interação está inativa.

## Uso

O mestre escolhe um personagem ou uma instância de NPC na biblioteca e clica na posição do mapa ou arrasta o cartão. Também pode enviar uma imagem avulsa ou colocar um pseudo-token privado. Duplicar uma representação preserva o vínculo e os PV da instância. Para PV independentes, prepare outro NPC no lobby.

O diário e o mundo também colocam tokens (DND-125): "Colocar na mesa" no menu de uma menção com ficha vinculada, ou arrastar a menção até o mapa. Todo pedido de fora da mesa passa por `requestPlaceToken` (`tokens/place-token.ts`), que devolve `false` quando não há cena pronta. As janelas de consulta saem da frente ao posicionar, e durante o arraste ficam transparentes ao ponteiro (`data-token-drag`).

Selecione com clique ou Ctrl/Cmd + clique em [Mover ou Selecionar](campaign-tools.md#mover-e-ferramenta-estável-dnd-188); o retângulo é só de Selecionar. Nas duas, arraste o token para movê-lo. Use o botão direito para editar (o token não mostra botão flutuante de **Propriedades** ou **Enquadrar** desde a DND-114; as duas opções ficam no [menu de contexto](#menu-de-contexto-e-visibilidade-dnd-160)), **Camadas** para alcançar itens sobrepostos e as alças para redimensionar e girar. Desbloqueie antes de mover. Esc cancela, Delete exclui na hora (desde a DND-121, na mesa e na preparação), Ctrl/Cmd + D duplica, Ctrl/Cmd + Z desfaz e Ctrl/Cmd + Shift + Z refaz. O foco deve estar no mapa. A roda altera o zoom; o botão central ou Espaço + arrasto move a câmera.

No toque, arrastar só move o token já selecionado. Tokens pequenos têm área mínima de 44 px na tela para o dedo, e segurar abre o menu. Veja [toque](campaign-tools.md#toque-dnd-106).

### Menu de contexto e visibilidade (DND-160)

O botão direito, o toque longo, **Ações** e a tecla de menu (ou Shift+F10) abrem o mesmo menu na mesa e na preparação. A ordem é: estado da seleção, visibilidade, alvo, edição, ficha e **Combate ▸**, área de transferência e, separado no fim, **Excluir**.

- **Ações de combate (DND-184):** **Rolar iniciativa**, **Solicitar iniciativa**, **Solicitar teste** e **Ajustar PV** ficam no primeiro nível, junto de **Abrir ficha**. **Combate ▸** guarda **Condições e concentração** e **Adicionar/Remover do combate**. O alvo dessas quatro é sempre o token da frente sob o ponteiro (`menu.target`). Se a seleção mantida for outro token, atrás dele, elas levam o nome do alvo (**Ajustar PV · Bia**); **Abrir ficha** e **Combate ▸** continuam no selecionado. Uma ação indisponível diz o motivo. As regras estão em [combate](campaign-combat.md) e [testes](campaign-checks.md).
- **Campo sobre o token:** `HpQuickAdjust` fica no `body`, com âncora virtual em `tokenBounds` + `control.toScreen`. O tamanho não muda com o zoom e ele segue o token. Fecha com Esc, clique fora, token fora da projeção, perda de permissão ou mesa suspensa. Ao fechar, devolve o foco ao canvas mesmo com uma janela da mesa aberta, salvo se outro controle já o tomou.
- **Regras num só lugar:** `tokens/visibility.ts` diz quem pode ser mostrado ou ocultado (`exclusion`), para o menu e para o servidor. Ficam de fora pseudo-tokens (inclui luz invisível), camada Mestre e tokens sem vínculo. `table/editor/token-menu.ts` monta as ações sem React; o componente só desenha.
- **Comando `visibility`:** `{ scope, hidden, targets, group? }`, só do mestre. `single` leva um token. `selection` leva só os enviados e nunca se expande para o grupo. `group` leva em `targets` exatamente os membros elegíveis e, em `group: { from, members }`, o token que abriu o menu (com revisão) e a composição inteira, com os que ficam de fora. A revisão do token não muda quando outro membro entra, sai, é excluído ou deixa a camada Mestre, então o servidor confere os três e responde 409. Qualquer divergência cancela tudo, e um pedido que não muda nada é recusado.
- **Recusa:** a projeção local é desfeita e o quadro é relido por HTTP, porque a consulta fica desligada com a sala conectada. A mesa só libera nova ação depois da releitura, e a seleção continua. Se a leitura falha ou expira, `room.resync()` refaz a admissão na sala, que entrega um quadro completo antes de liberar a mesa; só nessa recuperação a troca de `presentation` mantém a seleção (`resumed`), inclusive quando uma tentativa de admissão falha e outra é feita. Em "Ver como", ou a caminho dele, nada é relido: o cache é do jogador, e o quadro do mestre cobriria a prévia.
- **Propriedades com alterações não aplicadas:** abrir ou cancelar o menu sobre a mesma seleção não fecha o painel. Ação que grava ou troca de alvo pede confirmação do descarte (`leave` em `TokenWorkspace`, `guarded` em `table/editor/commands.ts`). Marque com `safe` a ação que não grava tokens nem troca a seleção.
- **Posição:** a âncora do menu é portada para o `body`. Dentro da janela da preparação, o `transform` dela deslocaria o `position: fixed`.
- **Histórico:** uma entrada por ação, só com quem mudou. Desfazer devolve cada token ao próprio estado.
- **O `edit` continua valendo** para **Propriedades** e para abas antigas.
- **Estados mistos:** o menu mostra os dois destinos com o total de elegíveis. Nunca inverta um a um. Bloqueio e espelhamento seguem a mesma regra.
- **Camada Mestre:** **Tirar da camada Mestre ▸** é uma ação separada, e cada destino avisa quantos tokens ficarão visíveis. Um token nessa camada pode ter `hidden: false`, e a troca o revela na hora.
- **Mostrar não é dar acesso:** névoa, visão, controle e ficha seguem as próprias regras.
- **Destaque:** a ação em foco no menu contorna no mapa só os tokens que ela muda (`Action.affects`, `drawAffected`).
- **Jogador:** não recebe o estado nem ações de visibilidade.
- **Preparação:** o menu grava só no rascunho e não oferece combate, portas, apontar nem copiar e colar. A seleção continua depois de cada gravação. Minimizar a janela fecha o menu.
- **Ação nova no menu:** `keep` mantém o menu aberto, `hint` explica, `reason` diz por que está desabilitada e `danger` leva para o fim.
- **Limite:** 100 tokens por comando. Acima disso a ação fica desabilitada com o motivo.
- **Medição:** `server/token-metrics.ts` registra cada tentativa. Veja [produção](deployment.md#uso-de-mostrar-e-ocultar-tokens-dnd-160).

[Roteiro de validação](../../docs/campaigns/validacao-dnd-160.md).

### Janela de propriedades (DND-121)

`TokenInspector` reúne tudo num só rascunho, com grupos `WindowSection` (`components/window/`, compartilhados com as [outras janelas da mesa](../use-componentes-ui.md)): Geral, Imagem, Tamanho e rotação, Camada e ordem, Visibilidade e trava, Luz, Visão e Ações.

- **Aplicar e Descartar:** o rodapé fixo envia um único `edit` só com os campos alterados, portanto uma entrada no desfazer. `tokens/inspector-draft.ts` calcula as diferenças com a mesma igualdade do servidor e valida pelo schema do comando; campo inválido bloqueia **Aplicar** e mostra o erro.
- **Ações imediatas:** ordem, duplicar, trocar imagem e enquadramento gravam na hora e ficam desabilitadas, com o motivo escrito, enquanto houver rascunho. **Remover** fica sempre disponível.
- **Luz e Visão:** cada grupo tem interruptor próprio e predefinidos sempre visíveis (`vision/presets.ts`); escolher um predefinido liga o recurso. Os ajustes finos só aparecem com o recurso ligado. Visão existe apenas para personagem e NPC; seus predefinidos não mexem em compartilhamento nem em autorização.
- **Unidades:** todo número usa `UnitField`, com a unidade ao lado (m ou ft da cena, graus, casas, px). A intensidade aparece em %.
- **Contorno:** o alcance do rascunho aparece tracejado no mapa enquanto a janela está aberta, já com a rotação ainda não aplicada.
- **Seleção múltipla:** só camada, visibilidade, trava, espelhar e ações. Valores diferentes ficam avisados e só mudam se forem tocados.
- **Jogador:** vê apenas o enquadramento do próprio token.

### Camadas e biblioteca (DND-148)

`TokenLayers` agrupa os tokens por camada, com a quantidade e os estados Oculto, Bloqueado e Sem vínculo em ícone e texto. A camada Mestre só existe para o dono. `TokenLibrary` tem quatro abas: Personagens, NPCs e monstros, Imagem e Pseudo-token.

## Persistência e acesso

- O servidor exige `campaigns.play`, vínculo `joined` e campanha ativa. O mestre é o dono com papel `owner`. `server/token-access.ts` resolve responsáveis, cor e retratos em lote. Um jogador move e enquadra o personagem próprio; para NPC delegado, só o movimento depende de `move`. A projeção pública omite referências de origem, notas, arquivos internos, itens privados e vínculos indisponíveis.
- Em `/api/campaigns/:id`, `GET /table/tokens` lê a publicação e `GET /scenes/:sceneId/tokens` lê a cena do mestre: o rascunho ou, se ela [está na mesa](campaign-scenes.md), o que está em jogo. Cada raiz aceita `POST /commands` com `X-Operation` UUID e `If-Match` da publicação ou preparação. Os alvos levam a revisão individual. Os contratos ficam em `tokens/schema.ts`. `409` exige recarregar o estado oficial. Não aplicar uma transformação antiga a uma revisão nova.
- `campaign_scene_tokens` guarda `live`, `base` e `draft`. Ausência de `draft` acompanha a mesa; `null` representa remoção. Cena na mesa não aceita rascunho novo (409 `SCENE_ON_TABLE`), salvo a reserva de encontros e a distribuição do elenco. A ativação combina campos diferentes e recusa alterações incompatíveis. A ação de manter a versão da mesa remove os rascunhos conflitantes. Cópias recebem IDs novos. `campaign_scenes.tokenRevision` ordena respostas sem publicar de novo o mapa. A escrita de `campaign.revision` serializa mudanças com as demais ações da campanha.
- `campaign_token_operations` guarda o histórico da preparação e operações legadas. Ativar encerra o histórico do rascunho. O [editor da mesa](campaign-table-editor.md) mantém as 50 operações reversíveis mais recentes por participante e publicação.
- `POST /token-assets` recebe bytes com MIME correspondente (PNG, JPEG, WebP estático ou GIF), até 10 MiB, 4096 px por lado, 300 quadros e 64 MP acumulados. `campaign_token_assets` aponta para o prefixo privado `campaigns/`. `GET /:tokenId/image?v=…` nas duas raízes revalida acesso depois de abrir o arquivo. O enquadramento pertence ao token. Arquivos podem ser usados em várias cenas e no histórico.

Após 24 horas, cada novo upload verifica até cinco arquivos antigos. A limpeza preserva referências de todas as cenas, bases de preparação e operações reversíveis. A transação marca o arquivo órfão antes da exclusão no storage. Se a exclusão falhar, outra execução pode repetir a limpeza.

## Canvas e sincronização

`tokens/geometry.ts` usa coordenadas do mundo e as funções do mapa calibrado. A referência do grupo recebe o encaixe, os demais recebem o mesmo deslocamento. Shift ignora apenas o encaixe.

### Grupos de tokens (DND-122)

- **Dado:** `groupId` opcional em `live`/`draft`, sem coleção própria. Cópia da cena, publicação e histórico o tratam como qualquer campo do token. As regras puras ficam em `tokens/groups.ts` (`membersOf`, `joined`, `leaders`, `followers`, `canGroup`, `shareGroups`); um `groupId` sem par é ignorado.
- **Comandos:** `group` (dois ou mais tokens) e `ungroup`, só do mestre. `group` reúne os escolhidos e todos os membros dos grupos deles sob um id novo, até `GROUP_LIMIT` (100). `ungroup` desfaz o grupo inteiro. Pedido sem efeito é recusado. Cada ação é uma entrada do histórico.
- **Colisão no arraste (DND-191):** `tokenTool` recebe `walls` (`Walls`, de `engine/collision.ts`) e prende o motor até o fim do gesto. Todo caminho que encerra o gesto passa por `reset` ou `release`. Veja [Motor da mesa](vtt-engine.md).
- **Motor do arraste (DND-194):** as posições da prévia, do encaixe e dos arrastes alheios saem de `Movement` (`engine/classic-movement.ts`), em Rust ou em TypeScript. A gravação não muda. Veja [Motor da mesa](vtt-engine.md).
- **Movimento:** o cliente manda em `targets` só os tokens pegos, um por grupo, com o arrastado primeiro. `executeCommand` acrescenta os demais membros a partir de todos os tokens da cena (`sceneTokens`), marcados com `carried: true` em `Change`. O acompanhante recebe o mesmo deslocamento e só muda de posição: não passa por colisão, `canMove`, visibilidade nem trava, e pode atravessar parede. Se a parede encurta o movimento do token pego, o corte vale para o grupo inteiro. Desfazer e refazer seguem a mesma regra, mas `reverse` recusa a operação inteira (409) se o acompanhante e quem o conduziu já não estão no mesmo `groupId`: sem o vínculo, `carried` não dispensa permissão.
- **Privacidade:** o jogador só recebe `groupId` quando vê dois ou mais membros (`shareGroups`, em `server/tokens.ts` e em `roomScene`), porque um membro sozinho com grupo revelaria outro oculto. `moved` também omite quem ele não vê. Ao criar outra saída com tokens, aplique os dois filtros.
- **Só o token escolhido:** tamanho, rotação, propriedades e enquadramento. Token travado não inicia o arraste, mas acompanha o grupo.
- **Exclusão e cópia:** excluir tira o token do grupo e, se sobrar um, limpa o `groupId` dele na mesma operação. Duplicar ou colar o grupo inteiro cria outro grupo; parte dele cria tokens soltos.
- **Cliente:** a prévia, `pendingBoard` e `PendingMoves` movem os membros visíveis juntos, e arrastes seguidos por membros diferentes do mesmo grupo esperam um pelo outro. O acompanhante que sai da visão deixa a prévia sem cancelar o gesto; mudança real no grupo do token pego cancela.
- **Indicação (só mestre):** selecionar um membro contorna o grupo inteiro com tracejado (`drawGroupMember`), e **Propriedades** lista os nomes dos membros.

### Régua durante o arraste (DND-122)

Com Ctrl ou ⌘ apertado durante o arraste, `state.ruler` do `tokenTool` liga a origem do token arrastado ao destino já encaixado, ou ao ponto em que a parede o segurou. O desenho usa `drawVisual` com `kind: "measure"` e `initialOptions` (modo régua), a mesma conta da ferramenta Régua. A tecla vale com o ponteiro parado (`keydown`/`keyup` chamam `measure`) e a régua some ao soltar o token, cancelar ou a janela perder o foco. Nada é enviado à sala nem vira desenho. Ctrl/⌘ antes do clique continua alternando a seleção.

### Alças de tamanho e rotação (DND-120)

- **Tamanho:** `resizeToken(t, p, grid, start, free)` devolve `{ size, position }` com o canto oposto parado. Com grade ligada e encaixe (`grid.enabled && grid.snap`) e sem Shift, cada lado passa por `snapTokenSide`: ½ abaixo de 0,75 e células inteiras de 1 a 100; o centro vai para `snapTokenPosition` do novo tamanho. Livre, o lado anda em passos de 0,1. Token redondo tem um único lado (o maior gravado mais o maior deslocamento local), mesmo que o inspetor o tenha deixado com medidas diferentes.
- **Rotação:** `rotateToken(t, p, free)` arredonda para múltiplos de `ROTATION_STEP` (15°) sem Shift, com qualquer configuração da grade.
- **Shift:** lido em cada evento do ponteiro e também por `keydown`/`keyup` em `useTokenInteraction`, que chama `shift(v)` do `tokenTool` e recalcula com o último ponto sem esperar o ponteiro se mover.
- **Luz do mestre:** durante as alças (`handles()` do `tokenTool`), `useTokenInteraction` entrega à visão a forma confirmada; só o desenho do token segue a forma provisória. A prévia de luz do arraste continua.
- **Confirmação no meio de outra alça:** se a revisão do token muda com posição, tamanho e ângulo iguais aos do início da captura (confirmação da soltura anterior), `stale()` adota a revisão nova, reenvia na hora a amostra `transform` com a referência nova (a sala descarta a antiga) e o gesto segue; outra forma cancela. No redimensionamento, trocar o recorte (`circle`) também cancela, porque muda o cálculo do lado.
- **Token bloqueado:** `executeCommand` recusa `patch.position` com 403 quando o token não pode ser movido (`canMove`); as demais edições do inspetor continuam valendo em token bloqueado.
- **Valor junto do cursor:** `state.hint` (`transformLabel`: "45°", "2 × 2", "½ × ½", "1,3 × 2"), desenhado por `drawGestureHint` na camada `selection`.
- **Prévia na sala:** durante o gesto o cliente envia a amostra `transform` (`{ action: "transform", target, position, size, rotation }`, schema em `tokens/schema.ts`), que nunca é comando. A sala só aceita do mestre (fora de Ver como), com o alvo `canMove` na revisão atual, e repassa por `allowedPositions` + `view.sees`, sem trajetória nem prévia de luz. `projected` aplica `size`/`rotation` no observador. O caminho HTTP/Pusher antigo continua só com `move`.
- **Soltura:** um único `edit` com `size` + `position` (ou `rotation`), uma entrada de desfazer. O patch do `edit` aceita `position` só com um alvo (`refine` no schema). `isTransformEdit` identifica esse `edit` (um alvo, só `size`/`rotation`/`position`) e o manda para `PendingMoves`, que segura a projeção até a revisão confirmada, passa a revisão a um arraste dependente e não confere `stamp` de barreiras em `edit`; recusa devolve o token ao estado do servidor com "Não foi possível aplicar a alteração. Confira a mesa.". A sala segura o encerramento do gesto até o commit do `edit`, como no `move`. Edições do inspetor (com `name`, `ring` etc.) seguem livres e fora da fila.
- **Sem mudança:** clique curto, voltar abaixo do limiar de 3 px ou soltar no mesmo tamanho/ângulo não grava e encerra a prévia; Esc cancela e restaura. `tokens/renderer.ts` desenha nas camadas do Canvas e `tokens/animation.ts` compõe GIFs com `gifuct-js`, incluindo descarte e transparência.

`POST /table/tokens/gestures` com `X-Gesture: reserve` valida o movimento e entrega uma reserva de uso único (`ticket`). Só o arrasto ainda ativo envia `X-Gesture: start` com `X-Reservation: <ticket>` e a posição mais recente. O servidor revalida o movimento e devolve `drag` para uso em `X-Gesture` nos próximos quadros e no cancelamento (`X-Cancel: 1`). `accepted` confirma o registro do primeiro quadro. O aviso pelo Pusher ocorre em paralelo e a abertura responde sem esperar a publicação. Se a sessão abriu com `accepted: false`, o cliente aguarda 50 ms e reenvia a posição mais recente, inclusive com o ponteiro parado. Cancelar, soltar ou desmontar interrompe o reenvio.

Se o servidor responder `expired` ao reenvio após os 50 ms, o cliente reabre a sessão uma vez com a última posição do arrasto ainda ativo. Se o primeiro quadro da nova sessão também sofrer limitação e expirar no reenvio, o cliente indica falha de sincronização e interrompe as tentativas automáticas.

`X-Sequence` cresce dentro da sessão. O servidor limita a frequência a 20 Hz com `gestureScope` e numera os eventos entre sessões. O observador ordena as respostas pela sequência do servidor por membro e publicação. Usa a duração da consulta e `deliveredAt - at` apenas para calcular a expiração.

A abertura consome a reserva e invalida as anteriores do mesmo membro e publicação na ordem de emissão pelo servidor. Aberturas atrasadas ou repetidas recebem `drag: null`. Reservas e sessões expiram após 1,5 s (a sessão renova a cada quadro aceito). Há até 4096 reservas e sessões simultâneas por processo; ao atingir o limite, `ticket: null` sinaliza indisponibilidade de prévias. Arquivar a campanha libera imediatamente reservas, sessões, quadros, temporizadores e controles de frequência. Quadros com sessão vencida recebem `synced: false, rejected: "expired"`; o cliente reabre uma vez e reenvia a posição mais recente apenas se o arrasto continuar ativo. Um quadro de sessão substituída (`superseded`) não dispara recuperação.

Os canais individuais recebem avisos sem IDs ou posições dos tokens. `GET /table/tokens/gestures/[memberId]` valida vínculo e visibilidade e reconfirma `campaigns.play`, identidades real e efetiva, publicação, revisão e `accessVersion` na mesma leitura transacional. Antes da entrega, confere novamente a campanha no primário fora do snapshot e verifica se o quadro continua pendente. A troca de publicação confirmada descarta quadros, sessões e sequências anteriores antes da auditoria. A sessão e o quadro ficam em memória e exigem o mesmo processo para POST e GET. A confirmação final passa pela API mesmo sem prévias. TanStack Query revalida ao recuperar a conexão, no foco e a cada 15 s.

O painel do token minimizado fica na [barra de janelas](../use-componentes-ui.md). Fechar por ela, com propriedades por aplicar, traz o painel de volta e pede confirmação (DND-183).

Se o upload terminar com a janela minimizada, a biblioteca guarda o resultado e oferece **Posicionar** ao restaurar. Só essa ação ativa o posicionamento no mapa.

A câmera acompanha a cena e a revisão da imagem. Republicar reinicia os gestos. A preparação usa a revisão do mapa exibido em `If-Match`; se a consulta divergir, o mestre deve revisar a cena antes de editar os tokens, mantendo o rascunho local. Minimizar a preparação oculta e desativa os painéis de tokens, mantendo os campos e o enquadramento em edição até restaurar a janela.

[Validação e laboratório](../../docs/campaigns/validacao-dnd-88.md) e [roteiro de grupos e régua](../../docs/campaigns/validacao-dnd-122.md).
