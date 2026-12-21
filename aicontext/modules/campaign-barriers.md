# Paredes e portas · Campanhas humanas · DND-95

[Battlemaps](campaign-battlemaps.md) usa `writePrivateBarrier` na transação da cena. O histórico privado inclui `maps` quando há substituição do mapa; desfazer e refazer verificam o vínculo anterior. O teste de circulação usa `sweepToken` localmente.

O grafo privado incorpora `ambient` opcional. Substituir a geometria preserva esse campo. A [visão](campaign-vision.md) usa segmentos sólidos mesmo com interação de portas desligada; controles de jogadores também dependem da percepção do vão.

## Controles

Em **Cenas → Preparar**, no lobby ou na preparação privada durante a partida, o mestre edita um rascunho. Na barra da mesa, as alterações entram em vigor após a confirmação do servidor. Use **Paredes e portas**:

- **Parede**: clique em sequência. Volte ao primeiro ponto para fechar o ambiente. Enter ou duplo clique termina uma linha aberta. Backspace remove o último ponto; Esc cancela. Shift suspende o encaixe. Espaço permite arrastar a câmera.
- **Selecionar**: arraste o vértice ou a parede. Um vértice compartilhado desloca todas as conexões. Encaixar no interior de um segmento cria uma divisão. **Dividir** recusa cortes dentro de um vão. **Excluir** pede confirmação com o número de segmentos e portas atingidos.
- **Porta**: arraste sobre uma parede. O trecho vermelho indica fechamento e o verde indica abertura. Clique no ícone para operar. Em **Selecionar**, clique no trecho para editar posição e largura (percentuais da parede), tranca, abertura e sigilo. Duplo clique no ícone solicita remoção. Trancar também fecha. Desmarcar **Secreta** revela a passagem ao grupo.
- Ctrl/Cmd+Z desfaz; Ctrl/Cmd+Shift+Z ou Ctrl+Y refaz. Histórico de até 50 edições por participante e publicação. Operar como jogador não entra nessa pilha.

Ao arrastar uma parede, o encaixe parte de uma extremidade e aplica o mesmo deslocamento às duas. Shift suspende o encaixe. Fora da edição, soltar sobre o ícone com deslocamento de até 3 px opera a porta. Acima desse limite, o arraste começa no token móvel sob o ícone, mantendo o ponto de pega original.

### Descarte, preparação pendente e paredes do battlemap (DND-117)

- **Descartar rascunho** existe só na preparação (`BarrierTools` com `draft`) e só com `conflict` ou `pendingMap`. O pedido de descarte é um estado explícito `{ stamp }`: o carimbo vazio de uma cena sem documento em `campaign_scene_barriers` nunca abre o diálogo sozinho. **Voltar** limpa o pedido e devolve o foco ao gatilho; **Confirmar descarte** limpa antes de enviar. A confirmação mostra o resumo `discard` da projeção da preparação (só dono, só com `draft`, montado em `discardSummary` no servidor e formatado por `barriers/discard.ts`): mapa e versão de volta quando há `baseMap`, paredes e portas do rascunho que diferem da versão publicada, entradas do histórico privado que serão apagadas, configurações de iluminação (nível, intensidade, cor, visão compartilhada, névoa manual, exploração persistente) e a permissão de jogadores abrirem portas que voltam ao valor publicado (`settings`, de `revertedSettings`, que compara o valor efetivo antes de formatar e mostra a intensidade sem arredondar) e o que continua publicado.
- Na mesa publicada, a projeção do dono traz `pending: true` quando a cena ativa tem `draft`, e o editor avisa que os jogadores só veem a preparação depois de **Publicar alterações** em Cenas. Jogadores nunca recebem `pending`. Com a sala conectada, o quadro do WebSocket só muda quando a mesa muda; por isso, enquanto o editor de paredes da mesa está aberto, `usePendingPreparation` lê `GET /campaigns/:id/table/barriers` numa chave sob `scenes`, invalidada pelo evento privado de cenas que `notifyScenes` manda ao dono em toda escrita, descarte ou ativação da preparação. Nada é republicado para a mesa nem enviado aos jogadores.
- Na preparação, `battlemap: true` (só dono, só `version === -1`) indica que a versão do mapa da cena tem geometria salva pelo battlemap ainda ausente do rascunho: parede ou vão de porta (comparação por `fingerprint`). O botão **Usar paredes do battlemap** envia `{ action: "battlemap", stamp }`: o servidor relê a geometria (`savedGeometry`), faz `mergeSaved` preservando ajustes e estados de portas e grava como edição do histórico (desfazível). Cruzamento com parede da cena ou vão sobreposto a outra porta devolve 409 sem gravar.

## Autoridade e transporte

Cada obstrução invalida os quadros já enviados daquele caminho. Só uma nova amostra após o corte pode avançar o gesto. Em seleção mista, o caminho registra o movimento bruto e a prévia inclui o destino encaixado. A sala valida também esse último trecho. Durante o gesto, desenhos e tokens seguem o mesmo deslocamento autorizado. Ao soltar sem obstrução conhecida, a fila projeta o destino localmente. A recuperação usa o comando original.

`doorCandidates` separa elegibilidade e distância. Abrir uma porta fechada, habilitada e destrancada com todos os personagens ou NPCs controláveis fora de alcance termina sem aviso e sem comando. Fechamento, tranca, ausência de controle e erros reais preservam os avisos. A abertura continua sujeita a `canReachDoor` no servidor.

Movimento recusado pela parede também é silencioso (DND-114). `checkMovement` lança 409 com código `MOVE_BLOCKED` (`barriers/blocked.ts`) só na colisão geométrica; o carimbo desatualizado sai como 409 sem código ("As paredes ou portas mudaram…") e mantém o aviso; a sala repassa só esse código no `refused`, `TableSession.command` e `postWithRecovery` o transformam em `MoveBlocked`, e `PendingMoves`, `useCampaignTokens` e `useTableCommands` (seleção mista) voltam à posição oficial sem toast. Conexão sem confirmação (`UnconfirmedOperation`), paredes ou portas alteradas durante o arraste, destino anterior alterado, permissão e falhas do servidor continuam avisando. O aviso desenhado no Canvas durante o arraste não é toast e permanece.

`campaigns.play`, vínculo ativo e campanha ativa são necessários. Só o proprietário com papel `owner` edita e reposiciona através de paredes. **Permitir que jogadores abram e fechem portas** começa desligado. A interação exige porta conhecida, destrancada, personagem ou NPC visível com `canMove`, a até uma célula da borda ao vão, sem outra parede no caminho. O servidor relê a ficha de controle do token e confere sua revisão.

### Portas ocultas e menu de contexto (DND-119)

- `projectBarriers` decide as portas por destinatário: o mestre recebe todas (inclusive secretas, com a opção ligada ou não); o jogador recebe só as não secretas e **nenhuma** quando **Permitir que jogadores abram e fechem portas** está desmarcada (`enabled: false`). Vale para `GET table/barriers`, quadro HTTP de tokens, sala (`roomScene`, inclusive "Ver como") e a checagem prévia do `operate`, que responde o mesmo 409 de porta inexistente. Ligar ou desligar a opção muda o carimbo e os quadros se refazem sem recarregar. Visão e movimento continuam no grafo privado: porta oculta fechada bloqueia, aberta libera.
- Botão direito sobre o ícone da porta (raio `DOOR_ICON_RADIUS`, o mesmo do clique) abre o menu da mesa só com as ações da porta, sem mudar a seleção; a porta tem prioridade sobre tokens e desenhos. As regras ficam em `barriers/door-menu.ts` (`doorActions`):
  - mestre: Abrir/Fechar, Trancar/Destrancar e Tornar secreta/Revelar conforme o estado (`doorChange`; trancar fecha), enviadas como `replace` do grafo e, por isso, no desfazer/refazer da mesa;
  - jogador: só Abrir/Fechar via `operate`. O alcance vem do servidor: no quadro do jogador cada porta traz `reach`, os ids dos tokens dele que passam em `canReachDoor` (distância e nenhuma outra parede no caminho), calculado por `withReach` no quadro HTTP e na sala; o grafo privado não sai do servidor. `withReach` usa `doorReach` (mesma regra de `canReachDoor`, preparada por porta): descarta tokens distantes pelo vão já projetado e monta os segmentos bloqueadores no máximo uma vez por porta, só quando algum token está perto. Desabilitado com motivo visível no menu, sem toast: "Porta trancada", "Nenhum personagem seu pode operar a porta", "Nenhum personagem perto da porta" e "Indisponível em Ver como". Com mais de um token elegível (`doorOperators`, selecionados primeiro, mesma ordem do clique) abre submenu de tokens. O servidor continua decidindo (`canReachDoor`).
  - Se a porta some da projeção com o menu aberto, ele fecha.
  - Na mesa publicada, o botão direito sobre a porta abre o menu também com o editor de paredes aberto (`context(e, "doors")`); fora da porta o editor segue igual.
- Autoria só na auditoria: `replace` aceita `as` (id do token selecionado; o menu do mestre deriva de `doorActing(seleção)`: um único token selecionado, senão "mestre" — não lê `room.acting`, que só se alinha num efeito posterior) e `commitTable` resolve o nome com `resolveActing` (`operate` usa o token do comando). O nome vai em `depois.acting` do registro `BarreiraCena` ("mestre" sem token público válido) e nunca em evento, log ou tela.

Na seleção mista do jogador com barreiras, voltar à zona de 3 px após iniciar o arraste registra o percurso bruto com destino na origem. Desenho e token mantêm a última posição autorizada até a resposta do retorno. Autorizações anteriores ao retorno são descartadas; obstruções continuam cortando a trajetória.

Ao tentar exceder 900 amostras na seleção mista, o gesto preserva a última prévia autorizada de token e desenho, ignora respostas atrasadas e termina sem gravar o percurso incompleto ao soltar ou cancelar.

Rotas sob `/api/campaigns/[id]`:

- `GET scenes/[sceneId]/barriers` e `POST scenes/[sceneId]/barriers/commands` para o mestre. `replace`, `undo`, `redo` e `discard` usam `stamp`, `X-Operation`, `If-Match` da cena e `X-Access-Version`.
- `GET table/barriers` e quadro de tokens fornecem a mesma projeção autorizada. `server/barrier-scenes.ts` monta uma lista explícita de campos: jogadores recebem `stamp` opaco, configuração e controles conhecidos. Só o mestre recebe `graph`.
- Na mesa, `command` via WebSocket ou `POST table/commands` com `kind: barriers` e `cmd` (`replace` do mestre ou `operate` com porta, revisão, abertura desejada e referência de token). `If-Match` identifica a publicação. `GET table/operations/[operationId]` consulta confirmação. A assinatura inclui ator, contexto e comando. Use o mesmo UUID e corpo nas tentativas de recuperação.

O comando `replace` transmite o grafo completo do mestre com a revisão esperada. A sessão usa HTTP quando o comando serializado chega a 65.000 bytes. A sala envia a projeção por destinatário em lotes `boardData`, aplicados junto com o quadro de tokens. Na desconexão, fragmentos incompletos são descartados. A prévia de movimento para na última amostra autorizada pela sala; os observadores recebem posições validadas sem interpolação entre amostras.

## Persistência e geometria

`campaign_scene_barriers` tem chave única `(campaignId,sceneId)`. Ausência equivale a um grafo vazio. `live` e `stamp` identificam a versão publicada. A edição privada fixa `base`, `draft` e `draftStamp`, aumenta a revisão da cena e notifica o mestre. Publicação combina campos independentes e rejeita conflitos com 409. Duplicar gera novos IDs; excluir limpa a geometria e o histórico. Ao trocar o mapa, confira o alinhamento: as coordenadas mundiais são preservadas.

Em `src/features/campaigns/barriers`, `schema.ts` e `validateBarrierGraph` definem o contrato reutilizável para plantas: até 2.000 vértices, 2.000 paredes e 500 portas. Cada parede referencia os IDs dos vértices `a` e `b`; `start` e `end` são frações da extensão orientada. Os IDs são UUIDs. `connect` e `splitWall` preservam os vãos. Para visão e iluminação, `readBarrierGeometry` no servidor fornece grafo, revisão opaca e segmentos sólidos recortados. Nunca envie essa leitura interna ao jogador.

`path` guarda até 900 deslocamentos relativos ao início. `checkMovement` confere o caminho, a intenção final e o encaixe calculado na grade ativa. `validateGroupMovement` percorre todos os trechos e alvos. `sweepToken` transforma o deslocamento no espaço local da criatura e verifica faixa e extremidades no círculo unitário ou intervalos contínuos de separação no retângulo. A escala independe da visibilidade da grade. A sala mantém um índice de caixas delimitadoras por revisão; o commit lê novamente a geometria na transação da campanha. Ao mudar `stamp`, cancele o gesto, sem trocar a revisão de comandos pendentes.

Validações e pendências: [roteiro DND-95](../../docs/campaigns/validacao-dnd-95.md).
