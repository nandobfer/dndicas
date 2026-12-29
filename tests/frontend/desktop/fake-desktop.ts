import { Window as OtherWindow } from "happy-dom"
import { vi } from "vitest"

export const info = { contract: 1, version: "0.1.0", platform: "windows", arch: "x86_64", channel: "teste", capabilities: ["desktop.info", "desktop.externalAuth", "desktop.externalLinks", "desktop.diagnostics", "desktop.updates"] }
export const report = {
    uptimeMs: 9_000, launches: 3, interfaceMs: 2_400, tableMs: null,
    auth: { started: 2, completed: 1, cancelled: 1, failedStart: 0, failedApproval: 0, failedExchange: 0 },
    recovery: { lost: 1, restored: 1, failed: 0, pageFailures: 0 },
    mainMemory: { current: 50 * 1024 ** 2, peak: 60 * 1024 ** 2 }, webviewMemory: null, webviewProcesses: null,
    samples: { taken: 0, unavailable: 4, dropped: 0 },
}

export const updateStatus = {
    page: 7, phase: "current", awaitingCheck: null as number | null, release: null as { version: string; published: string; notes: string } | null, progress: null as { received: number; total: number } | null, holds: [] as string[],
    checkedAt: 1_767_000_000_000, failure: null as string | null, outcome: null as { ending: string; version: string; notes: string } | null,
    report: { checks: 2, detected: 1, downloadsStarted: 1, downloadsCompleted: 1, installsRequested: 0, installsConfirmed: 0, deferrals: 3, failures: { network: 1, signature: 1 }, checkMs: 400, downloadMs: 9_000, installMs: 95_000 as number | null, lost: 0 },
}

/** Ponte do Tauri simulada. Chame antes de importar os módulos do app: o ambiente é lido uma vez por página. */
export function installDesktop(answers: Record<string, (args: Record<string, unknown>) => unknown> = {}) {
    const invoke = vi.fn(async (command: string, args: Record<string, unknown> = {}) => {
        if (answers[command]) return answers[command](args)
        return command === "desktop_info" ? info : command === "desktop_diagnostics" ? report : command === "desktop_update_status" ? updateStatus : null
    })
    Object.assign(window, { __DNDICAS_DESKTOP__: { contract: 1 }, __TAURI_INTERNALS__: { invoke } })
    const signals = () => invoke.mock.calls.filter(([command]) => command === "desktop_diagnostics_mark").map(([, args]) => args?.signal)
    return { invoke, signals }
}
/** Janelas auxiliares abertas pelo aplicativo simulado, cada uma com o próprio documento. */
export function installWindows(saved: { key: string; kind: string; detached: boolean; zoom: number | null }[] = [], answers: Parameters<typeof installDesktop>[0] = {}) {
    const views: Window[] = []
    const open = () => {
        const view = new OtherWindow({ url: window.location.origin }) as unknown as Window
        view.document.body.innerHTML = "<p data-desktop-surface>Aguardando a mesa…</p>"
        views.push(view)
        return view
    }
    // O happy-dom não abre `<iframe>`: o documento de onde as janelas recolhidas esperam é outro, como no navegador.
    const inner = new WeakMap<HTMLIFrameElement, Document>()
    Object.defineProperty(HTMLIFrameElement.prototype, "contentDocument", {
        configurable: true,
        get(this: HTMLIFrameElement) {
            if (!inner.has(this)) inner.set(this, new OtherWindow().document as unknown as Document)
            return inner.get(this)
        },
    })
    let id = 0
    const { invoke } = installDesktop({
        desktop_info: () => ({ ...info, capabilities: [...info.capabilities, "desktop.windows"] }),
        desktop_window_prepare: () => ({ id: ++id, ticket: `t${id}` }),
        desktop_window_saved: () => saved,
        ...answers,
    })
    const opening = vi.spyOn(window, "open").mockImplementation(open)
    const calls = (command: string) => invoke.mock.calls.filter(([name]) => name === `desktop_window_${command}`).map(([, args]) => args)
    return { views, open, opening, calls, invoke }
}
export function removeDesktop() {
    Reflect.deleteProperty(window, "__DNDICAS_DESKTOP__")
    Reflect.deleteProperty(window, "__TAURI_INTERNALS__")
}
