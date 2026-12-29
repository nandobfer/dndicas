# DND-198 — validação das janelas destacadas

## O que já foi verificado (29/12/2026, servidor Linux)

- Políticas em Rust: autorização de abertura, monitores e escala, organização salva, saída com auxiliares, diagnóstico e contrato.
- Vitest, com o aplicativo simulado: destacar e voltar sem remontar, falha na abertura, fechamento com pergunta, restauração, saída, repasse de quadros, fichas simultâneas, Diário e item sem acesso. Desde a revisão: pergunta ao fechar o Diário e a ficha com rascunho, ficha que espera a cena nova, redefinir durante a abertura, **Ver como jogador** com diálogo aberto, item recusado durante essa visão, redefinir com restauração pendente, dicas na janela certa e contagem de conexões.

**`platform/auxiliary.rs` e as mudanças em `platform/windows.rs` ainda não foram compiladas.** Elas dependem do Windows, e a primeira compilação ocorre no workflow **Dndicas Desktop (Windows)**. Nenhum resultado acima é evidência de aparelho real.

## O que o GitHub Actions confere

Além das políticas e da compilação, `verify-app-update.mjs` termina com uma janela auxiliar no aplicativo instalado: endereço sem autorização e autorização repetida não abrem nada; um campo preenchido vai e volta com o texto e os eventos; a auxiliar desenha e não alcança os comandos nativos; e a organização é guardada. O resultado fica em `janelas`, no relatório. **Ainda não foi executado.** A máquina tem um monitor só: escala e múltiplos monitores dependem do roteiro abaixo.

## Roteiro no Windows

Dois monitores, de preferência com escalas diferentes (100% e 150%). O site aberto pelo aplicativo precisa ter esta entrega.

| # | Passo | Esperado | Resultado |
|---|---|---|---|
| 1 | Destacar uma ficha no meio de uma digitação e levá-la ao outro monitor | O texto continua, sem recarregar; nitidez certa na outra escala | Pendente |
| 2 | Destacar Diário, Preparação, Escudo e duas fichas | Cada um na sua janela; a mesa continua com um mapa e uma conexão | Pendente |
| 3 | Em cada janela: menus, seletores, dicas, diálogos, Tab, Esc e editor de texto com menções | Abrem na própria janela, no lugar certo, e o foco volta | Pendente |
| 4 | Arrastar e redimensionar cartões e a linha do tempo numa janela destacada | O gesto segue o ponteiro e termina ao soltar fora dela | Pendente |
| 5 | Arrastar ficha de NPC de uma janela destacada para o mapa | Registrar o comportamento; a alternativa é reintegrar | Pendente |
| 6 | Minimizar a principal por 6 min e editar uma ficha destacada | Animações e salvamento automático continuam | Pendente |
| 7 | **Reintegrar à mesa** e fechar pelo X e por Alt+F4 | Volta com tudo; fechar pergunta se houver alteração | Pendente |
| 8 | Fechar o aplicativo com alteração não salva numa auxiliar | Salva sozinho ou pergunta; cancelar mantém tudo aberto | Pendente |
| 9 | Fechar e abrir a mesa | As janelas voltam ao monitor, posição, tamanho, zoom e ordem | Pendente |
| 10 | Desligar o segundo monitor e abrir a mesa | As janelas aparecem inteiras no monitor restante | Pendente |
| 11 | Monitor à esquerda ou acima do principal, e barra de tarefas em outra borda | Posição mantida, sem ficar sob a barra | Pendente |
| 12 | Trocar a escala com janelas abertas | O tamanho se ajusta e nada sai da tela | Pendente |
| 13 | Tirar do jogador o acesso a uma ficha destacada | Conteúdo e título somem na hora, sem reaparecer | Pendente |
| 14 | **Ver como jogador** com Escudo e Preparação destacados e **Apresentar imagem** aberto no Escudo; usar a mesa e sair | Nenhum conteúdo do mestre fica à vista, nem o diálogo, e a mesa responde; ao sair, as janelas e o diálogo voltam como estavam | Pendente |
| 15 | Entrar com outra conta no mesmo computador | A organização da outra conta não é usada | Pendente |
| 16 | Queda e volta da rede com janelas destacadas | A mesa reconecta uma vez; as janelas continuam ou esperam | Pendente |
| 17 | Recarregar a página principal | As auxiliares fecham e voltam com a mesa | Pendente |
| 18 | **Atualizar agora** com uma alteração numa auxiliar | A atualização é adiada | Pendente |
| 19 | Anotar no Diagnóstico a memória e as conexões com 0, 1, 2 e 3 janelas | Números registrados aqui | Pendente |
| 20 | Publicar outra cena com uma ficha destacada e rascunho por salvar | A janela espera e volta com o rascunho | Pendente |
| 21 | A mesma mesa no navegador | Nenhum botão novo nem mudança | Pendente |
