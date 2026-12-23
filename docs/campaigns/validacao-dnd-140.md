# Validação da DND-140: Atlas da campanha

Conferência em 23/12/2026, no Chromium do Playwright, em 1366 × 850 e 390 × 844 (toque). O laboratório usou as rotas reais da API com MongoDB em
memória; armazenamento, Pusher e conta foram simulados. Os quatro mapas (região, cidade, taverna e porão) foram desenhados para o teste.

## Conferido

| Caso | Resultado |
|---|---|
| Região → cidade → taverna → porão, pelo mapa e pela lista | Passou |
| Voltar pela trilha devolve o mesmo centro e zoom; o voltar do navegador desfaz a navegação | Passou |
| Aproximar com a roda sobre a cidade oferece "Entrar em Vallaki"; afastar oferece "Voltar a Baróvia" | Passou |
| Criar no porão uma cena com mapa calibrado e abri-la para preparar | Passou: nenhuma cena publicada, e o único pedido de escrita foi o da criação |
| Criar um lugar e tocar no mapa para marcá-lo, no celular | Passou |
| Desenhar uma área com o mouse e revelá-la | Passou: apareceu para o jogador conectado sem recarregar |
| Jogador: castelo, porão e itinerário secretos | Ausentes da tela e do JSON da leitura principal (ids, imagem do mestre e cenas) |
| "Ver como jogador" | Mostrou só o que é daquele jogador |
| Celular sem rolagem lateral, para mestre e jogador | Passou |

## Corrigido durante a conferência

- Os números de duas rotas na mesma parada ficavam um sobre o outro e atrás do selo de mapa interno.
- O rótulo solto cobria o nome de um ponto vizinho.
- "Quem vê" tinha letra de 8 px.
- No celular, o cartão e a barra de desenho deixavam o conteúdo fora da tela, e o cartão cobria a Lista.
- `scrollIntoView` devolve uma `Promise` no Chromium atual e derrubava a tela ao sair do desenho.

## Não conferido

- Aparelho físico, Safari e Firefox.
- Atlas com centenas de pontos em celular modesto.
- Tokens no editor de cena: a rota deles não estava no laboratório.
- Armazenamento e tempo real de produção.
