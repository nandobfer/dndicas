# Validação da DND-131: Escudo do Mestre

Conferência no Chromium, com a mesa e as rotas reais sobre um MongoDB descartável. Login, storage e eventos eram simulados. Nenhum dado,
chave ou serviço de verdade foi usado.

Cenário: uma sessão com três cenas, uma delas ligada a uma cena da mesa, uma NPC da campanha ("Mira"), um encontro e duas pistas.

## Conferido

| O que | Resultado |
|---|---|
| Abrir o escudo sem partida | Mostra a próxima sessão e avisa que é só consulta |
| Começar a partida | Aparece "em andamento"; a mesa continua sem cena e sem gravação |
| Pôr uma cena em jogo | Vira "Em jogo" no escudo; a mesa não muda |
| Publicar na mesa | Pede confirmação; "Voltar" não muda nada e "Publicar" troca a cena da mesa |
| Registrar um fato citando Mira com `@` e Ctrl+Enter | Fica no Registro, ligado à cena em jogo |
| Marcar uma pista | "1 de 2 descobertas" |
| Derrubar o envio, mudar de cena e adiar | "Aguardando conexão: 2 alterações por salvar" |
| Recarregar a página ainda sem conexão e religar | As duas alterações voltam, são enviadas e conferem no servidor |
| Encerrar | Pede confirmação; a partida fica só para leitura |
| Jogador | Sem o botão, e a API responde 403 |
| Celular (390 px, com toque) | O escudo abre pelo "Mais" e ocupa a área acima do dock; ler, começar e registrar funcionam |

## Corrigido durante a conferência

- Os nomes das abas e do seletor "Fato / Anotação" eram cortados na janela estreita.
- Registrar deixava o campo aberto, cobrindo a cena. Agora ele recolhe e, ao abrir, o cursor já está no texto.
- No celular, a barra do editor ocupava quase todo o espaço de escrita.
- O ícone de Encerrar parecia uma caixa de seleção.

## Coberto só por testes automatizados

- Vínculo com a gravação nas duas ordens e duas janelas mudando a mesma anotação.
- Versão usada depois da limpeza das cópias, da edição do roteiro e da saída da sessão do plano.
- Recusa de ex-mestre, administrador e simulação de usuário.

## Falta conferir

- Uso com login e campanha reais, em um ambiente publicado, com voz, gravação, combate, tokens e apresentação de imagem.
- Celular de verdade, Safari e leitor de tela.
