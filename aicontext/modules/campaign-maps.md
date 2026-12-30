# Mapas de campanhas humanas · DND-86

[Battlemaps](campaign-battlemaps.md) usa `snapshot` para detectar sobre a versão calibrada, preservando EXIF, grade e arquivo. Uma arte gerada passa por `stageAsset`; só **Salvar mapa** cria o mapa e sua versão calibrada. A geometria fica na preparação privada.

A [exploração](campaign-exploration.md) acompanha a imagem orientada por cena e asset. A grade e a versão da publicação podem mudar sem deslocar a memória. Use a rota privada da mesa para os fragmentos lembrados.

As [ferramentas da mesa](campaign-tools.md) usam `createProjector` com o retângulo atual, dimensões CSS e câmera. O DPR afeta só a resolução interna. `centerOn` espera o fim da captura e descarta pedidos expirados.

Desde a DND-87, `MapViewport` é compartilhado pelo editor e pelas [cenas](campaign-table.md). Preserve versões e arquivos referenciados por preparações e pelo estado publicado, inclusive após arquivamento. A URL de imagem da mesa é independente das URLs privadas desta biblioteca.

`src/features/campaigns/` reúne o domínio. A preparação monta `components/maps/CampaignMaps` somente para o mestre. `useCampaignMaps` consulta por usuário efetivo, campanha, status, página e busca. `campaigns.maps.changed` leva só `campaignId` ao canal privado do mestre, com invalidação na reconexão e consulta periódica de 15 s. Perda de acesso desmonta o editor; falha transitória pausa gravações. A campanha arquivada permite consulta pelo mestre.

Desde a DND-116, o card de mapa tem a miniatura com a versão no canto esquerdo e o menu ⋯ (`CardMenuTrigger`, `aria-label="Ações de {nome}"`) no canto direito, com os mesmos itens de antes (ativos: Detectar paredes e portas, Revisar geometria, Visualizar, Substituir imagem, Duplicar, Arquivar; arquivados: Restaurar). O clique, o ponteiro e o teclado no menu não abrem o editor. O rodapé tem um único botão em largura total: **Editar** (ou **Visualizar** em mapa arquivado ou campanha encerrada). A barra traz "Enviar mapa" como ação principal e "Gerar mapa com IA" como secundária. `useCampaignMaps` usa `placeholderData: keepPreviousData` e expõe `refreshing`: a grade anterior fica na tela (esmaecida e com `aria-busy`) durante busca, filtro e paginação. Estados: vazio, arquivados vazios ("Ver ativos"), busca sem resultado ("Limpar busca") e erro (salvamento pausado, "Tentar novamente").

## API e storage

`/api/campaigns/[id]/maps/[[...path]]` delega a `server/maps.ts`. Sempre exigir `campaigns.play` e vínculo joined com papel owner e ownerId correspondente, inclusive para imagens, miniaturas e administradores. Campanha ativa para escrita. GET na raiz aceita `q`, `status=active|archived` e `page` (12 itens). GET `/:mapId`, `/:mapId/versions` e `/:mapId/versions/:versionId/{image,thumbnail}` conferem escopo. Nunca expor as chaves S3. Imagens autenticadas usam URL local com basePath e sem otimizador público.

Toda mutação usa `X-Operation` (UUID de `randomId` mantido na repetição) e, para mapa existente, `If-Match` com revisão decimal. A resposta inclui `X-Revision`. POST na raiz cria; POST `/:mapId/replace` substitui. Ambos recebem **bytes diretamente**, Content-Type real e `X-Map-Name` com `encodeURIComponent`. `X-Reuse-Grid: true` permite redimensionar proporcionalmente se a proporção for idêntica. Caso contrário, a grade volta ao padrão e a calibração fica pendente. PATCH `/:mapId` recebe `{ name, grid }` e confirma a calibração. POST `/:mapId/{duplicate,archive,restore}` não requer campos no corpo. Em 409, manter rascunho e reabrir depois de conferir as mudanças. A revisão do recurso e a sequência de versões avançam juntas, inclusive no arquivamento.

`server/map-assets.ts`: PNG/JPEG/WebP estáticos, até 32 MiB, 8192 por lado e 32 milhões de pixels; dimensão após orientação EXIF. O proxy passante do Next exclui o caminho de mapas para evitar a cópia limitada do corpo. Sharp gera WebP de até 512 × 384; original intacto. Objetos privados `campaigns/<id>/maps/<assetId>/{original,thumbnail}`. A operação é consultada antes do upload e dentro da transação serializada pela escrita na campanha. Tentativas simultâneas podem preparar arquivos distintos; só a vencedora confirma o asset. Compensação disputa `pending` com a confirmação `ready`. No próximo upload da campanha, recuperar até cinco sobras de mais de 24 h. Nunca apagar assets confirmados. Índices em `ensureCampaignIndexes`.

## Abertura por etapas (DND-192)

`MapViewport` abre pelo `MapEngine` ([motor](vtt-engine.md)) e só chama `attachMap` uma vez por abertura. A partir daí a fonte melhora sozinha e pede `invalidate`: câmera, gesto, foco e camadas não são refeitos.

| Estado | O que a pessoa vê |
|---|---|
| `loading` | "Carregando mapa…" |
| `preview` | Miniatura no tamanho do mapa, já utilizável |
| `refining` | O original chegou; "Refinando mapa…" até a tela ficar na qualidade certa |
| `ready` | Mapa pronto. Mudar a câmera refina sem voltar a avisar |
| `degraded` | O original falhou: fica a miniatura, com **Tentar novamente** |
| `failed` | Nada abriu: "Não foi possível abrir o mapa." |

- **Quem desenha o terreno usa `drawMap`** (`maps/map-source.ts`), nunca `ctx.drawImage` direto: a fonte pode ser imagem, vídeo ou progressiva.
- **`ready` e `whole` são diferentes.** `ready` diz que há imagem utilizável; `whole`, que o original foi lido. O editor só salva e adota revisão com `whole`: a miniatura não confirma calibração. `whole` volta a `false` se o original for solto por falta de memória, até ser lido de novo.
- **Regiões** (`maps/region-cache.ts`): blocos de 512 px por nível, feitos com `createImageBitmap`. O espaço é reservado antes de decodificar, com teto de 64 blocos (24 em tela de toque ou aparelho com até 4 GB) para **todos** os mapas abertos juntos ([memória](vtt-engine.md)). Região visível que não cabe é desenhada do original, e isso não é falha. Erro de região só leva ao desenho direto se o quadro seguinte, já com a câmera atual, ainda pedir aquela região; senão é descartado, como o resultado dela. No nível nativo não há cópia: o original é recortado direto.
- **Sem worker:** `createImageBitmap` já é assíncrono, e levar o original a um worker duplicaria a imagem.
- **Volta ao original inteiro** se o navegador não tem `createImageBitmap`, ignora o tamanho pedido, falha num recorte, ou se o arquivo não tem as dimensões registradas.
- **Troca de mapa:** `destroy` cancela as leituras, fecha os bitmaps (na mesa, `retain` guarda as regiões prontas para a volta rápida, que exige um 304 do servidor) e descarta o que chegar depois, mesmo que o endereço volte a ser o mesmo.
- **De onde vêm os arquivos** (`maps/map-file-loader.ts`): do navegador, ou do [cache do aplicativo](desktop.md#cache-de-mapas-e-motor-nativo) quando `published` diz qual mapa a mesa publicou. Preparação e vídeo não passam `published` e nunca vão ao disco. `usePublishedMap` devolve um objeto estável: um novo reabre o mapa.
- A densidade escolhe o nível e nunca move coordenada. A orientação EXIF é aplicada pelo navegador, uma vez; a miniatura já sai girada do servidor.
- O original ainda precisa chegar inteiro para a qualidade máxima. Não há pirâmide guardada no S3.

Todo DTO com `image` de mapa deve levar `thumbnail` da **mesma versão**. Sem ela, o mapa abre só pelo original.

## Mapas em vídeo (DND-107)

`image` continua existindo em todo mapa: num vídeo, é a imagem estática do instante escolhido pelo mestre, usada em miniaturas, lembranças, IA e como reserva. `video` é opcional.

- **Envio:** `POST /maps/videos` reserva um endereço de envio direto ao armazenamento, sem passar pelo limite de corpo do nginx e do Next. Depois, criar ou substituir o mapa informa o envio e o instante da imagem estática. Limites em `VIDEO_LIMITS`: MP4 (H.264) ou WebM (VP8/VP9), 100 MB, 4.096 px por lado, 60 quadros por segundo e 5 minutos.
- **Tratamento** (`server/map-video.ts`): confere o conteúdo com `ffprobe`, tira o áudio **sem recodificar** e gera a imagem estática. Arquivo inválido é apagado; falha do armazenamento preserva o envio para repetir. Precisa de `ffmpeg` e `ffprobe`, que já estão na imagem de produção. Sem eles, só o vídeo fica indisponível (503).
- **Reprodução** (`maps/playback.ts`, `server/map-playback.ts`, `campaign_map_playbacks`): estado por cena, com revisão própria e UUID. Não toca em `campaign.revision`: pausar não pode cancelar um arraste. Publicar começa tocando em repetição.
- **Sincronia:** cada tela calcula a posição pelo relógio do servidor. O relógio é medido por ida e volta, e uma medida pior nunca troca a melhor (`betterClock`). Desvio acima de `PLAYBACK_DRIFT` (400 ms) salta; abaixo, a velocidade varia até 10% até alcançar.
- **Imagem estática no lugar do vídeo:** qualidade Baixa, “reduzir movimento” do sistema, escolha do aparelho ou falha de reprodução. A escolha explícita vale mais que a do sistema e não afeta os outros.
- **Entrega na mesa:** `GET /table/video/:version`. Só o estado passa pelo WebSocket; o arquivo sai por HTTP.

## Integração da mesa (T04)

O editor envia só os campos alterados. Para concluir sem ajustar a grade padrão, marcar **Confirmar calibração atual** antes de salvar. Entradas inválidas ficam no rascunho mesmo ao minimizar e bloqueiam botão e atalho. Em 409, **Recarregar sem perder rascunho** consulta o detalhe, carrega a imagem atual e deixa comparar a grade salva com a local. **Usar revisão atual e manter rascunho** adota a revisão e preserva as edições locais. O mestre ainda precisa salvar. Uma falha de rede conserva a operação; ao mudar a revisão a operação é renovada.

Ao aceitar a revisão sem ter editado a grade, o editor usa a grade salva pela outra aba. Se ela mudou e ainda está pendente, o mestre precisa confirmá-la de novo. Uma confirmação anterior só vale para a grade que o mestre conferiu. Se a grade é idêntica, o editor preserva o histórico de Desfazer e Refazer, inclusive quando a outra aba só renomeou o mapa.

`MapEditorWindow.onControl` recebe o controle ao montar o canvas e `null` ao desmontá-lo. Trocar a função preserva o controle e suas camadas; a próxima notificação usa a função mais recente. No controle, `const remove = control.register('objects', (ctx, frame) => …)` agenda o desenho. `control.invalidate()` agenda a atualização completa mesmo com a câmera parada e `remove()` retira a camada e agenda novo desenho. Registrar novamente quando o controle mudar (restauração da janela ou troca de versão).

Os DTOs retornam `versionId` explicitamente. No PATCH, enviar somente `name` mantém a calibração atual, inclusive se estiver pendente; `grid` confirma a calibração. O servidor recusa repetição com 409 se outra operação já avançou a versão desde a primeira confirmação.

`campaign_maps.currentVersionId` aponta para `campaign_map_versions`; cada versão fixa o asset de `campaign_map_assets`, a grade e o indicador de calibração. A duplicação compartilha apenas os bytes. A cena deve fixar versão e configuração, verificar o escopo da campanha e criar autorização própria para o jogador. Não liberar a biblioteca ao jogador. Câmera, gestos, marcadores e estado da janela são locais.

`maps/geometry.ts`: mundo em pixels contínuos da imagem orientada; grade quadrada de origem x/y e rotação em graus no sentido horário. Coluna e linha usam piso após transformação inversa. Encaixe no centro; Shift libera. Desligar conserva escala e preferências. Distâncias em m ou ft; na alternada, transportar a paridade de diagonais entre segmentos. DPR se aplica apenas ao buffer de desenho.

`MapEditorWindow` carrega sob demanda. Minimizada, a janela vai para a [barra de janelas](../use-componentes-ui.md) e continua montada, com rascunho, histórico e câmera (DND-183). `maps/interaction.ts` controla captura, pinça, zoom, resize e descarte. O Canvas desenha sob demanda. `onDraw` avisa cada quadro completo a todos os ouvintes (telemetria e [Diagnóstico](vtt-engine.md)). `maps/renderer.ts`: fundo → imagem → `terrain` → `vision` → grade → `objects` → `tokens` → `tools` → `selection` → `mask` → `self` (registro retorna função de remoção; contexto em coordenadas mundiais) → contorno do mapa e guias em tela. Na mesa publicada, o quadro pode ser [incremental](vtt-engine.md#composição-da-mesa-dnd-203) (DND-203). Dados 3D usam `data-map-overlay="dice"` separado, sob os controles React. Sem dependência de PixiJS no editor.

[Comparação e reprodução](../../docs/campaigns/benchmark-dnd-86.md). Testes de mapas em `tests/{backend,frontend}/campaigns/`; MongoMemoryReplSet isolado, storage e Pusher simulados.

## Imagem corrigida e quem pode ver (DND-136)

**Corrigir imagem**, no menu do mapa, recorta, gira ou cobre áreas e cria uma versão nova. Só cobrir mantém a grade e as paredes; recorte ou giro pede nova calibração. O arquivo guarda `exposure`; publicar um mapa "Só mestre" pede confirmação (`server/exposure.ts`). [Regras](campaign-scene-prep.md).

O [atlas](campaign-atlas.md) (DND-140) usa os mapas da biblioteca com a versão fixada: enviar ou corrigir uma imagem aqui não muda o que ele mostra.
