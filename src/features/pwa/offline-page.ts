import { readFile } from 'node:fs/promises'
import { BACKGROUND } from './constants'

export function page(title: string, message: string, script: string, logo = '') {
    return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="theme-color" content="${BACKGROUND}"><title>${title} · Dungeons &amp; Dicas</title>
<style>
body{margin:0;box-sizing:border-box;min-height:100dvh;display:grid;place-items:center;text-align:center;background:${BACKGROUND};color:#fafafa;font:1rem/1.5 system-ui;padding:calc(24px + env(safe-area-inset-top)) calc(24px + env(safe-area-inset-right)) calc(24px + env(safe-area-inset-bottom)) calc(24px + env(safe-area-inset-left))}
main{max-width:26rem}h1{font-size:1.5rem}p{color:#d4d4d8}button{font:inherit;font-weight:600;background:#2563eb;color:white;border:0;padding:.8rem 1.3rem;border-radius:.8rem;cursor:pointer}
</style></head><body><main>${logo}<h1>${title}</h1><p>${message}</p>
<button type="button" id="retry">Tentar novamente</button></main><script>${script}</script></body></html>`
}

// Limite por entrada do histórico enquanto as sondagens permanecem disponíveis.
export const MAX_AUTO_RELOADS = 5

export async function offlinePage() {
    const mark = await readFile('public/pwa/icon-192.png', 'base64')
    return page('Você está sem conexão',
        'O Dungeons &amp; Dicas precisa de internet para continuar. Assim que a conexão voltar, a página será recarregada.',
        `document.getElementById('retry').onclick = () => location.reload();
         // O evento online pode chegar antes de a rede estar disponível no worker.
         let checking = false, timer;
         const failures = Number(history.state?.offlineRetry) || 0;
         let canReload = failures < ${MAX_AUTO_RELOADS};
         let delay = failures ? Math.min(15000, 3000 * 2 ** (failures - 1)) : 500;
         async function retry() {
             if (checking || !navigator.onLine) return;
             checking = true;
             try {
                 const response = await fetch(location.href, {method:'HEAD', cache:'no-store', redirect:'manual'});
                 if (response.status >= 500) {
                     canReload = true;
                 } else if (canReload) {
                     history.replaceState({...history.state, offlineRetry:Math.min(${MAX_AUTO_RELOADS}, failures + 1)}, '');
                     location.reload();
                     return;
                 }
             } catch {
                 canReload = true;
             }
             checking = false;
             delay = Math.min(15000, delay * 2);
             timer = setTimeout(retry, delay);
         }
         addEventListener('online', () => {
             canReload = true;
             clearTimeout(timer);
             timer = setTimeout(retry, 500);
         });
         if (navigator.onLine) timer = setTimeout(retry, delay);`,
        `<img width="128" height="128" alt="Dungeons &amp; Dicas" src="data:image/png;base64,${mark}">`)
}
