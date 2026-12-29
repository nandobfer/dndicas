# DND-202 — validação do cache de mapas e do motor nativo

## O que já foi verificado (29/12/2026, servidor Linux)

- Políticas em Rust: cifra e integridade, índice, orçamento de disco, geração, limpeza, diagnóstico, contrato e vetores de `map.json`.
- Vitest no servidor: chave por arquivo e pessoa, acesso retirado durante o 304, cena trocada na mesma versão e simulação do Perfix.
- Vitest na página, com o aplicativo simulado: primeira abertura e reabertura, arquivo novo, cópia corrompida, servidor fora do ar, acesso negado, limpeza durante a gravação e entre a confirmação e a leitura, acesso retirado com o aplicativo fechado, troca de identidade durante a leitura, A → B → A, disco com falha, web, aplicativo anterior, Preparação e vídeo.

O aplicativo simulado não é evidência de aparelho real. O typecheck e a suíte completa ficam no GitHub Actions.

## O que o GitHub Actions confere

Além das políticas e da compilação, `verify-app-update.mjs` termina com o cache no aplicativo instalado: grava, relê, confere que os arquivos não têm conteúdo nem identificador em claro, fecha, abre e relê; só então troca de conta e confere que o mapa da anterior saiu; chave errada, gravação atrasada e limpeza são recusadas ou cumpridas; e o planejamento nativo responde. O resultado fica em `cache`, no relatório. **Ainda não foi executado.**

## Roteiro no Windows

O site aberto pelo aplicativo precisa ter esta entrega. Use um mapa grande (8.000 px ou mais).

| # | Passo | Esperado | Resultado |
|---|---|---|---|
| 1 | Abrir a mesa, fechar o aplicativo, abrir de novo | O mapa vem do disco; o Diagnóstico conta um reaproveitamento | Pendente |
| 2 | Anotar bytes recebidos e tempo até o mapa utilizável nas duas aberturas | Números registrados aqui | Pendente |
| 3 | Trocar de cena, voltar e trocar a imagem da cena | Sempre o mapa atual, sem piscar o anterior | Pendente |
| 4 | Desligar a rede e abrir a mesa | Nenhum mapa abre | Pendente |
| 5 | Tirar o jogador da campanha com a mesa aberta | O mapa some e os arquivos saem do disco | Pendente |
| 6 | Sair e entrar com outra conta | Nada da anterior é usado; ocupação zerada | Pendente |
| 7 | **Visualizar como** no Perfix | O mapa abre e nada é guardado | Pendente |
| 8 | **Limpar cache de mapas** pelo teclado, com a mesa aberta | Pergunta, anuncia o resultado, o foco volta e a mesa continua | Pendente |
| 9 | Alterar bytes de um arquivo em `mapas` e abrir a mesa | Baixa de novo; conta falha de integridade | Pendente |
| 10 | Deixar o disco quase cheio | A mesa funciona; nada novo é guardado | Pendente |
| 11 | Antivírus segurando um arquivo durante a limpeza | Aviso com **Tentar novamente**; o arquivo não é mais usado | Pendente |
| 12 | Minimizar e voltar, com pouca memória | O mapa volta nítido, lido do disco | Pendente |
| 13 | Anotar os tempos do Rust nativo e do WASM em mapas pequenos, médios e grandes | Números registrados aqui; o nativo só é usado se vencer | Pendente |
| 14 | Instalar a versão nova sobre a anterior | O cache continua ou é refeito, sem erro | Pendente |
| 15 | A mesma mesa no navegador e na PWA | Nenhuma mudança | Pendente |
| 16 | Tirar o jogador da campanha com o aplicativo fechado e reabrir pelo endereço da campanha | O acesso é recusado e os arquivos dela saem do disco | Pendente |
