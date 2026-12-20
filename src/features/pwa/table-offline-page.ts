import { page } from './offline-page'

// Se o HEAD passa mas o GET ainda falha, confirme também o GET antes de recarregar de novo.
// A marca é só desta entrada do histórico, sem gravar URL, token ou conteúdo da mesa.
export const tablePage = page('Mesa indisponível', 'Reconectando à mesa…', `
let checking = false;
let failures = history.state?.tableRetry || 0;
async function retry() {
    if (checking || !navigator.onLine) return;
    checking = true;
    try {
        const response = await fetch(location.href, {method:'HEAD', cache:'no-store'});
        if (response.status >= 500) { failures = 0; checking = false; return; }
        if (failures) {
            // O proxy pode falhar exclusivamente em navegações. Limite recargas consecutivas.
            if (failures >= 2) { checking = false; return; }
            const check = await fetch(location.href, {cache:'no-store'});
            if (check.status >= 500) { checking = false; return; }
        }
        history.replaceState({...history.state, tableRetry:failures + 1}, '');
        location.reload();
    } catch { failures = 0; checking = false; }
}
document.getElementById('retry').onclick = () => location.reload();
addEventListener('online', () => { failures = 0; return retry(); });
setInterval(retry, 3000);`)
