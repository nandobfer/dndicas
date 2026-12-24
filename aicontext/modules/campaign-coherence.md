# Módulo: Coerência e "E se…" (DND-143)

Duas ferramentas privadas do mestre sobre o que está preparado e **ainda não foi jogado**:

- **Coerência** (Preparação › Coerência): o que não fecha, com gravidade, evidência, atalho para o trecho e sugestão.
- **"E se…"**: supõe uma mudança, mostra o que ela atinge e não altera nada.

Nenhuma das duas corrige. O ajuste no plano e nos roteiros segue para os [ajustes da preparação](campaign-reconcile.md#pedidos-do-mestre-dnd-143); o que é
do diário, das entregas, do tempo ou do atlas é corrigido no editor de cada um, que o achado abre.

## Verificação (`coherence/`, puro)

`checkCoherence(base)` roda todas as regras de `rules/` a cada leitura, sem gravar e sem custo.

| Tipo | O que confere | IA |
|---|---|---|
| `unavailable` | Morto ou desaparecido com papel em algo por jogar | O texto justifica (fantasma, lembrança)? |
| `duplicate` | O mesmo registro de item prometido, entregue ou possuído em dois lugares. Item de catálogo pode se repetir | Não |
| `time` | Datas fora de ordem ou vencidas, prazos e viagem maior que o intervalo | Não |
| `clue` | Pista sem nenhuma forma de ser descoberta | Não |
| `quest` | Dependências impossíveis ou em círculo e missão sem quem ela precisa | Lê as etapas em texto livre |
| `encounter` | Dificuldade diferente da que o mestre quis | Não |
| `secret` | Apelido secreto ou registro "Só mestre" em texto que o grupo lê ou recebe | Segredo contado com outras palavras |
| `knowledge` | NPC age em desacordo com o que sabe, crê ou nega | Sim |

- **Natureza e gravidade são coisas diferentes.** `missing` ("Faltam dados") quer dizer que não dá para conferir: a tela diz o que falta e nunca conta como erro.
  `intentional` e `doubtful` também não são contradição.
- O Atlas não tem escala. Viagem sem duração registrada em Arcos e tempo é `missing`, e nunca uma estimativa pelo mapa.
- `root` é a causa: `groupFindings` junta os pontos que ela provoca. Um NPC morto em cinco cenas é um grupo, e não cinco problemas soltos.
- Uma forma de descobrir cuja fonte morreu ou sumiu ainda vale se o texto **dela** já conta com isso (`reachIn`, em `reach.ts`) ou se a IA leu nela um trecho
  que explica (`justifies`). O texto precisa dizer que é pelo meio da **própria** fonte que a informação chega ("o fantasma de Mira conta", "é o fantasma de Mira
  quem revela", "no corpo de Mira há uma carta"). Não bastam: o fantasma de outro, o dela só ambientando a cena, uma negativa ("não revela nada") ou falar da
  morte dela. Quando entra outro sujeito ("assombra a torre e Tobias recebe o grupo e conta"), o que vem depois não é do fantasma: uma
  sequência de ações ("assombra a torre, bate na porta e revela") continua sendo dele, e um nome próprio, um artigo ou "chega Tobias" troca o sujeito. As
  ações são reconhecidas pela terminação (`VERB`, com as exceções em `NO_VERB`). "Ele conta" ou "é ele quem revela" na frase seguinte só vale se a anterior não
  cita outra pessoa a quem "ele" possa se referir (`rival`): o gênero vem do artigo ("o druida"), nunca da última letra, e sem artigo a pessoa conta.
  Coisa citada junto não é outra pessoa ("protege o relicário e a espada antiga", `OBJECT`), e a palavra seguinte só a descreve se for
  reconhecida como adjetivo (`TRAIT`, `TRAIT_A`, em `traits.ts`): em "a estátua desperta" ou "a acólita reza", ela é ação e o sujeito mudou.
  Palavra que serve para os dois (`EITHER_ACTS`) é ação quando traz complemento ("a estátua limpa cinzas") ou não concorda ("o espelho limpa"). Cores e
  palavras que não variam ("o livro laranja", "o cálice asteca") ficam em `TRAIT` e descrevem também depois de "o". Se outra frase diz que a
  própria pessoa conta, a forma fica fechada. Na dúvida também: o mestre ignora com o motivo, ou a IA lê o trecho. Explicar uma forma não conserta outra.
- A viagem é medida entre cenas que podem acontecer no mesmo caminho (`areExclusive`), a partir da última em comum.
- `byHand`: os Ajustes não têm como resolver (falta uma forma de descobrir, uma exigência do plano, um caminho para a missão). A tela abre o lugar da correção
  e não oferece encaminhar; o servidor também recusa.
- `key` identifica o achado entre leituras, e `stamp` resume a evidência. Ignorar pede motivo e vale para aquele `stamp`: se a evidência muda, o achado volta
  com o motivo de antes (`reopened`).
- **Regra nova:** um arquivo em `rules/`, com `key` e `root` estáveis, na lista de `check.ts`. Teste o caso positivo, o negativo e o que não tem dados.

## Simulação (`coherence/simulate.ts`, puro)

`simulate(base, hipótese)` aplica a hipótese a uma **cópia em memória** (`applyHypothesis`), roda as mesmas regras antes e depois e soma o que se propaga pelo
grafo das [divergências](campaign-divergences.md), pelos vínculos do diário, pelos [relógios](campaign-arcs.md) e pelos arcos.

- Hipóteses: alguém morre, some ou volta; item muda de dono; cena acontece ou é pulada; caminho escolhido; vínculo termina; tempo passa.
- Cada impacto traz a cadeia (`chain`) até ele. Um ciclo para no primeiro repetido, e os vínculos vão até `COHERENCE_LIMITS.depth` passos.
- Grupos: diretos, indiretos, caminhos alternativos e incertezas. O que passa por vínculo duvidoso é sempre incerteza.
- `suggestion` fala com o mestre e pode mandar corrigir o diário ou ignorar. `adjust` é só a parte que muda o plano ou o roteiro, sem o motivo: é o que a
  simulação sugere e o que vem escrito ao encaminhar. Toda regra cuja sugestão vai além do plano preenche os dois.
- O texto é condicional ("seria pulada"): `WOULD` converte o que as regras dizem. Frase nova numa regra pede a conversão ali.
- `stamp` do impacto inclui a versão do achado, a das evidências e o texto inteiro dos itens citados: a evidência pode mudar sem que título, ids ou resumo mudem.
- **A hipótese nunca vira fato.** Ela fica só em `campaign_simulations`, uma por campanha, que nenhuma outra parte da preparação e nenhum outro pedido de IA lê.
  Sair a apaga. Ao encaminhar, segue só o texto que o mestre confirmou, sem a hipótese nem o motivo.

## Servidor (`server/coherence/`)

- `loadCoherence` lê tudo de uma vez e **não grava nada**. Nunca use `readCast` nem `readEncounterScript` aqui: eles sincronizam o elenco e gravam ao ler.
- "Verificar" só marca o ponto de comparação (`checks`): o que surgiu ganha "Novo", e o que se resolveu é listado. A lista em si está sempre atual.
  `POST check` com `{ key }` refaz só o marco daquele achado e dos que têm a mesma causa ou os mesmos itens (`inScope`); o resto continua comparado com a
  verificação de antes. Só rodam as regras que alcançam esse recorte (`findingsAbout`), e um teste exige que o resultado seja o da verificação inteira: regra nova
  com outro prefixo de `key` ou `root` entra em `KEY_KINDS` e `ROOT_KINDS`. `checkedAt` diz quando cada achado foi conferido.
- O pedido encaminhado guarda a causa do achado (`root`): se ele for corrigido sem ter entrado numa verificação, é ela que diz o que mais conferir.
- `solved` lista o que o mestre já viu, ou encaminhou, e não aparece mais. Cada linha leva a `key` e continua com "Verificar de novo" até ele conferir
  (`confirmed`): corrigir um ponto não obriga a refazer o marco dos outros.
- `forward.ts` refaz o achado ou o impacto antes de criar o pedido. Os dois levam o `stamp` do que a tela mostrava **quando o formulário abriu**: se mudou, 409
  (`FINDING_GONE`); se o item ficou travado, em jogo ou protegido, 409 (`TARGET_HELD`). O texto do mestre fica na tela.
- `DELETE simulation` leva em `If-Match` a revisão mostrada e só apaga essa hipótese. O painel fecha depois da resposta; se outra janela trocou a hipótese, ele
  mostra a nova.
- **A resposta da IA sobre a simulação cita a hipótese**, então o pedido vai com `unstored`: ela não passa por `campaign_structure_stages`. Só as ideias
  conferidas ficam, dentro de `campaign_simulations`, e saem com ela.

| Coleção | O que guarda |
|---|---|
| `campaign_coherence_runs` | Rodada da IA, com posse e geração |
| `campaign_coherence_readings` | O que a IA leu, por cena, NPC ou missão, com o `stamp` do texto |
| `campaign_coherence_decisions` | Ignorados, com motivo |
| `campaign_coherence_checks` | Última verificação e a anterior |
| `campaign_simulations` | A hipótese aberta |

## IA

Só roda a pedido, com a quantidade de leituras à vista (`COHERENCE_LIMITS.readings` por rodada). Usa o Estruturador de campanhas e a origem de consumo
`campaign-coherence`. Mudar uma cena só invalida a leitura dela.

- Citação que não está no texto enviado derruba a leitura.
- O que vem da IA é no máximo "provável" na verificação e sempre "possível" na simulação.
- Sem IA, as regras e a simulação continuam inteiras.
- Retomada na subida do servidor, na leitura da tela e na rotina `campaign-coherence-recovery`.

## API (`/api/campaigns/[id]/coherence/[[...path]]`)

`GET /`, `POST check`, `decide`, `forward`, `analyze`, `stop`; `GET|PUT|DELETE simulation` e `POST simulation/analyze`. `If-Match` leva a revisão da rodada ou da
hipótese, e `X-Operation`, a identidade do pedido à IA.

Só o dono, com `campaigns.play`, sem chave nova no [Perfix](perfix.md). O curinga e a simulação de outro usuário não dão acesso. Campanha arquivada só
consulta. `campaigns.coherence.changed` vai só ao mestre, com `{ campaignId }`. Auditoria e logs não levam texto.

## Tela (`components/preparation/coherence/`)

- `?simular=sim`, ou o id de um registro, cena ou sessão, abre a simulação **por cima** da área atual, que continua montada: ao sair, filtros e rolagem são os mesmos.
  Entradas: Coerência, o registro no Mundo e o menu do item na linha do tempo.
- "Abrir trecho" fecha o painel e mantém a hipótese; só sair a apaga.
- Tudo na simulação leva a faixa "nada disto aconteceu", borda tracejada e selo: a diferença nunca depende só da cor.
- Os atalhos vêm prontos do servidor (`places`, por `placeKey`). Os que apontam para um trecho dentro de uma tela levam `?marca=` (`markOf`): o roteiro, o
  relógio, a data, o tempo, a rota ou o que se sabe. A tela de destino põe `data-mark` e a classe `MARKED` no elemento, e `useMarkedPlace` espera ele carregar,
  rola até ele, foca e destaca.
- O atalho para um item do plano fecha o que ocupa a mesma tela (revisão de capítulo, ajustes, comparação, divergência e versão antiga). "Ver nos ajustes" fecha a
  revisão de capítulo.

## Testes

`tests/backend/campaigns/coherence/` (`rules`, `simulate` e `server`, que compara todas as coleções antes e depois) e `tests/frontend/campaigns/coherence/`.
Roteiro manual: [validação da DND-143](../../docs/campaigns/validacao-dnd-143.md).
