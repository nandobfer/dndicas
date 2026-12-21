# Produção: GitHub Actions e Docker Hub

Em `.github/workflows/ci-cd.yml`, somente o push na `main` publica. `Build image` roda em paralelo
com os quatro shards do Vitest e o TypeScript e envia `nandoburgos/dndicas:<sha do commit>` ao
Docker Hub; essa tag não é usada pelo servidor. `Deploy production` espera os shards, o TypeScript
e o build verdes, recebe o digest do build, recusa revisões superadas da `main` e usa o grupo
`deploy-production` para serializar a troca do container.

O runner verifica a chave do host e pede ao OpenSSH até três tentativas de conexão com
`ConnectTimeout=15`. O comando remoto roda uma vez. Se a conexão falhar, use **Re-run failed jobs**
enquanto o commit for o atual. Isso reaproveita a imagem e aloca um runner para o deploy. Confira
`Cloud` e `Region` em *Set up job* ao investigar timeouts anteriores à autenticação.

`scripts/deploy-production.sh` usa o Compose e `.env` já instalados em `DEPLOY_PATH` (padrão
`/home/dndicas`); alterações nesses arquivos precisam ser aplicadas à parte. O script baixa por
digest, aponta o alias local `nandoburgos/dndicas:latest` usado pelo Compose para a imagem baixada,
recria `dndicas` sem build nem outro pull e confere o ID da imagem do container. Exige HTTP 200
em `http://127.0.0.1:4005/` (30 tentativas, até 5 s por requisição, intervalo de 3 s).
Só então o runner promove o mesmo digest a `latest` no Docker Hub. Se o healthcheck falhar,
o job falha sem rollback automático: confira o container e seus logs antes de intervir.
