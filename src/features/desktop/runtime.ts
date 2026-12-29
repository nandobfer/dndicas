import { useSyncExternalStore } from "react"
import { audioRegistrationSchema, audioStatusSchema, DESKTOP_CONTRACT, infoSchema, reportSchema, savedWindowSchema, windowTicketSchema, type DesktopAudioStatus, type DesktopCapability, type DesktopInfo, type DesktopReport, type DesktopSignal, type DesktopWindowKind, type SavedDesktopWindow } from "./contracts"
import { foundMapSchema, mapCacheStatusSchema, nativePlanSchema, type FoundMap, type MapAddress, type MapCacheStatus, type MapCacheTarget, type MapEntry } from "./cache-contract"
import type { MapView } from "@/features/vtt-engine/contracts"
import { updateStatusSchema, type UpdateHold, type UpdateRequest, type UpdateStatus } from "./update-contract"

declare global {
    interface Window {
        /** Marca criada pela janela do aplicativo antes da página. Indica o ambiente, nunca autoriza nada. */
        __DNDICAS_DESKTOP__?: { contract: number }
        /** Quadros de animação da página principal. Ausente nas instalações anteriores às janelas destacáveis. */
        __DNDICAS_FRAMES__?: { request: (callback: FrameRequestCallback) => number; cancel: (id: number) => void }
    }
}

export type DesktopState =
    | { status: "absent" }
    | { status: "loading" }
    | { status: "ready"; info: DesktopInfo }
    /** Contrato de outra versão ou resposta inválida: a página segue como na web, sem recursos nativos. */
    | { status: "incompatible"; info: DesktopInfo | null }

const ABSENT: DesktopState = { status: "absent" }
const LOADING: DesktopState = { status: "loading" }
let state: DesktopState | undefined
const listeners = new Set<() => void>()

export const isDesktop = () => typeof window !== "undefined" && Boolean(window.__DNDICAS_DESKTOP__)

function current(): DesktopState {
    return (state ??= isDesktop() ? LOADING : ABSENT)
}

function publish(next: DesktopState) {
    state = next
    for (const listener of listeners) listener()
}

type Arguments = Record<string, unknown> | Uint8Array
async function invoke(command: string, args?: Arguments, options?: { headers: Record<string, string> }): Promise<unknown> {
    const tauri = await import("@tauri-apps/api/core")
    return tauri.invoke(command, args, options)
}

let loading: Promise<void> | undefined
/** Negocia o contrato uma vez por página. */
export function connectDesktop(): Promise<void> {
    if (current().status !== "loading") return Promise.resolve()
    return (loading ??= invoke("desktop_info").then(
        (value) => {
            const info = infoSchema.safeParse(value).data ?? null
            publish(info?.contract === DESKTOP_CONTRACT && info.capabilities.includes("desktop.info") ? { status: "ready", info } : { status: "incompatible", info })
        },
        () => publish({ status: "incompatible", info: null }),
    ))
}

export function hasCapability(capability: DesktopCapability, of: DesktopState = current()) {
    return of.status === "ready" && of.info.capabilities.includes(capability)
}

function subscribe(listener: () => void) {
    listeners.add(listener)
    return () => void listeners.delete(listener)
}

/** No servidor e na hidratação o ambiente é sempre a web. */
export function useDesktop(): DesktopState {
    return useSyncExternalStore(subscribe, current, () => ABSENT)
}

async function call(capability: DesktopCapability, command: string, args?: Arguments, options?: { headers: Record<string, string> }) {
    if (!hasCapability(capability)) throw new Error("Recurso indisponível nesta versão do Dndicas Desktop.")
    return invoke(command, args, options)
}

export const openExternalAuth = (reference: string) => call("desktop.externalAuth", "desktop_external_auth", { reference })
export const endExternalAuth = (reference: string, completed: boolean) => call("desktop.externalAuth", "desktop_external_auth_end", { reference, completed })
export const openExternalLink = (url: string) => call("desktop.externalLinks", "desktop_external_link", { url })

let latest: { at: number; reading: Promise<DesktopReport | null> } | undefined
export function readDesktopReport(): Promise<DesktopReport | null> {
    latest = { at: performance.now(), reading: askReport() }
    return latest.reading
}
/** A última leitura, se começou depois de `since` e há menos de `age` ms, ou uma nova. Quem mede e quem mostra dividem a mesma consulta. */
export const recentDesktopReport = (age: number, since = -Infinity) => (latest && latest.at > since && performance.now() - latest.at < age ? latest.reading : readDesktopReport())
async function askReport(): Promise<DesktopReport | null> {
    try {
        return reportSchema.safeParse(await call("desktop.diagnostics", "desktop_diagnostics")).data ?? null
    } catch {
        return null
    }
}

/** Conta um acontecimento no diagnóstico local. Falha da coleta nunca chega a quem usa. */
export function markDesktop(signal: DesktopSignal) {
    if (!isDesktop()) return
    void connectDesktop()
        .then(() => call("desktop.diagnostics", "desktop_diagnostics_mark", { signal }))
        .catch(() => undefined)
}

const update = (command: string, args?: Record<string, unknown>) => call("desktop.updates", `desktop_update_${command}`, args)

/** `null`: resposta fora do contrato. */
export const readUpdateStatus = async (): Promise<UpdateStatus | null> => updateStatusSchema.safeParse(await update("status")).data ?? null
export const checkUpdate = () => update("check")
export const reportActivity = (page: number, holds: UpdateHold[], probe: number | null, frozen: boolean) => update("activity", { page, holds, probe, frozen })
export const requestUpdate = (request: UpdateRequest) => update("request", { request })
export const cancelUpdateSchedule = () => update("cancel_schedule")
/** Desiste só da saída `exit`; recusado se ela já terminou. */
export const cancelUpdateExit = (exit: number) => update("cancel_exit", { exit })
export const acknowledgeUpdate = () => update("acknowledge")

const auxiliary = (command: string, args: Record<string, unknown>) => call("desktop.windows", `desktop_window_${command}`, args)

/** Autoriza uma única abertura, por poucos segundos. */
export const prepareWindow = async (args: { kind: DesktopWindowKind; context: string; key: string; restored: boolean }) => windowTicketSchema.parse(await auxiliary("prepare", args))
export const controlWindow = (id: number, action: "ready" | "focus" | "close" | "failed") => auxiliary("control", { id, action })
/** De trás para a frente. Entradas que esta versão do site não conhece são ignoradas. */
export async function readSavedWindows(context: string): Promise<SavedDesktopWindow[]> {
    const saved = await auxiliary("saved", { context })
    return Array.isArray(saved) ? saved.flatMap((value) => savedWindowSchema.safeParse(value).data ?? []) : []
}
export const saveWindow = (args: { context: string; key: string; detached: boolean; zoom: number | null }) => auxiliary("save", args)
export const resetSavedWindows = (context: string) => auxiliary("reset", { context })
export const answerExit = (decision: "wait" | "stay" | "leave") => auxiliary("leave", { decision })

/** Só uma combinação fica registrada: a nova toma o lugar da anterior. */
export const registerShortcut = async (shortcut: string) => audioRegistrationSchema.parse(await call("desktop.audio", "desktop_audio_register", { shortcut }))
export const unregisterShortcut = (id: number) => call("desktop.audio", "desktop_audio_unregister", { id })
export const readAudioStatus = async (): Promise<DesktopAudioStatus> => audioStatusSchema.parse(await call("desktop.audio", "desktop_audio_status"))

const cache = (command: string, args?: Arguments, options?: { headers: Record<string, string> }) => call("desktop.mapCache", `desktop_cache_${command}`, args, options)

export const findMap = async (at: MapAddress): Promise<FoundMap> => foundMapSchema.parse(await cache("find", { at }))
/** `secret`: a chave que o servidor mandou ao confirmar este arquivo. */
export async function readStoredMap(at: MapAddress, tag: string, secret: string): Promise<ArrayBuffer> {
    const bytes = await cache("read", { at, tag, secret })
    if (Object.prototype.toString.call(bytes) !== "[object ArrayBuffer]" || !(bytes as ArrayBuffer).byteLength) throw new Error("Resposta fora do contrato")
    return bytes as ArrayBuffer
}
/** Os bytes vão no corpo, sem virar uma lista em JSON. */
export const storeMap = (entry: MapEntry, body: ArrayBuffer) => cache("write", new Uint8Array(body), { headers: { "x-map-entry": JSON.stringify(entry) } })
export const forgetStoredMaps = async (target: MapCacheTarget): Promise<MapCacheStatus> => mapCacheStatusSchema.parse(await cache("forget", { target }))
export const clearStoredMaps = async (): Promise<MapCacheStatus> => mapCacheStatusSchema.parse(await cache("clear"))
export const readMapCacheStatus = async (): Promise<MapCacheStatus> => mapCacheStatusSchema.parse(await cache("status"))
export const planNatively = async (view: MapView, previous: number | null) => nativePlanSchema.parse(await call("desktop.nativeEngine", "desktop_engine_plan", { view, previous }))
