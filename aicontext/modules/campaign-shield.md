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

## Dados

- `campaign_plays` (`models/plays.ts`): título e capítulo copiados (a partida continua legível se a sessão sair do plano), `versions`,
  `current`, `scenes`, `clues`, `recordings`, `operations` e `revision`.
- `campaign_play_notes`: fatos e anotações. O `_id` vem de quem escreveu, para repetir o pedido não duplicar. **Nada vai ao diário** direto: a
  revisão da partida decide isso.
- **Versão usada**: começar grava uma cópia do roteiro com o motivo `play` em `campaign_session_versions`. A limpeza automática não a
  apaga, e o escudo lê sempre essa cópia. O resumo da sessão no plano, que a Retomada mostra, fica guardado em `versions` da partida, com
  ou sem roteiro. A partida guarda também a versão do plano inteiro (`versions[].plan`), que a
  [comparação com a história](campaign-divergences.md) lê. Se o roteiro ou o resumo mudar, aparece **Usar o roteiro atual**: guarda outra cópia, mantém as marcas e registra o
  horário das duas.

## Comandos e reconexão

- Cada cena, pista e registro tem a própria revisão (`If-Match`), e cada comando tem um `X-Operation` que pode ser repetido. Dois
  comandos em itens diferentes não brigam; no mesmo item, o atrasado recebe 409.
- Pôr em jogo pode tirar uma marca, e marcar pode encerrar a cena em jogo: o comando leva no corpo a revisão desse outro item
  (`sceneRevision` e `currentRevision`; `null`, não havia nada a perder). Monte-os com `goTo` e `markScene` (`play/rules.ts`).
- As respostas levam a `revision` da partida, e a tela descarta a que chega depois de uma leitura mais nova. No servidor, a partida é lida
  **antes** dos registros, para a revisão nunca ser mais nova que o conteúdo.
- `play/rules.ts` é puro e roda nos dois lados: a tela mostra o resultado antes da resposta.
- `play/queue.ts` guarda em `sessionStorage` o que ainda não foi confirmado e reenvia em ordem. Só marcas e registros entram nela.
  **Ação que muda a mesa nunca entra na fila**: trocar o mapa minutos depois seria uma surpresa para o grupo. Pôr em jogo com mapa vai direto
  (`activate` no corpo de `:id/current`), espera a fila esvaziar e, se falhar, não muda nada. Sem resposta, o mestre
  [confere a mesa](campaign-scenes.md#sem-resposta) antes de continuar.
- O que foi recusado espera o mestre: descartar ou aplicar por cima. Os comandos seguintes sobre os mesmos itens esperam junto.
- **Encerrar** só libera com tudo salvo. Encerrada, a partida não aceita marcas, mas aceita registros e correções.
- `paused` (mesa reconectando) bloqueia só o que muda a mesa e o encerramento. A condução continua pela fila.
- Excluir um registro vale para o que o mestre viu ao abrir a pergunta. A correção em andamento fica em `useShieldState`: se outra janela
  excluir o registro, o texto continua na tela e pode virar um registro novo.
- Lugar, aba, rascunhos e posição da janela também ficam em `sessionStorage` (`useShieldState`). **Fechar a aba do navegador sem conexão
  perde o que não foi enviado**; a tela avisa e o navegador pergunta antes.

## API (`/api/campaigns/[id]/plays/[[...path]]` → `server/plays/route.ts`)

`GET /`, `GET script?session=`, `GET :id`, `POST /`, `POST :id/current`, `:id/scenes/:cena`, `:id/clues/:trecho`, `:id/notes`,
`PATCH|DELETE :id/notes/:nota`, `POST :id/script`, `POST|DELETE :id/recordings/:gravação`, `POST :id/end`, `GET|POST :id/closing`,
`POST :id/plan` (troca a sessão do plano) e `POST manual`.

## Acesso e sigilo

Sem chave nova no [Perfix](perfix.md): `campaigns.play`, vínculo ativo e propriedade da campanha em toda chamada. O curinga não dá acesso,
simulação de usuário recebe 404 e campanha arquivada é só consulta. `campaigns.play.changed` vai só ao canal do mestre, com
`{ campaignId }`. Auditoria (`Partida`) e logs levam ação e códigos, nunca títulos ou textos.

## Tela (`components/shield/`)

- Botão **Escudo** no cabeçalho da mesa (no celular, em "Mais"). Um ponto no botão avisa o que falta salvar com a janela fechada.
- `ShieldButton` vive em `CampaignTable`, fora da janela: trocar de cena ou fechar o escudo não perde a fila.
- Abas: **Retomada**, **Cenas**, **Elenco e pistas**, **Entregas** ([prêmios e documentos](campaign-rewards.md), DND-138) e **Registro**. O registro rápido fica no rodapé em todas, com `@` e Ctrl+Enter.
- **Abrir combate** restaura o Combate e o põe à frente de todas as janelas, inclusive da Preparação, que é do mesmo grupo. Vale para toda janela pedida de novo por `attention`, até outra do grupo aparecer ou ser clicada.
- A janela divide a tela com a Preparação e o som (`table/window-layer.ts`) e não é `dialog`, para "segure M para falar" continuar valendo.
- **Abrir combate** restaura a janela de Combate e a traz à frente, mesmo que ela já esteja aberta ou minimizada.
- **Iniciar encontro**, reforços, revelar e encerrar ficam na cena de cada trecho de encontro: ver [encontros](campaign-encounters.md) (DND-137). Com partida aberta, vale a versão do roteiro que ela usa.
- **Improvisar**, na cena, pede ao Agente Opex o que não estava preparado; os rascunhos ficam em **Improvisos**, na mesma cena. Ver [improviso](campaign-improvisation.md) (DND-144).
- **Abrir no Escudo** aparece no roteiro só dentro da mesa (`play/open-shield.ts`).

## Testes

`tests/backend/campaigns/plays/` e `tests/frontend/campaigns/shield/`. Conferência no navegador em
`docs/campaigns/validacao-dnd-131.md`.
