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

// Após as tentativas iniciais, confirme o documento real antes de recarregar.
export const MAX_AUTO_RELOADS = 5
export const documentProbe = `
let missingProbes = 0;
async function documentReady() {
    const worker = navigator.serviceWorker?.controller;
    const result = worker ? await new Promise(resolve => {
        const channel = new MessageChannel();
        function finish(value) {
            clearTimeout(timer);
            channel.port1.close();
            resolve(value);
        }
        const timer = setTimeout(() => finish('missing'), 10000);
        channel.port1.onmessage = event => finish(event.data);
        try { worker.postMessage('dndicas:probe-document', [channel.port2]); }
        catch { finish('missing'); }
    }) : 'missing';
    // Worker reiniciado ou navegador sem resultingClientId: reobtenha o documento com baixa frequência.
    if (result === 'missing') return ++missingProbes >= 4;
    missingProbes = 0;
    return result === 'ready';
}`

export async function offlinePage() {
    const mark = await readFile('public/pwa/icon-192.png', 'base64')
    return page('Você está sem conexão',
        'O Dungeons &amp; Dicas precisa de internet para continuar. Assim que a conexão voltar, a página será recarregada.',
        `document.getElementById('retry').onclick = () => location.reload();
         // O evento online pode chegar antes de a rede estar disponível no worker.
         let checking = false, timer;
         const failures = Number(history.state?.offlineRetry) || 0;
         ${documentProbe}
         let delay = failures ? Math.min(15000, 3000 * 2 ** (failures - 1)) : 500;
         async function retry() {
             if (checking || !navigator.onLine) return;
             checking = true;
             try {
                 const response = await fetch(location.href, {method:'HEAD', cache:'no-store', redirect:'manual'});
                 if (response.status < 500 && (failures < ${MAX_AUTO_RELOADS} || await documentReady())) {
                     history.replaceState({...history.state, offlineRetry:Math.min(${MAX_AUTO_RELOADS}, failures + 1)}, '');
                     location.reload();
                     return;
                 }
             } catch { /* a próxima sondagem continua agendada */ }
             checking = false;
             delay = Math.min(15000, delay * 2);
             timer = setTimeout(retry, delay);
         }
         addEventListener('online', () => {
             clearTimeout(timer);
             timer = setTimeout(retry, 500);
         });
         if (navigator.onLine) timer = setTimeout(retry, delay);`,
        `<img width="128" height="128" alt="Dungeons &amp; Dicas" src="data:image/png;base64,${mark}">`)
}
