# Editor da mesa publicada · DND-109

Na seleção mista (DND-113), a soltura aplica `groupOffset` a tokens e desenhos juntos, inclusive quando a última prévia autorizada ainda está em trânsito. A projeção dura até a atualização das revisões de cada alvo ou a recusa do grupo. Voltar à casa da âncora encerra a prévia sem gravar. Continuam valendo o corte por obstrução e o limite de 900 amostras.

O comando `vision` compartilha a revisão de barreiras e o histórico do editor. Operações mistas e reversões de jogadores validam a [perspectiva atual](campaign-vision.md).

As edições de [barreiras](campaign-barriers.md) entram na pilha compartilhada. A reversão combina os campos alterados com a geometria vigente; a reversão de movimentos percorre a trajetória em sentido inverso. A preparação mantém pilha própria com `version: -1`.

## Uso

Em `/campanhas`, clique no mapa para focar o Canvas. V seleciona qualquer objeto visível; Ctrl/Cmd + clique alterna um integrante e arrastar no vazio seleciona por retângulo. O botão direito preserva o grupo ao apontar para um integrante e oferece **Selecionar sob o ponteiro** quando há sobreposição. Sobre o ícone de uma porta, o menu mostra só as ações da porta (`actions.doors` de `useTableEditor`, regras em [paredes e portas](campaign-barriers.md)), sem alterar a seleção, e fecha se a porta sair da projeção. Item desabilitado com `reason` mostra o motivo numa segunda linha do `TableContextMenu`. E abre a lista de desenhos. Esc cancela o gesto; sem gesto, limpa a seleção e mantém a ferramenta. Abrir o menu, colar, duplicar e excluir também não trocam a ferramenta.

No [toque](campaign-tools.md#toque-dnd-106), **Múltipla** faz o papel do Ctrl/Cmd e libera o retângulo de seleção, segurar 500 ms abre o menu de contexto e **Ações** abre o mesmo menu para a seleção.

No menu de contexto do mestre (DND-122), **Agrupar** aparece com dois ou mais tokens que ainda não formam exatamente um grupo, e **Desagrupar** quando algum selecionado tem grupo. Com desenhos na seleção ou acima de 100 tokens, **Agrupar** fica desabilitado com o motivo. Na seleção mista, `beginSelection` envia um token por grupo e o servidor leva os demais. O arraste misto do mestre também envia os quadros dos tokens à sala; os desenhos aparecem aos outros na soltura. `TableSession.drop()` segura o encerramento do gesto até o comando `group` sair, para os tokens não voltarem à origem na tela dos outros. Regras em [grupos de tokens](campaign-tokens.md).

H é a [ferramenta inicial](campaign-tools.md#mover-e-ferramenta-estável-dnd-188): move tokens e, no fundo, a câmera. P aponta, R mede, D desenha (1 a 8 escolhem o traço ou forma), T insere texto e N cria nota. C chama atenção para o mestre. F e Backspace controlam os vértices. **Manter como desenho** começa desligado; ao criar, a ferramenta continua ativa para o próximo traço. Abra o inspetor para ajustar estilo, tamanho, rotação e parâmetros da área. Centro, Arestas e Livre são locais. Shift suspende o encaixe. A atração para cruzamentos usa 8 px de tela e no máximo ¼ de célula. O traço livre preserva suas amostras.

Ctrl/Cmd + C, V e D copiam, colam e duplicam. A cópia guarda referências e centro em memória durante a publicação. Colar usa o cursor ou centro da vista; repetições no mesmo ponto avançam uma célula. Delete, o menu de contexto e a janela de propriedades excluem tokens na hora, num só comando `delete` que um desfazer restaura (DND-121). Se houver desenho na seleção, a confirmação continua. Ctrl/Cmd + Z desfaz; Ctrl/Cmd + Shift + Z ou Ctrl + Y refaz. Câmera, seleção, cursores, medições temporárias e prévias ficam fora da pilha.

## Contratos e privacidade

Ao colar pelo teclado, o editor projeta a posição de tela com a câmera atual. Se a resposta HTTP se perder, consulta o UUID antes de repetir. Enquanto a confirmação continuar incerta, uma nova tentativa com as mesmas origens reutiliza o UUID e o deslocamento original. Ao soltar um grupo, o editor mantém cada posição local até receber a revisão oficial daquele objeto ou a recusa do grupo.

Cada conjunto de origens e revisões mantém sua própria colagem pendente. Confirmar ou recusar uma delas preserva os UUIDs das demais.

`TableOps.drawingFields` e `TableOps.tokenFields` registram os campos alterados por desenho e token, inclusive nas reversões, sem guardar valores nesses índices. Uma escrita posterior de outro participante no mesmo campo impede a reversão mesmo que o valor volte a coincidir. O registro sobrevive ao descarte dos estados reversíveis.

`table/editor/schema.ts` valida `{kind,cmd}`. O socket e `POST /api/campaigns/[id]/table/commands` usam `commitTable`, assim como os comandos publicados das rotas de tokens e desenhos. HTTP usa `X-Operation` (UUID), `If-Match` (publicação) e `X-Access-Version`. O servidor resolve o [andar](campaign-floors.md) (`requireFloor`, com a cena informada em `X-Scene`), o ator e o vínculo. `group` aceita `move`, `duplicate`, `paste` e `delete`, com referências `{type,id,revision}` e `delta` apenas para mover e colar. O servidor gera os IDs e lê as origens. Uma revisão vencida invalida o conjunto. A duplicação mantém o vínculo do token e atribui a autoria dos desenhos novos ao participante.

Exige `campaigns.play`, campanha ativa e vínculo vigente. Poderes de mestre exigem proprietário e papel `owner`. Jogador pode editar desenhos próprios, mover quando `canMove` e enquadrar quando `canFrame`. Apenas o mestre cria, duplica e exclui tokens. Mutações e reversões validam o grupo completo antes de gravar. A transação MongoDB disputa `campaign.revision`, atualiza cada coleção afetada uma vez e grava a operação. Auditoria e sincronização seguem a confirmação.

`campaign_table_operations` indexa UUID por campanha. `campaign_table_operation_changes` guarda antes/depois por objeto apenas no servidor. As 50 operações reversíveis de cada participante e publicação preservam os dados necessários à restauração, inclusive referências de imagens. Desfazer/refazer exige UUID próprio e o UUID do topo esperado. Comparam-se os campos alterados; conflito mantém o topo. Nova edição encerra refazer. Republicação encerra a pilha anterior, duplicação começa vazia e exclusão remove os registros da cena. O histórico começa na implantação. `TokenOps` continua atendendo rascunhos e dados legados.

`TableSession` recupera confirmação perdida em `GET …/table/operations/[operationId]` e repete com o mesmo UUID quando necessário. `PendingMoves` preserva movimentos independentes; o editor bloqueia histórico e grupos enquanto aguarda confirmações. Desenhos entram em Yjs após o commit. Os quadros de tokens, o topo de histórico e os dados da área de transferência têm escopos distintos; nunca envie cópia ou estados anteriores por Awareness.
