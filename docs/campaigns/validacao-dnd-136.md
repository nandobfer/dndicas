# Validação da DND-136: preparação do lugar das cenas

Conferência no Chromium, com as telas e as rotas reais sobre um MongoDB descartável. A sessão, o storage e os eventos eram simulados, e **a
IA também**: as respostas vinham prontas. Nenhum dado, chave ou serviço de verdade foi usado.

Cenário: uma sessão com três cenas, um livro em PDF com um mapa (salas numeradas e uma porta secreta), um mapa já na campanha e uma ilustração
na biblioteca.

## Conferido

| O que | Resultado |
|---|---|
| Preparar as cenas em lote, com conferência por IA | Mostra o custo antes e só começa com a autorização |
| Usar a página do livro e recortar com o mouse | A página abre no recorte e a imagem é salva |
| Fechar e abrir de novo | A janela volta à etapa em que parou |
| Usar o mapa da campanha e cobrir a porta secreta | A imagem salva sai sem a porta, e a lista marca o segredo como "Coberto" |
| Armazenamento fora do ar ao salvar | Só a imagem falha, com o motivo; "Tentar de novo" termina sem refazer a origem |
| Criar a cena | Fica ligada ao roteiro e em preparação |
| Prévia com paredes no rascunho | A visão para nas paredes, e o teste de passagem avisa que o caminho está bloqueado |
| Grade, paredes e luz, Battlemaps e detecção | Cada editor abre a partir da janela |
| Só ambientação | A ilustração é ligada ao roteiro sem criar cena |
| Ativar uma cena "Só mestre" | O botão só libera depois de marcar "Mostrar aos jogadores mesmo assim" |
| Jogador | 403 na lista e na imagem de origem |
| Celular (390 px), com toque | As cinco etapas abrem, sem rolagem lateral |

## Corrigido durante a conferência

- Um segredo já coberto continuava com o botão "Cobrir", e cada clique somava outra cobertura igual. Agora aparece "Coberto" ou "Fora do recorte".
- No celular, o texto de um segredo ficava com uma letra por linha.
- Se a consulta dos lugares falhava, o roteiro não dizia nada. Agora oferece nova tentativa.
- A imagem de ambientação dizia para publicar em Cenas; o lugar certo é a Biblioteca ou o Escudo.

## Falta conferir

- O acerto e o custo da conferência com um modelo de verdade.
- Livros reais: PDFs grandes, digitalizados ou com proteção.
- Uso com login e campanha reais, em um ambiente publicado, com jogadores conectados.
- Celular de verdade, Safari e leitor de tela.
