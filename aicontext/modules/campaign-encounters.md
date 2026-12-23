# Encontros prontos para jogar (DND-137)

O mestre transforma um trecho "encontro" do roteiro em algo que começa com um clique: dificuldade com a conta à mostra, posições
conferidas no mapa, reforços e condução. Tudo é privado do mestre até ele iniciar, chamar um reforço ou revelar alguém.

## Quem guarda o quê

| Dado | Onde |
| --- | --- |
| Objetivo, terreno, testes, estratégia, fuga, rendição | bloco do [roteiro](campaign-sessions.md), sem cópia |
| Fichas, quantidades, lado e "oculto" padrão | [elenco da sessão](campaign-cast.md) |
| Posições, reforços, áreas, quem fica fora, dificuldade desejada, desfecho | `campaign_encounters` (`models/encounters.ts`) |
| PV e condições | a ficha, como sempre. O plano nunca os grava |

O plano tem um documento por bloco (`_id` é o id do bloco), criado na primeira mudança, com revisão própria. Refazer o bloco com IA,
restaurar uma versão ou diminuir a quantidade não apaga posições: a criatura sai da conta (`listed: false`) e volta se o roteiro voltar.

A chave de uma criatura é `<participante do elenco>:<vaga>`: trocar a ficha não perde a posição. Criaturas que dividem a mesma ficha
são um token e um combatente só (`distinct`, em `lineup.ts`).

## Regras puras (`encounters/`)

- `difficulty.ts`: orçamento do SRD 5.2.1 (2024). Cada personagem soma o valor do próprio nível e cada inimigo gasta o XP dele, sem
  multiplicador. O orçamento é um teto: gastar exatamente o de Moderada ainda é Moderada. "Abaixo de Baixa" (menos da metade de
  Baixa) e "Acima de Alta" são nomes nossos, não da regra.
  - Aliados e neutros ficam fora da conta, e a tela diz isso. Se falta nível ou grupo, não há faixa; se falta ficha ou nível de
    desafio, o valor é "pelo menos". Nunca trate dado ausente como zero em silêncio.
  - O terreno muda a leitura em um grau e é uma escolha declarada do mestre. PV baixo, exaustão e condições são avisos, não contas.
  - `suggest` propõe o menor ajuste. Nada muda sem o mestre aceitar, e reduzir só deixa a ficha de fora: não a apaga.
- `placement.ts`: conferência das posições. **Problemas** (fora do mapa, sobre parede, sobreposto) pedem que o mestre confirme;
  **avisos** (fora da casa, em obstáculo ou área de risco, sem linha com o grupo, oculto mas à vista, oculto com luz) só informam.
- `lineup.ts`: junta plano, elenco e mesa, aplica as edições (`editPlan`) e diz quem entra em cada momento.

## Servidor (`server/encounters/`)

`/api/campaigns/[id]/encounters/[sessionId]/[blockId]`, com `campaigns.play` e propriedade da campanha em toda chamada. Não há chave
nova no Perfix: é a mesma cobertura do elenco. Simulação de outro usuário recebe 404. Todo `POST` leva `If-Match` com a revisão vista.

| Pedido | O que faz |
| --- | --- |
| `GET` | plano, criaturas, grupo, cena, problemas e situação do combate |
| `POST edit` | muda só o plano |
| `POST start` | põe os tokens na cena, monta o combate e rola a iniciativa dos inimigos |
| `POST wave` | chama um reforço |
| `POST reveal` | mostra os ocultos escolhidos |
| `POST outcome` | registra ou desfaz o desfecho; encerra o combate só se pedido e se for o deste encontro |

Iniciar e chamar reforço são **uma transação só** (`start.ts`):

- `operation` identifica o pedido. Repetir, em sequência ou em paralelo, devolve a resposta guardada em `runs`, sem duplicar nada.
- A cena precisa estar na mesa. Iniciar não publica cena nem troca a cena ativa.
- Token que já está na mesa fica onde está. O que existe só na preparação da cena é publicado com o mesmo id. O resto é criado.
- Quem está em outro andar não ganha um segundo token.
- Com outro combate em curso, o servidor recusa (`COMBAT_OPEN`) até o mestre escolher entrar nele. Nunca encerra nem reinicia sozinho.
- O combate fica montado, e o mestre começa a primeira rodada na janela de Combate, depois das rolagens dos jogadores.
- Por padrão, uma rolagem de iniciativa vale para todas as criaturas iguais; o reforço usa a do grupo que já está em jogo.

## Sigilo

- Posições, reforços, áreas, notas e dificuldade nunca vão para token, cena, combate ou evento. O reforço não existe na mesa antes de
  ser chamado, nem como oculto.
- `campaigns.encounters.changed` vai só ao canal do mestre, com `{ campaignId }`. Auditoria e logs levam ação, contagens e códigos.
- As áreas no mapa da mesa são desenhadas só no navegador do mestre (`encounters/areas.ts`). Não as leve para os desenhos da sala.

## Telas

- `components/preparation/encounters/`: abre em **Preparar encontro**, no bloco do roteiro (`area=sessoes&roteiro=<id>&encontro=<bloco>`).
- `components/shield/EncounterActions.tsx`: dentro da cena, no [Escudo](campaign-shield.md). **Iniciar encontro** abre a confirmação com
  quem entra e, ao concluir, a janela de Combate. O gatilho e a rodada do reforço são lembretes: ele acende, mas só o mestre chama.
- **Encerrar encontro** vale para derrota, rendição, retirada, acordo ou encontro evitado, mesmo sem luta.

## Limites atuais

- Um encontro usa uma cena só. O Desfazer da mesa não desfaz o início.
- Prêmios e conferência depois da sessão são etapa seguinte.

## Testes

`tests/backend/campaigns/encounters/` (regras com exemplos da regra oficial e servidor em banco de teste) e
`tests/frontend/campaigns/encounters/`.
