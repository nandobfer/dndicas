# Distribuição do Dndicas Desktop

O workflow **Dndicas Desktop (release)** é manual, só roda na `main` e só com `vars.DESKTOP_RELEASE_ENABLED = true`. O deploy do site é independente. Quem usa **Dndicas Desktop Teste** instala **Dndicas Desktop** separadamente para entrar no canal Estável. A conta do site é a mesma; a sessão e as preferências locais são próprias de cada aplicativo.

## Antes da primeira publicação

Tudo aqui depende do dono do projeto.

1. **Decidir sobre o Authenticode** (abaixo).
2. Fazer o [roteiro no Windows](validacao-dnd-196.md).
3. Na primeira configuração, gerar um par de chaves por canal, em um computador confiável: `pnpm exec tauri signer generate -w estavel.key`. Use senha e chaves diferentes para Estável e Beta. Nas próximas publicações, use as chaves existentes.
4. Guardar cada chave privada e a senha em cópia segura fora do GitHub. **Sem a chave, as instalações existentes nunca mais atualizam**: será preciso baixar de novo.
5. Criar os ambientes no GitHub, restritos à `main`:

| Ambiente | Revisores | Segredos |
|---|---|---|
| `desktop-release` | Obrigatórios | Nenhum |
| `desktop-release-estavel` | Opcionais | `DESKTOP_UPDATE_PRIVATE_KEY`, `DESKTOP_UPDATE_PRIVATE_KEY_PASSWORD` |
| `desktop-release-beta` | Opcionais | Os mesmos nomes, com a chave da Beta |

6. Criar as variáveis `DESKTOP_UPDATE_KEY_ESTAVEL` e `DESKTOP_UPDATE_KEY_BETA` com o conteúdo dos arquivos `.pub`, no GitHub e também no `.env` do site. Sem elas no site, `/desktop` recusa o manifesto e não oferece o download. O deploy pelo GitHub Actions usa o `.env` da produção. Mantenha as chaves públicas também nas variáveis extras do ambiente gerenciado. Nunca passe as senhas de assinatura ao site.
7. Definir `DESKTOP_RELEASE_ENABLED` como `true`.

## Authenticode

São duas assinaturas diferentes:

- **Atualização** (obrigatória, já implementada): o aplicativo instalado só aceita pacotes assinados com a chave do canal.
- **Authenticode** (não contratada): mostra o nome do responsável no Windows. Sem ela, quem baixar o instalador pode ver o aviso do SmartScreen de aplicativo não reconhecido.

Se for aprovada, entra no ponto indicado em `desktop-release.yml`, antes da assinatura de atualização, porque muda os bytes do instalador.

## Publicar uma versão

1. Em um pull request, altere `version` em `desktop/src-tauri/Cargo.toml` (e no `Cargo.lock`) e escreva `desktop/novidades/<versão>.md`. Só texto e listas aparecem. Beta usa `X.Y.Z-beta.N`.
2. Depois do merge, execute o workflow com o canal e a versão, e aprove o ambiente.

O workflow confere a versão, compila, assina, valida com a chave pública, publica a release `desktop-<canal>-v<versão>` e, por último, troca o manifesto em `desktop-canal-<canal>`. Até essa troca, ninguém recebe a versão.

## Quando algo dá errado

| Situação | O que fazer |
|---|---|
| Falhou antes de publicar | Apague o rascunho da release, se existir, e execute de novo |
| Publicou a release, mas não atualizou o canal | Envie o `atualizacao.json` daquela release para `desktop-canal-<canal>` com `gh release upload --clobber` |
| Versão com defeito | Recoloque no canal o `atualizacao.json` da versão anterior: quem ainda não instalou deixa de receber. Quem já instalou precisa de uma versão nova, porque o aplicativo não volta de versão |
| Chave privada vazou | Desligue `DESKTOP_RELEASE_ENABLED`, retire o manifesto do canal e gere outro par, trocando a chave pública no GitHub e no `.env` do site. Instalações antigas confiam só na chave antiga: avise para baixar de novo |

Não apague nem substitua instaladores já publicados: o SHA-256 deles está no manifesto assinado.
