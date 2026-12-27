# Encontros prontos para jogar (DND-137)

O mestre transforma um trecho "encontro" do roteiro em algo que começa com um clique: dificuldade com a conta à mostra, posições
conferidas no mapa, reforços e condução. Tudo é privado do mestre até ele iniciar, chamar um reforço ou revelar alguém.

## Quem guarda o quê

| Dado | Onde |
| --- | --- |
| Objetivo, terreno, testes, estratégia, fuga, rendição | bloco do [roteiro](campaign-sessions.md), sem cópia |
| Fichas, quantidades, lado e "oculto" padrão | [elenco da sessão](campaign-cast.md) |
| Token no rascunho da cena antes do início | [elenco nas cenas](campaign-cast-distribution.md), que segue as posições e as regras daqui |
| Posições, reforços, áreas, quem fica fora, dificuldade desejada, saídas, desfecho | `campaign_encounters` (`models/encounters.ts`) |
| Andamento do pedido de saídas à IA | `campaign_encounter_runs` (`models/encounter-runs.ts`), à parte para não disputar gravação com a luta |
| PV e condições | a ficha, como sempre. O plano nunca os grava |

O plano tem um documento por bloco (`_id` é o id do bloco), criado na primeira mudança, com revisão própria. Refazer o bloco com IA,
restaurar uma versão ou diminuir a quantidade não apaga posições: a criatura sai da conta (`listed: false`) e volta se o roteiro voltar.

**A cena do encontro** sai de uma função só, `encounterScene` (`lineup.ts`), usada aqui, na [Conferência](campaign-ready.md) e no
[elenco nas cenas](campaign-cast-distribution.md): a do plano ou, enquanto ele não tiver uma, a ligada à cena do roteiro. Um plano gravado antes do
mapa segue o mapa ligado depois. `sceneChosen` marca a escolha do mestre: "nenhuma cena" escolhida por ele fica assim. Encontro iniciado ou
encerrado não muda (DND-181).

A chave de uma criatura é `<participante do elenco>:<vaga>`: trocar a ficha não perde a posição. Criaturas que dividem a mesma ficha
são um token e um combatente só, e contam uma vez na dificuldade, no primeiro momento em que entram (`formation`, em `lineup.ts`).

Sem fichas de jogadores, a dificuldade usa o **Grupo previsto** da campanha (`expectedParty`, [biblioteca de aventuras](campaign-adventures.md)) ou,
sem ele, os jogadores e o nível previstos na [campanha](campaigns.md#formato-e-previsto-para-o-jogo-dnd-167).

## Regras puras (`encounters/`)

- `difficulty.ts`: orçamento do SRD 5.2.1 (2024). Cada personagem soma o valor do próprio nível e cada inimigo gasta o XP dele, sem
  multiplicador. O orçamento é um teto: gastar exatamente o de Moderada ainda é Moderada. "Abaixo de Baixa" (menos da metade de
  Baixa) e "Acima de Alta" são nomes nossos, não da regra.
  - Aliados e neutros ficam fora da conta, e a tela diz isso. Se falta nível ou grupo, não há faixa; se falta ficha ou nível de
    desafio, o valor é "pelo menos". Nunca trate dado ausente como zero em silêncio.
  - O terreno muda a leitura em um grau e é uma escolha declarada do mestre. PV baixo, exaustão e condições são avisos, não contas.
  - `suggest` propõe o menor ajuste, medido pela mesma faixa que a tela mostra (com o terreno). Nada muda sem o mestre aceitar, e reduzir só deixa a ficha de fora: não a apaga.
- `placement.ts`: conferência das posições. **Problemas** (fora do mapa, sobre parede, sobreposto) pedem que o mestre confirme;
  **avisos** (fora da casa, em obstáculo ou área de risco, sem linha com o grupo, oculto mas à vista, oculto com luz) só informam.
  `landings` dá lugar a quem não tem posição: a entrada do grupo ou do reforço, ou o meio do mapa.
  Criatura ou personagem com token, na mesa ou só na preparação, ocupa o que esse token mede, com a rotação dele (`footprint`). Só o
  token que ainda vai ser criado usa o tamanho padrão. `footprint` serve para mapa, sobreposição e linha de visão; a **parede** é
  conferida com tamanho, rotação e formato do próprio token, como no movimento.
- `duration.ts`, `fit.ts` e `alternatives.ts`: duração e saídas, [abaixo](#duração-e-saídas-dnd-177).
- `lineup.ts`: junta plano, elenco e mesa, aplica as edições (`editPlan`) e diz quem entra em cada momento.

## Servidor (`server/encounters/`)

`/api/campaigns/[id]/encounters/[sessionId]/[blockId]`, com `campaigns.play` e propriedade da campanha em toda chamada. Não há chave
nova no Perfix: é a mesma cobertura do elenco. Simulação de outro usuário recebe 404. Todo `POST` leva `If-Match` com a revisão vista.

`?play=<partida>` é usado pelo Escudo: o encontro é lido na versão do roteiro que a partida usa. Remover ou mover o trecho no roteiro
de agora não tira do mestre o encontro em jogo. Sem o parâmetro, vale o roteiro atual. Os participantes também são os da versão em
jogo: o elenco guarda quem ela cita (`played`, em `campaign-cast.md`), inclusive o NPC recorrente de ficha vinculada.

| Pedido | O que faz |
| --- | --- |
| `GET` | plano, criaturas, grupo, cena, problemas e situação do combate |
| `POST edit` | muda só o plano |
| `POST start` | põe os tokens na cena, monta o combate e rola a iniciativa dos inimigos |
| `POST wave` | chama um reforço |
| `POST reveal` | mostra os ocultos escolhidos |
| `POST outcome` | registra ou desfaz o desfecho; encerra o combate só se pedido e se `combat.ends` |
| `POST draft`, `POST draft-stop` | pede as saídas à IA; para o pedido que a tela mostra |

Iniciar e chamar reforço são **uma transação só** (`start.ts`):

- `operation` identifica o pedido. Repetir, em sequência ou em paralelo, devolve a resposta guardada em `runs`, sem duplicar nada.
- A cena precisa estar na mesa. Iniciar não troca a cena ativa.
- Token que já está na mesa fica onde está. O que existe só na preparação da cena é publicado com o mesmo id. O resto é criado.
- `arrivalOf` (`load.ts`) calcula quem entra, onde e com que problemas, **já com os lugares automáticos**. A tela mostra e a transação
  grava exatamente isso: não calcule posição em outro ponto.
- `seen` é a impressão (`stamps`) do que a janela mostrou: combate, cena publicada, quem entra, lugares e problemas. Se mudou, o
  servidor responde `CONFIRMATION_CHANGED` e o mestre confere de novo. Na sobreposição entram o id, o lugar e o tamanho de quem ocupa a
  casa: outro token de mesmo nome pede nova conferência. A rodada do combate e os tokens longe dali não entram na impressão.
- O reforço entra inteiro ou não entra: com ficha faltando, a resposta é `SHEETS_MISSING`.
- Quem está em outro andar não ganha um segundo token.
- Com outro combate em curso, o servidor recusa (`COMBAT_OPEN`) até o mestre escolher entrar nele. Nunca encerra nem reinicia sozinho.
- Entrar na luta de outro (`started.joined`) não dá posse dela. Só o encontro que abriu o combate, e que está sozinho nele, pode
  encerrá-lo (`combat.ends`). Nos outros casos, o desfecho é registrado e o combate continua.
- O combate fica montado, e o mestre começa a primeira rodada na janela de Combate, depois das rolagens dos jogadores.
- Por padrão, uma rolagem de iniciativa vale para todas as criaturas iguais; o reforço usa a do grupo que já está em jogo.

## Duração e saídas (DND-177)

O mestre vê quanto a luta deve durar e prepara formas de terminá-la, encurtá-la ou mudá-la. **Nada disso mexe na luta sozinho**: PV,
dados, iniciativa e dificuldade só mudam pelos comandos de sempre. Sem IA e sem o ritmo da partida, tudo continua funcionando.

**Duração** (`duration.ts`). Sempre em faixa, arredondada para 5 min, com as premissas na tela. Os números são nossos, não regra de D&D,
e ficam todos nesse arquivo:

- rodadas pela dificuldade já ajustada ao terreno: abaixo de Baixa 1–3, Baixa 2–3, Moderada 3–4, Alta 3–5, acima de Alta 4–6;
- 1,5 a 3 min por turno de personagem e 0,5 a 1 min por criatura que luta;
- 5 min para montar a cena; ×1,25 para grupo iniciante e ×0,8 para experiente (o previsto na campanha).

Sem grupo, nível ou inimigo não há número, e a tela diz o que falta. Falta de ficha vira "pelo menos". O reforço ainda não chamado
aparece à parte. Durante a luta, o que resta é a parte das rodadas previstas que os PV dos inimigos em jogo dizem que falta. Só conta quem está
**na iniciativa** (`combat.fighters`, só no DTO do mestre): quem foi para a cena mas ficou fora dela não luta. Com a mesma
ficha em duas linhas do roteiro, valem o lado e os dados da linha que entrou. Ela fica guardada quando iniciar ou chamar o reforço põe
a ficha na iniciativa (`started.lines`, no DTO `combat.lines`): tirar essa linha do plano ou chamar o reforço da outra não troca o lado de
quem já luta. Mudar o lado **da própria linha** continua valendo. Encontro antigo, ou quem só foi para a cena e o mestre pôs na ordem à
mão, usa a linha que o plano de agora põe na mesa. Da terceira
rodada em diante vale o ritmo desta mesa (`clock`, tirado de `campaign_combat_facts`), sem as pausas da partida.

**Cabe no horário?** (`fit.ts`). Compara com o [ritmo da partida](campaign-shield.md#ritmo-da-partida-dnd-172): o tempo que resta menos o
que está guardado para as outras cenas e o epílogo. A cena do próprio encontro não conta contra ele. "Pode passar" quando só o começo da
faixa cabe; "Deve passar" quando nem ele. Sem hora para terminar, com o ritmo desligado ou com a estimativa incompleta, não há aviso, e a
tela diz por quê.

**Saídas** (`alternatives.ts`), em `campaign_encounters.alternatives`. O campo é opcional: encontro antigo vale como lista vazia, sem migração.

| Tipo | Usar abre |
| --- | --- |
| Retirada, Rendição, Negociação | o desfecho, com Retirada, Rendição ou Acordo marcado |
| Objetivo alternativo, Encerramento antecipado | o desfecho, com "Objetivo alcançado" ou "Encerrado antes" marcado |
| Reforço opcional | a confirmação do reforço ligado a ela |

- Usar passa **sempre** pela confirmação de quem faz o mesmo à mão, com `alternativeId` no pedido. O servidor confere que ela existe
  (`ALTERNATIVE_MISSING`) e serve para aquela ação (`ALTERNATIVE_MISMATCH`). O desfecho guarda tipo e título: apagar a saída não o muda.
- Lacunas (sem ficha, tempo, condição ou reforço escolhido) aparecem na própria saída. Só a falta que já impedia o reforço impede usar.
- A edição vai por campo (`alternative-edit`): dois campos salvos em seguida não desfazem um ao outro.
- O texto ainda não gravado vive na tela do encontro (`useExitDrafts`, `unsaved.ts`), fora da linha e da aba. Se a IA troca a sugestão
  no meio da digitação, a linha continua no lugar, com o campo e o foco, e o mestre a mantém como saída própria ou descarta.
  Enquanto essa gravação não responde, os campos dela ficam bloqueados; se falhar, o texto continua lá e volta a ser editável.
- No Escudo, primeiro as que cabem no tempo que resta; as outras continuam à vista. A linha muda de cor perto da hora, mas nada abre
  sozinho nem toma o foco. Consultar e fechar não envia nada.

**IA** (`server/encounters/draft.ts`), só quando o mestre toca em **Preparar com IA**, na preparação ou no Escudo. Usa o agente
Estruturador de campanhas, com a origem `campaign-encounters`.

- Uma chamada por pedido, sem fila, sem nova tentativa sozinha e sem retomada. Repetir a mesma `operation` não paga outra. Se o servidor
  cair, o pedido vira falha (`expireDrafts`, na leitura e na rotina de 1 minuto de `recoverPreps`), e o mestre decide.
- Só acrescenta sugestões. Gerar de novo troca as da IA que ninguém mudou; o que o mestre escreveu ou ajustou (`edited`) fica.
- **Não avança a revisão do encontro**: a resposta que chega durante a luta não recusa o reforço nem o desfecho que o mestre está pedindo.
- O acesso é conferido de novo antes de pagar e antes de gravar. Dos personagens, a IA recebe só a quantidade e o nível.

**Medição**: `encounter.alternative` (usar uma saída), `campaigns.encounter.consult` (abri-las, uma vez por luta e visita), `encounter.run`
(a IA) e `dndicas_campaign_encounter_difference_minutes`. A estimativa é congelada ao iniciar (`started.estimate`; nula se incompleta), e
a diferença sai uma vez por luta que só este encontro abriu e ocupou, quando o **combate termina de fato** (`measure.ts`, pelo desfecho ou
pela janela de Combate) e na mesma partida em que começou, sem contar as pausas. Registrar o desfecho com a luta aberta não mede nada.

## Sigilo

- Posições, reforços, áreas, notas, dificuldade, duração e saídas nunca vão para token, cena, combate ou evento. O reforço não existe na mesa antes de
  ser chamado, nem como oculto.
- **Ativar a cena não mostra quem está reservado** (`reserved.ts`): fichas de um encontro desta cena que ainda não foram para a mesa
  continuam na preparação, mesmo que "Levar à cena" as tenha criado visíveis. Vale para ativar, aplicar alterações guardadas, duplicar e para a prévia como jogador.
  **Não depende de plano gravado**: sem documento em `campaign_encounters`, ou com a cena ainda vazia nele, vale a cena da mesa ligada à
  cena do roteiro, no roteiro de agora e na versão em jogo (`linkedHere`), a mesma que `loadEncounter` propõe.
  **Os participantes são os do texto de agora**: editar o bloco não mexe em `campaign_cast_members`, então a reserva calcula o Elenco na
  própria transação, sem gravar (`currentCast`, a mesma regra de `syncCast`). Quem saiu do bloco volta à publicação normal e quem entrou
  já fica reservado, mesmo sem ninguém abrir o Elenco. Os participantes da versão em jogo contam à parte, até a partida acabar.
  Tudo sai da mesma transação, inclusive os nomes e o estado das fichas (`loadCast` recebe a sessão). Do diário vem só a identidade
  (`loadIdentities`, sem o texto), e a publicação de um lugar usa um leitor só (`currentCast`) para todos os andares.
  `started.tokens` guarda o token com que cada ficha entrou e a cena, e esse token é liberado; **outra cópia da mesma ficha, só na
  preparação, continua nela**. As cópias voltam à publicação normal quando o encontro é resolvido **e** aquele token já ficou à vista
  naquela cena. Quem ficou fora do encontro e quem um jogador controla seguem a publicação normal, e o token que já estava à vista numa
  cena em jogo não some ao publicar de novo.
- `started.tokens[].seen` é a prova dessa revelação, por **token e cena de entrada**. `sceneId` é a cena do encontro, onde as cópias ficam
  reservadas; `floorId` é o andar em que o token estava ao entrar, diferente só para quem foi reaproveitado de outro andar. Ficar à vista
  em qualquer um dos dois conta. A mesma ficha à vista em outra cena, com outro token
  ou em outro encontro não conta: cada encontro responde pelo próprio registro. `markSeen` (`seen.ts`) o grava na mesma transação de tudo
  que pode mostrar um token: iniciar, reforço, revelar, comandos da mesa (inclusive desfazer), troca de andar e publicar a cena. Esconder
  ou remover o token depois não muda o registro. A cena gravada mantém a proteção onde o encontro já entrou, mesmo que o plano mude de
  cena. **Caminho novo que mostre um token de NPC precisa chamar `markSeen`.**
- `campaigns.encounters.changed` vai só ao canal do mestre, com `{ campaignId }`. Auditoria e logs levam ação, contagens e códigos.
- As áreas no mapa da mesa são desenhadas só no navegador do mestre (`encounters/areas.ts`). Não as leve para os desenhos da sala.

## Telas

- `components/preparation/encounters/`: abre em **Preparar encontro**, no bloco do roteiro (`area=sessoes&roteiro=<id>&encontro=<bloco>`). O início também
  fica aqui, com a mesma confirmação do Escudo (`StartEncounter`).
- `components/shield/EncounterActions.tsx`: dentro da cena, no [Escudo](campaign-shield.md). **Iniciar encontro** abre a confirmação com
  quem entra e, ao concluir, a janela de Combate. O gatilho e a rodada do reforço são lembretes: ele acende, mas só o mestre chama.
- O mapa é o `components/preparation/PlacementStage.tsx`, dividido com o [elenco nas cenas](campaign-cast-distribution.md).
- `AlternativesPanel.tsx`, na aba **Duração e saídas**, e `components/shield/EncounterExits.tsx`, no cartão do encontro no Escudo.
- **Encerrar encontro** vale para derrota, rendição, retirada, acordo, objetivo alcançado, encontro encerrado antes ou evitado, mesmo sem luta.

## Limites atuais

- Um encontro usa uma cena só. O Desfazer da mesa não desfaz o início.
- A duração não conhece magias, táticas nem conversa à mesa: é uma faixa larga de propósito, e a medição serve para ajustá-la.
- Encerrar não entrega prêmio: isso é feito na aba [Entregas](campaign-rewards.md) do Escudo.

## Testes

`tests/backend/campaigns/encounters/` (regras com exemplos da regra oficial e servidor em banco de teste) e
`tests/frontend/campaigns/encounters/`.
