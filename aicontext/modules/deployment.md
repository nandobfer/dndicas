# Produção: GitHub Actions e Docker Hub

Em `.github/workflows/ci-cd.yml`, somente o push na `main` publica. `Build image` roda em paralelo
com os quatro shards do Vitest e o TypeScript e envia `nandoburgos/dndicas:<sha do commit>` ao
Docker Hub; essa tag não é usada pelo servidor. `Deploy production` espera os shards, o TypeScript
e o build verdes, recebe o digest do build, recusa revisões superadas da `main` e usa o grupo
`deploy-production` para serializar a troca do container.

O build de produção usa Webpack (`next build --webpack`); o `next dev` continua com Turbopack. Com o Turbopack, o
processo passava de 13 GB e o runner do GitHub (16 GB) o matava (`Killed`, `cannot allocate memory`); com o Webpack, o pico
medido foi de ~7,5 GB. O `Dockerfile` define `NODE_OPTIONS=--max-old-space-size=8192` porque isso passa do heap padrão do
Node; fora do Docker, exporte a mesma variável antes de `pnpm build`. Cuidados que o Webpack exige:

- `src/instrumentation.ts` mantém os `import()` dentro de `if (process.env.NEXT_RUNTIME === "nodejs") { … }`;
- módulo importado por componente de cliente não pode alcançar `node:*` (ex.: `campaign-memory-tags.ts` existe por isso);
- o pdf.js do navegador é aberto por `loadPdfjs` (`campaigns/components/media/pdfjs.ts`), que configura o worker.

O `Dockerfile` apaga `.next/cache` no mesmo `RUN` do build: é o cache do build (~2,8 GB), que o
`next start` não usa e que, copiado com o `.next`, ocupava o disco do servidor a cada deploy. No
servidor, `~/linux-scripts/cleanup.sh --images` (cron de hora em hora) mantém as 2 imagens mais novas
e a que estiver em uso; uma revisão mais antiga volta com `docker pull` pelo digest.

O deploy roda num **runner self-hosted no próprio servidor** (`runs-on: [self-hosted, deploy-srv]`),
sem SSH de entrada: o runner abre a conexão de saída para o GitHub e executa o script localmente
(os timeouts de SSH dos runners hospedados deixaram de existir). O runner é o serviço `dndicas` do
ambiente **GitHub Runner** do Opex (compose gerenciado, imagem `myoung34/github-runner` fixada por
digest, efêmero, rede do host, socket do Docker rootless e `/home/dndicas` montados no mesmo caminho;
token em `/home/burgos/github-runner/runner.env`, 600). Runner fora do ar = o job fica na fila até
ele voltar (Levantar/Redeploy no Opex). O job `Promote latest` roda depois num runner do GitHub,
para as credenciais do Docker Hub não irem ao servidor.

`scripts/deploy-production.sh` usa o Compose e `.env` já instalados em `DEPLOY_PATH` (padrão
`/home/dndicas`); alterações nesses arquivos precisam ser aplicadas à parte. O script baixa por
digest, aponta o alias local `nandoburgos/dndicas:latest` usado pelo Compose para a imagem baixada,
recria `dndicas` sem build nem outro pull e confere o ID da imagem do container. Exige HTTP 200
em `http://127.0.0.1:4005/` (30 tentativas, até 5 s por requisição, intervalo de 3 s).
Só então o job `Promote latest` promove o mesmo digest a `latest` no Docker Hub. Se o healthcheck falhar,
o job falha sem rollback automático: confira o container e seus logs antes de intervir.
