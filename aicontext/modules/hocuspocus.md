# Hocuspocus · DND-110

O estado das [gravações](campaign-recordings.md) pertence ao escopo da campanha. Reconectar o Y.Doc ou trocar de cena preserva o aviso e a chamada.

Para [materiais](campaign-media.md), `media-present` é stateless, dirigido por conexão após verificar publicação, identidade e concessão. Nunca coloque título, URL, arquivo, referências ou instruções da geração no documento ou na presença.

O [som da mesa](campaign-sound.md) usa `sound`, `sound-state`, `sound-effect`, `sound-ack` e `sound-refused`, stateless e dirigidos, em fila própria da sala. O áudio segue por HTTP.

Desde a DND-107, cada [andar](campaign-floors.md) publicado tem a própria sala. O acesso é conferido por andar na entrada e a cada revalidação, e a troca de andar encerra a conexão anterior. O vídeo do mapa usa `playback`, `playback-state`, `playback-ack` e `playback-refused`, também stateless e dirigidos.

Desde a DND-96, a [perspectiva](campaign-vision.md) chega em lotes privados `perspective`. O Y.Doc comum só mantém metadados; o controlador envia o documento filtrado de desenhos e os cursores por conexão. Para [barreiras](campaign-barriers.md), envie `command` com `kind: barriers`. A sala responde ao autor da prévia com `allowed` ou `obstructed`. Desde a DND-118 o `frame` de movimento leva `from` (pontos já confirmados) e só o trecho novo do caminho; as respostas trazem `count` absoluto. Desde a DND-152 a luz é calculada no navegador: `board.vision` leva `walls` e `scene`, reenviados só quando mudam. `glimpse` traz os tokens e desenhos revelados por um arraste em curso, e o quadro de movimento pode levar `gone` e `sources`.

A [exploração](campaign-exploration.md) envia apenas o manifesto privado e suas diferenças em `perspective`. `cover` escurece a mesa até o lote chegar, só quando os observadores mudam ou a visão é perdida, e `replace` identifica a troca de perspectiva. O cliente recupera os pixels lembrados por HTTP autenticado.

O cliente assina [combate](campaign-combat.md) com `combat-watch` a cada admissão. O `requestId` opcional desse pedido volta só no `combat-state` que o responde. A fila da sala recebe `combat` e `sheet-roll`, envia `combat-part`/`combat-state` por destinatário e confirma só ao autor. Escritas externas usam `server/combat-refresh.ts` para entrar na mesma fila.

[Dados da mesa](campaign-dice.md): `dice-roll` segue pela fila serial; `dice-result`, `dice-ack` e `dice-refused` são mensagens stateless dirigidas, assim como `check-state`, `check-ack` e `check-refused` dos [pedidos de teste](campaign-checks.md). A recuperação consulta o MongoDB por HTTP. Yjs e Awareness não contêm rolagens.

O [editor da mesa](campaign-table-editor.md) envia comandos `tokens`, `drawings` e `group` pela fila da sala. A mensagem `history` é privada para o mesmo vínculo e identidade real. Aplique o lote confirmado de desenhos em uma transação Yjs. Recalcule os quadros privados ao mudar a composição dos tokens.

`environment.ts` exige os dois marcadores da prévia e projeto separado. Sem os marcadores, uma imagem de produção só aceita o projeto Compose `dndicas` com origem `https://dndicas.com.br`. Qualquer outra identidade bloqueia a resolução do registro de produção.

Sem identidade válida, `GET /api/integrations` mantém as outras integrações e omite a configuração e o status persistidos do Hocuspocus. Acesso individual e gravações continuam exigindo identidade válida. A URL pública aceita subdomínios como `wss://hocuspocus.exemplo.com/ws`; o nome Docker `hocuspocus` é exclusivo da conexão interna em produção.

O diagnóstico administrativo devolve códigos fechados de `diagnostics.ts`. Depois de falha pública opaca, `server/probe.ts` verifica TLS e upgrade em `/ws` sem ingresso nem cookies, apenas em domínio público IPv4 na porta padrão. Uma resposta inconclusiva mantém a orientação geral. A mesa continua com erro genérico.

O card só atribui recusa de origem no WebSocket ao motivo explícito `origin-rejected` ou ao HTTP 403 com `X-WebSocket-Error: origin-rejected`. Um 403 isolado é inconclusivo. HTTP 200 ou 426 sem upgrade indica que a negociação não se completou.

O proxy dedicado em `deploy/nginx/hocuspocus-{http,server}.conf` exige a lista efetiva `hocuspocus-origins.map` e emite o sinal na regra de recusa. Valide o contrato com `dev/campaign-maps/check-wss.py` localmente e com `--public` após a publicação. O upgrade antecede a autenticação com ingresso.

`src/features/hocuspocus/server` implementa o protocolo 1 do serviço compartilhado. A configuração é resolvida em runtime. Só o controlador recebe `serverKey`. Produção usa o registro lógico; prévia e desenvolvimento usam sufixo derivado de ambiente, projeto e origem. A troca de configuração invalida controladores por `lifecycle.ts`.

`src/features/campaigns/server/realtime/room.ts` compartilha uma abertura por publicação no processo Node. A rota de ingresso verifica origem, JWT, acesso real e efetivo, vínculo e publicação. Aguarde `ready`, sincronização e confirmação dos updates antes de `grant`. O serviço associa o `id` opaco ao participante e filtra Awareness. Nunca aceite autoria, papel ou destinatários do payload.

O `Y.Doc` contém somente desenhos públicos confirmados e metadados. O controlador usa `tokenService` e `drawingService` sobre MongoDB. Cada cliente recebe seu quadro de tokens privadamente. As amostras são transitórias, com autorização pelo quadro e sessão de gesto; revogue a sala ao alterar as capacidades. Em caso de perda da confirmação, consulte `table/operations/[operationId]` e preserve o UUID na recuperação HTTP.

Desde a DND-108, toda sala encerra com um motivo fechado (`CloseReason`, em `server/lifecycle.ts`), usado na [telemetria](telemetry.md). Quem chama `invalidateRooms` informa o motivo. Quem perde o acesso ao comandar sai sozinho. Só uma falha técnica fecha a sala para todos, com o registro `campaign.table.room-failed`, sem dados da campanha. Mesa ou servidor cheios respondem 503 com `TABLE_FULL`, e não campanha não encontrada. Renovar o convite e trocar a capa não fecham a sala. Trocar nome ou cor, receber ou remover participante continua fechando.

`table/realtime/session.ts` mantém uma conexão por mesa, sincroniza o cache e descarta o documento ao reconectar. Preserve o carregamento tardio de Yjs e do provider. A preparação não herda o contexto. [Operação e reversão](../../docs/campaigns/hocuspocus.md).
