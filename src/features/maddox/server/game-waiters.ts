import { MADDOX_MCP_WAIT_MAX_S } from "../constants"

/**
 * Espera curta das ferramentas do MCP das campanhas (DND-28) — SOMENTE servidor, em `globalThis` (processo único).
 * `waitSeconds` acorda na próxima mudança da campanha: mesa (`publishGameChanged`), entrevista, tarefa do mestre criada
 * ou concluída. Nunca há laço: quem espera relê o estado uma vez e devolve.
 */

type Waiter = () => void

const globalRef = globalThis as typeof globalThis & { __maddoxGameWaiters?: Map<string, Set<Waiter>> }
const waiters: Map<string, Set<Waiter>> = (globalRef.__maddoxGameWaiters ??= new Map())

/** Acorda quem espera uma mudança desta campanha. */
export function notifyCampaignWaiters(campaignId: string): void {
    const set = waiters.get(campaignId)
    if (!set) return
    waiters.delete(campaignId)
    for (const wake of set) wake()
}

/** Limita o `waitSeconds` pedido ao teto (0 = não espera). */
export function clampWaitSeconds(value: number | null | undefined): number {
    if (!value || !Number.isFinite(value) || value <= 0) return 0
    return Math.min(MADDOX_MCP_WAIT_MAX_S, Math.floor(value))
}

/**
 * Inscreve-se na próxima mudança ANTES de ler o estado (sem janela entre a leitura e a espera): `promise` resolve `true`
 * na mudança e `false` no fim do prazo; `cancel` desfaz a inscrição.
 */
export function subscribeCampaignChange(campaignId: string, seconds: number): { promise: Promise<boolean>; cancel: () => void } {
    const wait = clampWaitSeconds(seconds)
    if (!wait) return { promise: Promise.resolve(false), cancel: () => undefined }
    let done!: (value: boolean) => void
    const promise = new Promise<boolean>((resolve) => (done = resolve))
    const remove = () => {
        clearTimeout(timer)
        waiters.get(campaignId)?.delete(wake)
        if (waiters.get(campaignId)?.size === 0) waiters.delete(campaignId)
    }
    const wake = () => {
        remove()
        done(true)
    }
    const timer = setTimeout(() => {
        remove()
        done(false)
    }, wait * 1000)
    timer.unref?.()
    let set = waiters.get(campaignId)
    if (!set) {
        set = new Set()
        waiters.set(campaignId, set)
    }
    set.add(wake)
    return {
        promise,
        cancel: () => {
            remove()
            done(false)
        },
    }
}

/**
 * Espera a próxima mudança da campanha ou o fim do prazo. `ready` (opcional) é conferido antes: já pronto, não espera.
 * Devolve `true` quando acordou por uma mudança.
 */
export async function waitForCampaignChange(campaignId: string, seconds: number, ready?: () => Promise<boolean>): Promise<boolean> {
    const wait = clampWaitSeconds(seconds)
    if (!wait) return false
    if (ready && (await ready())) return true
    return new Promise<boolean>((resolve) => {
        let set = waiters.get(campaignId)
        if (!set) {
            set = new Set()
            waiters.set(campaignId, set)
        }
        const wake = () => {
            clearTimeout(timer)
            resolve(true)
        }
        const timer = setTimeout(() => {
            waiters.get(campaignId)?.delete(wake)
            if (waiters.get(campaignId)?.size === 0) waiters.delete(campaignId)
            resolve(false)
        }, wait * 1000)
        timer.unref?.()
        set.add(wake)
    })
}
