# Iluminação e visão · DND-96

A [exploração persistente](campaign-exploration.md) reutiliza `rasterVisibility` para gravar o terreno observado. Preserve a separação entre a autorização atual e a lembrança ao modificar a iluminação ou os observadores. `empty` descreve a ausência de visão atual e ainda permite consultar lembranças.

Na soltura, a sala processa o encerramento do gesto depois do comando de movimento correspondente. Se houver nova perspectiva, ela substitui a prévia de luz. O observador conserva a posição autorizada de tokens ainda visíveis cuja revisão avançou até `TokenWorkspace` aplicar os recortes e sinalizar a revisão em `renderedTokens`. Um cancelamento sem comando continua imediato.

Se o mesmo jogador iniciar outro arraste durante a decodificação, `TableSession` mantém separadas a prévia em confirmação e a mais recente do novo gesto. `projected` usa a posição da revisão exibida. A luz do novo gesto aguarda a aplicação dos recortes oficiais pelo `TokenWorkspace`.

O cancelamento identifica o membro e a sessão do gesto. Se o jogador cancelar o segundo arraste, a limpeza de luz (`terrain-preview` vazio) invalida a luz seguinte, inclusive se ainda estiver decodificando. A posição e a luz da primeira soltura permanecem até a apresentação do quadro oficial.

Na sala, `gesturesSeen` guarda por destinatário a sessão do último gesto visível de cada membro. Se outra aba iniciar um arraste fora da visão desse destinatário, o quadro vazio encerra a sessão que ele viu. A publicação da perspectiva limpa esse registro para preservar a prévia em confirmação.

Na mesa publicada (DND-113), `TableSession` mantém a perspectiva apresentada durante a montagem de fragmentos da mesma sessão. `TerrainFrame` reaproveita imagens por coordenada e conteúdo, decodifica os novos WebP e publica o quadro completo com desenhos e ocupantes. Cada geração invalida a preparação anterior. `mountVision` mantém os Canvas registrados e atualiza terreno e máscara na mesma passagem, cobrindo também os recortes removidos. Troca de observador e desconexão invalidam imagens e prévias; falha de decodificação protege a mesa e provoca reconexão.

## Edição

`campaigns.play`, campanha ativa e vínculo atual são pré-requisitos. Somente o proprietário com papel de mestre escreve luz, capacidades e ambiente ou solicita `observe`. A observação é local ao WebSocket e mantém a identidade original. O servidor confere o vínculo do jogador observado a cada projeção.

`vision/schema.ts` define `daylight` e `normal`. A cena antiga inicia em luz plena individual. `ambient` é opcional no grafo privado das barreiras: acompanha `base`, `draft`, `live`, `stamp`, cópia, exclusão e histórico. O comando publicado é `{kind:'vision',cmd:{action:'ambient',stamp,ambient}}`. Na preparação, o comando passa pelo mesmo serviço de barreiras. O merge é por campo e o editor de paredes preserva o ambiente. A revisão de tokens isolada não identifica uma perspectiva.

`light` e `sight` ficam no token. Alcances usam a unidade da cena, com `grid.size / grid.distance` mesmo sem grade; penumbra é uma extensão. Direção soma a rotação. A visão comum padrão alcança 60 unidades; `dark` vale zero até ser configurado. `suspended` interrompe a contribuição sem apagar os valores. `member` do NPC só vale enquanto coincidir com o delegado atual. Permitir movimento não concede visão. A união compartilhada usa fontes públicas elegíveis de membros vinculados, mesmo offline.

## Projeção

`server/vision-projection.ts` usa vínculos em lote e segmentos sólidos da T12. `vision/geometry.ts` intersecta raios para pontos e limita os pixels de cada linha por semiplanos de sombra. `vision/perception.ts` resolve alcance, abertura, contribuição luminosa e visão no escuro. O centro determina a percepção do ocupante. O próprio personagem público fica identificável mesmo no escuro. Sem observadores, a região fica coberta.

O servidor conhece emissores privados e retorna ao jogador somente o efeito agregado. `server/vision-assets.ts` decodifica a imagem com orientação correta e zera os canais fora da área visível antes da compressão. O HTTP revalida o vínculo e a revisão após a leitura. O Canvas do jogador usa fragmentos WebP de 256 px enviados pela sala; o mestre mantém o original. A máscara cobre inclusive ferramentas e seleção. A T14 cuidará de memória de exploração.

## Transporte

`server/realtime/vision-scene.ts` lê uma cena comum na transação de cada mudança espacial. Após o commit, a sala projeta o quadro e o combate para cada destinatário e revalida o acesso. As chaves dos recortes incluem apenas observadores, emissores e segmentos relevantes, além da luz ambiente efetiva. Desenhos isolados reutilizam a perspectiva confirmada. O campo `document` é opcional: sua ausência preserva o conjunto anterior; qualquer alteração do conjunto visível entrega um documento Yjs independente, inclusive para esvaziá-lo. `vision/reconciliation.ts` reúne os fragmentos antes da aplicação.

Somente conexões com projeção confirmada recebem gestos. O documento comum fica sem desenhos e a concessão proíbe coordenadas de Awareness. Cursores, gestos e finalizações passam pelo controlador. O Pusher não anuncia gestos de ferramentas e filtra prévias legadas de tokens por origem e destino. Em “Ver como”, combate e dados ficam suspensos e comandos recebem recusa explícita.

Antes de calcular a percepção, a sala compara por membro o ambiente, a grade, os observadores autorizados, os ocupantes no alcance, as luzes incidentes e a geometria local. Paredes e vãos abertos são comparados separadamente. Quando nada relevante mudou, a percepção é reutilizada (`objects: 0`), mas o carimbo de colisão, as portas e os controles dos tokens vêm da cena atual.

`terrain-preview` substitui temporariamente os fragmentos afetados pela luz em movimento, com a máscara de pixels já autorizados. O autor pode levar uma luz identificada e controlável para um destino escuro após validação do movimento. Para os demais o destino precisa continuar visível. Cada contribuição pertence à conexão e à sessão do gesto. Saída, expiração, cancelamento ou troca de sessão retiram a contribuição e recompõem as restantes. Observadores e ocupantes permanecem confirmados até o commit. Não gravar posições intermediárias.

Durante comandos espaciais e trocas de perspectiva, a sala mantém a recomposição luminosa pendente. Quando o último comando termina, a sala revalida os gestos antes de entregar o recorte. Uma nova projeção da própria conexão invalida a prévia antiga.

Os testes usam o replica set descartável em `tests/backend/campaigns`, e happy-dom em `tests/frontend/campaigns`. Para a prévia e os limites medidos, consulte [validação](../../docs/campaigns/validacao-dnd-96.md).
