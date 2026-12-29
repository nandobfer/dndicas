# Dados da mesa publicada · DND-91

As rolagens de ficha usam rótulo da ação sem o nome espacial da criatura. `publicRoll` também suprime o sufixo de nomes em registros antigos. Veja [visão](campaign-vision.md).

`sheet-roll` leva uma escolha mecânica e a revisão da instância. `resolveRoll` lê a origem oficial e exige ao menos uma representação pública. `commitRoll` salva a iniciativa pendente e o lançamento juntos. O histórico guarda o tipo e o nome do token público em `label`, sem chave da ficha. Veja [combate](campaign-combat.md).

## Preparação e apresentação

Na mesa publicada, `Stage` em `TableDiceOverlay` controla a abertura de um único `TableDiceHistory`. O atalho superior é um portal para `campaign-history-controls`; o relógio de `TableDiceBar` usa o mesmo estado. A barra mantém a composição e o recolhimento e esconde a prévia enquanto o painel está aberto. Sem cena, o atalho central e o superior controlam `SceneLessHistory` em `CampaignTable`.

`TableDiceResultCard` usa `resultPresentation` por `rollId`. Durante `rolling`, só o modo colore o cartão. Ao sair de `rolling`, `getDiceCriticalState` no modo padrão do FAB considera o valor natural mantido de exatamente 1d20. O selo e o brilho de `CRITICAL_STAGE_CONFIG` prevalecem sobre a cor do modo. Com movimento reduzido o cartão exibe o selo estático sem montar `CriticalHighlight`. Veja o [roteiro visual da DND-111](../../docs/campaigns/validacao-dnd-111.md).

Com o editor de modificadores aberto, confirme ou cancele antes de jogar. Enquanto a confirmação estiver pendente, as parcelas enviadas ficam bloqueadas. Adicionar um dado abre outra composição, cujos campos em edição sobrevivem à confirmação anterior. Com resultados simultâneos, os espaços entre os cartões e nas laterais deixam os gestos chegar ao mapa.

`src/features/campaigns/components/dice/` contém a barra, o palco e o histórico. Em `?mesa=1`, a barra expandida substitui o FAB geral de dados; recolhida, ela dá lugar a ele (veja abaixo). O rascunho de `useCampaignDice` é local. Clique nas miniaturas para somar até 20 dados lógicos; o X remove uma unidade. Cada uma das 12 parcelas aceita nome de até 60 caracteres e inteiro não nulo de −100 a +100. Nomes vazios recebem numeração. Apenas 1d20 admite vantagem ou desvantagem; alterar o bônus preserva o modo. Adicionar outro dado volta a Normal.

O seletor exibe as sete miniaturas do [motor](dice-roller.md) com a cor atual do participante e um contador por tipo. `draft.dice` contém `{ id, die }`; o id sobrevive à remoção de uma unidade vizinha. `physicalUnits` e `previewLayout` expandem vantagem/desvantagem e percentis em pares, mantendo uma área de clique e um X por unidade. `groupDice` recebe apenas os tipos lógicos. Clique em qualquer dado preparado ou em **Jogar** para enviar a mesma intenção. A primeira inclusão enquanto há confirmação pendente inicia outro rascunho.

**+ Modificador** abre um formulário com estado temporário: ajustes ±1, inversão do sinal, valores rápidos, Enter para confirmar e Escape para cancelar. Um chip abre edição e seu X remove diretamente. A fórmula usa a soma; as parcelas continuam no envio quando a soma é zero. Recolher mantém o rascunho.

### Barra recolhida (DND-121)

A barra começa recolhida no FAB sempre que a mesa abre, sem tomar o foco da página.

O painel do histórico (DND-148) fica à direita do palco com o cabeçalho das demais janelas. Se a atualização falhar com rolagens na tela, elas continuam e o aviso aparece acima, com nova tentativa.

Recolhida, a barra some e o próprio `DiceRollerFab` aparece no `GlobalFabGroup`, na ordem escolhida pela pessoa. `TableDiceBar` registra `expand` e `shown` em `dice-roller/components/table-dice-fab.ts` (`registerTableDice`); enquanto houver registro, o FAB chama `expand` em vez de abrir a janela do roller. A barra cresce do centro do FAB e volta a ele, medido na hora, em qualquer ordem dos botões. O foco vai para **Recolher dados** ao expandir e para o FAB ao recolher. Expandir ou desmontar a barra apaga o registro. Não crie outro botão de dados para a mesa.

A barra abre no canto inferior direito, acima dos botões flutuantes (`--dice-bottom`), crescendo a partir do canto. Rolagem pendente e erro com **Tentar novamente** continuam visíveis com a barra recolhida.

Em tela compacta (DND-106), **Dados** no dock da mesa abre e fecha a mesma barra, sem outro botão. A [qualidade gráfica](campaign-table.md#celular-tablet-e-toque-dnd-106) Baixa usa a apresentação numérica direta, como em movimento reduzido: a rolagem e o resultado não mudam. Em tela compacta e em tablet, os cartões de resultado saem do mapa para a camada `[data-table-results]` (`globals.css`), acima das janelas e sem capturar o toque, para que a rolagem feita pela ficha apareça sem fechá-la.

`useTableDicePreview` mede a região livre e sincroniza somente o palco local. A barra usa as máscaras mesmo sem WebGL. O palco local também pode usar essas máscaras em caso de falha. O palco oficial recebe `surface.roll` com a cor histórica, independente da câmera do mapa. `settled` libera a conta e inicia a retirada individual após 5 s. Falha de WebGL ou preferência de movimento reduzido permitem apresentação numérica direta. O histórico abre sem pausar o palco e cada total usa `DiceResultTooltip`. Veja o [ensaio visual](../../docs/campaigns/validacao-dnd-91.md).

### Efeito conforme a capacidade (DND-205)

A apresentação tem três níveis, só neste aparelho. O resultado, o histórico e a preferência salva não mudam.

| Nível | Palco oficial | Prévia da barra | Cartão |
|---|---|---|---|
| Completo | 3D com sombras, até 4 lançamentos e 40 dados | Modelos animados | Brilho e desfoque |
| Econômico | 3D sem sombras, um lançamento de até 20 dados por vez | Modelos sem transição | Selo e total, sem brilho animado nem desfoque |
| Numérico | Total na hora, sem pedir motor | Miniaturas | Estático |

- **Teto** (`hooks/useDiceEffects.ts`): Baixa e movimento reduzido dão numérico; Média, econômico; Alta, completo. Falta de memória entra pelo mesmo caminho (`limitQuality`). A preferência do sistema é lida por `useMediaQuery`, que acompanha a mudança com a mesa aberta; o `useReducedMotion` do Framer Motion só lê ao montar.
- **Fluidez** (`engine/dice-effects.ts`): usa os quadros da [composição](vtt-engine.md#composição-da-mesa-dnd-203) enquanto há dados no ar. O lugar é reservado na admissão, mas os quadros só contam depois que os dados aparecem (`appeared`): a espera pelo motor não é custo deles. O quadro pedido antes de os dados aparecerem ou pararem e concluído depois fica fora da comparação e da adaptação. Lentidão sustentada desce um nível, também quando os quadros são tão lentos que não enchem a janela; 15 s sem ela sobem um, e a espera dobra se ela voltar logo. O que está no ar termina como começou. Os limites ficam todos nesse arquivo.
- **Sem lugar:** o lançamento inteiro mostra o total na hora. Não crie fila: o resultado já é conhecido. Modelos já revelados saem antes, e o cartão deles fica.
- **Conclusão única** (`dice/presentation.ts`): fim da animação, prazo, falha, contexto perdido e queda para o numérico passam por `settled`, uma vez por `rollId`. Todo caminho novo deve passar por ali.
- **Motor sob demanda:** o palco oficial pede o motor na primeira rolagem e o devolve ao pool após 5 s vazio. Sob falta de memória, os motores parados são **descartados**, e não devolvidos, inclusive o que ainda estava a caminho. A prévia cede o dela e fica em miniaturas até a próxima composição.

Cobertura e roteiro: [validação](../../docs/campaigns/validacao-dnd-205.md).

### Falha do visual 3D (DND-164)

Na mesa, falha só do 3D (inicialização, perda de contexto, animação rejeitada ou limite de 7,5 s) não gera aviso: `settled` chega sem faces e o cartão mostra o total oficial pelos 5 s habituais. A rolagem seguinte volta a animar. Não reintroduza mensagem a partir de `error` ou da ausência de `faces` em `TableDiceOverlay`. Erros que impedem obter o resultado (recusa, confirmação pendente ou falha de leitura) vêm de `useCampaignDice.error` e continuam na `TableDiceBar`. A prévia de composição (`TableDiceStandby`) também falha em silêncio: troca os modelos pelas miniaturas, sem texto. Ela não tenta o motor de novo enquanto o rascunho está aberto; um aviso ali ficaria ao lado dos resultados oficiais e sobreviveria a rolagens já animadas. O FAB, o Maddox e o laboratório mantêm os próprios avisos.

`shown` (`useCampaignDice`) lista as rolagens que ainda têm cartão na mesa. `TableDiceOverlay` põe e retira cada uma, inclusive quando o 3D falha, e limpa a lista ao desmontar. A fila de [pedidos de teste](campaign-checks.md#diálogo-do-jogador-dnd-187) espera por ela para abrir o próximo pedido, e `awaited(rollId)` diz se o cartão ainda está para chegar. `present(roll)` o põe na mesa sem o evento, que depois não anima de novo.

Cobertura: `tests/frontend/campaigns/table-dice-visual-failure.test.tsx`, com a superfície real e motor simulado.

**Pendente de conferência no navegador**, como mestre e como jogador: (1) receber uma rolagem com a aba em segundo plano por mais de 8 s, voltar e rolar de novo; (2) chamar `WEBGL_lose_context.loseContext()` no canvas dos dados durante uma rolagem e rolar de novo; (3) abrir a mesa com WebGL desativado e rolar, também com a barra aberta e dados preparados enquanto outra pessoa rola. Esperado: só o cartão numérico (e as miniaturas do rascunho), sem aviso, e animação normal na rolagem seguinte de (1) e (2).

## Autorização e gravação

`server/realtime/room.ts` revalida sessão, Perfix (`campaigns.play`), identidade efetiva e vínculo antes da operação e para cada destinatário. O pacote stateless `dice-roll` leva `operation` (UUID), `terms`, `mode` e `modifierParts`. Os schemas estritos em `dice/schema.ts` e `server/realtime/gestures.ts` impedem atribuir autor, forçar resultados ou selecionar destinatários.

`server/dice-rolls.ts` verifica vínculo, campanha ativa, publicação e versão de acesso na transação. A ordem interna vem de `campaign.rollSequence`, que sempre cresce, inclui as restritas e nunca sai do servidor. Só a rolagem pública avança a revisão da campanha. Só sorteia após disputar a escrita. Guarda o sorteio entre tentativas do driver. `campaign_dice_rolls` tem unicidade por campanha + operação, por campanha + sequência e por `rollId`, sem expiração. Nome e cor são históricos. `sessionId` fica ausente até existir sessão de partida. A auditoria `RolagemCampanha` ocorre na criação. A entrega pública passa por `server/dice-dto.ts`.

### Autoria pelo personagem (DND-114)

O nome gravado em `author.name` sai de `resolveActing` (`server/acting.ts`), nunca do cliente. O pacote `dice-roll` aceita `as` (id do token ativo, congelado no início da rolagem e reenviado igual nas recuperações; entra na assinatura da operação). Regras:

- mestre sem token, com vários tokens ou com token não público (oculto, camada do mestre, pseudo-token): `mestre`, em minúsculas;
- mestre com token público: nome do token;
- jogador com NPC público delegado com `permissions.move` (mesmo travado): nome do NPC;
- demais casos do jogador: o token do próprio personagem no [andar](campaign-floors.md) em que ele está, senão o personagem ativo mais antigo (`sheet.name`), senão o nome da conta;
- rolagem de ficha (`sheet-roll`): o nome da criatura da própria rolagem.

A visão dinâmica não filtra o nome: só o token público dá nome, e todos veem o mesmo. `memberId`, cor e auditoria continuam pelo vínculo; a auditoria registra `as` e o nome. Rolagens antigas mantêm o nome da conta.

Uma nova operação produz `dice-result` para a sala e `dice-ack` para o autor. Repetição compatível devolve só `dice-ack`; conflito resulta em `dice-refused`. O editor, o Pusher e o documento colaborativo não recebem a operação.

### Quem vê cada rolagem (DND-104)

Toda rolagem tem um destino, visível antes de jogar. O padrão é **Pública**.

| `visibility` | Quem usa | Quem lê |
| --- | --- | --- |
| `public` (ou campo ausente, nos registros antigos) | todos | a mesa |
| `private` | jogador → mestre; mestre → um jogador | o mestre e o vínculo em `readers` |
| `secret` | só o mestre; o teste às cegas de [pedidos de teste](campaign-checks.md) também a grava | só o mestre |

- `server/dice-access.ts` é a **regra única**: `readableRolls` (filtro Mongo), `canReadRoll` (entrega ao vivo) e `publicRolls` (consumidores que só usam as públicas). Toda leitura nova de `campaign_dice_rolls` passa por um deles, **na consulta e antes de paginar**. Um valor desconhecido é negado. O curinga `*` do Perfix não dá acesso: só o dono validado lê tudo.
- O cliente envia apenas a intenção `to: { visibility, member? }` em `dice-roll` e `sheet-roll`. `resolveDestination` confere o papel e o jogador e calcula `readers`. Sem `to`, a rolagem é pública e a assinatura das operações antigas não muda.
- A iniciativa que entra na ordem (`encounter`) é sempre pública: o servidor recusa outro destino e o botão avisa.
- Em segredo, o mestre rola também por criatura sem token público. Na pública e na privada continua exigindo o token.
- `announce` (`server/realtime/room.ts`) envia `dice-result` só a quem pode ler, depois de `verify`. A rolagem restrita não chama `distribute()` nem avisa os demais. No "Ver como" o mestre recebe só as públicas, numeradas só entre elas: o mesmo leitor escolhe e numera a rolagem. O evento leva `as` e o cliente não o guarda, porque o histórico usa a contagem do mestre; ao voltar, `useCampaignDiceHistory` recupera o intervalo.
- A consulta por operação responde `{ entry: null, recorded: true }` quando o autor não pode ver o resultado (teste às cegas): o cliente encerra a espera e não reenvia.
- `publicRoll` entrega `visibility` e `with` (o outro participante da privada, nunca a lista) apenas nas restritas. A auditoria delas registra o destino, sem total, nome da criatura ou token.
- A [análise da sessão](campaign-session-analysis.md) lê só `publicRolls`, inclusive na versão do mestre.
- Na tela, `dice/destination.ts` descreve o destino e `RollDestination` o escolhe, na barra e na ficha. A escolha permanece até a pessoa trocar ou recarregar, inclusive ao mudar de cena, e fica congelada no pedido em andamento. Com destino incompleto o botão fica desabilitado: nunca caia em Pública por falta de dado. O botão muda de texto e cor ("Jogar em segredo") e o resultado leva `SecrecyBadge`.
- Rolagem restrita não deixa rastro numérico: a `sequence` entregue é a posição da rolagem entre as que **aquele leitor** pode ver (`rollPosition`), igual ao vivo, na consulta da operação e no histórico, e a revisão da campanha não avança. A mesma rolagem tem números diferentes para pessoas diferentes. Nunca entregue a ordem interna: com o relógio parado ou recuado, ela conta as restritas.

## Histórico e reconexão

- `GET /api/campaigns/[id]/table/rolls`: até 30 lançamentos, `before` exclusivo em ordem decrescente ou `after` exclusivo em ordem crescente. Os cursores são posições do próprio leitor. A resposta contém `items` e `more`.
- `GET /api/campaigns/[id]/table/rolls/[operationId]`: `entry` ou `null`, com filtro de autor efetivo, identidade real e vínculo. As duas rotas exigem permissão e participação e usam `private, no-store`.

`useCampaignDiceHistory` mescla páginas, recuperação incremental após admissão e eventos ao vivo por `rollId`. Somente o evento de resultado dispara o 3D. Na perda de confirmação, consultar o UUID antes de reenviar. A falha de leitura mantém a pendência e oferece nova tentativa. A troca de versão ou vínculo desmonta o controlador. A confirmação só limpa o rascunho original.

O primeiro `roster` de cada conexão informa `diceSince`, a posição da última rolagem que a própria pessoa pode ler no ingresso pela fila da sala (`rollPosition`), ou 0. Só animar `dice-result` com sequência superior a esse corte, uma vez por `rollId`. A consulta HTTP pode incluir o mesmo lançamento antes da entrega ao vivo e nunca marca animações como executadas. Sem cena publicada, mestre e jogadores podem abrir **Histórico de dados** na mesa vazia, sem conectar o palco.

Na mesa sem cena, se a consulta inicial ou a paginação receber HTTP 401, 403 ou 404, o painel permanece aberto com “Acesso ao histórico indisponível” e **Fechar**. O hook oculta os registros em cache e o painel esconde a paginação.

Veja [validação e reprodução](../../docs/campaigns/validacao-dnd-91.md).
