# DND-148 · Janelas e popovers da mesa no padrão da janela do token

## Inventário de controles

Mudou a organização e a aparência. API, permissões, regras de jogo e o que o servidor envia a cada pessoa continuam iguais. A coluna **Continua** lista o que já existia e foi conferido no código novo.

| Tela | Continua | Organização nova | Mestre | Jogador |
|---|---|---|---|---|
| **Som** | Tocar, Pausar, Retomar, Parar, Repetir e volume por canal; ouvir nesta aba; Ativar som; Tentar novamente; volume e mudo pessoais de três tipos; abaixar na fala; busca, tipo, categoria e Limpar filtros; envio, edição e exclusão; Disparar | Volume da mesa fixo no topo → Só para você (recolhível) → abas Acervo, Da campanha e Efeitos | Tudo | Estado dos canais, sem o nome privado da faixa, e o próprio volume |
| **Testes** | Todos e cada personagem; tipo; vantagem; visibilidade explicada; modificadores; CD e mostrar CD; motivo; cancelar um ou os pendentes | Abas Novo teste e Em andamento. No formulário: Quem vai rolar → Qual teste → Vantagem e visibilidade → Opcionais, com Pedir teste sempre à vista | Tudo | Não abre |
| **Pedido de teste** | Rolar, Fechar, Mostrar e Recolher; parcelas; CD só quando liberada; teste às cegas | Mesmo canto, com a linguagem das janelas | — | Responde |
| **Combate** | Montar, iniciar, turnos, rodadas, Rolar pendentes, Ordenar, Encerrar; iniciativa editável; arrastar, subir e descer; abrir, rolar, adicionar, remover e buscar; Abrir preparação | Faixa da vez fixa no topo; um cartão por combatente; ações menos usadas em **Ações de {nome}** | Tudo | Ordem pública e as próprias ações. A faixa só mostra o que o servidor já enviava |
| **Fichas** | Abas Personagens e NPCs, busca e ações | Mesmos cartões do Combate | Tudo | As fichas liberadas |
| **Ficha aberta pela mesa** | Dano, Cura, atuais, máximo e temporários; condições; concentração; destino; modo; iniciativa e salvaguardas do NPC | Barra da mesa em Ajustar PV, Condições e concentração, e Rolagens. A ficha em si não mudou | Tudo | A própria ficha |
| **Biblioteca** | Seções, envio, Gerar com IA, busca, tipo, origem, ordem, páginas, prévia, Ampliar, Apresentar, Gerenciar acesso, Renomear, Excluir, Posicionar na mesa | Filtros compactos; estados de carga, vazio e erro comuns | Tudo | Os próprios retratos e o que foi compartilhado |
| **Apresentar e visualizador** | Título, todos ou selecionados, salvar, apresentar de novo, revogar; zoom | Grupos, e confirmação do app no lugar de `window.confirm`; zoom com nomes acessíveis | Apresenta | Vê |
| **Gravação** | Iniciar, Pausar, Retomar, Marcar momento, Encerrar; sessões gravadas, páginas e Abrir sessão | Estado e tempo em destaque → ações → sessões. Iniciar não fecha mais a janela, e ela abre mesmo sem a primeira resposta do servidor, com Tentar novamente na falha | Tudo | Consulta |
| **Chamada** | Microfone, câmera, saída, Somente áudio, Push-to-talk, Reorganizar vídeos | Dispositivos → Como participar → Participantes | Tudo e silenciar o microfone de alguém | Tudo, menos silenciar o microfone de alguém |
| **Menu do participante** | Volume, Silenciar para mim, Mover para o início | Ações com ícone; a do mestre separada | Com a ação do mestre | Sem ela |
| **Histórico de rolagens** | Fechar, Esc, Tentar novamente, Carregar anteriores | Moldura comum à direita do mapa | Igual | Igual |
| **Dados** | d4 a d100, contagem, limite de 20; nome, valor, sinal, valores prontos, Esc e Enter | Mesmo lugar. Os sete dados ficam sempre à vista, em uma fila ou duas, sem rolagem lateral; campos comuns no modificador | Igual | Igual |
| **Iluminação** | Nível, intensidade, cor, visão compartilhada, névoa manual, exploração, Ver como, luz invisível, fontes | Luz ambiente → Visão dos jogadores → Névoa de guerra → Fontes na cena, com Descartar e Aplicar no rodapé. Aplicar mantém o painel aberto | Tudo | Não abre |
| **Névoa** | De quem, revelar e ocultar, formato, raio, Concluir polígono, reiniciar para quem | Edição manual → Reiniciar exploração, separado | Tudo | Não abre |
| **Paredes** | Cinco modos, portas pelos jogadores, aberta, trancada e secreta, posição e largura do vão, Desfazer, Refazer, Remover, paredes do battlemap | Ferramenta → Propriedades da porta → Permissões → Battlemap | Tudo | Só opera portas conhecidas |
| **Desenho, texto e nota** | Formas e atalhos, oito cores e cor livre, espessura, opacidade, preenchimento, tamanho do texto, encaixe | Forma → Aparência → Encaixe. Espessura e opacidade têm ajuste rápido e campo de valor exato | Igual | Igual |
| **Editor de texto e nota no mapa** | Texto simples até 2.000 caracteres, Salvar texto, Cancelar, Ctrl+Enter, Esc, foco inicial | Moldura comum dos painéis, com título, contagem e ações no rodapé, no mesmo lugar do mapa | Igual | Igual |
| **Edição de desenhos** | Lista, todos os campos, rotação, Reduzir, Ampliar, Editar texto, Remover, limpar | Lista → Aparência → Ações, com as limpezas separadas | Limpa os de todos | Limpa os próprios |
| **Medição** | Tipos, manter como desenho, abertura, alcance, largura, encaixe | Tipo → Dimensões → Resultado → Encaixe | Igual | Igual |
| **Camadas e biblioteca de tokens** | Camadas, Oculto, Bloqueado, Sem vínculo; quatro origens, busca, arrastar, envio | Um grupo por camada; origens em abas com ícone | Vê a camada Mestre | Não recebe a camada Mestre; não abre a biblioteca |

## O que foi exercitado

Em 22/12/2026, com Chromium real, banco e armazenamento descartáveis e um Hocuspocus próprio do laboratório. Identidade, Pusher e as sessões gravadas são simulados.

O roteiro `--windows` abre cada janela como mestre e como jogador, em 1366×768 e em 390×844 com toque, tira a captura e mede a tela. Foram 90 combinações de janela, papel e tela, e todas abriram.

| Medida (fora do bloco da ficha) | Antes | Depois |
|---|---|---|
| Controles sem nome acessível | 96 | 0 |
| Controles fora da tela | 34 | 0 |
| Conteúdo mais largo que a janela | 1 | 0 |
| Alvos de toque menores que 44 px | 3 | 0 |
| Rótulos de aba cortados | não medido | 0 |
| Rodapé que sai da vista ao rolar | não medido | 0 |

Os números de antes são um piso: dez combinações não abriram naquela rodada, por falha do roteiro ou porque o controle não existe naquele caso. Por isso as capturas de antes de Névoa e Edição de desenhos no celular mostram a mesa sem o painel. As de Dados no desktop e do editor de texto foram tiradas depois, ainda com o código antigo dos dois, e não entram nos números de antes.

Capturas: [antes](dnd-148/antes) · [depois](dnd-148/depois). Números: [antes](dnd-148/antes/medidas.json) · [depois](dnd-148/depois/medidas.json).

### Roteiros funcionais

Todos terminaram sem falha nesta branch, no mesmo laboratório. Depois das correções da revisão foram repetidos, também sem falha, menos `--sound`: a janela de Som não mudou nessas correções, e ficou coberta só pelos testes de tela.

| Roteiro | O que confirma |
|---|---|
| `--combat` | Iniciativa, turnos, dano, PV, condições, encerramento e perda de acesso à ficha |
| `--checks` | Pedido, resposta em duas abas, teste às cegas, CD fora do que o jogador recebe, telas estreitas |
| `--sound` | Canais independentes, janela fechada sem cortar o som, biblioteca, efeitos, troca de cena, dois aparelhos e troca entre Som e Preparação |
| `--vision` | Ambiente, visão compartilhada, Ver como e portas |
| `--barriers` | Paredes, portas, vão, rascunho e porta secreta fora do que o jogador recebe |
| `--editor` | Medição, desenho, seleção, desfazer e ferramentas em tela estreita |
| `--dice` | Composição, modificador, histórico e larguras de 360 a 460 px |
| `--media` | Envio, geração, retrato, apresentar, gerenciar acesso e revogar com a confirmação nova |
| `--touch` | Celular e tablet: dock, teclado virtual, áreas seguras e chamada |

Os oito primeiros precisaram de ajuste. Parte foi por esta mudança: controles que trocaram de nome ou de lugar. O resto já estava desatualizado: na `main`, `--combat`, `--barriers`, `--sound`, `--editor` e `--media` param nos mesmos pontos, e `--checks` e `--dice` não acham a barra de dados, que hoje começa recolhida.

Alguns limites de tempo dos roteiros oscilam com a máquina carregada. `--media` falhou duas vezes, porque uma geração simulada ainda não tinha terminado, e passou na seguinte sem alteração. Em `--editor`, dois cliques foram descidos em 5 px: o aviso de falha da gravação, agora maior no cabeçalho do laboratório, desceu a borda do mapa em 2 px.

No `--sound`, o acervo foi trocado por tons sintéticos com a duração do catálogo, e o `ffprobe` por um leitor de WAV. As faixas reais e a conferência de MP3 e M4A não foram exercitadas aqui.

## Defeitos achados pelo navegador e corrigidos

- O rodapé de Testes não ficava preso à base, porque estava dentro de uma `div` da altura dele.
- As abas do Som cortavam o texto no celular. Com três abas em janela estreita, o ícone sai.
- O rótulo de cor encostava nas amostras em Iluminação.
- **Abrir sessão** tinha 32 px de altura no toque.
- "Retângulo" quebrava no meio da palavra no painel de Névoa do celular.

## Correções da revisão

- A iniciativa confirmada durante outro comando sai com o valor confirmado, mesmo que o texto mude na espera.
- Em Iluminação, desfazer uma mudança tira o campo do rascunho, e ele volta a acompanhar o que outra aba aplicar.
- Espessura e opacidade voltaram a aceitar valores entre os passos do controle, como 2,5 px e 33%.
- Os painéis do mapa saem com transição, sem foco nem clique. Ao perder o acesso, somem na hora.
- O editor de texto do mapa e o seletor de dados entraram no padrão comum e no roteiro de capturas.
- A janela de Gravação abre durante a consulta e na falha, com nova tentativa.
- A janela do token recuperou a cor de erro e o rótulo sem clique originais.
- O indicador de Carregar anteriores para de girar com movimento reduzido.
- No celular, o botão **Opções** fecha o painel da ferramenta com transição, sem trocar de ferramenta nem perder o que foi digitado.
- Quando Aplicar a iluminação é recusado, o que mudou durante o envio continua no rascunho, mesmo que outro campo seja editado ou o envio seja recusado de novo antes de a atualização chegar.

A saída animada e os dois estados do movimento reduzido são verificados em `tests/frontend/campaigns/table-panels-motion.test.tsx`; a captura é estática e não os mostra.

O fechamento pelo botão **Opções** também foi medido quadro a quadro no Chromium, em `table-touch.cjs`: 8 quadros intermediários antes de sumir, com o painel montado. Esse roteiro oscilou com a máquina carregada: em quatro execuções alternadas de cada lado, passou uma vez com a correção e uma vez sem ela, e parou em pontos variados.

## Reprodução

Use o laboratório descrito na [DND-106](validacao-dnd-106.md).

```sh
node dev/campaign-maps/table.cjs --windows --fase=depois
node dev/campaign-maps/table.cjs --windows --fase=depois "--so=Névoa,Dados" --telas=celular
```

Na fase `depois`, o roteiro falha se alguma janela não abrir ou se alguma medida da tabela deixar de ser zero.

## Limites

- **Bloco da ficha aberta.** A ficha é o componente compartilhado com as outras telas e ficou fora desta mudança. Ela ainda tem cerca de cem controles sem nome acessível por tela e, no celular, a linha de Exaustão passa da largura. O roteiro só garante que não piorou.
- A emulação usa o Chromium. Safari no iOS, aparelho físico e leitor de tela real não foram validados.
- As capturas da chamada usam mídia sintética.
