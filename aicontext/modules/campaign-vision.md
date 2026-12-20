# Iluminação e visão · DND-96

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

`terrain-preview` substitui temporariamente os fragmentos afetados pela luz em movimento, com a máscara de pixels já autorizados. A sala agrupa movimentos concorrentes, descarta resultados cancelados e mantém observadores e ocupantes confirmados até o commit. Não gravar posições intermediárias.

Os testes usam o replica set descartável em `tests/backend/campaigns`, e happy-dom em `tests/frontend/campaigns`. Para a prévia e os limites medidos, consulte [validação](../../docs/campaigns/validacao-dnd-96.md).
