# Módulo: Escudo do Mestre (DND-131)

Janela privada da mesa em que o mestre conduz a sessão preparada: lê o [roteiro](campaign-sessions.md), marca o que aconteceu, registra
fatos e abre cenas, combate e imagens. Nada dela chega aos jogadores.

## Três coisas diferentes

| O que | Onde fica | Quando nasce |
|---|---|---|
| **Sessão planejada** | nó `session` de `campaign_plans` e o roteiro | no planejamento |
| **Partida** | `campaign_plays` | ao clicar em **Começar partida** ou em **Registrar sessão** (DND-132), ou ao aprovar uma sessão do [histórico](campaign-history.md) (DND-145, `origin: "import"`) |
| **Gravação** | `campaign_recording_sessions` | só pelo [controle de gravação](campaign-recordings.md) |

- **Consultar não grava nada**: nem partida, nem versão, nem gravação, nem cena ativa.
- Uma partida aberta por campanha (índice parcial `one_open_play`). A mesma sessão pode ter várias; a nova diz o que ficou marcado nas
  anteriores e não copia as marcas. Sessão sem roteiro também pode ser jogada.
- A gravação que começa entra na partida aberta, e a partida que começa leva a gravação em curso, na mesma transação. O mestre pode
  desvincular e vincular depois. O vínculo fica **só na partida**: a gravação pode ser compartilhada com o grupo e nada diz sobre ela.
- Encerrar uma não encerra a outra.

## Encerrar e registrar (DND-132)

- **Encerrar** abre as fontes da revisão: resumo nas palavras do mestre, fatos do Escudo (entram todos, menos os desmarcados), anotações e
  notas do diário (só as escolhidas, uma a uma) e se a sessão planejada terminou. Nada é obrigatório, e dá para completar depois.
- **Quanto tempo passou na história?** alimenta o [calendário](campaign-arcs.md) (DND-141). Fica fora das fontes da análise e não a desatualiza.
- **Registrar sessão** (Diário › Sessões) cria a partida já encerrada, para a sessão jogada sem Escudo ou sem gravação: `origin: "manual"` e
  `sessionId: null` quando não estava no plano. Quem lê `sessionId` precisa tratar o nulo. `registerPlay` escreve na campanha no começo da
  transação: dois pedidos simultâneos se esperam, e o segundo encontra a sessão do primeiro.
- `closing` tem revisão própria. Mudar o que a análise lê marca a análise como desatualizada; mudar só a sessão do plano ou se
  ela terminou refaz apenas a etapa `plan`.
- Encerrar não conclui a história. Depois de guardar, a janela pergunta "E a história?", e responder é opcional: ver [final da história](campaign-conclusion.md) (DND-173).
- Encerrar não muda plano nem diário. Isso acontece na [revisão](campaign-session-analysis.md#uma-análise-por-partida-dnd-132), item a item.

## Cena: três ideias que não se misturam

- **Consultada**: o que o mestre está lendo. Só no navegador dele.
- **Em jogo**: `current` da partida, em qualquer ordem. Marcas: concluída, adiada e pulada; retomar põe em jogo e tira a marca.
- **Na mesa**: o mapa que os jogadores veem. **Pôr em jogo** e **Retomar** trocam partida e mapa juntos, num toque ([DND-159](campaign-scenes.md)).
  Só um mapa "Só mestre" pede confirmação.

As duas últimas podem divergir: cena sem mapa ligado não mexe na mesa, e o mestre pode ativar outra cena pela biblioteca. O Escudo diz qual mapa
a mesa mostra e oferece **Mostrar este mapa**. Sem conexão, mapa excluído ou cena pendente, resta **Conduzir sem trocar o mapa**, que muda só a
partida.

Abrir combate, pôr token e apresentar imagem são sempre cliques próprios. Consultar uma cena nunca troca o mapa. Marcar uma pista não a mostra a ninguém:
"Contar no diário", ao lado da pista descoberta, abre a informação já preenchida, e o mestre escolhe quem recebe ([conhecimento por jogador](campaign-knowledge.md)).

## Ritmo da partida (DND-172)

Uma faixa no alto do Escudo diz o que já foi jogado, o que resta e a hora provável do fim. Os ajustes ficam recolhidos em **Duração**.

- `pace` da partida guarda uma **linha do tempo** (`track`): cada item é um momento em que a cena em jogo ou a pausa mudou. Todo tempo é a
  diferença entre dois itens. Nada é gravado de tempos em tempos, e repetir um comando não soma tempo.
- **Quem mudar `current` da partida registra na linha do tempo**, com `applyPlay` ou `tracked` (`play/pacing.ts`). Hoje são três caminhos: a
  condução, a troca pelo mapa e **Usar o roteiro atual**, quando a cena em jogo saiu dele.
- **Liga sozinho** na one-shot com duração definida, em tempo de jogo: vale a duração do plano e, sem ela, a prevista da campanha. A escolha é
  copiada para a partida. Nos outros casos, a faixa oferece **Acompanhar o ritmo**. A linha do tempo é gravada de qualquer forma, para dar
  para ligar no meio.
- Com um [caminho de duração](campaign-routes.md) escolhido (DND-175), valem a duração, os minutos e as cenas dele.
- **Hora de término** não muda com a pausa: sobra menos tempo. Em **tempo de jogo**, a pausa segura o que resta e empurra o término. Pausar o
  ritmo não pausa gravação, combate nem vídeo do mapa.
- **Término previsto**: agora, mais o que falta das cenas obrigatórias, mais o epílogo. Cena concluída, adiada ou pulada não conta, e a que for
  retomada volta a contar. A reserva **substitui** a estimativa da cena. Falta estimativa em alguma? "Pelo menos até 22h05". Em
  todas? A faixa diz que não há previsão, e por quê.
- **Improvisar**, no aviso do clímax, abre o menu da cena em jogo já em "Ir para o clímax" (DND-176). Ver [dentro do tempo](campaign-improvisation.md#dentro-do-tempo-dnd-176).
- **Clímax**: na última sessão de uma one-shot, o app sugere a última cena obrigatória, e a sugestão já vale para o aviso. O aviso aparece quando o
  tempo que resta é só o do clímax, das outras cenas com reserva e do epílogo, e some se uma delas entrar em jogo. Outro avisa que o tempo acabou.
- Dispensar vale enquanto o ajuste for o mesmo (`tipo:settingsRevision`): reconectar não repete o aviso, e mudar o ajuste o rearma. Com o Escudo
  fechado, só o botão avisa: um texto na mesa apareceria para quem vê a tela do mestre.
- A dispensa guarda de qual ajuste era o aviso (`setting`, a operação na fila; ausente, um já salvo). Recusado o ajuste, só a dispensa dele sai da
  fila: a mesma revisão pode ser a do ajuste de outra janela. A do ajuste já salvo é enviada.
- **Aplicar mesmo assim** num ajuste recusado leva só os campos que o mestre mudou (`base` do comando, `rebased`): o que a outra janela mudou fica.
- Voltar a uma cena depois de outra conta como nova vez; pausar e retomar na mesma cena, não.
- Partida aberta antes desta entrega (`legacy`): o total vem do começo dela, e o tempo por cena, da primeira mudança. A encerrada não mostra ritmo.
- Encerrada a partida, a linha do tempo alimenta a [comparação entre execuções](campaign-timing.md) (DND-180), que lê também as marcas das cenas.
- O relógio da tela é local (`usePlayPacing`), corrigido pelo `now` das respostas, e não faz pedidos.
- Limitação: se o mestre esquecer de pausar, o intervalo conta como jogado. Não há como corrigir o tempo depois.

## Adaptar o restante (DND-178)

**Ajustar cenas**, na faixa do ritmo, muda o que falta da noite só com o que já foi preparado, **sem IA**. Vale para one-shot e campanha.

- `play/adapt.ts` é puro e roda nos dois lados: que mudanças existem (`adaptBoard`), quais servem para o tempo de agora (`offeredOptions`), o novo
  término (`previewOf`), para onde vão as pistas (`clueNeeds`), o caminho resultante (`adaptRoute`) e o caminho sem o último ajuste (`undoRoute`).
- **Conta**: `withOptional`, o término com **todas** as cenas que faltam. `projected` só soma as obrigatórias e esconderia o ganho de tirar uma opcional.
- **Aviso** na faixa: a partir de 5 min de atraso ou 15 de folga (`ADAPT_FROM`), e nunca junto com o do clímax ou o de fim do tempo. Faltando estimativa,
  o término é um mínimo: o atraso é avisado, a folga não. Sem término combinado não há aviso, mas o painel abre.
- **Ignorar** esconde o aviso enquanto a mesma cena estiver em jogo (`ignoredKey`, em `pace.dismissed`). A dispensa leva os tipos de ajuste que estavam à vista (`offered`), só para a medição: ela pode chegar bem depois. Trocar de cena ou mudar a duração o traz de volta.
  **Ajustar cenas** continua à mão.
- **Para ganhar tempo**, nesta ordem: condensar como no Essencial, pular opcional, pular o que o Essencial pula. **Para usar a folga**: devolver o que
  saiu, ampliar e acrescentar as cenas do Estendido, só o que cabe. Trocar o restante pelo Essencial ou pelo Estendido marca tudo de uma vez.
- Não entram: cena em jogo, já visitada ou marcada; pular o clímax; encolher ou tirar cena com trecho bloqueado, na cópia da partida **ou na preparação de agora**; proposta escrita para outro texto da cena
  (`print`). A que outra cena exige aparece com o motivo, sem poder ser usada. As exigências contam o que a mesa já decidiu (`lostBy`): a cena vivida
  aconteceu, a pulada não cumpre mais nada, e a adiada não serve a outra cena desta noite.
- **Pistas**: a que ainda não foi encontrada e perderia o último lugar precisa de uma cena que ainda vai acontecer. A sugestão vem do destino do
  caminho preparado e, sem ele, de outra cena com a mesma fonte; morto, destruído ou desaparecido no diário não é sugerido. Sem sugestão, o mestre escolhe, e
  até lá não dá para aplicar. A que ficou numa cena já pulada na mesa também pode ganhar lugar, sem ser obrigatório.
- **Um alcance só**: a pista que muda de lugar é gravada numa cena que ainda pode acontecer (`reachableRoute`), e a tela diz qual (`clueMoves`). Sem isso, ela
  iria para a primeira forma de descobrir do roteiro, mesmo que a cena já tenha acabado.
- **Pista bloqueada** (na cópia da partida **ou na preparação de agora**, `lockedClues`) não muda de cena de jeito nenhum, nem quando sobra outra forma de
  descobri-la: o corte ou o desfazer que pediria a mudança é recusado. Já encontrada pelo grupo, ela não impede nada.
- **Quem já sabe**: **Contar no diário** guarda de qual pista veio a informação (`clue`, só do mestre). Contada só a parte do grupo, a pista encontrada ainda
  precisa de lugar, com os nomes de quem falta (`server/plays/clue-known.ts`). Destinatário que não vê a entrada ainda não recebeu, mesmo
  com a informação contada ao grupo: conta como quem falta até a entrada ser liberada. Sem esse registro, vale a marca da partida.
- **Recursos e recompensas** da cena que sai (mapa, imagem, NPC, criatura, item, documento, moedas e prêmio narrativo): a opção e a confirmação dizem o que continua em outra cena por jogar e o que fica de
  fora (`resourceFates`). Mapa e imagem são comparados pelo vínculo da cena, não pelo nome. Só informa: nada é apagado nem movido.
- **Só esta partida muda** (`server/plays/adapt.ts`): grava outra versão com as cenas e os trechos que ela **já usava** e o caminho novo (`route.adapted`).
  Edição da preparação ainda não levada continua de fora, e marcas, pistas encontradas, registros e linha do tempo não são tocados. As cenas do Estendido
  usadas entram no plano com o mesmo id, na mesma transação.
- **Sugestão vencida**: `basis` é a impressão de tudo o que a conta leu, menos o relógio. Se mudou, `409 ADAPT_STALE`, nada é gravado, e a tela refaz a
  conta, mantém o que ainda serve e diz o que não serve mais. Quem acrescentar uma entrada à conta precisa incluí-la na impressão.
- **Desfazer**: cada ajuste guarda na versão da partida o que mudou no caminho (`versions[].adapted`). Desfazer grava outra versão com as linhas de antes, e só
  delas: marcas, descobertas, registros e edições posteriores ficam. O que já foi jogado, mudou depois ou foi bloqueado continua ajustado, e a tela diz por
  quê. Vale do último ajuste para trás. A cena do Estendido sai da partida, mas fica no plano. Usa a mesma `basis` e as mesmas recusas.
- **Usar o roteiro atual** e incorporar um improviso mantêm a adaptação (`carriedRoute`). Se no roteiro novo uma pista ficar sem lugar, recusa com
  `ADAPT_CLUE_LOST`.
- Não entra na fila sem conexão: espera a fila esvaziar e a mesa voltar. Se a resposta se perder, a tela diz
  que não sabe se valeu, e **Tentar de novo** repete o mesmo pedido com a mesma `X-Operation`.
- Limite: a unidade é a **cena**. Um encontro opcional dentro de uma cena obrigatória só encurta se houver uma versão condensada dela.

## Dados

- `campaign_plays` (`models/plays.ts`): título e capítulo copiados (a partida continua legível se a sessão sair do plano), `versions`,
  `current`, `scenes`, `clues`, `pace`, `recordings`, `operations` e `revision`.
- `campaign_play_notes`: fatos e anotações. O `_id` vem de quem escreveu, para repetir o pedido não duplicar. **Nada vai ao diário** direto: a
  revisão da partida decide isso.
- **Versão usada**: começar grava uma cópia do roteiro com o motivo `play` em `campaign_session_versions`. A limpeza automática não a
  apaga, e o escudo lê sempre essa cópia, com o [caminho de duração](campaign-routes.md) em uso (`route`). O resumo da sessão no plano, que a Retomada mostra, fica guardado em `versions` da partida, com
  ou sem roteiro. A partida guarda também a versão do plano inteiro (`versions[].plan`), que a
  [comparação com a história](campaign-divergences.md) lê. Ligar a partida encerrada a outra sessão guarda em cada versão jogada a
  sessão de antes (`versions[].sessionId`), para a [duração real](campaign-timing.md) não a atribuir à nova. Se o roteiro ou o resumo mudar, aparece **Usar o roteiro atual**: guarda outra cópia, mantém as marcas e registra o
  horário das duas.

## Comandos e reconexão

- Cada cena, pista e registro tem a própria revisão (`If-Match`), e cada comando tem um `X-Operation` que pode ser repetido. Dois
  comandos em itens diferentes não brigam; no mesmo item, o atrasado recebe 409.
- Pôr em jogo pode tirar uma marca, e marcar pode encerrar a cena em jogo: o comando leva no corpo a revisão desse outro item
  (`sceneRevision` e `currentRevision`; `null`, não havia nada a perder). Monte-os com `goTo` e `markScene` (`play/rules.ts`).
- As respostas levam a `revision` da partida, e a tela descarta a que chega depois de uma leitura mais nova. No servidor, a partida é lida
  **antes** dos registros, para a revisão nunca ser mais nova que o conteúdo.
- `play/rules.ts` é puro e roda nos dois lados: a tela mostra o resultado antes da resposta.
- `play/queue.ts` guarda em `sessionStorage` o que ainda não foi confirmado e reenvia em ordem. Só marcas, registros e ritmo entram nela.
  **Ação que muda a mesa nunca entra na fila**: trocar o mapa minutos depois seria uma surpresa para o grupo. Pôr em jogo com mapa vai direto
  (`activate` no corpo de `:id/current`), espera a fila esvaziar e, se falhar, não muda nada. Sem resposta, o mestre
  [confere a mesa](campaign-scenes.md#sem-resposta) antes de continuar.
- `X-Operation-Age` diz há quantos ms o comando foi dado. O servidor desconta esse tempo da hora dele: a troca de cena feita sem conexão entra na
  linha do tempo na hora do clique, sem depender do relógio do aparelho e nunca antes do último item.
- O que foi recusado espera o mestre: descartar ou aplicar por cima. Os comandos seguintes sobre os mesmos itens esperam junto.
- **Encerrar** só libera com tudo salvo. Encerrada, a partida não aceita marcas, mas aceita registros e correções.
- `paused` (mesa reconectando) bloqueia só o que muda a mesa e o encerramento. A condução continua pela fila.
- Excluir um registro vale para o que o mestre viu ao abrir a pergunta. A correção em andamento fica em `useShieldState`: se outra janela
  excluir o registro, o texto continua na tela e pode virar um registro novo.
- Lugar, aba, rascunhos e posição da janela também ficam em `sessionStorage` (`useShieldState`). **Fechar a aba do navegador sem conexão
  perde o que não foi enviado**; a tela avisa e o navegador pergunta antes.

## API (`/api/campaigns/[id]/plays/[[...path]]` → `server/plays/route.ts`)

`GET /`, `GET script?session=`, `GET :id`, `POST /`, `POST :id/current`, `:id/scenes/:cena`, `:id/clues/:trecho`, `:id/notes`,
`POST :id/pace/clock` (pausar e retomar), `:id/pace/settings`, `:id/pace/dismiss`, `GET|POST :id/adapt`, `POST :id/adapt/undo`,
`PATCH|DELETE :id/notes/:nota`, `POST :id/script`, `POST|DELETE :id/recordings/:gravação`, `POST :id/end`, `GET|POST :id/closing`,
`POST :id/plan` (troca a sessão do plano) e `POST manual`.

## Acesso e sigilo

Sem chave nova no [Perfix](perfix.md): `campaigns.play`, vínculo ativo e propriedade da campanha em toda chamada. O curinga não dá acesso,
simulação de usuário recebe 404 e campanha arquivada é só consulta. `campaigns.play.changed` vai só ao canal do mestre, com
`{ campaignId }`. Auditoria (`Partida`) e logs levam ação e códigos, nunca títulos, textos ou horários do ritmo.

## Tela (`components/shield/`)

- Botão **Escudo** no cabeçalho da mesa. Um ponto no botão avisa, com a janela fechada, o que falta salvar e os avisos do ritmo. Com o cabeçalho recolhido, o aviso aparece no ícone dele.
- Minimizado, fica na mesma barra das janelas de entidades. Fechar por ali segue a regra da janela.
- `ShieldButton` vive em `CampaignTable`, fora da janela: trocar de cena ou fechar o escudo não perde a fila.
- Abas: **Retomada**, **Cenas**, **Elenco e pistas**, **Entregas** ([prêmios e documentos](campaign-rewards.md), DND-138) e **Registro**. O registro rápido fica no rodapé em todas, com `@` e Ctrl+Enter.
- **Abrir combate** restaura o Combate e o põe à frente de todas as janelas, inclusive da Preparação, que é do mesmo grupo. Vale para toda janela pedida de novo por `attention`, até outra do grupo aparecer ou ser clicada.
- A janela divide a tela com a Preparação e o som (`table/window-layer.ts`) e não é `dialog`, para "segure M para falar" continuar valendo.
- **Abrir combate** restaura a janela de Combate e a traz à frente, mesmo que ela já esteja aberta ou minimizada.
- **Iniciar encontro**, reforços, revelar e encerrar ficam na cena de cada trecho de encontro: ver [encontros](campaign-encounters.md) (DND-137). Com partida aberta, vale a versão do roteiro que ela usa. O cartão também mostra quanto falta da luta e as saídas preparadas, e avisa quando ela pode passar da hora guardada (DND-177).
- **Improvisar**, na cena, pede ao Agente Opex o que não estava preparado; os rascunhos ficam em **Improvisos**, na mesma cena. Ver [improviso](campaign-improvisation.md) (DND-144).
- **Abrir no Escudo** aparece no roteiro só dentro da mesa (`play/open-shield.ts`).

## Testes

`tests/backend/campaigns/plays/` e `tests/frontend/campaigns/shield/`. Conferência no navegador em
`docs/campaigns/validacao-dnd-131.md`.
