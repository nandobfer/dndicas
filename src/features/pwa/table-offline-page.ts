import { page } from './offline-page'

// Se o HEAD passa mas o GET ainda falha, confirme também o GET antes de recarregar de novo.
// A marca é só desta entrada do histórico, sem gravar URL, token ou conteúdo da mesa.
export const tablePage = page('Mesa indisponível', 'Reconectando à mesa…', `
let checking = false;
const failures = Number(history.state?.tableRetry) || 0;
// Se a navegação voltou ao aviso, sondagens sempre verdes já se mostraram insuficientes.
let canReload = !failures;
// Continue sondando a cada 3 s. Após recargas frustradas, espace apenas os GETs (até 30 s).
const skippedTicks = Math.min(10, 2 ** Math.max(0, failures - 1)) - 1;
let remaining = skippedTicks;
async function retry() {
    if (checking || !navigator.onLine) return;
    checking = true;
    try {
        const response = await fetch(location.href, {method:'HEAD', cache:'no-store'});
        if (response.status >= 500) { canReload = true; checking = false; return; }
        if (failures) {
            if (remaining > 0) { remaining--; checking = false; return; }
            remaining = skippedTicks;
            const check = await fetch(location.href, {cache:'no-store'});
            if (check.status >= 500) { canReload = true; checking = false; return; }
            if (!canReload) { checking = false; return; }
        }
        history.replaceState({...history.state, tableRetry:Math.min(failures + 1, 5)}, '');
        location.reload();
    } catch { canReload = true; checking = false; }
}
document.getElementById('retry').onclick = () => location.reload();
addEventListener('online', () => { canReload = true; return retry(); });
setInterval(retry, 3000);`)
