# Validação da DND-144: Agente Opex contextual e improviso na partida

Conferência em 24/12/2026, no Chromium do Playwright, em 1366 × 850 e 390 × 844 (toque). O laboratório usou as rotas reais da API com MongoDB em
memória. Conta, Pusher e armazenamento foram simulados, e **o modelo de IA também**: ele devolvia sempre a mesma loja, então a conferência prova o
caminho, não a qualidade do que um modelo real escreve.

Cenário: partida aberta na cena "Portão". O mestre pede uma loja não planejada, com dono, estoque e um rumor ligados à cidade de Vallaki. O diário
já tinha um NPC chamado Bram Coruja.

## Conferido

| Caso | Resultado |
|---|---|
| **Improvisar** na cena, com orientação | Abriu o chat que já existe e enviou o pedido; o modelo recebeu a sessão e a cena certas |
| Cartão da resposta | Dono, loja, estoque em tabela, rumor, segredos marcados "Só para o mestre" e links para Vallaki e para o Goblin do catálogo |
| Editar o preço de um item e salvar | O cartão mostrou o preço novo, sem chamar o modelo |
| Incorporar | Sugeriu usar o Bram Coruja que já existia, criou a loja e a pista, e não repetiu o NPC |
| Escudo depois de incorporar | O encontro novo apareceu na cena em jogo, sem recarregar |
| Seletor de cena dentro do chat | Abriu acima do chat |
| Celular: menu, cartão e edição | Sem rolagem lateral; o botão de pedir não fica atrás do rodapé do Escudo |
| Jogador na mesma mesa | Sem Escudo e sem **Improvisar** |
| Erros no console, mestre no desktop e no celular | Nenhum |

## Só nos testes automatizados

- Confirmação aberta na campanha A e decidida na B, perda de permissão ou vínculo, simulação de usuário e campanha arquivada.
- O que foi dito em A não chega ao modelo em B.
- Incorporar duas vezes ao mesmo tempo, falha no meio da gravação, homônimos em empate e roteiro com outra mudança pendente.
- Correções da revisão: pedido, anexo e título de A com B aberta; diário alterado entre a confirmação e o clique; texto que se perderia só no
  mundo; edição salva com o chat fechado; título antigo sem origem; anexo com o acesso perdido; dois pedidos esperando em
  campanhas diferentes; texto digitado em uma campanha com outra aberta. Foram feitas depois da conferência no navegador e **não foram repetidas nele**.
- Dificuldade calculada: no laboratório os personagens não tinham ficha, e o cartão disse que não dava para calcular.

## Não conferido

- Agente Opex com modelo real (chamada paga, depende de autorização). Um modelo mais fraco pode errar o formato; a ferramenta responde com o campo a
  corrigir.
- Aparelho físico, Safari e Firefox.
- Tempo real e armazenamento de produção.
