# Validação da DND-142: conhecimento por jogador e linha do tempo

Conferência em 24/12/2026, no Chromium do Playwright, em 1366 × 850 e 390 × 844 (toque). O laboratório usou as rotas reais da API com MongoDB em
memória, com três contas ao mesmo tempo: mestre, Ana e Bruno. Conta, Pusher e armazenamento foram simulados.

Cenário: Ana e Bruno veem a NPC Mirella. Só Ana sabe da traição e só ela vê o Culto do Corvo. O grupo todo recebeu um rumor falso. Há um
acontecimento só do mestre, um que ainda não aconteceu e um apelido secreto.

## Conferido

| Caso | Resultado |
|---|---|
| O mesmo cartão para Ana e para Bruno | Ana lê a traição, como e quando descobriu; Bruno só lê o rumor |
| Resposta crua de Bruno em resumo, entradas, cronologia, galeria, `@`, busca, prévia e épocas | Sem a traição, a facção, o apelido secreto, o acontecimento oculto, a verdade ou a ordem |
| Registro do mestre pedido por Bruno (`…/knowledge`) | 404 |
| Cronologia de cada pessoa | Por sessão; o que ainda não aconteceu não aparece para os jogadores, nem o título que o mestre deu à sessão |
| Mestre escreve um apelido secreto na informação | A conferência avisa, e Bruno recebe `[oculto]` |
| Revelar com Bruno conectado | Apareceu sem recarregar, com o aviso "Há algo novo no seu diário." |
| "Ver como Ana" | O cartão ficou idêntico ao que Ana lê |
| Retirar de Ana com a releitura dela falhando (503) | O texto antigo saiu da tela, sem dizer o que saiu |
| Celular, para jogador e mestre | Sem rolagem lateral |

## Não conferido

- Correções da revisão feitas depois desta conferência (nome revelado que não muda sozinho, nomes na época, descobertas de algo futuro, análise
  despublicada com a Cronologia aberta, retirar uma pessoa do grupo, entidades na lista compacta e jogador sem permissão): só nos testes automatizados.
- "Contar no diário" no Escudo e a revelação de identidade: só nos testes automatizados.
- Agente Opex com modelo real (chamada paga): só nos testes automatizados, com o modelo simulado.
- Aparelho físico, Safari e Firefox.
- Campanha com centenas de sessões ou informações.
- Armazenamento e tempo real de produção.
