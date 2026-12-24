# Módulo: Arcos, tempo e relógios (DND-141)

O que personagens, NPCs, facções e tramas querem alcançar, quanto tempo passou na história e o que se move enquanto o grupo está em outro lugar.
Fica em Preparação › **Arcos e tempo**, com as visões Arcos, Relógios, Calendário e Revisar. Só o mestre vê.
Na linha do tempo, clicar na faixa de um arco enquadra-o; o botão da faixa (e o da janela "Arcos da campanha") abre o painel
dele aqui, por `openArc`, que não existe numa proposta nem numa versão antiga. Marcos e eventos do calendário abrem a entrada do Diário e o item do
plano ligados. Trocar o calendário mostra antes como a data atual e os eventos passam a ser lidos: as horas gravadas não mudam.

## Intenção num lugar, vivido em outro

- **Intenção** é do [plano](campaign-timeline.md): os campos opcionais de `PlanArc` (tipo, dono, motivação, o que acontece se ninguém intervier,
  passado, envolvidos, oportunidades e marcos). Entram nas versões e no desfazer do plano. `arc-update` **mescla**: o campo ausente continua como está,
  e é por isso que a janela de arcos da linha do tempo, que só conhece nome, cor e resumo, não apaga os outros. Nunca troque por substituição.
- **Vivido** são as coleções `campaign_*` abaixo. Restaurar uma versão do plano não mexe em nada delas.
- Um marco é alcançado por algo que aconteceu: a entrada dele ou a do item do plano ligado, se estiver marcada como acontecida, ou uma entrada escolhida
  à mão. Sem fato, não há marco.

## Regras (`arcs/`, puro)

- **Tempo é um inteiro de horas** desde o começo da campanha, e o dia tem 24. A data atual é a soma dos trechos. O calendário só escreve as horas:
  trocá-lo não muda nada gravado. Sem calendário, tudo funciona em "4 dias depois do começo".
- **Período sem duração** (`hours: null`) não move nada até o mestre responder.
- **Proposta nunca é gravada.** `propose()` refaz tudo a cada leitura; só a decisão vira documento, com uma `key` estável. Uma chave tem uma decisão
  valendo, por índice único: reprocessar ou clicar duas vezes não avança em dobro.
- Gatilhos: a cada tanto tempo, um fato descrito em texto ou outro relógio completar. O de tempo conta só o que passar depois que ele nasceu. O de fato ignora o
  que já tinha acontecido (`known`). Datas iguais seguem a ordem das vezes.
- **A prévia é o resultado.** Cada proposta mostra o que acontece ao aceitar só ela; várias juntas mostram a conta do conjunto escolhido (`outcomeOf`, a mesma
  na tela e no servidor). Nunca mostre um antes e depois que conte com propostas não escolhidas.
- Se a causa some (tempo corrigido, prazo que deixou de vencer, fato desmarcado, reescrito ou excluído), o que já foi aceito propõe o **recuo** (`revert:`).
  Nada recua sozinho. Um fato reescrito só derruba a decisão depois de **relido** sem atender ao gatilho (`readings.unmatched`): a decisão guarda em `read` o
  texto e o gatilho lidos, e a releitura pendente não muda nada.
- O que passa do limite do relógio não vira proposta. Um relógio completo não anda, só recua.
- `conflictOf` diz o que não pode ser aceito junto. O servidor confere de novo.
- Decidir leva a `key` e a `version` (`openProposals`): a chave diz qual é a decisão, e a versão, o que o mestre viu. Se a conta, a evidência ou o efeito
  mudaram, ou se outro calendário passou a escrever outra data (é ela que vai para o diário), a resposta é 409 `PROPOSAL_GONE`; uma janela aberta mantém o texto e pede nova conferência.

## Dados (`models/arcs.ts`)

| Coleção | O que guarda |
|---|---|
| `campaign_calendars` | Um por campanha: calendário e `seq`, que põe as gravações em fila e dá a ordem dos trechos |
| `campaign_time_spans` | Trechos de tempo. Um só por partida (`one_span_per_play`): corrigir troca, nunca soma |
| `campaign_story_dates` | Datas marcadas. Não movem o tempo |
| `campaign_clocks` | Relógios e gatilhos. O valor não é gravado: sai das decisões |
| `campaign_story_moves` | Cada decisão, com as desfeitas (`active: false`) |
| `campaign_arc_runs` | Fila da leitura da IA, com posse e geração |
| `campaign_arc_readings` | O que a IA leu, com o `stamp` do texto |

Toda gravação passa por `writeStory` (`server/arcs/write.ts`): transação, `X-Operation` repetível e auditoria **na mesma transação**,
uma por operação: sem o registro, a mudança não vale. Aceitar grava, juntos, a decisão, o marco e a entrada
no diário, se o mestre pediu uma. A entrada nasce "Só mestre", acontecida e com a data da história, e não dispara os gatilhos do relógio que a criou.
Desfazer reverte o relógio, o tempo e o marco; a entrada do diário continua lá, para o mestre decidir.

## IA

Usa o Estruturador de campanhas e a origem de consumo `campaign-arcs`. **A IA lê e o código calcula**: ela diz quanto tempo o texto conta e se um fato
atende a um gatilho, sempre com o trecho. Trecho que não está no texto derruba a leitura, mas não prova o contrário: o par
fato–gatilho fica em aberto (`open` na leitura `seen`), a tela diz que há algo sem confirmar, e a próxima leitura pergunta de novo sem reaproveitar a
resposta guardada. Só uma resposta sem acerto para o par conta como "não atende" e pode propor o recuo. Ela não vê nem move o valor dos relógios.

- `factsChanged`/`entryFactChanged` (`server/facts-changed.ts`) são o **aviso único** de que a história mudou: alimentam a leitura daqui e a das
  [divergências](campaign-divergences.md). Um novo leitor de fatos entra ali.
- As partidas são lidas em lotes, cada um gravado antes do seguinte, e a leitura só se diz atualizada depois de cobrir todas.
- A leitura espera os fatos pararem de mudar. Campanha que nunca usou o tempo nem os relógios não gasta nada. Dá para desligar em Revisar.
- Sem IA, calendário, relógios por tempo, prazos e movimentos à mão continuam.
- "Sugerir participação" devolve ideias que só entram no arco quando o mestre guarda.

## Quem mais usa

- [Encerramento da partida](campaign-shield.md#encerrar-e-registrar-dnd-132): "Quanto tempo passou na história?" (`elapsed`). Ausente, não mexe; nulo, apaga.
  Vai com `elapsedVersion`, o id, a ordem de criação e a revisão do trecho que o mestre via (nula: não havia): o calendário corrige o trecho, ou o exclui e registra outro,
  sem mudar a revisão do encerramento. Id e revisão não bastam: o id vem do pedido, pode ser reutilizado, e um trecho novo recomeça na revisão 1.
- `arcsContext` entra nos pedidos de [capítulos](campaign-chapters.md) e [sessões](campaign-sessions.md) como intenção secreta. A recapitulação lida para o grupo
  **não** recebe esse bloco.
- A Visão geral da Preparação mostra a data atual e o que falta revisar.

## Sigilo e permissão

Só o dono, com `campaigns.play`. Não há chave nova no Perfix. O jogador só sabe de algo daqui quando o mestre publica a entrada do diário. O evento
`campaigns.arcs.changed` vai só para o mestre e não leva conteúdo.

## Testes

`tests/backend/campaigns/arcs/` (regras e servidor) e `tests/frontend/campaigns/arcs/`, que monta a resposta da API com as regras de verdade.
