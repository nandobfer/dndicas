# Conhecimento por jogador e linha do tempo (DND-142)

Duas pessoas podem ver a mesma entrada do Diário e saber coisas diferentes sobre ela. Este módulo guarda o que cada uma descobriu, monta a linha do
tempo a partir do que ela vê e deixa o mestre conferir tudo pelos olhos dela. A base é o [Diário](campaign-journal.md); quem vê uma entrada continua
sendo decidido lá.

## O que é guardado

`campaign_journal_knowledge` (`models/knowledge.ts`): uma informação sobre **uma** entrada. O catálogo e o esquema são compartilhados entre servidor e
tela em `journal/knowledge.ts`.

| Campo | Quem lê |
|---|---|
| `kind`: fato, identidade ou descoberta | quem recebeu |
| `text` (markdown do Diário, até 2.000) e `identity` (apelido desta entrada ou outra entrada, com o nome revelado) | quem recebeu |
| `shown`: confirmada, rumor ou crença de alguém (`believerId`) | quem recebeu |
| `grants`: para quem, como descobriu, em qual sessão e por quem | cada um lê só a própria entrega |
| `truth`, `npcs` (sabe, acredita, suspeita, nega) e `history` (50 mudanças) | só o mestre |
| `clue`: a pista do roteiro de onde veio, quando contada pelo [Escudo](campaign-shield.md#adaptar-o-restante-dnd-178) | só o mestre; nem ele a recebe na tela |

O destinatário é o vínculo do jogador (`memberId`) ou `"party"`, que vale para o grupo de hoje e para quem entrar depois. Limites em
`KNOWLEDGE_LIMITS`: 100 informações por entrada.

## Regras de leitura

`knowledgeFor(viewer, entryIds?)` (`server/journal/knowledge-view.ts`) é o **único** caminho até um jogador. Cartão, janela, tooltip, épocas, busca,
`@`, linha do tempo e Agente Opex partem dele. Uma leitura nova que mostre uma entrada usa esta função; nunca consulte a coleção direto.

- O jogador só recebe se vê a entrada **e** está em `grants`. `truth`, `npcs` e `history` nem são lidos do banco para ele (`PLAYER_FIELDS`).
- Uma informação falsa chega com o mesmo formato de uma verdadeira. Se ela for contada como confirmada, nada na resposta a diferencia.
- "Crença de Fulano" só cita o nome de quem o leitor vê; senão, "Alguém contou".
- O nome de outra pessoa que descobriu só aparece quando a informação é do grupo. Fora disso, ele diria que mais alguém sabe.
- Um apelido secreto só aparece para quem recebeu a identidade, e só no que ele sabe e na busca. O texto comum da entrada continua com `[oculto]`.
- Numa época antiga, a informação só aparece se já era conhecida naquele momento (`since`: o começo da sessão da descoberta ou, sem ela, a data em
  que o mestre contou). Retirar vale também para as épocas.
- O recorte da época vem **antes** de resolver nomes, textos e links (`knowledgeAt`): um apelido descoberto na sessão 5 continua `[oculto]` no que se
  sabia na sessão 2. As descobertas da linha do tempo seguem a mesma regra, na sessão delas; a releitura confere todas,
  também fora da página: o que foi retirado antes dela sai da resposta, com a sessão que só aparecia por causa dele e a contagem de páginas.
- Não há aviso, contagem nem lacuna sobre o que está oculto.

O sistema não tem como saber que o mestre escreveu um segredo no texto comum da entrada. A conferência no diálogo avisa quando o texto cita um apelido
secreto.

## Escrita (só o mestre)

`server/journal/knowledge.ts`: criar, corrigir, retirar (de todos ou de algumas pessoas) e excluir. Tudo em transação, com `If-Match` (409 em edição
concorrente, sem perder o que está na tela) e `X-Operation` (repetir o mesmo pedido não grava duas vezes). A auditoria guarda ação e ids, sem texto nem
título.

- Informar alguém que não vê a entrada é permitido: a tela avisa e a informação fica "esperando". `release` (a revisão da entrada) libera a entrada
  junto, na mesma transação, e só soma leitores.
- `POST …/knowledge/preview` devolve o que uma pessoa leria, sem gravar.
- Quem sai da campanha perde o que recebeu (`forgetMember`, na transação da saída). Voltar por convite não devolve.
- Retirar não apaga o que a pessoa já leu: só impede de ler de novo.
- Do que é do grupo todo dá para retirar uma pessoa só: a entrega do grupo vira uma para cada um dos demais. Quem tinha também uma entrega
  própria fica com a que já lia (a mais antiga das duas, `grantOf`); a outra continua no registro do mestre (`grants[].also`),
  sem chegar ao jogador. Sem sessão, "Quem recebeu" mostra a data do registro. A tela mostra quantos perdem e quantos mantêm, contando só quem lê hoje: com
  acesso à campanha e à entrada (`readers`). Dos outros também dá para retirar.
- Uma identidade que aponta para outra entrada guarda o **nome que o mestre confirmou** (`identity.name`). Renomear aquela entrada não muda o que foi
  revelado, nem na busca: a tela do mestre avisa do nome novo e só "Revelar o nome novo" troca. Um nome que ele não viu responde 400.

## Tempo real

`notifyJournal` avisa só quem foi afetado. `revoked` faz a tela descartar Diário, análises, Atlas e Rede antes de reler; `news` mostra "Há algo novo no seu
diário.". Nenhum traz id, título ou nome, e quem perde uma informação não vê mensagem nenhuma. Novidade só vai para quem tem vínculo, conta ativa e
`campaigns.play`; quem perdeu a permissão com a tela aberta recebe apenas a ordem de descartar.

A Cronologia também depende das análises e das gravações: os avisos delas a releem, e perder acesso (análise despublicada, gravação que deixou de ser
compartilhada) descarta o que estava na tela antes da releitura.

## Linha do tempo

`GET journal/chronology?cursor=` (`server/journal/chronology.ts`), aba **Cronologia** do Diário. Substitui `timeline`.

- Uma seção por sessão, da mais recente para a mais antiga, em páginas: resumo publicado, acontecimentos, descobertas e entidades. O que não tem sessão
  visível vai para "Outros acontecimentos", sem dizer que havia uma.
- O jogador só fica sabendo de uma sessão que pode ouvir, ler, ou em que viu ou descobriu algo.
- Só entra para o jogador o que já aconteceu (`happened`). O resto sai antes de montar as sessões: não abre uma sessão nem traz as descobertas ligadas
  a ele. O mestre vê o resto com o motivo de ter ficado de fora e o botão "Marcar como aconteceu".
- Cada item aparece como estava naquela sessão, se houver época visível; senão, com o selo "Como está hoje".
- O plano da campanha nunca é consultado, e `timeline.order` não sai para o jogador: um salto de 2 para 5 diria que há algo no meio.
- `server/journal/sessions.ts` reúne partidas e gravações numa lista só, sem uma busca por item.

## Ver como jogador

`?as=<vínculo>` nas leituras do Diário, das Sessões (análise), do Atlas e da [Rede](campaign-network.md) (`server/journal/view-as.ts`). Só o dono, só leitura: escrever com `as` responde 400. É
a mesma função que atende o jogador, com uma diferença: das notas, entram só as compartilhadas com o mestre. Quem está com a conta desativada ou sem
`campaigns.play` não lê nada, então não é oferecido e a visão dele responde 404. Ele continua entre os destinatários, para o mestre poder retirar.

No cliente, `hooks/useViewAs.ts` guarda a pessoa escolhida e dá a cada visão uma chave de cache própria, para a leitura do mestre nunca aparecer na
visão do jogador.

## Agente Opex

O Agente do Diário recebe as informações pelas mesmas funções e tem `get_campaign_timeline`. A resposta guarda `journalRefs.knowledge` com um resumo (hash) do que a
pessoa recebeu, com os mesmos campos entregues ao modelo (`knowledgeRef`: um campo novo na ferramenta entra lá também). Retirar ou corrigir a
informação redige a resposta que a usou, inclusive durante a geração. `journalRefs.moments` faz o mesmo com as épocas citadas pela linha do tempo:
"Ocultar épocas anteriores" redige a resposta que trouxe o título daquele dia.

## Tela

`components/journal/knowledge/` (seção "O que se sabe", diálogo de revelar e lista do jogador), `components/journal/timeline/` e `ViewAsBar.tsx`. No
Escudo, "Contar no diário" abre o mesmo diálogo já preenchido com a pista descoberta. Nada é enviado sem confirmação.

## Permissões

Sem chave nova no Perfix: leitura por `campaigns.play` com vínculo ativo, escrita só para o dono da campanha e Agente por `campaigns.journal.agent`.

## Testes

`tests/backend/campaigns/journal/knowledge.test.ts`, `agent.test.ts` (redação) e `tests/frontend/campaigns/journal/knowledge.test.tsx`. Ao criar uma leitura que mostre entradas,
acrescente-a à varredura das respostas de quem não recebeu a informação. Roteiro manual em `docs/campaigns/validacao-dnd-142.md`.
