import { readFileSync } from "node:fs"
import { createServer } from "node:https"
import { basename } from "node:path"

/**
 * Site e servidor de atualizações de mentira para `verify-app-update.mjs`. A página faz o papel do Dndicas: informa que não há
 * nada aberto, para quando o aplicativo pede, conta o que o aplicativo respondeu e repassa os pedidos do teste.
 */

const REPORT = "/__teste/estado"

function page(report) {
    const call = (name, args) => window.__TAURI_INTERNALS__.invoke(name, args)
    const tell = async (probe) => {
        const { page } = await call("desktop_update_status")
        if (page !== null) await call("desktop_update_activity", { page, probe, holds: [], frozen: document.documentElement.hasAttribute("inert") })
    }
    // `false`: um site que responde à pergunta, mas não conhece o bloqueio.
    let freezes = true
    window.addEventListener("dndicas-desktop-freeze", (event) => freezes && document.documentElement.toggleAttribute("inert", event.detail === true))
    window.addEventListener("dndicas-desktop-activity", (event) => void tell(event.detail).catch(() => undefined))
    const turn = async () => {
        await tell(null).catch(() => undefined)
        try {
            const [{ version }, status] = [await call("desktop_info"), await call("desktop_update_status")]
            const { action } = await (await fetch(report, { method: "POST", body: JSON.stringify({ version, status }) })).json()
            if (action?.startsWith("install")) freezes = action === "install"
            if (action?.startsWith("install")) await call("desktop_update_request", { request: "install-now" })
            if (action === "acknowledge") await call("desktop_update_acknowledge")
        } catch (error) {
            await fetch(report, { method: "POST", body: JSON.stringify({ error: JSON.stringify(error) ?? String(error) }) }).catch(() => undefined)
        }
        setTimeout(turn, 1000)
    }
    void turn()
}

/** `folder`: o que `manifest.mjs` gerou, servido no endereço de `manifest`. */
export function startTestSite({ manifest, folder, key, cert, ports }) {
    const reports = []
    let action = null
    const root = manifest.pathname.slice(0, manifest.pathname.lastIndexOf("/") + 1)
    const answer = async (request, response) => {
        const { pathname } = new URL(request.url, "https://teste.invalid")
        if (request.method === "POST" && pathname === REPORT) {
            let body = ""
            for await (const chunk of request) body += chunk
            reports.push(JSON.parse(body))
            response.setHeader("content-type", "application/json")
            response.end(JSON.stringify({ action }))
            action = null
        } else if (request.headers.host?.split(":")[0] === manifest.hostname && pathname.startsWith(root) && /\.(json|exe)$/.test(pathname)) {
            response.end(readFileSync(`${folder}/${basename(pathname)}`))
        } else {
            response.setHeader("content-type", "text/html; charset=utf-8")
            response.end(`<!doctype html><title>Teste</title><h1>Teste</h1><script>(${page})(${JSON.stringify(REPORT)})</script>`)
        }
    }
    const servers = [...new Set(ports)].map((port) =>
        createServer({ key, cert }, (request, response) => {
            answer(request, response).catch(() => {
                response.statusCode = 500
                response.end()
            })
        }).listen(port, "127.0.0.1"),
    )
    return {
        reports,
        /** Entregue uma vez, na próxima volta da página. */
        ask: (next) => void (action = next),
        close: () => servers.forEach((server) => (server.close(), server.closeAllConnections())),
    }
}
