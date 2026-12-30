# Combate da mesa humana · DND-92

`combat-dto` filtra representações e iniciativa pela [visão do membro](campaign-vision.md). Permissões de leitura de ficha continuam independentes.

A luta é da mesa inteira, mesmo com vários [andares](campaign-floors.md): trocar de andar não mexe em iniciativa, PV nem condições. Só o mestre recebe `floor`, o nome do andar de quem está em outro mapa.

Em uma cena publicada, **Fichas** abre as instâncias autorizadas. **Combate** acompanha a montagem e a rodada. O mestre pode adicionar, remover, ordenar por iniciativa ou arrastar e usar as setas. A vez é informativa. As regras vivem em `src/features/campaigns/combat/`.

## Estado e escrita

- `campaign_characters.sheet` e `campaign_npcs` guardam os PV da campanha. Cargas, espaços e exaustão do personagem ficam na ficha. `conditions` guarda chaves do catálogo; exaustão do personagem deriva do nível. `focus` ausente ou nulo significa sem concentração, texto vazio significa concentração sem nome e outro texto identifica o efeito. A característica de concentração no cadastro da magia não ativa esse estado.
- Dano consome temporários antes dos atuais. Cura respeita o máximo. Zero preserva vez, condições e concentração. Ajustes absolutos e alterações de recursos exigem a revisão atual. O PATCH legado de NPC com delta e temporários juntos define os dois saldos; um delta negativo isolado aplica dano.
- `campaign_combats` contém um documento por campanha. `fight` identifica o encontro, revisão, fase, rodada, vez e lista ordenada de referências `character:id` ou `npc:id`. A lista é independente da publicação. Só existe uma entrada por instância. Iniciativa `null` está pendente; zero e negativos são válidos. A ordem automática considera total, Destreza, personagem e entrada. Mover uma linha liga o modo manual até ordenar novamente.
- O primeiro turno começa na rodada 1. Remover o ativo seleciona o sucessor, passando à próxima rodada se necessário. Sem participantes, volta à montagem. Encerrar limpa a ordem e mantém os recursos. A pilha de desfazer do mapa não inclui esses comandos.

## Acesso e projeção

`campaigns.play`, vínculo ativo, identidade efetiva e identidade real são verificados pela infraestrutura da mesa. Administrar o combate exige o dono com papel de mestre. Personagem próprio ou NPC com leitura permite consultar e rolar; editar NPC exige leitura e edição. Movimento é independente.

| Informação | Mestre | Responsável com leitura | Demais jogadores |
|---|---|---|---|
| Ordem e destaque | Todos | Só representações públicas | Só representações públicas |
| PV de personagem público | Exatos | Exatos | Exatos |
| PV de criatura pública | Exatos | Exatos | Ileso, Ferido, Muito ferido ou Caído |
| Condições e indicador de concentração | Sim | Sim | Sim, para visíveis |
| Ficha, CA e nome do efeito | Sim | Sim | Não |
| Notas do mestre | Só no editor de NPC | Não | Não |

`server/combat-dto.ts` carrega instâncias e tokens em lote. `project` usa somente tokens públicos para terceiros. Acesso previamente concedido à ficha permanece; sem token público a criatura sai da ordem dos jogadores e a rolagem vinculada só é aceita do mestre em segredo ([destinos](campaign-dice.md)). Para a ordem, use iniciativa manual. A vez oculta fica sem destaque público.

## Interface (DND-148)

- `CombatTurnBar` fica fixa no topo da janela: rodada, vez atual e os comandos do encontro. Para o jogador, a vez de um combatente que ele não vê aparece só como a rodada, sem nome, aviso ou "a seguir".
- `CombatantRow` mostra iniciativa, retrato, PV, CA e estado. **Rolar iniciativa** aparece quando está pendente; o resto fica no menu **Ações de {nome}**. Clicar no nome abre a ficha.
- O menu do token tem **Rolar iniciativa**, **Solicitar iniciativa**, **Solicitar teste** e **Ajustar PV** (DND-184). Rolar usa o mesmo `launch` do painel: entra na ordem só com a iniciativa pendente; fora disso vai para o histórico, e o menu avisa. Veja o [pedido de iniciativa](campaign-checks.md#pedido-de-iniciativa-dnd-184).
- **Ajustar PV** (`HpQuickAdjust`) é um campo sobre o token. `parseHpDelta` (`combat/hp-delta.ts`) exige o sinal: `-5` é dano, `+5` é cura, `5` é recusado. Envia o comando `state` com `damage` ou `heal`; temporários, zero e máximo continuam no servidor. O Enter fecha na hora; se a mesa recusar, sai o aviso comum. Com outra alteração esperando confirmação, nada é enviado e o texto fica.
- O campo é `type="text"`: `number` descarta o "+", e o teclado numérico do iPhone não tem os sinais.
- Durante o envio, só os comandos esperam (`CommandButton`). Não volte a envolver a janela num `<fieldset disabled>`: a busca perdia o foco a cada comando.
- Fichas usa a mesma linha. Na ficha aberta pela mesa, `CombatantStateEditor` agrupa pontos de vida, condições e concentração. A seção **Rolagens**, com seletor de modo, existe só no NPC. A ficha de personagem usa o [próprio dado](#dados-da-ficha-de-personagem-dnd-206).

## Ficha na mesa (DND-165)

`CharacterSheetWindow` mostra o personagem no layout desktop da página da ficha, em qualquer largura e aparelho. A ficha é montada na largura de referência e só o desenho encolhe. Lobby, Preparação e Mundo seguem responsivos; NPC não muda.

- **Quem decide o layout é `frame`**, no `CampaignSheetEditor`. `apply` diz só como salvar: não volte a usá-lo como sinal de "compacto".
- **Escala automática:** largura útil ÷ largura útil da janela maximizada nesta tela, até 100%. A referência não desce de 976 px. As contas ficam em `table/sheet-scale.ts`.
- **Só a largura conta.** Mudança de altura mexe apenas na rolagem. A barra vertical fica sempre reservada, para não mudar a escala ao surgir.
- **No Dndicas Desktop**, a ficha pode ser [destacada](desktop.md#janelas-destacadas), com uma janela por ficha; o zoom manual dela é guardado (DND-198).
- **Zoom manual:** botões do cabeçalho, pinça e Ctrl + roda, de 25% a 200%. Fica ao redimensionar, até **Ajustar à janela**. Cada abertura começa em automático e nada é salvo.
- **`SheetScaleSurface` escreve direto nos elementos.** Não passe a escala por estado do React: a ficha seria renderizada a cada quadro do redimensionamento. O invólucro usa `contain: layout`: sem isso, o Firefox soma o tamanho sem escala à área rolável.
- **Leitura e foco:** o mesmo trecho continua no topo quando a escala muda. Ao voltar de minimizada, a rolagem volta e o foco retorna ao campo, exceto no toque.
- **Fora da escala:** barra de ações, avisos e **Alterar retrato** (`data-sheet-aside`). O que abre sobre a ficha usa portal, em tamanho normal. A escala e a rolagem da janela não rolam a página: elas chamam `announceAnchorMove` (`rules/utils/anchor-move.ts`), e a lista de @ e o menu de tabela seguem o cursor por `onAnchorMove`. Camada nova ancorada em conteúdo da ficha faz o mesmo.
- **Toque:** a ficha não recebe as regras de 44 px e de 16 px da mesa (`data-sheet-scale` em `globals.css`). No celular ela abre inteira na largura; ampliada, um dedo a desloca nos dois eixos.
- **Medição:** [`campaigns.sheet.fit` e `campaigns.sheet.zoom`](telemetry.md#operações-do-navegador).

## Dados da ficha de personagem (DND-206)

Na ficha de personagem aberta pela mesa, por jogador ou mestre, cada dado abre dois botões: **Desvantagem** à esquerda e **Vantagem** à direita. O do centro é a rolagem normal e nunca se move. O modo vale só para aquele clique. Dano é sempre um botão só.

- **Quem decide é o contexto.** `SheetRoll` é o único componente usado nas fichas. O `CombatProvider` fornece `SheetRollSet` só para personagem; sem ele (NPC e fora da mesa), o dado é um botão só. Não crie outro botão de rolagem na ficha.
- **Modo explícito:** `launch` do `CombatProvider` recebe sempre o modo. O seletor do NPC não vale para personagem.
- **Os lados ficam em portal**, na camada da janela (`[data-window-group]`): dentro da ficha, os cartões e a área rolável os cortariam. `placeRollSet` calcula o lugar pela medida do dado na tela, já com o zoom. Sem espaço, o lado muda de linha. Com o dado cortado pela área rolável, basta um pedaço à vista para abrir, e os lados ficam junto dele.
- **Ponteiro:** passar o mouse só abre. As áreas encostam umas nas outras, e há 80 ms de tolerância ao sair. O zoom por gesto sobre um lado é repetido no dado do centro (`repeatZoom`), porque o portal fica fora da área que o escuta.
- **Teclado:** o foco abre, ←/→ andam entre os três e Esc recolhe. Tab a partir de um lado devolve antes o foco ao centro: assim a ordem segue pela ficha, e não pelo fim da janela.
- **Toque:** tocar rola; segurar 400 ms abre os três, com as dicas à vista, e nunca lança.
- **Espera:** com `dice.waiting`, os botões ficam à vista com `aria-disabled`. Se sumissem, o conjunto fecharia a cada clique. Nos outros bloqueios, saem da ficha.
- **Dica de cálculo:** `CalcTooltip` se esconde por `SheetRollQuiet` enquanto o conjunto está aberto.
- **Destino, aviso de falta de token público e erro** ficam na barra de ações, sem título.

## Entrega e recuperação

Quando a sala desconecta, a mesa suspende as janelas e os indicadores até revalidar a projeção por HTTP. A verificação se repete a cada 15 segundos enquanto o socket estiver indisponível. Perder a chave de leitura fecha a ficha. A pendência de confirmação de uma rolagem bloqueia apenas novas rolagens.

O cabeçalho da ficha enfileira **Tirar** e **Curar** com o autosave. Na mesa usa o comando de estado; no lobby usa `PATCH /api/campaigns/[id]/characters/[personagem]/hp` com `If-Match` e `{ action: "damage" | "heal", amount }`. Ambos aplicam `adjust` no saldo persistido. O campo de quantidade é limpo após confirmação. O autosave adota o valor oficial mesmo quando limitado pelo servidor e preserva edições locais posteriores ao envio.

O bloco de monstro aceita expressões com tipo de dano, inclusive somas do catálogo como `1d8 + 3 concussão + 2d10 elétrico`, em um único lançamento. Dano fixo (`5 perfurante`) gera um resultado sem dados, com parcela fixa no histórico e sem animação 3D. Alternativas e condicionais exigem composição manual.

**Rolar pendentes** vincula a fila ao encontro atual. Antes de cada lançamento, o painel confere se o combatente ainda está na ordem com iniciativa pendente. Encerrar ou trocar o encontro descarta o restante do lote, inclusive quando falta a confirmação de uma rolagem.

`GET /api/campaigns/[id]/table/combat` entrega a visão individual sem cache. `combat-watch` solicita o estado na sala e, com `requestId`, recebe o mesmo identificador na resposta (atualizações espontâneas vêm sem ele); partes anteriores a `combat-state` pertencem à mesma entrega serial. `sequence` usa a revisão da campanha para descartar respostas antigas. Alterações privadas não disparam a entrega se a projeção permanece igual. O Canvas lê o mapa de indicadores em memória.

`combat` carrega UUID, revisão do alvo e comando estrito. A transação disputa a revisão da campanha e grava a alteração e `campaign_combat_operations` juntos. Uma assinatura divergente gera conflito. Após confirmação há auditoria e aviso do lobby. Na perda de ACK, `useCampaignCombat` consulta `GET .../combat/operations/[operationId]` antes de reenviar. A revisão do encontro é independente da revisão de PV. O editor serializa o autosave, rejeita resposta obsoleta e preserva rascunho em conflito.

`sheet-roll` usa a deduplicação do [rolador](campaign-dice.md). A ficha atual fornece bônus e dados; o servidor valida tipo, quantidade, faces e modo. Fórmulas ambíguas devem ser compostas manualmente. Iniciativa só preenche uma posição pendente no encontro indicado e, nesse caso, é sempre pública. Rolar não aplica dano nem consome recursos. O histórico preserva a identificação pública no momento do lançamento.

Alterações de preparação confirmadas avisam a fila da sala independentemente do Pusher. Controle, remoção e mudanças de autorização exigem nova admissão. Nunca grave estado de combate em Yjs ou Awareness. [Roteiro de validação](../../docs/campaigns/validacao-dnd-92.md).
