# Duração real das execuções (DND-180)

O mestre compara o que previu com o que cada mesa levou, na mesma aventura, e pode levar o que aprendeu para o que ainda vai jogar. Vale para
one-shot e para vários capítulos. **As contas são do produto**: não há IA, e nada muda sem ele aplicar.

## De onde vêm os números

| Dado | Fonte |
|---|---|
| Tempo real | Linha do tempo da partida (`campaign_plays.pace.track`, por `timeOf`), sem as pausas. Ver [ritmo](campaign-shield.md#ritmo-da-partida-dnd-172) |
| Previsto | A versão do roteiro em uso **quando a cena entrou em jogo** (`campaign_session_versions`), com o [caminho](campaign-routes.md) da noite. A reserva de tempo do Escudo não conta |
| É a mesma cena | `campaign_copy_origins`: o id dela na primeira campanha. Nunca o nome |
| Luta | A última iniciada do encontro e o fim dela em `CombatFacts` (`fightMinutes`). Uma luta que juntou encontros não mede nenhum |

- **Partida ligada a outra sessão depois de encerrada** (`linkPlan`): as versões jogadas guardam de qual sessão são (`versions[].sessionId`), e a
  conduzida no Escudo continua valendo pela sessão em que foi jogada. Nas trocas anteriores à DND-180, sem esse campo, as cenas jogadas dizem qual
  era. Registrada depois ou importada nunca teve roteiro em jogo: vale o último vínculo.
- **Execução**: uma campanha do mestre com ao menos uma partida encerrada que tenha estas cenas, ou ligada a
  uma sessão daqui (importada: aparece sem medição, sem supor quais cenas foram jogadas). Várias noites são uma execução. Arquivada conta;
  partida em andamento só gera aviso.
- Nada agregado é guardado: cada leitura refaz a conta e **reconfere o acesso a cada execução** (`eachRelative` → `isMaster`).

## O que entra na conta (`timing/`, módulo puro, igual na tela e no servidor)

- Entra a cena **concluída**, ou jogada numa sessão que o mestre encerrou como terminada. Ficam de fora, com o motivo à vista: pulada, adiada, sem
  conclusão, sem medição, outra versão da cena e a que um caminho encurtou ou ampliou.
- **Sem medição nunca é zero.** Partida importada, registrada depois, ou com um pedaço da cena sem linha do tempo é `unmeasured`.
- Versão: `same` (ignora ids e minutos) e `revised` (texto diferente, mesmo tipo e mesmos encontros) são comparáveis; a segunda sempre avisa.
  Vale o roteiro de **todas as visitas** (`runVersion`): se uma delas foi com outro tipo ou outros encontros, a cena inteira sai da conta (`mixed`),
  porque não se sabe quanto levaria sem aquele pedaço.
- Por sessão (`TimingSession.nights`, `nightTotals`): cada noite com o que faltava do previsto, o tempo de mesa, as cenas jogadas e se terminou. A
  diferença só aparece na noite terminada e com todas as cenas estimadas. O previsto é o do roteiro **com que se jogou**: o adotado antes de alguma
  cena entrar em jogo vale no lugar do da abertura. Se ele mudou no meio do jogo (cenas, durações, tipo ou encontros), `changed`: a tela mostra o
  tempo, diz que o roteiro mudou, não calcula a diferença e conta todas as cenas jogadas na noite, sem total (`scenes: null`). Só o texto mudar não conta.
- Revisita soma na duração e aparece à parte. Tempo sem cena em jogo e trecho antigo sem cena conhecida ficam por execução.
- O total da aventura só usa execuções **completas**. Nas outras o texto diz "na soma de N cenas medidas".
- Sugestão: mediana arredondada a 5 min, com 2 execuções comparáveis e diferença de ao menos 5 min e 10%. Prolongada: mais de 25% e 5 min acima do
  previsto. Os limites estão em `timing/constants.ts` e são escolhas nossas, não regra de D&D.
- A duração do encontro é só informativa: a estimativa dele vem das fichas.
- O mestre pode desmarcar uma execução atípica. A conta muda na hora, sem gravar.

## Aplicar (`server/timing/apply.ts`)

- Grava só o trecho de duração das cenas marcadas, **todas ou nenhuma**, com a revisão de cada trecho e `X-Operation`. O roteiro de antes vai para
  as versões da sessão.
- **A sugestão é conferida de novo antes de gravar**: cada cena leva o valor que a tela mostrou (`suggested`). Se o acesso a uma execução, uma versão
  ou uma partida nova mudou essa conta, ou não sobrou sugestão, responde `TIMING_CONFLICT` e nada é gravado.
  A conta é refeita **dentro da transação que grava** (`readTiming(viewer, session)`), sobre os mesmos dados. Toda edição do roteiro grava também o
  preparo da sessão, como `openScript`: se alguém gravar entre a conta e a escrita, a transação recomeça e confere tudo outra vez. O plano também é
  disputado (`holdPlan`), porque remover ou mover uma cena pela Linha do Tempo não grava o preparo. Nela as leituras
  são uma por vez (`together`); só o acesso é lido fora, para valer o de agora.
- Pedido sem resposta fica guardado com o mesmo corpo e `X-Operation` (`TimingDraft.pending`) até o desfecho: a janela oferece repeti-lo mesmo que a
  releitura já tenha tirado a sugestão, ou depois de recarregar a página.
- Cena já jogada, plano arquivado ou trecho mudado em outra janela: recusa, e as escolhas ficam na tela.
- Partidas e as versões que usaram nunca mudam. Duração travada vem desmarcada.
- Caminhos Essencial e Estendido que mexem na cena passam a dizer que ela mudou: a marca deles inclui os minutos.
- Tudo já jogado? A janela leva a outra aventura ou campanha ativa do mestre com essas cenas por jogar, ou a **Salvar como aventura**.
- `campaign_timing_revisions` guarda de quanto para quanto e a origem da cena. Serve para repetir o pedido sem aplicar de novo e para medir, depois, se
  a estimativa nova acertou mais. É de quem aplicou: não vai em cópia (`never` em `adventures/registry.ts`).

## API e acesso

`GET /api/campaigns/adventures/timing/:id`, `GET …/:id/summary` e `POST …/:id/apply`. Sem chave nova no [Perfix](perfix.md): `campaigns.play` e
propriedade, sem simulação de usuário. A execução a que o mestre perdeu o acesso some da conta, sem dizer que existe.

As execuções aparecem como "Execução 1", com período e quantas sessões. Nome da campanha, jogadores, notas, resumos e ids de outro grupo **não saem
do servidor**. Os títulos são os do plano aberto. As exceções são os destinos de "aplicar", que são do próprio mestre e mostram o nome.

## Telas (`components/adventures/timing/`)

`TimingSummary` (Reaproveitar a preparação, página da aventura e Duração do roteiro) some sem execuções. No cartão da lista há só o botão, para não
fazer uma conta por cartão. `TimingDialog` compara, revê e aplica. As escolhas ficam em `sessionStorage` (`useTimingDraft`). Com erro ao reler, a
comparação sai da tela: o acesso pode ter mudado.

## Coleta

`adventure.timing`, área `timing` e `timing_outcomes_total`, em [telemetria da preparação](preparation-telemetry.md). Desligada ou com falha, nada muda. Se o banco não
confirma que é a primeira vez, o sinal é descartado: melhor perder um do que contar dois.

## Testes

`tests/backend/campaigns/timing/` (contas; servidor com cópias e partidas pelas rotas e relógio controlado; partida
criada pelo importador do histórico) e
`tests/frontend/campaigns/adventure-timing.test.tsx`.
