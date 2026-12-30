import { readFileSync } from "node:fs"
import { createServer } from "node:https"
import { basename } from "node:path"

/**
 * Site e servidor de atualizações de mentira para `verify-app-update.mjs`. A página faz o papel do Dndicas: informa que não há
 * nada aberto, para quando o aplicativo pede, conta o que o aplicativo respondeu, repassa os pedidos do teste, destaca uma janela e usa o cache de mapas.
 */

const REPORT = "/__teste/estado"
const SURFACE = "/desktop/janela"

function page(report, surface) {
    const call = (name, args, options) => window.__TAURI_INTERNALS__.invoke(name, args, options)
    const tell = async (probe) => {
        const { page } = await call("desktop_update_status")
        if (page !== null) await call("desktop_update_activity", { page, probe, holds: [], frozen: document.documentElement.hasAttribute("inert") })
    }
    /** O que o site faz ao destacar: autorização, janela, conteúdo levado vivo, janela à vista e volta. */
    const detach = async () => {
        const target = { kind: "sheet", context: "teste:janelas:owner", key: "sheet:teste" }
        // Recusado, `window.open` ainda devolve um objeto: quem sabe é o aplicativo.
        const openAfter = async (address) => {
            window.open(address, "_blank", "popup")
            await new Promise((done) => setTimeout(done, 1_000))
            return (await call("desktop_diagnostics")).windows.open
        }
        const unauthorized = await openAfter(surface)
        const field = document.body.appendChild(document.createElement("input"))
        let inputs = 0
        field.addEventListener("input", () => inputs++)
        field.value = "rascunho"
        const { id, ticket } = await call("desktop_window_prepare", { ...target, restored: false })
        const address = `${surface}?pedido=${ticket}`
        const view = window.open(address, "_blank", "popup")
        for (let turn = 0; turn < 200 && !view.document.querySelector("[data-desktop-surface]"); turn++) await new Promise((done) => setTimeout(done, 50))
        view.document.body.append(field)
        await call("desktop_window_control", { id, action: "ready" })
        field.dispatchEvent(new view.Event("input"))
        const frame = await Promise.race([new Promise((done) => view.requestAnimationFrame(() => done(true))), new Promise((done) => setTimeout(done, 5_000, false))])
        const moved = field.ownerDocument === view.document && field.value === "rascunho" && inputs === 1
        const afterReuse = await openAfter(address)
        const native = typeof view.__TAURI_INTERNALS__?.invoke === "function" ? await view.__TAURI_INTERNALS__.invoke("desktop_info").then(() => true, () => false) : false
        document.body.append(field)
        await call("desktop_window_control", { id, action: "close" })
        const saved = (await call("desktop_window_saved", { context: target.context })).map(({ key, detached }) => ({ key, detached }))
        const { windows } = await call("desktop_diagnostics")
        return { unauthorized, moved, frame, afterReuse, native, returned: field.ownerDocument === document && field.value === "rascunho", saved, detached: windows.detached, failed: windows.failed }
    }
    /** Cache de mapas (DND-202) com um arquivo de mentira. `again`: o aplicativo foi reaberto desde a gravação. */
    const cache = async (again) => {
        const base64 = (fill) => btoa(String.fromCharCode(...new Uint8Array(32).fill(fill)))
        const [key, wrong] = [base64(7), base64(8)]
        const at = { account: "conta-teste", campaign: "campanha-teste", access: "membro:player:1", slot: "cena:image" }
        const tag = '"mapa-teste"'
        const text = "MAPA-DE-TESTE-EM-CLARO ".repeat(4_096)
        const find = (where = at) => call("desktop_cache_find", { at: where })
        const write = (generation) => call("desktop_cache_write", new TextEncoder().encode(text), { headers: { "x-map-entry": JSON.stringify({ at, tag, key, generation }) } })
        const read = (secret) => call("desktop_cache_read", { at, tag, secret }).then((bytes) => new TextDecoder().decode(bytes) === text, () => false)
        const before = await find()
        if (!again) {
            await write(before.generation)
            const start = performance.now()
            const plan = await call("desktop_engine_plan", { view: { width: 8192, height: 6000, x: 0, y: 0, zoom: 0.2, viewWidth: 800, viewHeight: 600, density: 1 }, previous: null })
            return { empty: before.entry === null, read: await read(key), planned: plan.visible > 0 && plan.regions.length >= plan.visible, planMs: performance.now() - start, computeMs: plan.computeUs / 1000 }
        }
        const kept = before.entry?.tag === tag && (await read(key))
        // Só agora: consultar por outra conta apaga o que era da anterior.
        const switched = (await find({ ...at, account: "outra-conta" })).entry === null && (await find()).entry === null
        await write((await find()).generation)
        // Sem a chave certa não abre, e a entrada sai.
        const refused = !(await read(wrong)) && (await find()).entry === null
        const { generation } = await find()
        await write(generation)
        await call("desktop_cache_forget", { target: { kind: "campaign", campaign: at.campaign } })
        const late = await write(generation).then(() => false, () => true)
        const forgotten = (await find()).entry === null
        const { files, pending } = await call("desktop_cache_clear")
        return { kept, switched, refused, late, forgotten, files, pending }
    }
    let windows = null
    let stored = null
    // `false`: um site que responde à pergunta, mas não conhece o bloqueio.
    let freezes = true
    window.addEventListener("dndicas-desktop-freeze", (event) => freezes && document.documentElement.toggleAttribute("inert", event.detail === true))
    window.addEventListener("dndicas-desktop-activity", (event) => void tell(event.detail).catch(() => undefined))
    const turn = async () => {
        await tell(null).catch(() => undefined)
        try {
            const [{ version }, status] = [await call("desktop_info"), await call("desktop_update_status")]
            const { action } = await (await fetch(report, { method: "POST", body: JSON.stringify({ version, status, windows, stored }) })).json()
            if (action?.startsWith("install")) freezes = action === "install"
            if (action?.startsWith("install")) await call("desktop_update_request", { request: "install-now" })
            if (action === "windows") windows = await detach().catch((error) => ({ error: JSON.stringify(error) ?? String(error) }))
            if (action?.startsWith("cache")) stored = await cache(action === "cache-again").catch((error) => ({ error: JSON.stringify(error) ?? String(error) }))
            if (action === "acknowledge") await call("desktop_update_acknowledge")
        } catch (error) {
            await fetch(report, { method: "POST", body: JSON.stringify({ error: JSON.stringify(error) ?? String(error) }) }).catch(() => undefined)
        }
        setTimeout(turn, 1000)
    }
    void turn()
}

/** `prefix`: o do site, sem barra no fim. `folder`: o que `manifest.mjs` gerou, servido no endereço de `manifest`. */
export function startTestSite({ prefix, manifest, folder, key, cert, ports }) {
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
        } else if (pathname.endsWith(SURFACE)) {
            response.setHeader("content-type", "text/html; charset=utf-8")
            response.end("<!doctype html><title>Teste</title><p data-desktop-surface>Aguardando</p>")
        } else {
            response.setHeader("content-type", "text/html; charset=utf-8")
            response.end(`<!doctype html><title>Teste</title><h1>Teste</h1><script>(${page})(${JSON.stringify(REPORT)}, ${JSON.stringify(prefix + SURFACE)})</script>`)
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
