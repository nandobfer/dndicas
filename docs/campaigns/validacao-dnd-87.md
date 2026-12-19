# DND-87 · validação de cenas e mesa

## Ambiente reproduzível

`dev/campaign-maps/table.cjs` usa o laboratório em loopback da DND-86. Execute `node dev/campaign-maps/table.cjs` com Chromium do Playwright e `s3rver` disponíveis (nesta máquina, `LD_LIBRARY_PATH=/tmp/opencode/d86libs/usr/lib/x86_64-linux-gnu` e `NODE_PATH=/tmp/opencode/d86-s3/node_modules`). O roteiro sobrescreve os JPGs em `docs/campaigns/dnd-87/`.

Três contextos isolados do Chromium: Lia, mestre (1366 × 768); Rui (1920 × 1080); Ada (980 × 720). A campanha e os três membros são criados no MongoMemoryReplSet. O roteiro envia e calibra dois PNGs de 1600 × 1000 via handlers da aplicação e storage S3 descartável. Executa o componente `CampaignPage`, Canvas e janelas Glass. O laboratório injeta as identidades, o cadastro dos perfis, o resumo do lobby e a navegação. Usa SSE local como transporte de eventos e simula a consulta ao broker. Não requer banco, chaves ou usuários de produção.

## Evidências

| Cenário | Resultado observado |
| --- | --- |
| Preparação simultânea | [Lia](dnd-87/preparo-0.jpg) prepara Cripta, minimiza e restaura a janela com o nome preservado. [Rui](dnd-87/preparo-1.jpg) e [Ada](dnd-87/preparo-2.jpg) mantêm Entrada com zoom independente. |
| Troca confirmada | Os três contextos abrem a imagem de Cripta: [mestre](dnd-87/ativa-0.jpg), [jogador 1](dnd-87/ativa-1.jpg), [jogador 2](dnd-87/ativa-2.jpg). |
| Conflito | Outra requisição do mestre salva Entrada norte; a gravação da revisão antiga recebe [409 com o rascunho Entrada sul preservado](dnd-87/conflito.jpg). |
| Entrada livre | [Mestre no lobby](dnd-87/lobby.jpg); depois de fechar a página do mestre, o jogador volta ao lobby e [reentra na mesa](dnd-87/sem-mestre.jpg). |
| Reconexão | Rui [mantém a imagem durante a queda](dnd-87/offline.jpg). Após nova publicação e retorno da rede, [recupera Entrada norte](dnd-87/retorno.jpg). |
| Revogação | Remoção pelo serviço de membros; o roteador de teste [registra o redirecionamento](dnd-87/remocao.jpg). A leitura de mesa do removido retorna 404. |
| Ergonomia | [390 × 844](dnd-87/mobile.jpg); escala CSS [80%](dnd-87/zoom-80.jpg), [100%](dnd-87/zoom-100.jpg), [125%](dnd-87/zoom-125.jpg) e [150%](dnd-87/zoom-150.jpg). |
| Exclusão sem evento | O laboratório suspende o transporte de eventos e o mestre exclui a ativa. A consulta periódica recupera a [mesa vazia](dnd-87/vazia.jpg) sem recarregar. |

Na execução final, a partir do clique de confirmação, os três títulos atualizaram em 586 ms e as três imagens decodificaram em 887 ms. Em duas execuções anteriores, o tempo até as três imagens variou de 398 ms a 2.114 ms. A medição inclui o acionamento pelo Playwright e a espera pelos elementos. Não mede latência de produção nem taxa de quadros.

Na revisão das capturas, a restauração da janela chegou a exibir o bitmap de 1 × 1 da janela oculta. O observador agora ignora dimensões nulas e o teste de interação confirma que a câmera e o desenho são preservados. As capturas esperam um Canvas com resolução pelo menos igual à área visível, com DPR 1 no laboratório.

## Limites da validação

Ficam para uma prévia integrada: login com três contas reais e retorno por Auth.js, entrega via Soketi, presença em várias abas reais, zoom nativo do navegador, recarga do aplicativo inteiro offline e conflito com duas janelas completas do mestre. O roteiro usa uma segunda requisição para a disputa. Duplicação, fixação da versão após arquivamento, reenvio concorrente, rollback, autorização de canais e cancelamento do stream durante revogação são cobertos em Vitest.
