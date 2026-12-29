# Ferramentas da mesa publicada · DND-89

A [visão dinâmica](campaign-vision.md) restringe desenhos, prévias, réguas, apontadores e foco. O documento Yjs de desenhos é reconstruído por destinatário.

O mestre dispõe de [Paredes e portas](campaign-barriers.md) nas duas barras. `toolScope` dá prioridade à captura do editor ativo e dos ícones de porta. Espaço continua livre para mover a câmera. A edição privada não envia gestos de token.

DND-110: na sala publicada, `useToolRealtime` usa mensagens dirigidas e `useCampaignDrawings` lê o mapa Yjs preenchido pelo controlador. O cliente mantém a prévia local. O caminho HTTP de gestos descrito abaixo é legado. A confirmação de desenho usa `drawingService` em ambos os transportes.

“Manter como desenho” começa desligado. A medida vira um desenho `measure` com pontos e opções validados, autoria, operação e revisão; o Canvas aplica a escala da grade ao renderizá-la. A finalização de um desenho ou medida leva a sessão e sequência no comando. `finishing` vincula o traço ao UUID até o render da revisão Yjs, `discard` retira o recusado, e o cancelamento comum continua efêmero.

O controlador envia a geometria final validada antes da fila de gravações. A confirmação Yjs e a revisão exibida (inclusive por HTTP) acionam a conciliação em `TableSession` em qualquer ordem. A seleção usa `hitMeasurement` com a mesma grade, pontos transformados e `evaluateMeasurement` do Canvas. Nas medidas fixadas, `stroke` está em unidades do mundo e `opacity` modula o traço, os rótulos e o preenchimento.

`TokenWorkspace` conserva a câmera e reinicia a sessão por versão da publicação. A preparação privada usa a barra de tokens e, em telas de toque, a faixa com **Múltipla** e **Ações**. `useTableToolCanvas` registra a interação depois dos tokens com `addTool`; `toolScope` encaminha movimento, fim e cancelamento ao responsável pela captura. A camada `tools` desenha vetores antes dos gestos e `selection` destaca a seleção. Preserve a sobreposição `dice` livre de eventos.

Com o mapa em foco: H joga em [Mover](#mover-e-ferramenta-estável-dnd-188), V seleciona por área e edita desenhos, P aponta (clique breve para ping), R mede, D desenha, T insere texto, N cria anotação, E inspeciona desenhos. C é exclusivo do mestre. Espaço ou botão central movem o mapa. Shift suspende o encaixe. Esc interrompe o gesto; sem gesto, limpa a seleção. A ferramenta não muda. Delete exclui tokens na hora e pede confirmação quando há desenho na seleção. Para trajetória e polígono, F fixa o ponto atual e Backspace remove o último vértice durante o arraste. Veja o [editor da mesa](campaign-table-editor.md).

### Mover e ferramenta estável (DND-188)

A mesa abre em **Mover (H)** para mestre e jogador. Só a barra ou um atalho troca a ferramenta depois disso.

| Gesto em Mover | Efeito |
|---|---|
| Arrastar um token que a pessoa move | Seleciona e move, com as regras de Selecionar (grupo, encaixe, colisão, alças) |
| Arrastar o fundo, um desenho ou um token travado ou alheio | Move a câmera e preserva a seleção |
| Clicar em token | Seleciona; Ctrl/Cmd alterna |
| Clicar no fundo ou em desenho | Limpa a seleção |

- **`hand` e `pan` são diferentes** em `tokenTool`: `hand` é o Mover da mesa; `pan` é o Mover câmera da preparação, que abre em Selecionar e não pega tokens. Sem token móvel no início do gesto, `start` devolve `false` e a câmera fica com o arraste.
- **Clique:** `attachMap` chama `TableTool.click` quando o botão esquerdo solta sem captura e sem passar de 3 px. Isso só vale quando alguma ferramenta responde `clicks()`, como a de tokens em Mover na mesa: até o limite a câmera fica parada, para o mesmo gesto não ser clique e arraste. No editor de mapas e na preparação a câmera acompanha o ponteiro desde o primeiro pixel. Ir longe e voltar não é clique. Botão do meio e Espaço nunca geram clique.
- **Desenhos:** contam como fundo em Mover, para uma área grande não travar a câmera. Já selecionados com um token, acompanham o arraste dele.
- **Entre H e V** a seleção continua; as outras ferramentas a limpam ao entrar.
- **Não troque a ferramenta** ao abrir menu ou painel, confirmar, posicionar ou cancelar. As exceções são escolhas explícitas do menu: **Medir/Desenhar a partir daqui** e **Editar estilo**.
- **Memória:** `CampaignTable` guarda a ferramenta e as opções em `ToolMemory`, porque trocar de cena ou reconectar recria a tela. Sair da mesa e voltar abre em Mover. Quem deixa de ser mestre não herda Chamar atenção.
- **Desenhos em sequência:** um traço solto durante um salvamento entra na fila de `useCampaignDrawings`, visível, com autoria e encerramento da prévia congelados na soltura. Vai um pedido por vez. Uma falha segura a fila até **Tentar novamente** ou **Descartar**, que remove só o que falhou. Para criar, consulte `unavailable`; `blocked` inclui o salvamento e vale para editar e apagar: o inspetor fica desabilitado, e a confirmação de remover ou limpar continua aberta com o motivo até poder enviar. A fila é local: se a mesa mudar antes do envio, um aviso pede para conferir a cena.

A barra vertical (`TableToolbar`) não rola (DND-121). `useToolbarGrid` mede a altura do mapa e abre outra coluna para os botões que não cabem. As medidas são em `rem`, as mesmas das classes da barra, para acompanhar a fonte padrão da pessoa. O espaço ocupado fica em `--toolbar-space`, no elemento pai: painel novo que abra ao lado da barra usa o `ToolPanel`, que já se posiciona por essa variável, nunca `left-16`.

**Painéis (DND-148):** Medição, Desenho, Edição, Iluminação, Névoa e Paredes usam a moldura única `ToolPanel` ([peças](../use-componentes-ui.md)). `dock` diz como ela abre em tela pequena. `returnsFocus` devolve o foco ao mapa quando a pessoa clica numa opção com mouse ou dedo, para os atalhos continuarem valendo; pelo teclado, o foco fica no painel. `DrawingInspector` e `MeasurementEditor` enviam ao sair do campo e não usam a revisão como `key`: uma mudança recebida não apaga o que está sendo digitado. Opacidade aparece em %, mas o valor salvo continua de 0 a 1.

O mapa não mostra mais a dica “Roda: zoom · Espaço + arrastar: mover”. `MapViewport` só exibe dicas próprias da ferramenta (alinhamento e encaixe). Para saber se o mapa carregou, em roteiros de navegador, use `canvas[aria-label="Mapa"][aria-busy="false"]`.

## Toque (DND-106)

Mouse e caneta seguem o caminho direto. As regras abaixo valem só para `pointerType: "touch"`, e as medidas ficam em `table/touch.ts`.

| Gesto | Efeito |
|---|---|
| Tocar em token ou desenho | Seleciona. No vazio, limpa a seleção |
| Arrastar item já selecionado | Move |
| Arrastar o vazio ou item não selecionado | Move a câmera |
| Dois dedos | Move e amplia o mapa em qualquer ferramenta, sem acioná-la |
| Segurar 500 ms em Selecionar ou Mover | [Menu de contexto](campaign-tokens.md#menu-de-contexto-e-visibilidade-dnd-160); **Ações** na faixa de modo abre o mesmo menu. Vale também na preparação (DND-160) |
| Apontar | Tocar dá ping; segurar e arrastar aponta ao vivo |
| Medir e desenhar | Arrastar. Trajetória, polígono e parede vão ponto a ponto até **Concluir** |

- **O primeiro toque não age.** `attachMap` espera 8 px de movimento, a soltura ou, para quem declara `dwell`, 120 ms. O segundo dedo nesse intervalo vira pinça sem reservar gesto nem limpar seleção.
- **`ToolEvent`:** as ferramentas recebem `intent: "tap" | "drag"` no toque, sem `intent` no mouse. **Livre** e **Múltipla** chegam como `shiftKey` e `ctrlKey`: a ferramenta não precisa saber de onde veio.
- **Ferramenta nova** que faz algo no toque simples tem de tratar `intent: "tap"`; se cria pontos, expõe um `Draft` para os botões da faixa. Todo atalho novo precisa de um botão equivalente.
- **Solta quem começou:** `pointerup` de um ponteiro que `attachMap` não registrou é ignorado. A palma apoiada com a caneta em uso não confirma o ajuste da caneta.
- **`pause()`** é o segundo dedo: descarta só o trecho em curso e guarda os pontos já postos do rascunho.
- **`interrupt()`** encerra o gesto sem gravar e conserva câmera e seleção. É chamado em `pointercancel`, perda de captura, página oculta, `pagehide` e mudança de tamanho durante o toque. O rascunho feito no toque também é descartado.
- **Alcance do dedo:** `TOUCH_REACH` (22 px) em alças, desenhos e portas. A alça só vence quando está mais perto do dedo do que o centro do item.
- **Tempo real:** o toque não publica cursor e apaga uma vez o que o mouse deixou. Ao ocultar a página, `TableSession` encerra o gesto e limpa os marcadores. Na volta, reconecta na hora se a sala caiu. Em aparelho de toque, renova a conexão se a ausência chegou a 15 s (`STALE_AFTER`), pelo mesmo fluxo que revalida acesso e cena; no computador não renova, para não limpar seleção e texto em edição. Nas demais voltas, em qualquer aparelho, a sala tem 5 s (`REVALIDATE_WITHIN`) para responder a um `combat-watch` com `requestId`, que confere acesso e cena. Só o `combat-state` com o mesmo `requestId` confirma: uma atualização de combate pendente desde antes da volta é aplicada, mas não cancela o prazo. Com a confirmação, nada muda na tela; sem ela, a conexão é refeita. Não há mensagem nova no protocolo, só esse campo opcional.

## Coordenadas e medidas

Compartilhe pontos do mundo. `createProjector` converte o evento bruto para a vista e aplica a câmera. `measurePath` acumula as diagonais entre trechos, inclusive com rotação; sem grade a distância é euclidiana. As áreas usam escala calibrada, cone inicial de 60°, círculo com raio e diâmetro, linha com largura e quadrado por lado. Arredonde apenas os rótulos em m ou ft.

Na mesa publicada, o encaixe de Medir, a régua e a trajetória passam pelo [motor da mesa](vtt-engine.md) (DND-190), em Rust ou em TypeScript. `snapPoint` e `measurePath` são a referência: ao mudar uma regra, mude também o núcleo e os vetores.

## Contratos

Base `/api/campaigns/[id]/table`. Exige `campaigns.play`, identidade efetiva, vínculo `joined`, campanha ativa e publicação vigente. O mestre deve ser o proprietário e ter papel `owner`.

- `GET drawings` retorna versão, revisão e itens. `POST drawings/commands` exige `X-Operation` UUID e `If-Match` da publicação. `create`, `edit`, `delete` e `clear` serializam com `campaign.revision` em transação. A revisão individual protege edição e remoção. `clear` usa a revisão da coleção ao pedir confirmação. O autor é o vínculo original, inclusive após edição pelo mestre. O `create` aceita `as` (token ativo) e grava `authorName`, resolvido por `resolveActing` (`server/acting.ts`, regras em `campaign-dice.md`); edição, movimento, desfazer e refazer preservam o nome; duplicar e colar usam o nome padrão de quem age. Desenhos antigos sem `authorName` mostram o nome do vínculo. Texto simples até 2.000 caracteres; até 1.024 pontos e 500 desenhos por cena. Em 409 revise a versão antes de reenviar. TanStack Query reconcilia por evento, foco, reconexão e a cada 15 s.
- `campaign_scene_drawings` e `campaign_drawing_operations` sobrevivem à republicação. A duplicação copia os vetores com novos IDs. A exclusão remove também as operações. Trocar o mapa mantém coordenadas e exige confirmação no editor. `drawingRevision` ausente equivale a zero.
- `POST tools/gestures` reserva sessão e recebe sequência e visual; omitir visual cancela. `POST tools/focus` recebe `at`. Envie `If-Match` e `X-Access-Version`. O aviso no canal privado identifica o recurso; `GET tools/gestures/:memberId` ou `GET tools/focus/:commandId` entrega a geometria autorizada. Validade de 1,5 s, atualizações até 20 Hz, renovação do gesto parado a cada 500 ms. Os gestos vivem na memória de um processo. Escala horizontal requer um armazenamento temporário compartilhado. Não reproduza comandos após reconexão.

[Validação e evidências](../../docs/campaigns/validacao-dnd-89.md)
### Autoria de marcadores e cursores (DND-114)

O token ativo do cliente (`TableSession.acting`, regra pura em `table/acting.ts`) é o único token selecionado; vários tokens ou a seleção limpa em Mover ou Selecionar voltam ao padrão, e a limpeza causada pela troca para Apontar, desenho, medida, texto ou nota mantém o token. A ferramenta entra na chave de `useActingToken`: voltar a Mover ou Selecionar com nada selecionado devolve o padrão, e Esc sem gesto nas demais também (`onClear`). `reserve` e `cursor` levam `as`; a sala resolve o nome uma vez por token (cache por participante, limpo a cada reconstrução) e o envia em `reserved`, `frame`, `finishing` e `cursor`. Sem o nome do token em cache, o cursor espera a resolução e entrega só o pacote mais recente, nunca com o nome do token anterior; entrar ou sair de "Ver como" descarta os cursores à espera. O marcador local guarda o nome da própria reserva (`…` em toda reserva nova até o `reserved` do mesmo pedido, nunca o nome da conta nem o de uma reserva anterior) e não muda com a seleção seguinte.

### Recuperação e entrega dos gestos

Na reserva inicial, o cliente envia `requestId` e `order` (identificador da instância da mesa e geração local do gesto). Para recuperar um gesto ainda pressionado, envia também `previous` com a última sessão confirmada. Se o POST falhar, repete os mesmos identificadores com `retry: true` por até 30 s. O servidor devolve a sessão já criada para aquele pedido ou aplica a reserva se a anterior ainda corresponder. Uma repetição inicial pode substituir uma reserva anterior da mesma aba, inclusive um ping expirado. A ordem local nunca é comparada entre abas. Uma tentativa substituída recebe `superseded` e para.

Ao expirar em 1,5 s, o gesto perde a geometria; a identificação da reserva fica disponível por mais 30 s para recuperação. Cancelar descarta imediatamente o quadro e mantém por 30 s o marcador de ordem, sem permitir a recuperação da sessão cancelada.

Na entrega de gestos e foco, a consulta final do Perfix do emissor ocorre fora do snapshot dos vínculos. Só se entrega o quadro vigente se ele ainda corresponder ao mesmo membro, identidade real e contexto de simulação.
