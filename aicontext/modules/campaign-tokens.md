# Tokens da mesa · DND-88

## Uso

O mestre escolhe um personagem ou uma instância de NPC na biblioteca e clica na posição do mapa ou arrasta o cartão. Também pode enviar uma imagem avulsa ou colocar um pseudo-token privado. Duplicar uma representação preserva o vínculo e os PV da instância. Para PV independentes, prepare outro NPC no lobby.

Selecione com clique, Ctrl/Cmd + clique ou retângulo. Use **Propriedades** ou o botão direito para editar, **Camadas** para alcançar itens sobrepostos e as alças para redimensionar e girar. Desbloqueie antes de mover. Esc cancela, Delete pede confirmação, Ctrl/Cmd + D duplica, Ctrl/Cmd + Z desfaz e Ctrl/Cmd + Shift + Z refaz. O foco deve estar no mapa. A roda altera o zoom; o botão central ou Espaço + arrasto move a câmera.

## Persistência e acesso

- O servidor exige `campaigns.play`, vínculo `joined` e campanha ativa. O mestre é o dono com papel `owner`. `server/token-access.ts` resolve responsáveis, cor e retratos em lote. Um jogador move e enquadra o personagem próprio; para NPC delegado, só o movimento depende de `move`. A projeção pública omite referências de origem, notas, arquivos internos, itens privados e vínculos indisponíveis.
- Em `/api/campaigns/:id`, `GET /table/tokens` lê a publicação e `GET /scenes/:sceneId/tokens` lê a preparação do mestre. Cada raiz aceita `POST /commands` com `X-Operation` UUID e `If-Match` da publicação ou preparação. Os alvos levam a revisão individual. Os contratos ficam em `tokens/schema.ts`. `409` exige recarregar o estado oficial. Não aplicar uma transformação antiga a uma revisão nova.
- `campaign_scene_tokens` guarda `live`, `base` e `draft`. Ausência de `draft` acompanha a mesa; `null` representa remoção. A publicação combina campos diferentes e recusa alterações incompatíveis. A ação de manter a versão da mesa remove os rascunhos conflitantes. Cópias recebem IDs novos. `campaign_scenes.tokenRevision` ordena respostas sem publicar de novo o mapa. A escrita de `campaign.revision` serializa mudanças com as demais ações da campanha.
- `campaign_token_operations` registra UUID, autor, cena e contexto. As 50 operações reversíveis mais recentes preservam antes/depois. Desfazer e refazer comparam os campos alterados com o estado atual e revalidam permissões. Operações em grupo são atômicas. Nova edição encerra o refazer; publicar encerra o histórico da preparação. Auditoria e avisos ocorrem após confirmação.
- `POST /token-assets` recebe bytes com MIME correspondente (PNG, JPEG, WebP estático ou GIF), até 10 MiB, 4096 px por lado, 300 quadros e 64 MP acumulados. `campaign_token_assets` aponta para o prefixo privado `campaigns/`. `GET /:tokenId/image?v=…` nas duas raízes revalida acesso depois de abrir o arquivo. O enquadramento pertence ao token. Arquivos podem ser usados em várias cenas e no histórico.

Após 24 horas, cada novo upload verifica até cinco arquivos antigos. A limpeza preserva referências de todas as cenas, bases de preparação e operações reversíveis. A transação marca o arquivo órfão antes da exclusão no storage. Se a exclusão falhar, outra execução pode repetir a limpeza.

## Canvas e sincronização

`tokens/geometry.ts` usa coordenadas do mundo e as funções do mapa calibrado. A referência do grupo recebe o encaixe, os demais recebem o mesmo deslocamento. Shift ignora apenas o encaixe. `tokens/renderer.ts` desenha nas camadas do Canvas e `tokens/animation.ts` compõe GIFs com `gifuct-js`, incluindo descarte e transparência.

`POST /table/tokens/gestures` usa `X-Sequence` crescente e `X-Cancel: 1` para encerrar, inclusive antes do primeiro quadro. Os canais individuais recebem avisos sem IDs ou posições dos tokens. `GET /table/tokens/gestures/[memberId]` entrega o último quadro após validar vínculo, visibilidade, publicação, revisão e `accessVersion`. O limite de 20 Hz e a validade de 1,5 s usam `gestureScope` em memória do processo. A entrega requer o mesmo processo para POST e GET. A confirmação final passa pela API mesmo sem prévias. TanStack Query revalida ao recuperar a conexão, no foco e a cada 15 s.

A câmera acompanha a cena e a revisão da imagem. Republicar reinicia os gestos. A preparação usa a revisão do mapa exibido em `If-Match`; se a consulta divergir, o mestre deve revisar a cena antes de editar os tokens, mantendo o rascunho local. Minimizar a preparação esconde os painéis de tokens.

[Validação e laboratório](../../docs/campaigns/validacao-dnd-88.md).
