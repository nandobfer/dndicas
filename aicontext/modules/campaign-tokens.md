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

`POST /table/tokens/gestures` com `X-Gesture: start` valida o movimento e abre uma sessão sem publicar posições. O servidor devolve `drag` para uso em `X-Gesture` nos quadros e no cancelamento (`X-Cancel: 1`), com `X-Sequence` crescente. A sessão é exclusiva por membro e publicação, expira após 1,5 s de inatividade e só pode ser substituída por outra abertura. Quadros atrasados não reabrem a sessão. O limite de 20 Hz usa `gestureScope`.

Aberturas atrasadas ou repetidas recebem `drag: null`. A maior sequência de abertura por membro permanece até a troca de publicação, inclusive após cancelamento ou expiração. Quadros com sessão vencida recebem `synced: false, rejected: "expired"`; o cliente reabre uma vez e reenvia a posição mais recente apenas se o arrasto continuar ativo. Um quadro de sessão substituída (`superseded`) não dispara recuperação.

Os canais individuais recebem avisos sem IDs ou posições dos tokens. `GET /table/tokens/gestures/[memberId]` valida vínculo e visibilidade e reconfirma `campaigns.play`, identidades real e efetiva, publicação, revisão e `accessVersion` na mesma leitura transacional. Antes da entrega, confere novamente a campanha no primário fora do snapshot e verifica se o quadro continua pendente. A troca de publicação confirmada descarta quadros, sessões e sequências anteriores antes da auditoria. A sessão e o quadro ficam em memória e exigem o mesmo processo para POST e GET. A confirmação final passa pela API mesmo sem prévias. TanStack Query revalida ao recuperar a conexão, no foco e a cada 15 s.

Se o upload terminar com a janela minimizada, a biblioteca guarda o resultado e oferece **Posicionar** ao restaurar. Só essa ação ativa o posicionamento no mapa.

A câmera acompanha a cena e a revisão da imagem. Republicar reinicia os gestos. A preparação usa a revisão do mapa exibido em `If-Match`; se a consulta divergir, o mestre deve revisar a cena antes de editar os tokens, mantendo o rascunho local. Minimizar a preparação oculta e desativa os painéis de tokens, mantendo os campos e o enquadramento em edição até restaurar a janela.

[Validação e laboratório](../../docs/campaigns/validacao-dnd-88.md).
