// Só a navegação da mesa recebe a página de espera. Nenhum dado privado é armazenado.
self.addEventListener("fetch", (event) => {
    const request = event.request
    if (request.mode !== "navigate" || request.method !== "GET") return
    const url = new URL(request.url)
    const scope = self.registration.scope
    if (
        !url.href.startsWith(scope) ||
        !/^[a-f0-9]{24}$/i.test(url.pathname.slice(new URL(scope).pathname.length)) ||
        url.searchParams.get("mesa") !== "1"
    )
        return
    event.respondWith(fetch(request).then((response) => response.status >= 500 ? waitingPage() : response, waitingPage))
})

function waitingPage() {
    return new Response(
        `<!doctype html>
        <html lang="pt-BR"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
        <title>Mesa indisponível</title>
        <body style="background:#0b1322;color:white;text-align:center;font:1rem system-ui;padding:15vh 1rem">
        <h1>Mesa indisponível</h1><p>Reconectando à mesa…</p><button onclick="location.reload()">Tentar novamente</button>
        <script>
            let checking = false
            async function retry() {
                if (checking || !navigator.onLine) return
                checking = true
                try {
                    const response = await fetch(location.href, { method: 'HEAD', cache: 'no-store' })
                    if (response.status >= 500) {
                        checking = false
                        return
                    }
                    location.reload()
                } catch { checking = false }
            }
            addEventListener('online', retry)
            setInterval(retry, 3000)
        </script></body></html>`,
        { headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } },
    )
}
