# Validação da DND-149: visualização Linha

Conferência no Chromium sem janela, com a tela real da linha do tempo e **dados e respostas da API simulados**. Nenhum banco, chave ou
serviço de verdade foi usado. O roteiro foi repetido depois de juntar a DND-128.

Cenários: uma campanha de 20 itens (três rotas, reencontro no castelo, marco com alternativas e uma volta) e campanhas de 400 e 600 itens.

## Conferido

| O que | Resultado |
|---|---|
| Sessão com cinco cenas: três na prévia, "Ver mais 2", abrir uma cena e fechar | Volta ao mesmo trecho e o foco volta à cena, em 1440 px, 768 px, 390 px com toque e numa área de 520 px, como a janela da mesa |
| Mouse | Passar abre a prévia, dá para entrar nela e sair fecha; a câmera não se mexe |
| Roda e arraste | A roda aproxima sob o ponteiro sem rolar a página; arrastar não abre prévia |
| Toque | A pinça aproxima; o dedo na vertical rola a página e na horizontal move a linha |
| Só teclado | Setas, Enter, Esc, M, + e 0; o foco volta ao ponto depois da prévia e do menu |
| Movimento reduzido | A câmera chega de uma vez |
| Mapa → Lista → Linha | Mantém o item e o trecho |
| Filtro por NPC | O que não combina fica apagado, também os nomes das opções |
| Campanha arquivada | O menu não oferece excluir |
| Navegar | Nenhuma gravação foi enviada |
| Dez rotas paralelas, no mesmo capítulo e em dez capítulos | Todas à vista ao abrir e em "Ajustar à tela", em 1440×900, 1440×600 e 768×1024; no mesmo capítulo, também em 390 px com toque |
| Ponte, floresta e caverna, cada uma em um capítulo | Três rotas independentes; só ponte e floresta chegam ao castelo |
| Tab depois de arrastar para longe do Agora | Entra em um ponto à vista, com a prévia, sem mover a câmera |
| Abrir e fechar o detalhe com deslocamento só vertical | Volta ao mesmo trecho |
| O mesmo em tela estreita, onde o painel tira altura da linha | O ponto aberto fica à vista e fechar volta ao mesmo trecho, em 390, 520 e 768 px, com e sem movimento reduzido, também fechando no meio da animação |
| Prévia de sessão com cinco cenas | As cenas aparecem ligadas na ordem |

Tempo de quadro com 600 itens, em três medições no computador de desenvolvimento:

| Gesto | Mediana | 95% dos quadros até | Pior |
|---|---|---|---|
| Zoom com a roda | 16,7 ms | 16,7 a 33,3 ms | 16,8 a 50,0 ms |
| Arraste, com 57 pontos na tela | 16,7 ms | 16,8 a 33,3 ms | 16,8 a 50,0 ms |

## Corrigido durante a conferência

- Fechar o painel fazia a câmera saltar.
- A volta passava por cima das rotas e se confundia com elas: agora corre por baixo de todas e leva o nome dela.
- A rota mais curta de uma escolha sumia sozinha: agora as rotas se recolhem juntas ou não se recolhem.
- As cenas de uma sessão vivida cortavam o caminho verde.
- O selo Agora sumia em tela estreita, e nomes de opções apareciam cortados até não dizer nada.
- De longe, os trechos dos capítulos se sobrepunham.

Na revisão independente: alternativas em capítulos diferentes ligadas entre si, rotas fora da altura da tela, Tab em ponto fora da
vista, deslocamento vertical não desfeito e cenas sem ligação na prévia.

## Falta conferir

- Celular de verdade e Safari: o toque foi simulado no Chromium.
- Uso com login e campanha reais, em um ambiente publicado, incluindo a janela da mesa com o mapa de combate atrás.
- Leitor de tela: os nomes e estados foram conferidos só nos testes.
