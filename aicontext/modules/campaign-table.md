# Mesa de Campanhas

Na preparação, [Battlemaps](campaign-battlemaps.md) parte das barreiras privadas ou da geometria publicada quando ainda não existe rascunho. Aplicar altera só a preparação, salvo na cena que está na mesa. Ativar, editar a cena em jogo e preparações antigas: [cenas na mesa](campaign-scenes.md) (DND-159).

`MediaWindow` mantém a [biblioteca](campaign-media.md) fora do ciclo de montagem da cena. Apresentação automática vem de `TableSession.media`; os avisos privados atualizam a lista, inclusive sem sala publicada. `DocumentPresenter` faz o mesmo com os [documentos](campaign-rewards.md) do diário, por `TableSession.document` (DND-138).

O [som da mesa](campaign-sound.md) também vive em `CampaignTable`, fora da cena: fechar a janela ou trocar de cena não o interrompe.

Desde a DND-107 o arquivo do mapa vai inteiro a todos os participantes, e o navegador aplica a luz. Consulte [visão](campaign-vision.md) antes de alterar a entrega do mapa, os caches e o Canvas.

Uma mesa pode ter vários [andares](campaign-floors.md) publicados ao mesmo tempo. `activeScene` é só o andar inicial: use `requireFloor` para saber de qual cena é um pedido, e inclua a cena nas chaves de cache do cliente.

Desde a DND-97, `commitTable` também registra a [exploração](campaign-exploration.md) após alterações espaciais, dentro da transação. A ação `exploration` tem recuperação por UUID e fica fora da pilha reversível.

Cada cena mantém suas [paredes e portas](campaign-barriers.md) mesmo quando compartilha o mapa com outra cena. Ativar combina preparação e partida; editar a cena da mesa preserva a câmera e a versão dela.

`TableCallControls` no cabeçalho e `TableCallOverlay` na área de jogo consomem a [chamada da campanha](livekit.md), inclusive sem cena. Não vincule a sala de mídia ao `TokenWorkspace`, à publicação ou à presença. Os vídeos ficam no [painel de vídeos](#painel-de-vídeos-dnd-186). **M** é reservado para falar quando o modo está ativo. Espaço continua disponível para a câmera do mapa.

### Mapa de borda a borda (DND-183)

- A mesa é `fixed inset-0`: o mapa ocupa a tela inteira, atrás do cabeçalho, do dock e das barras. O `<main>` e as demais telas não mudam.
- **O mapa não muda de tamanho** ao abrir o cabeçalho ou minimizar uma janela. Quem recua são os controles sobre ele, por `--table-top`, `--table-bottom`, `--table-left` e `--table-right`, definidas em `[data-campaign-table]` no `globals.css`. Elas somam área segura, avisos globais, faixa recolhida, dock e barra de minimizadas. Fora da mesa valem 0, porque a Preparação usa os mesmos componentes: escreva sempre `var(--table-top,0px)`.
- Controle novo sobre o mapa usa essas variáveis. Em JavaScript, `readInset` e `onInsets` (`table/insets.ts`) leem em px e avisam quando mudam: o mapa não redimensiona, então um `ResizeObserver` nele não basta.
- Sem câmera guardada, a mesa abre **preenchendo a tela** (`coverViewport`, opção `cover`): mantém a proporção e deixa a sobra fora da vista. **Ajustar à tela** continua mostrando o mapa inteiro, e a Preparação também abre assim.

### Painel de vídeos (DND-186)

`TableCallOverlay` mede a área livre e `CallPanel` mostra um painel único. A camada `[data-call-overlay]` é `pointer-events-none`: só o painel recebe o ponteiro.

- **Área:** as margens ficam só no `globals.css`: abaixo do cabeçalho e do "Ver como", depois da barra de ferramentas (`--toolbar-space`, que `useToolbarGrid` também publica na raiz da mesa) e acima de `--table-floor`.
- **Geometria** (`call/layout.ts`, funções puras): `tile`, a largura do vídeo em 16:9, é a única medida escolhida, e o tamanho do painel sai dela. Sem escolha, os vídeos encolhem de 184 px até o mínimo legível (128 px, ou 176 px no toque) e depois a lista rola. Não guarde largura nem altura do painel.
- **Barra:** nunca encolhe com os vídeos (`BAR_WIDTH`, `BAR_TOUCH_WIDTH`). Quando não cabe um vídeo legível debaixo dela, como no celular deitado, ela passa para o lado da lista (`Frame.beside`).
- **Limites só na exibição:** tela menor ou gente nova ajusta o que se vê, sem regravar a preferência. Com o espaço de volta, o painel volta ao lugar.
- **Encaixe:** a até 16 px da borda, em cada eixo (`dockX`, `dockY`). Com pouca folga a faixa encolhe para um quarto dela, e o meio continua livre.
- **Lista cheia:** a borda no sentido da lista já está no limite. Puxá-la para fora amplia os vídeos, e a lista rola. Por isso o gesto de tamanho não limita o retângulo: quem limita é `resizePanel`.
- **Pedidos de travessia:** abrem por cima (`z-40`) e desviam do painel. `placeRequests` calcula o lugar, e `CallPanel` publica `--requests-top`, `-right`, `-bottom`, `-width` e `-least` (a altura mínima da lista) na raiz da mesa ao fim de cada gesto. Sem espaço, os pedidos cobrem vídeos, mas nunca a barra. Quando nem isso cabe (`tight`), `CampaignTable` tira a lista da mesa e mostra `FloorRequestsMenu` no cabeçalho, com aviso no ícone (`useHeaderAlert`): nada de pedido fica sobre a área dos vídeos. Se o botão do menu some ou se esconde com o foco nele, o foco vai para "Ações da mesa". Dispensar o menu com o botão direito não devolve o foco, como nos demais menus. Não fixe altura ou largura mínima só no CSS: a conta deixaria de valer.
- **Gestos:** a barra move e as bordas redimensionam (`useWindowGesture`, o mesmo das janelas); o cartão troca de lugar (`@dnd-kit`, 6 px no mouse e 200 ms parado no toque). O gesto fica no painel e grava uma vez, no fim, sobre o estado mais recente.
- **Eventos do menu:** o menu do participante sai em portal, mas os eventos do React sobem até o cartão. `CallPanelItem` só começa o arraste com o alvo dentro dele no DOM e fora de botões; sem isso, ajustar o volume mudaria a ordem.
- **Recolher:** `panel.collapsed` não mexe em `small`, e expandir devolve o estado de cada um. **Ocultar vídeos**, no cabeçalho, tira o painel da tela. O áudio está em `CallAudio` e não depende de nenhum dos dois.
- **Preferências** (`call/preferences.ts`): cada campo tem o próprio padrão (`catch`). Mantenha assim em campo novo, ou um valor antigo apagaria os volumes. `positions`, de antes do painel, é descartado.
- **Ordem:** quem sai mantém a vaga em `order`, e quem é novo entra no fim. No teclado, use **Mover para antes** e **Mover para depois** no menu do participante.

O que foi provado e o roteiro da prévia estão na [validação](../../docs/campaigns/validacao-dnd-186.md).

### Cabeçalho (`TableHeader`, DND-183)

- Recolhido, é uma faixa com voltar, título, participantes e um ícone animado. As ações ficam logo abaixo e **nunca desmontam**: montam janelas e recebem portais.
- `useTableHeader` abre com o mouse em qualquer ponto da faixa (menos com botão pressionado, que é um arraste), com foco de teclado numa ação ou com toque. Recolhe 250 ms depois de o ponteiro sair, com Esc ou com toque fora. Menu aberto e foco de teclado a mantêm aberta; janela aberta, não. Aberta por toque, ela não recolhe sozinha: espera um toque fora ou no ícone, Esc ou, em tela pequena, a escolha de uma ação.
- A mesa não tem barra de zoom (DND-186): `SceneViewport` só a mostra sem `cover`. Na mesa, o zoom é por roda, pinça e atalhos, e **Mapa em vídeo** (`TableMapVideo`) fica no cabeçalho, em `#campaign-map-controls`.
- **Ver como:** `ReturnToMaster` ocupa o topo. Enquanto ele existe, `--table-watch` reserva a altura dele, e os pedidos de travessia descem para baixo. A lista de pedidos termina em `--table-floor`, acima dos botões globais, da barra de janelas e da faixa de modo, e rola quando não cabe.
- Os eventos são nativos do DOM. Os do React atravessam portais: mexer no Escudo abriria o cabeçalho.
- Fica em portal no `body`, em `z-40` recolhido e `z-[49]` aberto, acima das janelas e abaixo dos menus.
- O que precisa ser visto com a faixa recolhida usa `useHeaderAlert(id, texto, live)`: vira um ponto no ícone e texto para leitor de tela. Hoje: gravação (`live`, vem antes dos outros), som bloqueado ou com falha, mapa em vídeo que não abriu, novidade no Escudo e testes pendentes.

O cabeçalho agrupa os controles de cursores da sala, Cenas (mestre), Fichas e Combate com rodada (`campaign-combat-controls`) e Histórico de rolagens (`campaign-history-controls`). O mestre também controla o compartilhamento do próprio cursor. O histórico independe do combate e segue disponível na mesa sem cena para os dois papéis. Veja [dados da mesa](campaign-dice.md).

Na publicação, `CombatProvider` dentro de `DiceProvider` liga os botões Fichas e Combate, o menu do token e a iniciativa ao mesmo editor flutuante. A minimização mantém o conteúdo montado. Veja [combate](campaign-combat.md).

O `DiceProvider` da publicação alimenta o [rolador compartilhado](campaign-dice.md) no overlay de `MapViewport`. A preparação privada usa o mesmo viewport sem esse conteúdo. As rolagens ficam fora da pilha de edição.

O palco oficial reserva as bordas para as ferramentas, a barra e os resultados. A composição central acompanha o tamanho da barra e se desloca quando há lançamentos. As superfícies transparentes deixam passar os eventos do mapa. Somente os controles e os alvos de cada unidade preparada capturam o ponteiro. O formulário de modificadores isola as teclas dos atalhos da mesa.

O [editor da publicação](campaign-table-editor.md) reúne a seleção e o histórico de tokens e desenhos. A preparação mantém controles e histórico de rascunho próprios.

DND-110: `CampaignTable` fornece `TableContext` exclusivamente ao `TokenWorkspace` da publicação. `useTableSession` vincula a sessão à campanha, membro, versão de acesso e publicação. Mantenha a câmera fora do ciclo de reconexão. Veja [Hocuspocus](hocuspocus.md).

Veja [ferramentas](campaign-tools.md). Ao duplicar ou excluir, execute `sceneDrawings` na transação da cena. A revisão de desenhos independe da de tokens e da publicação.

O `TokenWorkspace` envolve o `SceneViewport` tanto na preparação de uma cena salva quanto na mesa. [Tokens](campaign-tokens.md) têm consulta e revisão próprias. Ao publicar, duplicar ou excluir, mantenha `sceneTokens` na mesma transação da cena. As ferramentas recebem o `PointerEvent` em `start`, `move`, `hover` e `finish`.

`/campanhas/[id]?mesa=1` usa `campaigns.play`, identidade efetiva e membro `joined`. O lobby continua consultável quando arquivado. O mestre é o membro `owner` correspondente a `ownerId`. Não há nova permissão, sessão de partida ou dependência do Maddox.

## Celular, tablet e toque (DND-106)

Os gestos estão em [ferramentas](campaign-tools.md#toque-dnd-106). Aqui fica a tela.

- **Formato:** compacto abaixo de 768 px de largura ou 500 px de altura. `useTableLayout` informa `compact`, `side` (deitado, dock na lateral), `touch` (último contato com o dedo) e `large` (alvos de 44 px; não volta atrás na visita). `COMPACT_QUERY` repete as medidas do bloco "mesa" de `globals.css`: mude os dois juntos. Só classes mudam. Não monte outra árvore para o celular: girar o aparelho perderia seleção, câmera e gesto.
- **`useTableShell`** (só em `CampaignTable`) publica na raiz do documento os atributos `data-table-*` que o CSS lê e os limpa ao sair da mesa.
- **Dock** (`TableDock`, estado em `table/dock.ts`): Ferramentas, Fichas, Combate, Dados e Chamada, com um painel por vez. `offerDock` anuncia o que existe nesta mesa; o que não foi anunciado não ganha botão. `sheets` e `fight` são as janelas do `CombatProvider`; os demais abrem acima do dock. Painel novo entra em `DockPanel` e usa `data-table-panel`. O de opções não é escondido pelo CSS: o `ToolPanel` lê o dock e sai com transição, sem desmontar.
- **Medidas:** `--table-dock`, `--table-below` e `--table-side` guardam o espaço do dock. Elemento fixo novo sobre o mapa usa essas variáveis e `--safe-*`, nunca um número próprio. Os FABs globais sobem acima do dock e somem com painel ou teclado aberto.
- **Cabeçalho compacto:** a mesma faixa do desktop, com os participantes num botão de avatares. As ações são o painel `more`, logo abaixo dela. Mantenha os nós `campaign-combat-controls` e `campaign-history-controls`, que recebem portais.
- **Faixa de modo** (`TableModeBar`): ferramenta ativa, **Livre**, **Múltipla** e só as ações do momento. Aparece no compacto e no toque.
- **Teclado virtual:** `useKeyboardInset` publica `--keyboard`. O editor de texto e as janelas sobem; o mapa não muda de tamanho, para a câmera não saltar.
- **Qualidade** (`table/quality.ts`): Automática, Alta, Média ou Baixa, salva só no aparelho. Muda a densidade do canvas, os desfoques e a animação dos dados ([três níveis](campaign-dice.md#efeito-conforme-a-capacidade-dnd-205)). Nunca use o nível para câmera, acerto, encaixe, visão ou comandos. Com pouca memória, `limitQuality` reduz o efeito por um tempo, avisa no menu e não altera a escolha salva ([memória](vtt-engine.md)).
- **Diagnóstico** (`EngineDiagnostics`): motor da grade, da régua, da colisão, dos mapas e da luz, aberturas, quadros, custo de cada etapa do desenho e memória deste aparelho ([motor da mesa](vtt-engine.md)).
- **Dndicas Desktop:** a mesa é a mesma. `useTableTelemetry` também avisa o aplicativo da primeira ação possível e das quedas ([desktop.md](desktop.md)).

[Validação e roteiro em aparelhos](../../docs/campaigns/validacao-dnd-106.md)

## Preparação e publicação

O cabeçalho do mestre tem **Preparação** ([central](campaign-preparation.md), volta onde parou) e **Cenas** (a mesma janela, direto em Cenas). Se a janela já está aberta ou minimizada, os botões a trazem de volta sem remontar (`attention` no `PreparationWindow`). **Escudo** abre o [Escudo do Mestre](campaign-shield.md), numa janela à parte.

No Dndicas Desktop, as janelas de `PreparationWindow` com `detach` podem ser [destacadas](desktop.md#janelas-destacadas) (DND-198).

As janelas e os painéis da mesa usam as [peças comuns](../use-componentes-ui.md) de `components/window/` (DND-148). O tamanho vem de `size` em `PreparationWindow`; perda de acesso ou reconexão tira a janela da tela sem transição. Veja a [validação](../../docs/campaigns/validacao-dnd-148.md).

Se a cena da mesa guarda outro nome ou mapa, `active` e `live` trazem o que os jogadores veem, em separado do que está guardado. O editor registra a confirmação de descarte na janela pai durante toda a montagem, inclusive minimizado. As janelas abrem em `WINDOW_OPEN_TOP`, abaixo do cabeçalho da mesa, e podem ser movidas até o topo da tela, como em qualquer página. `initialPosition` só reposiciona a janela se os valores mudarem (veja [Janelas glass](../use-componentes-ui.md)).

`GET /api/campaigns/[id]/scenes` devolve a biblioteca privada, versão da mesa e referência da ativa. `GET /scenes/:sceneId` detalha a cena. POST na coleção e PATCH no item recebem `{name,mapId,mapVersionId}`. Uma associação nova exige a versão vigente de mapa ativo, calibrado e com arquivo pronto. `POST /:sceneId/duplicate` preserva a versão fixada, inclusive de recurso arquivado. `POST /:sceneId/activate` põe a cena na mesa; `apply` e `discard-pending` resolvem o que ficou guardado numa que já está nela. DELETE no item também esvazia a mesa se ativa.

Envie UUID em `X-Operation`, revisão do item em `If-Match` e `X-Table-Version` na ativação, na exclusão, em `apply`, em `discard-pending` e ao editar a cena da mesa. `X-Revision` retorna a revisão da cena. Conflito 409 exige revisão humana do rascunho. `campaign_scene_operations` registra a combinação campanha/operação e o resultado, inclusive de exclusão. A transação escreve `campaign.revision` para serializar com as demais mutações. Auditoria e notificações acontecem após a confirmação.

`campaign_scenes` guarda as cenas. A mesa lê a cópia em `campaign.table` (`activeScene` e, num lugar com vários andares, `floors[]`), com `version` crescente; campo ausente equivale à mesa vazia v0. `GET /table` expõe por lista permitida o nome, id da cena, grade, dimensões, URL e `imageRevision` (versão pública da última troca de imagem ou cena). `GET /table/image/:version`, `GET /table/thumbnail/:version` (DND-192) e `GET /table/video/:version` verificam a versão atual, o andar e o vínculo antes e depois de abrir o objeto. A resposta fica no cache privado do navegador, que confere o acesso a cada uso (`ETag`, 304), com um `ETag` por tipo de arquivo. `thumbnail` só vem no DTO quando o mapa tem miniatura guardada, e a mesa já aceita interação com ela ([abertura por etapas](campaign-maps.md)). Com `X-Map-Cache: <cena>:<imageRevision>`, que só o aplicativo envia, `image` e `thumbnail` conferem também se a cena esperada é a publicada (409 se não for) e devolvem a chave do arquivo em `X-Map-Key` ([cache do desktop](desktop.md#cache-de-mapas-e-motor-nativo)). Não repasse IDs da biblioteca, chaves de storage ou dados de preparação a jogadores.

## Sincronização e presença

O [worker global do PWA](pwa.md) atende a navegação `/campanhas/<ObjectId>?mesa=1`. Em falha de rede ou HTTP 5xx, exibe a espera da mesa com tentativa manual e HEAD sem cache ao reconectar e a cada 3 s. As demais respostas permitem retomar a URL, inclusive para login ou acesso negado. Se a navegação continuar falhando após HEAD bem-sucedido, verifica o GET e limita as recargas consecutivas. O lobby recebe o aviso geral em falha de rede. `CampaignTable` não registra worker. A rota `/campanhas/mesa-offline.js` atende registros legados até a migração. A reconexão em sessão ativa continua nos hooks da mesa.

`campaigns.scenes.changed` avisa apenas o mestre. `campaigns.table.changed` leva campanha e versão pelos canais privados dos membros autorizados. A API é a fonte oficial. `table/reconciliation.ts` agrupa eventos e descarta regressões. Consultas de segurança a cada 15 s e revalidação na reconexão. `accessVersion` revoga canais independentemente da versão publicada. O prefixo do lobby cobre também o sufixo `-table`; presença a cada 3 s retorna `online` e `table`, com prioridade da mesa entre abas. Falha do broker dá presença indisponível.

## Extensões

`gestureScope.cancel` encerra o gesto uma vez e conserva a sequência, o horário e o limite de frequência até a expiração. Continue a sequência no próximo gesto do mesmo membro e tipo.

Cada `SceneViewport` possui câmera própria. O controle de `attachMap` permite `register` nas camadas de `maps/renderer.ts` (com a descrição do que pintam, para a [composição incremental](vtt-engine.md#composição-da-mesa-dnd-203)), além de `invalidate`, `camera`, `toWorld`, `toScreen` e `registerTool`. Registre pelo `onControl` e libere na troca; `destroy` também cancela interação e ouvintes. `data-map-overlay="dice"` recebe a camada 3D sem interceptar o mapa. Comunicação futura deve ficar em `CampaignPage`, acima da alternância lobby/mesa.

Instancie `gestureScope` por execução da publicação. Use tempo sincronizado em ms e sequência crescente por membro/tipo, até 20 Hz e validade de 1,5 s. Cancele ao interromper o gesto e destrua ao desconectar ou trocar de cena. Pan e zoom são locais. O transporte de gestos concretos fica para as próximas tarefas.
