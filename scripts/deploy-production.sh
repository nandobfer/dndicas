#!/usr/bin/env bash
# Executado pelo runner no diretório do Compose do servidor, com o overlay do mesmo checkout da imagem.
set -euo pipefail
[[ ${1:-} =~ ^sha256:[0-9a-f]{64}$ ]] || { echo 'Digest inválido.' >&2; exit 1; }
base="$PWD/docker-compose.yaml"
overlay=${2:-}
[[ -f $base && -r $base && $overlay == /* && -f $overlay && -r $overlay ]] || {
    echo 'Compose do servidor ou overlay de produção indisponível.' >&2
    exit 1
}
# O primeiro arquivo mantém a resolução do .env e dos caminhos relativos no servidor.
export COMPOSE_FILE="$base:$overlay"
image="nandoburgos/dndicas@$1"
command -v curl >/dev/null
docker compose config --quiet
docker pull "$image"
expected=$(docker image inspect --format '{{.Id}}' "$image")
# O Compose do host usa o nome sem tag. Fixar o alias local no digest deste job.
docker tag "$image" nandoburgos/dndicas:latest
docker compose up -d --no-build --pull never dndicas
container=$(docker compose ps -q dndicas)
[[ -n $container && -n $expected ]] || { echo 'Serviço indisponível.' >&2; exit 1; }
actual=$(docker inspect --format '{{.Image}}' "$container")
[[ $actual == "$expected" ]] || { echo 'Imagem em execução divergente.' >&2; exit 1; }

for ((attempt=1; attempt<=30; attempt++)); do
    if status=$(curl -sS --max-time 5 -o /dev/null -w '%{http_code}' http://127.0.0.1:4005/) && [[ $status == 200 ]]; then
        echo "Dndicas disponível na tentativa $attempt ($image)."
        exit 0
    fi
    if ((attempt < 30)); then sleep 3; fi
done
echo 'Dndicas não respondeu HTTP 200 em 30 tentativas.' >&2
exit 1
