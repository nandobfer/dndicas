# Mesa de Campanhas · DND-87

`/campanhas/[id]?mesa=1` usa `campaigns.play`, identidade efetiva e membro `joined`. O lobby continua consultável quando arquivado. O mestre é o membro `owner` correspondente a `ownerId`. Não há nova permissão, sessão de partida ou dependência do Maddox.

## Preparação e publicação

`GET /api/campaigns/[id]/scenes` devolve a biblioteca privada, versão da mesa e referência da ativa. `GET /scenes/:sceneId` detalha a preparação. POST na coleção e PATCH no item recebem `{name,mapId,mapVersionId}`. Uma associação nova exige a versão vigente de mapa ativo, calibrado e com arquivo pronto. `POST /:sceneId/duplicate` preserva a versão fixada, inclusive de recurso arquivado. `POST /:sceneId/activate` publica a revisão selecionada. DELETE no item também limpa a publicação se ativa.

Envie UUID em `X-Operation`, revisão do item em `If-Match` e `X-Table-Version` na ativação e exclusão. `X-Revision` retorna a revisão da cena. Conflito 409 exige revisão humana do rascunho. `campaign_scene_operations` registra a combinação campanha/operação e o resultado, inclusive de exclusão. A transação escreve `campaign.revision` para serializar com as demais mutações. Auditoria e notificações acontecem após a confirmação.

`campaign_scenes` guarda as preparações. A mesa lê a cópia em `campaign.table.activeScene`, com `version` crescente; campo ausente equivale à mesa vazia v0. `GET /table` expõe por lista permitida o nome, id da cena, grade, dimensões, URL e `imageRevision` (versão pública da última troca de imagem ou cena). `GET /table/image/:version` verifica a versão atual e o vínculo antes e depois de abrir o objeto. Não repasse IDs da biblioteca, chaves de storage ou dados de preparação a jogadores.

## Sincronização e presença

`campaigns.scenes.changed` avisa apenas o mestre. `campaigns.table.changed` leva campanha e versão pelos canais privados dos membros autorizados. A API é a fonte oficial. `table/reconciliation.ts` agrupa eventos e descarta regressões. Consultas de segurança a cada 15 s e revalidação na reconexão. `accessVersion` revoga canais independentemente da versão publicada. O prefixo do lobby cobre também o sufixo `-table`; presença a cada 3 s retorna `online` e `table`, com prioridade da mesa entre abas. Falha do broker dá presença indisponível.

## Extensões

Cada `SceneViewport` possui câmera própria. O controle de `attachMap` permite `register` nas camadas `objects`, `tokens`, `vision`, `tools`, `selection`, além de `invalidate`, `camera`, `toWorld`, `toScreen` e `registerTool`. Registre pelo `onControl` e libere na troca; `destroy` também cancela interação e ouvintes. `data-map-overlay="dice"` recebe a camada 3D sem interceptar o mapa. Comunicação futura deve ficar em `CampaignPage`, acima da alternância lobby/mesa.

Instancie `gestureScope` por execução da publicação. Use tempo sincronizado em ms e sequência crescente por membro/tipo, até 20 Hz e validade de 1,5 s. Cancele ao interromper o gesto e destrua ao desconectar ou trocar de cena. Pan e zoom são locais. O transporte de gestos concretos fica para as próximas tarefas.
