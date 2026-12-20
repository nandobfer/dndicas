import { page } from './offline-page'

// Se o HEAD passa mas o GET ainda falha, confirme também o GET antes de recarregar de novo.
// A marca é só desta entrada do histórico, sem gravar URL, token ou conteúdo da mesa.
export const tablePage = page('Mesa indisponível', 'Reconectando à mesa…', `
let checking = false;
const failures = Number(history.state?.tableRetry) || 0;
// Continue sondando a cada 3 s. Após recargas frustradas, espace apenas os GETs (até 30 s).
let remaining = Math.min(10, 2 ** Math.max(0, failures - 1)) - 1;
async function retry() {
    if (checking || !navigator.onLine) return;
    checking = true;
    try {
        const response = await fetch(location.href, {method:'HEAD', cache:'no-store'});
        if (response.status >= 500) { checking = false; return; }
        if (failures) {
            if (remaining > 0) { remaining--; checking = false; return; }
            const check = await fetch(location.href, {cache:'no-store'});
            if (check.status >= 500) { checking = false; return; }
        }
        history.replaceState({...history.state, tableRetry:Math.min(failures + 1, 5)}, '');
        location.reload();
    } catch { checking = false; }
}
document.getElementById('retry').onclick = () => location.reload();
addEventListener('online', () => { remaining = 0; return retry(); });
setInterval(retry, 3000);`)
