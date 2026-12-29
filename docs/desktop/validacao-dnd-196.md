# DND-196 — validação das atualizações

## O que já foi verificado (29/12/2026, servidor Linux)

- Políticas em Rust: canais, manifesto, horários, impedimentos, saída e gravação local. Uma assinatura feita pelo CLI do Tauri foi aceita; pacote adulterado e chave de outro canal foram recusados.
- Vitest: contrato, atividades, central, página de download, manifesto e workflows, com o aplicativo e o GitHub simulados.

**`platform/updater.rs` ainda não foi compilado.** Ele depende do Windows, e a primeira compilação ocorre no workflow **Dndicas Desktop (Windows)**. Nenhum resultado acima é evidência de aparelho real.

## O que o GitHub Actions confere

Duas versões de teste, assinatura, recusas e a atualização de uma para a outra, em duas etapas:

- `verify-update.mjs`: só o instalador, com os argumentos do atualizador, a marca de término e a recusa da volta. Registra se a máquina deixa o instalador reabrir o aplicativo.
- `verify-app-update.mjs`: o aplicativo instalado acha a versão, baixa, confere, faz a pergunta nativa (respondida pelo teste), chama o instalador e, na versão nova, confirma uma única vez e mede a duração. Antes, um site que não confirma o bloqueio precisa adiar a instalação. A reabertura automática é exigida se o passo anterior a observou; se não, o teste confere que `/R` foi pedido ao instalador e abre o aplicativo ele mesmo. O site é uma página de teste e a rede é a da própria máquina. **Ainda não foi executado.**

## Roteiro no Windows

Defina `vars.DESKTOP_TEST_UPDATE_URL`, execute o workflow, abra o pacote criptografado, hospede `atualizacao/` nesse endereço e instale `anterior/`. O site aberto pelo aplicativo precisa ter esta entrega.

| # | Passo | Esperado | Resultado |
|---|---|---|---|
| 1 | Abrir o aplicativo e a área **Atualizações** no menu do usuário | A versão nova é baixada e fica pronta, com novidades | Pendente |
| 2 | **Atualizar agora** | Pergunta nativa; instala, reabre e confirma uma vez | Pendente |
| 3 | **Atualizar ao sair** e fechar | Pergunta nativa; instala e continua fechado | Pendente |
| 4 | Com a mesa aberta | Nenhum aviso; **Atualizar agora** desligado, com o motivo | Pendente |
| 5 | Em chamada, com download em andamento | O download para e recomeça depois | Pendente |
| 6 | Com mapa, ficha ou Diário não salvos, fechar com a atualização agendada | O aplicativo avisa e não instala | Pendente |
| 7 | Cancelar a pergunta nativa | O aplicativo continua aberto | Pendente |
| 8 | Desligar a rede durante o download e religar | Falha explicada e nova tentativa | Pendente |
| 9 | Trocar um byte do instalador hospedado | Recusado na conferência | Pendente |
| 10 | Rede marcada como limitada | O download espera; **Baixar mesmo assim** funciona | Pendente |
| 11 | Encerrar pelo Gerenciador de Tarefas com a atualização agendada | Não instala; a próxima abertura funciona | Pendente |
| 12 | Depois de atualizar | Login, posição da janela e preferências mantidos | Pendente |
| 13 | Trocar para uma rede limitada no meio do download | O download para em até 10 s e espera | Pendente |
| 14 | Mudar uma parede em um Battlemap fora da mesa, sem guardar, e fechar com a atualização agendada | O aplicativo avisa e não instala | Pendente |
| 15 | **Atualizar agora** com uma verificação travada na rede | A central abre, mostra a espera e permite cancelar; fechar a janela também desiste | Pendente |
