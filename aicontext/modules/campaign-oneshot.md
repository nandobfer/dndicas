# One-shot: da ideia até a mesa (DND-174)

Vale quando `format === "one_shot"` e a campanha não é uma aventura da biblioteca (`isOneShot`). A aventura one-shot tem só a apresentação dela
([Na biblioteca](#na-biblioteca-dnd-182)). Campanha comum, as outras aventuras, lobby e combate continuam com a navegação de sempre.

## "Preparar one-shot" (`server/oneshot/`)

- **Não gera nem aprova nada**: pede cada etapa às filas que já existem e acompanha. Não crie um caminho de geração aqui.
- Ordem: Materiais → História ([estruturação](campaign-structure.md)) → Aprofundamento ([capítulos](campaign-chapters.md)) → Roteiros das
  sessões ([sessões](campaign-sessions.md)) → Recursos da mesa ([Preparar tudo](campaign-ready.md), uma sessão por vez). Roteiros vão num
  lote só, para cada sessão ler a anterior.
- **O estado sai dos recursos** (`oneshot/rules.ts`, módulo puro). A rodada (`campaign_one_shot_runs`, uma por campanha) guarda só escolhas,
  andamento e gasto. O que foi feito à mão também conta, e o que já vale nunca é pedido de novo.
- O que mudou depois de pronto aparece como **Ajustar**. Nada é refeito sozinho.
- Para na aprovação da história e na de cada capítulo. Depois do ato do mestre, segue sozinha. Aceitar elenco, aprovar mapa e conferir
  encontro também ficam com ele.
- A leitura de material com IA tem autorização própria. **Seguir sem esta leitura** usa o que já foi lido.
- Antes de cada pedido, a revisão de cada recurso é gravada em `asked`. Na retomada, revisão igual quer dizer que o pedido não saiu. Assim, uma
  queda não paga duas vezes.
- **Continuar** usa o `retry*` da etapa e reaproveita as respostas pagas. Imagem que pode ter sido cobrada só se repete com um clique do mestre.
- Nos recursos, uma falha que **Continuar** sabe repetir encerra a rodada como `failed`, com o motivo. Retrato ou arte de mapa que pode ter sido
  cobrado não entra: a rodada termina e ele fica na Conferência, para o mestre pedir (`coordinated` em `campaign_ready_runs`).
- A falha vem antes da espera: um mapa por aprovar não a esconde. **Continuar** pede só o que falhou e leva junto o que ainda espera o mestre.
  Se a preparação da sessão ainda anda, o pedido sai quando ela para (`again`). Só a preparação que ela continua (`after`) passa a espera adiante:
  a de um **Preparar tudo** do mestre, talvez de outro nível, fica com o rascunho na Conferência.
- Parar com um mapa à espera do mestre não o perde: **Continuar** volta a acompanhar o mesmo rascunho.
- **Parar** cancela, pelo comando de cada recurso, só o que esta rodada pediu. Cada execução guarda quem a pediu em `by` (nulo: o mestre), e todo
  início a regrava: a que o mestre recomeçou em outra aba continua.
- Retomada na subida do servidor, na leitura da tela e na rotina `campaign-oneshot-recovery` (1 min).

## Custo

- Começar mostra o preço da **próxima etapa**. As outras aparecem como "só dá para estimar depois", **nunca como zero**.
- O teto é opcional. Antes de cada etapa de texto, o previsto é comparado com o que resta: se passar (`budget`), ou se não houver preço
  (`price`), a rodada para e pergunta. Nos recursos, o saldo vira o teto do Preparar tudo.
- O gasto é o que a IA registrou na campanha desde o começo da rodada. **O que o mestre gerar à mão no mesmo período também entra.**

## Central

| Aba | Endereço |
|---|---|
| Visão geral | `area=visao-geral` |
| Roteiro | `area=sessoes` |
| Personagens | `area=personagens` |
| Elenco | `area=sessoes&elenco=mesa` |
| Lugares | `area=sessoes&parte=lugares` |
| Encontros | `area=sessoes&parte=encontros` |
| Conferência | `area=sessoes&conferencia=sim` |
| Mais recursos | `area=mais-recursos` |

- As outras áreas continuam com o link de sempre: abrem com **Mais recursos** ativo e um caminho de volta.
- Várias abas usam o mesmo painel (`sessions`), que responde pela aba ativa (`labelled` e `panelOf` em `CampaignPreparation`).
- Sem sessão no endereço, ou com uma que saiu do plano, vale a primeira por jogar. O seletor só aparece com duas ou mais.
- Com um capítulo só, o nome dele não aparece (`showsChapter`).
- Lugares e Encontros são a Conferência filtrada (`ReadyPage` com `kind`).

## Visão geral

- **Um próximo passo** (`next`), escolhido no servidor. A história e as sessões são aprovadas em janela, sem sair da tela: ela mostra os
  números e só o que exige resposta (nome repetido, ficha ambígua, tempo estourado). A lista confirmada é conferida no servidor: se mudou, ele
  recusa e a janela mostra a nova.
- Dois selos independentes. **Roteiro pronto**: toda sessão por jogar tem roteiro, sem falha, preparo em curso, ajuste ou decisão pendente. **Mesa
  pronta**: a Conferência de todas elas não tem pendência. O que falta vem de `summaryOf`, a mesma conta da
  [Conferência](campaign-ready.md): revisão opcional não conta, e o bloqueado aparece separado da causa (DND-181).
  A decisão que "Preparar tudo" ainda sabe resolver (ficha com PV em conflito que aceita correção) é trabalho da fila, não do mestre: `next` é `start`,
  também depois de uma rodada concluída. O botão, a estimativa e o pedido saem da mesma escolha (`selectSteps` com `coordinated`): a busca de imagem que
  já terminou vazia (`searchedInVain`) e a arte que pode ter sido cobrada ficam de fora, e aparecem no resultado sem serem repetidas, mesmo na sessão que
  não recebe uma preparação nova (`left`). O nível Completo
  ainda desenha esses lugares, e a Conferência procura de novo quando o mestre pede. Sem nada a pedir, começar responde `NOTHING_TO_DO`.
- **Resultado da preparação** (`run.results`): o que as preparações das sessões pedidas pela rodada deixaram ("14 feitos · 9 sem resultado"), à
  parte do que falta agora. Fica guardado em `resources` a cada passada e antes de concluir (`keepResults`), porque a Conferência pode
  trocar a rodada da sessão e a de uma sessão jogada deixa de ser lida. Se ela trocar antes da passada do coordenador, o resultado vai junto na
  rodada nova (`past`), e o que a one-shot já tinha pedido não é pedido de novo.
- No nível Narrativo, a falta de mapas ainda impede o segundo.

## Na biblioteca (DND-182)

A [aventura](campaign-adventures.md#aventura-one-shot-dnd-182) que veio de uma one-shot tem as mesmas oito abas (`looksOneShot`), sem preparo com IA nem jogo.

- Visão geral: "Reaproveitar a preparação" no lugar do próximo passo, os selos **Roteiro pronto** e **Recursos prontos** e as sessões. Sem custo, etapas nem rodada.
- **Mais recursos** não tem Histórico; o link antigo dele abre essa aba. Sem sessão no plano, a saída é a linha do tempo.
- `GET` responde com `next: null` e `run: null` e **só lê**: não consulta a IA, não marca prontidão, não retoma rodada e calcula o elenco sem gravá-lo (`readLibrary`). `estimate`, `start`,
  `continue` e `budget` seguem com `409`.

## API e acesso

`/api/campaigns/[id]/oneshot/[[...action]]`: `GET`, `POST estimate`, `start`, `continue`, `budget` e `cancel`. `X-Operation` identifica a
rodada. Sem chave nova no [Perfix](perfix.md): `campaigns.play`, vínculo ativo e propriedade da campanha. O evento vai só ao mestre.
Auditoria e logs levam etapa, nível e contagens, nunca textos. Telemetria: `oneshot.prepare`, em [Telemetria da Preparação](preparation-telemetry.md). O tempo até a mesa conta uma vez
(`readyAt`), quando uma leitura da Conferência ou da Visão geral mostra todas as sessões sem pendência, e não quando a rodada termina. Vale também
depois de uma falha: o mestre pode resolver o resto à mão. Continuar é a mesma operação, e cada resultado dela conta uma vez (`counted`). Parar e
Continuar valem só para a vez que leram (`turn`): um **Parar** atrasado não alcança a rodada já retomada.

## Testes

`tests/backend/campaigns/oneshot/` (da ideia até a mesa, falha, queda, teto, parada, mapas e prontidão) e `tests/frontend/campaigns/oneshot/`.
