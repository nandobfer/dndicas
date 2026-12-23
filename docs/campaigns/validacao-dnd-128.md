# Validação da DND-128: estruturação da campanha

Conferência no Chromium, com as telas e as rotas reais sobre um MongoDB descartável em memória. A sessão, o storage e os eventos eram
simulados, e **a IA também**: as respostas vinham prontas. Nenhum dado, chave ou serviço de verdade foi usado.

Cenário: um livro (o Duque Varn governa Ravena), uma nota do mestre (ele morreu há dez anos) e duas fichas "Mira" já no mundo.

## Conferido

| O que | Resultado |
|---|---|
| Configurar e começar | Mostra os pedidos previstos; sem preço, diz que não há como estimar |
| Andamento, falha no meio e retomada | Mostra a etapa; "Tentar de novo" termina a proposta |
| História, linha do tempo, elenco e decisões | Cada trecho com a origem; a contradição do duque aparece com os dois lados |
| Origem | O marco abre a página citada, com o trecho destacado, e "Voltar à proposta" cai no mesmo item |
| Homônimos | As duas "Mira" se distinguem pelo começo do texto |
| Aprovar um marco | A janela lista o capítulo, o arco, o local e o NPC que vão junto |
| Aprovar tudo | Plano e mundo recebem os itens, com links e relações |
| Jogador | 403 na proposta, no plano, no mundo e nos materiais; diário vazio e nenhum evento |
| Texto não salvo | Continua ao trocar de área; em duas janelas, o primeiro salvar é recusado com aviso |
| Material com versão nova | Avisa, e a atualização mantém o que o mestre editou |
| Concluir revisão | Explica o plano original e o que continua para revisar |
| Identificar nomes | Separa homônimos, conhecidos e novos; só o escolhido virou link |
| Celular (390 px, toque, movimento reduzido) | Sem rolagem lateral nas quatro abas e no painel |

## Corrigido durante a conferência

- Homônimos apareciam iguais na escolha: agora mostram um trecho do registro.
- Na ficha de uma "Mira", o nome dela era ligado sozinho à outra: agora o mestre escolhe.
- Capítulos e marcos aprovados chegavam ao plano como "Sugerido": agora chegam como "Preparado".
- Em duas janelas, salvar logo depois da outra passava por cima dela sem que desse para ver o aviso.
- A aba "Decisões" ficava cortada no celular.

## Corrigido depois da revisão independente

Coberto por testes automáticos, sem nova conferência no navegador:

- Edição feita em outra janela no meio de uma aprovação entrava sem confirmação.
- Texto grande demais criava a ficha vazia e travava as próximas aprovações. Agora é recusado antes de criar.
- Aprovação interrompida não deixava auditoria do que já tinha entrado.
- Aprovar o destino de uma alternativa mudava um marco que já tinha acontecido.
- Atualização que exigia um marco novo perdia a dependência.
- Homônimo criado depois não derrubava o vínculo automático.
- Link da história podia apontar para outra pessoa do elenco.
- No modo Fiel, uma invenção com citação sem relação passava como "Do material".
- Duas pessoas de mesmo nome no mesmo texto recebiam o mesmo link.
- Concluir a revisão só com a história não guardava o plano original.
- O gasto de rodadas anteriores aparecia como se fosse da etapa atual.
- No modo Fiel, uma contradição podia mostrar um fato que a citação não sustenta.
- Outro livro com a mesma frase podia confirmar, no modo Fiel, o lado escolhido de uma contradição que a fonte dele não sustenta.
- Juntar um livro a outro fazia a conferência do modo Fiel perder o texto em volta da citação, e a escolha do mestre podia cair.
- Um link opcional que não cabia desfazia a aprovação de uma ficha antiga ou estourava o limite da história.
- Apagada uma de duas citações iguais, a escolha feita para ela podia ir para a outra pessoa.

## Falta conferir

- Se a conferência do modo Fiel acerta com um modelo real: ela é outra leitura da IA, testada aqui só com respostas prontas.

- **Qualidade do texto, tempo e custo com um modelo real.** Pede autorização, por ser cobrado. Antes, ligue o "Estruturador de campanhas"
  em Integrações › Agentes e escolha um modelo de contexto longo.
- Um livro longo de verdade, com páginas lidas por OCR.
- O fluxo com login real, em um ambiente publicado.
