# Módulo: Elenco da sessão (DND-135)

"Elenco da mesa", dentro do [roteiro da sessão](campaign-sessions.md): quem o roteiro cita ganha ficha, retrato e token. O mestre confere,
ajusta, vê o custo e só então prepara. Só o mestre vê. Usa a fila, as origens e o agente da [estruturação](campaign-structure.md).

São duas perguntas separadas, cada uma com o seu selo na tela: **de onde vem a ficha** (a que já existe, catálogo, variante ou própria) e
**quem é** (só neste encontro, grupo ou recorrente).

**Nada aparece aos jogadores sozinho.** As fichas nascem em NPCs da campanha, visíveis só para o mestre, e os tokens entram no rascunho da
cena. **Exceção:** "Levar à cena" na que [está na mesa](campaign-scenes.md) põe os tokens em jogo na hora. A janela lista quem o grupo passará a
ver, e quem um encontro reserva continua guardado. Quem vai para que cena, sozinho ou com IA, está em [elenco nas cenas](campaign-cast-distribution.md) (DND-157). Balancear o combate é do
[encontro](campaign-encounters.md).

## Dados

| Onde | O que é |
|---|---|
| `campaign_cast_members` (`models/cast.ts`) | Um por participante da sessão: lugares no roteiro, escolhas, vagas, estado da ficha e do retrato, `written` (a ficha como foi escrita), origens, posse na fila e `revision` |
| `campaign_npcs` | As fichas. Cada vaga do grupo é uma ficha com PV, condições e revisão próprios |
| Diário | O registro da pessoa recorrente, ligado à ficha na mesma transação que a cria |

- Uma **vaga** é um lugar no grupo ("Goblin 2"). A operação `cast:<participante>:<vaga>:<tentativa>` cai no índice único das fichas: repetir
  o pedido ou retomar a fila nunca cria duas. O número de uma vaga que já teve ficha não volta (`issued`): repetido, acharia a ficha que saiu.
- Se quem ia controlar o NPC saiu da campanha antes de a ficha existir, ela nasce sem controlador. `fill` confere na mesma transação.
- `server/npc-create.ts` cria ficha e troca retrato para a tela de NPCs e para o elenco. Não duplique essa lógica.

## Regras puras (`cast/`)

- `match.ts`
  - A mesma pessoa em várias cenas é um participante só. Cada linha de encontro sem registro é um grupo à parte: os goblins da cena 1 não
    são os da cena 4.
  - Quem já tem ficha usa a ficha **como está**, com PV, condições, retrato e permissões. Nada é copiado.
  - Criatura do catálogo só é ligada sozinha sem dúvida (DND-181): um único nome igual, também no singular ou no plural ("Goblins" → "Goblin").
    A base de uma variante, só se o nome citado contém o da criatura inteiro e ela é a única ("Goblin batedor" → Goblin). O resto espera a
    escolha, com as candidatas à vista. Vínculo manual e ficha já criada não são reavaliados.
  - Empate de pessoa ou de criatura é decisão do mestre. O participante fica fora do lote e não trava os outros.
  - Com homônimos no roteiro, a linha de encontro que só diz o nome também espera a escolha (`among`).
    Guardar a escolha no roteiro muda só os lugares daquele participante (`places`): os outros encontros com o mesmo nome continuam esperando a deles.
    Preparar confere, na transação, se nome, vínculo e lugares ainda são os que o mestre viu (`sameSeed`): se o roteiro mudou, responde 409 e
    nada é gravado. Um lugar que o mestre ligou a outro registro no roteiro passa a ser daquela pessoa; o preparo nunca troca esse vínculo.
    A ficha que a linha já tinha é conferida com o registro novo (`foreignSheet`): se ele tem a própria, ou se ela é de outro registro, vale a
    dele e a anterior fica guardada (em NPCs; a que o elenco criou aparece fora da lista). Se o registro não tem ficha, a da linha continua e
    preparar liga as duas (`owes`).
  - Registro com quantidade maior que 1 vira grupo: cita o registro, mas não o liga, porque ele só aceita uma ficha.
  - Personagem de jogador não entra no elenco.
- `fitSlots`: a vaga que o mestre removeu continua contando e só volta com "Criar de novo". Diminuir a quantidade só retira sozinho quem está
  intacto e fora de qualquer cena (`isIntact`).
- `merge.ts`: refazer troca só o que continua como foi escrito. O que o mestre mudou fica, com a versão nova como sugestão. PV, condições,
  nome e retrato não mudam.
- `issues.ts`: contas que não fecham, em dados e não em frases (`SheetIssue`), e [o que fazer com elas](#fichas-com-dois-pv-dnd-181). `trace.ts`: a origem de cada parte é decidida no servidor.
- `token-size.ts`: lado do token pelo tamanho da criatura, de 0,5 a 5 casas. O mestre pode mudar.

## Servidor (`server/cast/`)

- `sync.ts` compara o elenco com o roteiro em toda leitura, sem IA e sem custo. Quem saiu do roteiro some, menos se já tem ficha: aí aparece
  em "Fora do roteiro". O participante em preparo só acompanha o roteiro quando termina. Campanha arquivada não grava nada,
  nem a Visão geral da [aventura one-shot](campaign-oneshot.md#na-biblioteca-dnd-182) (`save = false`).
- `played.ts`: quem a versão do roteiro da partida aberta cita não some nem troca de ficha vinculada, mesmo que o roteiro de agora o
  remova ou passe a linha para outra pessoa. Fica em "Fora do roteiro", com `played` (partida e chave na versão), até a partida encerrar.
  É o que permite ao [encontro](campaign-encounters.md) em jogo continuar revelando e conduzindo essa criatura.
- `recognize` procura de novo quem a pessoa é, na leitura e dentro da transação do preparo: outra sessão pode ter criado o registro ou a ficha
  dela depois que o mestre abriu a tela. Os preparos da campanha passam um de cada vez; se a ficha ainda está sendo feita em outra sessão,
  esta espera. Quem o mestre disse ser outra pessoa (`other`) não é procurado pelo nome.
- `worker.ts`: até 3 participantes ao mesmo tempo. Cada um anda, falha e é retomado sozinho: primeiro a ficha, depois o retrato.
- `sheets.ts`: catálogo não chama a IA. Variante e ficha própria fazem um pedido por participante, validado por `createMonsterSchema`.
- `images.ts`: a falha do retrato nunca desfaz a ficha.
  - Um grupo gasta uma geração, com um arquivo por ficha, porque remover a ficha apaga o arquivo dela.
  - O que falhou antes do envio ao provedor repete sozinho. Depois do envio, só com o clique do mestre, porque pode ter sido cobrado.
  - Se os jogadores leem o registro, o retrato novo o deixa **pendente** ([diário](campaign-journal.md)): eles só o veem quando o mestre
    salvar a entrada, porque ninguém conferiu a imagem. Ligar a ficha segue a regra comum do vínculo.
  - Não há cota interna (DND-156). A falha diz a causa: limite de uso do provedor, falha dele, imagem acima de 5 MB ou que não pôde ser guardada. As quatro só repetem com o clique do mestre. O retrato que o mestre trocou ou tirou fica como ele
    deixou.
  - A imagem do catálogo só é sugerida ou aceita quando a criatura tem retrato. Sem ele, o participante entra em "Gerar as que faltam".
- `placeCast` ("Levar à cena") leva os tokens agrupados ao centro do mapa de uma cena escolhida, num passo de desfazer só. Quem já está na cena é pulado. O pedido leva a
  revisão de cada um: se o elenco mudou ou alguém saiu do roteiro depois que o diálogo abriu, responde 409 sem criar token, e o mestre confirma de novo.
- A linha que passa a ser de outra pessoa perde os ajustes feitos para a anterior (imagem, token, controle e orientação). Se a troca
  acontece entre a confirmação e o preparo, ele responde 409: ficha nova, sobretudo pela IA, só com o plano que o mestre viu.
- Rotina `campaign-cast-recovery` (1 min), subida do servidor e leitura da tela retomam o que parou.
- Consumo: origem `campaign-cast`, com o agente `campaign-structurer`. `costs.ts` soma o realizado por participante, etapa e tentativa. O
  registro só existe quando o provedor respondeu: por isso `asked` conta cada pedido de texto na hora do envio, e a imagem usa o
  `dispatched` da geração. O que saiu sem registro ou sem preço aparece como "sem custo registrado", nunca como zero.

## Fichas com dois PV (DND-181)

`sheetIssues` compara a ficha com ela mesma. Só `life` (o PV escrito não bate com a média da fórmula) e `formula` (não dá para calcular) pedem o
mestre (`needsDecision`), porque mudam o PV na mesa. Bônus e ataque fora do esperado são observação: a ficha está pronta.

1. **Conta** (`recalculate`), sem IA: só quando duas evidências concordam, isto é, com o bônus da Constituição a média bate com o PV escrito.
2. **Um pedido à IA** (`server/cast/fix.ts`, etapa `fix`), com as fontes e o conflito. A resposta só traz a fórmula, e só vale se fechar em um dos
   dois números da ficha **e** uma fonte disser que o PV é esse (`statedLife`). Texto livre em volta do número pode dar outro dono a
   ele de infinitas formas ("Mira tem 60 PV. Os 60 são do ogro."), então o código não procura por elas: **não acrescente frases a uma lista**. Só prova:
   - a fonte que é inteira a afirmação ("Mira tem 105 PV e CA 15."; no pedido do mestre o nome pode faltar: "Ela tem 105 PV."). Qualquer outra frase
     junto, mesmo inocente ("Cuida da ponte."), manda a decisão ao mestre;
   - a ficha impressa no livro: o nome, os números e, depois deles, o fim ou a seção seguinte da ficha (atributos, perícias, sentidos).

   O mesmo número solto em qualquer fonte (menos nos campos da própria afirmação, como em "tem 19 PV e CA 19"; e nos atributos logo abaixo dela, na ficha impressa, até a primeira linha em branco; fora dali
   até "CA 19 (+2)", "+19" ou "19 m" pode ser uma errata, sem exceção por formato), ou um pedido do mestre que não seja a afirmação ("Mais forte."), derruba a prova. Sem essa prova (`provable`) nada é pedido nem cobrado, e a decisão vai ao mestre com os dois valores. Repetir a fórmula ou
   trazer um terceiro valor não encerra o conflito (`validFix`).
3. **O mestre**, com os dois valores à vista: `POST life` com `written` ou `current`. Muda só o PV, guarda o dano já sofrido e não mexe na fórmula.
   Em combate ativo responde `SHEET_IN_COMBAT`: o PV se muda na própria ficha.

- PV que veio do livro, do catálogo ou do pedido do mestre não muda sozinho (`lifeProtected`). Ficha ligada, também não.
- Ficha pronta só é corrigida se estiver intacta (`isIntact`): sem edição, sem dano e fora de cena. Senão, a decisão fica com o mestre. A
  conferência se repete dentro da transação, depois da resposta da IA, em todas as fichas do grupo antes de gravar a primeira: vale para todas ou nenhuma.
- **Abrir a tela nunca corrige nem cobra.** Nas fichas antigas, a correção entra em "Preparar" e em "Preparar tudo", com o custo na estimativa.
  Ao escrever uma ficha, a estimativa já inclui a correção possível: o valor é o máximo.
- Cada autorização (`fix.allowed`) paga um pedido. Pedido que saiu e não voltou não se repete (`fix.asked`). Depois de uma tentativa sem sucesso
  (`fix.tried`), só **Tentar corrigir de novo** pede outra. Participante posto na fila antes da DND-181 só tem a conta.
- **Refazer** não autoriza a correção paga, porque a confirmação dele não a mostra: o conflito fica à vista e entra na próxima estimativa.
- `fix.done`: a fórmula certa entrou nas fichas prontas. É o que diz à "Preparar tudo" se a etapa resolveu; sem ele, ela termina "sem resultado".
- A falha da correção não derruba a ficha: ela fica pronta, com a decisão à vista.
- Ficha sem `issues` é de antes da DND-181: `issuesOf` lê os conflitos das frases guardadas em `warnings`, sem regravar. Mudou uma frase de
  `issueText`? Mantenha o padrão antigo em `LEGACY`.
- `openIssues` confere com a ficha de agora: se alguém mudou o PV ou a fórmula, a decisão já foi tomada e o conflito some.

## API (`/api/campaigns/[id]/cast/[[...path]]` → `server/cast/route.ts`)

`GET :sessao`, `POST :sessao/estimate`, `prepare`, `place` e `:sessao/:participante/` + `update`, `cancel`, `rewrite`, `renew`, `suggestion`,
`life` ou `review`. `If-Match` leva a revisão do participante; `prepare` leva a de cada um no corpo. `cancel` não exige revisão.

## Acesso e sigilo

- Sem chave nova no [Perfix](perfix.md): `campaigns.play`, vínculo ativo e propriedade da campanha em toda chamada. Simulação de usuário
  recebe 404 e campanha arquivada é só consulta.
- **"O que sabe" e "O que esconde" não vão para a IA nem para a ficha**: ficam nas anotações do mestre, porque o jogador com leitura vê a
  descrição. A tela avisa disso ao dar a ficha a um jogador.
- `campaigns.cast.changed` vai só ao canal do mestre, com `{ campaignId }`. Auditoria e logs levam ação, contagens e códigos, nunca textos.

## Tela (`components/preparation/cast/`)

- Duas abas: **Participantes** (esta página) e **[Nas cenas](campaign-cast-distribution.md)** (`elenco=cenas`).
- Endereço: `area=sessoes&roteiro=<id>&elenco=mesa`. Entrada em "Recursos da mesa", no roteiro.
- Grupos: precisa de escolha, precisa de decisão, falta preparar, com falha, prontos e fora do roteiro. "Preparar" e "Levar à cena" valem para os escolhidos ou,
  sem escolha, para todos os que podem.

## Testes

`tests/backend/campaigns/cast/` (regras e servidor, com IA, imagem, S3 e Pusher simulados) e `tests/frontend/campaigns/cast/`.
