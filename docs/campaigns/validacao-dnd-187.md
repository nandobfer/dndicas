# DND-187 · Pedidos de teste e iniciativa em diálogo central

O funcionamento está em [Testes](../../aicontext/modules/campaign-checks.md#diálogo-do-jogador-dnd-187). Aqui fica o que foi ou não provado.

## O que é simulado e o que falta ver

| Evidência | Origem |
|---|---|
| Fila, estados do botão, foco, teclado, sigilo e reconexão | **Simulada.** Vitest com happy-dom, sala e consulta falsas |
| Rolagem única, cancelamento e sigilo no servidor | Testes de servidor já existentes (DND-104 e DND-184), sem mudança |
| Aparência, desfoque, camadas, telas baixas, toque e leitor de tela | **Pendente.** Não há navegador instalado no servidor. Conferir na prévia |

## Critérios de aceite

Caminhos a partir de `tests/frontend/campaigns/`.

| Critério | Evidência automática |
|---|---|
| Só o destinatário recebe; Esc, clique fora e atalhos não dispensam | `check-request-dialog.test.tsx` |
| Depois de uma queda, nada é reenviado antes de conferir o pedido | `check-request-dialog.test.tsx` |
| Na entrada, a mesa espera pela primeira consulta | `check-request-dialog.test.tsx` |
| Uma solicitação, uma rolagem, inclusive com queda após o envio | `check-request-dialog.test.tsx` |
| Teste, iniciativa e outro teste em sequência; cancelar o atual ou um futuro | `check-queue.test.ts`, `check-request-dialog.test.tsx` |
| A fila avança em segredo, com movimento reduzido e com falha do 3D | Os mesmos e `table-dice-visual-failure.test.tsx` |
| CD, modificadores e resultado ocultos não aparecem | `check-request-dialog.test.tsx`, `checks.test.tsx` |
| Foco preso, teclado e volta do foco; nada em curso vira rolagem | `check-request-dialog.test.tsx` |
| Montagem na mesa e pausa da conexão | `token-workspace.test.tsx` |

## Roteiro da prévia

Com o mestre em uma janela e dois jogadores em outras:

1. Pedir **Percepção** a um jogador, com motivo, vantagem e CD visível. O diálogo aparece no centro só para ele, com o fundo escurecido e desfocado. Conferir a borda animada e o balanço do ícone.
2. Tentar sair: Esc, clique fora, Ctrl+K, atalhos do mapa e recarregar a página. O pedido continua.
3. **Rolar dados**: o diálogo fecha, os dados rolam sobre a mesa e o resultado aparece no canto, sem outro clique.
4. Pedir um teste, uma iniciativa pelo menu do token e outro teste. Conferir "1 de 3", "2 de 3" e "3 de 3", e que o próximo só abre depois que o cartão da rolagem sai.
5. Com três pedidos abertos, cancelar o terceiro e depois o primeiro. A contagem diminui e o segundo aparece na hora, com o aviso.
6. Teste **secreto**: aparece "Resultado enviado ao mestre", sem número. A fila segue.
7. Pedir a iniciativa, ocultar o token e tentar rolar. O diálogo orienta a falar com o mestre. Mostrar o token e rolar de novo; repetir cancelando em **Testes**.
8. Pedir a iniciativa e encerrar o encontro. O diálogo sai.
9. Enquanto o jogador arrasta um token ou a câmera, enviar um pedido. O token volta à origem e nada rola. Repetir no toque, com o dedo na tela, e com Enter ou Espaço pressionado.
10. Desligar a rede antes e logo depois de rolar, por mais de 9 s. Ao voltar, há uma única rolagem no histórico. Com um pedido aberto, bloquear `/table/checks` no navegador e recarregar: a mesa mostra **Tentar novamente** e **Voltar à campanha**, que funciona, e só libera depois da consulta. Em uma entrada normal, nenhum diálogo pisca.
11. Só com o teclado: Tab chega a **Rolar dados**, Enter ou Espaço acionam e o foco volta ao lugar anterior.
12. Com o chat do Opex, uma ficha, um material e um menu abertos: o diálogo fica acima de todos.
13. No celular, em pé e deitado, e em janela baixa no computador: o corpo rola e o botão fica sempre visível.
14. Movimento reduzido no sistema: borda e ícone parados. Qualidade **Média** ou **Baixa**: fundo escurecido, sem desfoque.
15. Leitor de tela: anuncia título, pedido e mudanças do botão.
