# Hocuspocus · DND-110

`src/features/hocuspocus/server` implementa o protocolo 1 do serviço compartilhado. A configuração é resolvida em runtime. Só o controlador recebe `serverKey`. Produção usa o registro lógico; prévia e desenvolvimento usam sufixo derivado de ambiente, projeto e origem. A troca de configuração invalida controladores por `lifecycle.ts`.

`src/features/campaigns/server/realtime/room.ts` compartilha uma abertura por publicação no processo Node. A rota de ingresso verifica origem, JWT, acesso real e efetivo, vínculo e publicação. Aguarde `ready`, sincronização e confirmação dos updates antes de `grant`. O serviço associa o `id` opaco ao participante e filtra Awareness. Nunca aceite autoria, papel ou destinatários do payload.

O `Y.Doc` contém somente desenhos públicos confirmados e metadados. O controlador usa `tokenService` e `drawingService` sobre MongoDB. Cada cliente recebe seu quadro de tokens privadamente. As amostras são transitórias, com autorização pelo quadro e sessão de gesto; revogue a sala ao alterar as capacidades. Em caso de perda da confirmação, consulte `table/operations/[operationId]` e preserve o UUID na recuperação HTTP.

`table/realtime/session.ts` mantém uma conexão por mesa, sincroniza o cache e descarta o documento ao reconectar. Preserve o carregamento tardio de Yjs e do provider. A preparação não herda o contexto. [Operação e reversão](../../docs/campaigns/hocuspocus.md).
