import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const digest = `sha256:${'a'.repeat(64)}`;
const script = readFileSync('scripts/deploy-production.sh', 'utf8');
const overlay = resolve('deploy/docker-compose.production.yaml');

function deploy(env: Record<string, string> = {}, ref = digest, cwd = process.cwd(), override = overlay) {
    // Funções locais substituem Docker, HTTP e espera. Sem rede ou acesso ao daemon.
    const mocks = `
        docker() {
            echo "docker $*" >&2
            if [[ $1 == compose ]]; then echo "$2: $COMPOSE_FILE" >&2; fi
            case "$1 $2" in
                'compose config') return "$CONFIG" ;;
                'image inspect') echo expected ;;
                'compose ps') echo container ;;
                'inspect --format') echo "$ACTIVE" ;;
                'pull '*) return "$PULL" ;;
            esac
        }
        curl() {
            echo "curl $*" >&2
            if ((attempt >= READY)); then echo 200; else echo 503; fi
        }
        sleep() { :; }
    `;
    return spawnSync('/bin/bash', ['-c', mocks + script, 'deploy', ref, override], {
        cwd,
        env: { NODE_ENV: 'test', PATH: '/nonexistent', ACTIVE: 'expected', PULL: '0', READY: '2', CONFIG: '0', ...env },
        encoding: 'utf8', timeout: 20_000,
    });
}

describe('publicação do Dndicas', () => {
    it('reserva os nomes de produção para o overlay e aceita a origem HTTPS do teste atrás do proxy', () => {
        const base = readFileSync('docker-compose.yaml', 'utf8');
        const production = readFileSync(overlay, 'utf8');
        expect(base).not.toMatch(/^\s*(container_name|image):/m);
        expect(base).toContain('OPEX_PREVIEW_URL=${DNDICAS_PREVIEW_ORIGIN:-${OPEX_PREVIEW_URL:-}}');
        expect(production).toContain('container_name: dndicas');
        expect(production).toContain('image: nandoburgos/dndicas:latest');
        expect(readFileSync('.dockerignore', 'utf8').split(/\r?\n/)).toContain('.env');
    });

    it('usa a base do servidor e o overlay do checkout em todos os comandos Compose', () => {
        const host = mkdtempSync(join(tmpdir(), 'dndicas deploy-'));
        try {
            const base = join(host, 'docker-compose.yaml');
            const missing = deploy({}, digest, host);
            expect(missing.status).toBe(1);
            expect(missing.stderr).not.toContain('docker ');
            copyFileSync('docker-compose.yaml', base);
            const result = deploy({ COMPOSE_FILE: 'antigo.yaml' }, digest, host);
            expect(result.status, result.stderr).toBe(0);
            for (const command of ['config', 'up', 'ps']) {
                expect(result.stderr).toContain(`${command}: ${base}:${overlay}`);
            }
        } finally {
            rmSync(host, { recursive: true, force: true });
        }
    });

    it('recusa overlay ausente ou configuração inválida antes do pull', () => {
        for (const result of [deploy({}, digest, process.cwd(), overlay + '.ausente'), deploy({ CONFIG: '1' })]) {
            expect(result.status).toBe(1);
            expect(result.stderr).not.toContain('docker pull');
        }
    });

    it('mantém o overlay restrito à produção com origem em runtime e sem publicar a porta privada', () => {
        const production = readFileSync(overlay, 'utf8');
        expect(production).toContain('NEXT_PUBLIC_APP_URL: ${NEXT_PUBLIC_APP_URL:-https://dndicas.com.br}');
        expect(production).toContain('COMPOSE_PROJECT_NAME: ${COMPOSE_PROJECT_NAME:?');
        expect(production).toContain('- prometheus-network');
        expect(production).toMatch(/prometheus-network:\s+external: true/);
        expect(production).not.toContain('ports:');
        expect(readFileSync('docker-compose.yaml', 'utf8')).not.toContain('prometheus-network');
    });

    it('usa o digest do build, recria uma vez e aguarda HTTP 200', () => {
        const result = deploy();
        expect(result.status, result.stderr).toBe(0);
        expect(result.stderr).toContain(`docker pull nandoburgos/dndicas@${digest}`);
        expect(result.stderr).toContain(`docker tag nandoburgos/dndicas@${digest} nandoburgos/dndicas:latest`);
        expect(result.stderr.match(/docker compose up -d --no-build --pull never dndicas/g)).toHaveLength(1);
        expect(result.stderr.match(/http:\/\/127\.0\.0\.1:4005\//g)).toHaveLength(2);
    });

    it('recusa referência mutável antes de executar o Docker', () => {
        const result = deploy({}, 'latest');
        expect(result.status).toBe(1);
        expect(result.stderr).not.toContain('docker ');
    });

    it('preserva a imagem local se o download falhar', () => {
        const result = deploy({ PULL: '1' });
        expect(result.status).toBe(1);
        expect(result.stderr).not.toContain('docker tag');
    });

    it('entrega ao processo a versão deste job, e publica sem ela quando não a conhece', () => {
        const script = (env: Record<string, string>) => {
            // O Docker de mentira mostra o que o Compose leria do ambiente.
            const result = spawnSync('/bin/bash', ['-c', `
                docker() {
                    [[ "$1 $2" == 'compose up' ]] && /usr/bin/env | /bin/grep ^DNDICAS_RELEASE >&2
                    case "$1 $2" in 'image inspect'|'inspect --format') echo expected ;; 'compose ps') echo container ;; esac
                    return 0
                }
                curl() { echo 200; }
            ` + readFileSync('scripts/deploy-production.sh', 'utf8'), 'deploy', digest, overlay], { env: { NODE_ENV: 'test', PATH: '/nonexistent', ...env }, encoding: 'utf8', timeout: 20_000 });
            expect(result.status, result.stderr).toBe(0);
            return result.stderr;
        };
        const commit = 'b'.repeat(40);
        const known = script({ DNDICAS_RELEASE_COMMIT: commit, DNDICAS_RELEASE_DEPLOYMENT: '123-2' });
        expect(known).toContain(`DNDICAS_RELEASE_COMMIT=${commit}\n`);
        expect(known).toContain('DNDICAS_RELEASE_DEPLOYMENT=123-2\n');
        for (const env of [{}, { DNDICAS_RELEASE_COMMIT: 'bbbbbbb', DNDICAS_RELEASE_DEPLOYMENT: '123-2' }, { DNDICAS_RELEASE_COMMIT: commit }]) {
            const unknown = script(env as Record<string, string>);
            expect(unknown).toContain('Versão não identificada');
            expect(unknown).toMatch(/DNDICAS_RELEASE_COMMIT=\n/);
            expect(unknown).toMatch(/DNDICAS_RELEASE_DEPLOYMENT=\n/);
        }
        const workflow = readFileSync('.github/workflows/ci-cd.yml', 'utf8');
        expect(workflow).toContain('DNDICAS_RELEASE_COMMIT: ${{ github.sha }}');
        expect(workflow).toContain('DNDICAS_RELEASE_DEPLOYMENT: ${{ github.run_id }}-${{ github.run_attempt }}');
        const production = readFileSync(overlay, 'utf8');
        expect(production).toContain('DNDICAS_RELEASE_COMMIT: ${DNDICAS_RELEASE_COMMIT:-}');
        // Credencial e destino ficam só no .env do servidor.
        for (const file of [production, workflow, readFileSync('Dockerfile', 'utf8')]) expect(file).not.toContain('OPEX_PRODUCTION_TELEMETRY');
    });

    it('rejeita um container de outra versão mesmo com HTTP disponível', () => {
        const result = deploy({ ACTIVE: 'old' });
        expect(result.status).toBe(1);
        expect(result.stderr).not.toContain('curl ');
    });

    it('falha se o serviço nunca ficar disponível', () => {
        const result = deploy({ READY: '31' });
        expect(result.status).toBe(1);
        expect(result.stderr.match(/curl /g)).toHaveLength(30);
    });

    it('não leva o cache de build para a imagem final', () => {
        const dockerfile = readFileSync('Dockerfile', 'utf8');
        expect(dockerfile).toMatch(/^RUN pnpm run build && rm -rf \.next\/cache$/m);
    });

    it('gera os tipos das rotas antes do TypeScript, para o PR acusar o que derrubaria o build', () => {
        const workflow = readFileSync('.github/workflows/ci-cd.yml', 'utf8');
        const typecheck = workflow.split('\n  typecheck:\n')[1].split('\n  build:\n')[0];
        expect(typecheck).toMatch(/run: pnpm exec next typegen[\s\S]*run: pnpm exec tsc --noEmit/);
    });

    it('confere o motor em Rust com o binário real e o leva para a imagem antes do build do Next', () => {
        const workflow = readFileSync('.github/workflows/ci-cd.yml', 'utf8');
        const engine = workflow.split('\n  engine:\n')[1].split('\n  build:\n')[0];
        expect(engine).toMatch(/cargo test --locked[\s\S]*pnpm engine:build[\s\S]*MERIDIANO_REQUIRED: "1"\s+run: pnpm exec vitest run tests\/backend\/vtt-engine\/wasm\.test\.ts/);
        const dockerfile = readFileSync('Dockerfile', 'utf8');
        expect(dockerfile).toMatch(/build-wasm\.mjs --from[\s\S]*RUN pnpm run build/);
        // O compilador não chega à imagem final.
        expect(dockerfile.split(' AS runner')[1]).not.toMatch(/--from=engine|cargo|rust/);
        // Uma versão só: a do arquivo do Rust, a da imagem e a do alvo baixado.
        const version = readFileSync('engine/rust-toolchain.toml', 'utf8').match(/^channel = "(.+)"$/m)![1];
        expect(dockerfile).toContain(`FROM rust:${version}-alpine AS engine`);
        expect(dockerfile).toContain(`rust-std-${version}-wasm32-unknown-unknown.tar.gz`);
    });

    it('faz o deploy no runner do servidor, sem SSH, e só promove latest depois dele', () => {
        const workflow = readFileSync('.github/workflows/ci-cd.yml', 'utf8');
        const [build, rest] = workflow.split('\n  deploy:\n');
        const [release, promote] = rest.split('\n  promote:\n');
        // O build corre em paralelo com os testes; só o deploy espera tudo verde.
        expect(build).not.toMatch(/\n  build:[\s\S]*needs:/);
        expect(build).toContain('tags: nandoburgos/dndicas:${{ github.sha }}');
        expect(release).toContain('needs: [vitest, typecheck, engine, build]');
        expect(release).toContain('runs-on: [self-hosted, deploy-srv]');
        expect(release).toContain('needs.build.outputs.digest');
        expect(release).toContain('DEPLOY_PATH: /home/dndicas');
        expect(release).toContain('cd "$DEPLOY_PATH"');
        expect(release).toContain('bash "$GITHUB_WORKSPACE/scripts/deploy-production.sh" "$DIGEST" "$GITHUB_WORKSPACE/deploy/docker-compose.production.yaml"');
        expect(workflow).not.toMatch(/SSH_PRIVATE_KEY|DEPLOY_HOST|ssh-agent/);
        // Credenciais do Docker Hub ficam fora do servidor: a promoção roda num runner do GitHub.
        expect(release).not.toContain('DOCKERHUB_TOKEN');
        expect(promote).toContain('needs: [build, deploy]');
        expect(promote).toContain('runs-on: ubuntu-latest');
        expect(promote).toContain('imagetools create');
    });
});
