import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const digest = `sha256:${'a'.repeat(64)}`;
const script = readFileSync('scripts/deploy-production.sh', 'utf8');

function deploy(env: Record<string, string> = {}, ref = digest) {
    // Funções locais substituem Docker, HTTP e espera. Sem rede ou acesso ao daemon.
    const mocks = `
        docker() {
            echo "docker $*" >&2
            case "$1 $2" in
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
    return spawnSync('/bin/bash', ['-c', mocks + script, 'deploy', ref], {
        env: { NODE_ENV: 'test', PATH: '/nonexistent', ACTIVE: 'expected', PULL: '0', READY: '2', ...env },
        encoding: 'utf8', timeout: 20_000,
    });
}

describe('publicação do Dndicas', () => {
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

    it('faz o deploy no runner do servidor, sem SSH, e só promove latest depois dele', () => {
        const workflow = readFileSync('.github/workflows/ci-cd.yml', 'utf8');
        const [build, rest] = workflow.split('\n  deploy:\n');
        const [release, promote] = rest.split('\n  promote:\n');
        // O build corre em paralelo com os testes; só o deploy espera tudo verde.
        expect(build).not.toMatch(/\n  build:[\s\S]*needs:/);
        expect(build).toContain('tags: nandoburgos/dndicas:${{ github.sha }}');
        expect(release).toContain('needs: [vitest, typecheck, build]');
        expect(release).toContain('runs-on: [self-hosted, deploy-srv]');
        expect(release).toContain('needs.build.outputs.digest');
        expect(release).toContain('scripts/deploy-production.sh');
        expect(workflow).not.toMatch(/SSH_PRIVATE_KEY|DEPLOY_HOST|ssh-agent/);
        // Credenciais do Docker Hub ficam fora do servidor: a promoção roda num runner do GitHub.
        expect(release).not.toContain('DOCKERHUB_TOKEN');
        expect(promote).toContain('needs: [build, deploy]');
        expect(promote).toContain('runs-on: ubuntu-latest');
        expect(promote).toContain('imagetools create');
    });
});
