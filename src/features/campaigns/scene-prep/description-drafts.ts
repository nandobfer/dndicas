import { z } from "zod"
import { randomId } from "@/lib/random-id"
import { placeRequest, type PlaceRequest } from "./description"

/**
 * O texto da descrição que ainda não foi salvo, guardado no navegador (DND-154): uma falha de envio seguida de recarga não o perde.
 * Cada aba tem a sua cópia, e nenhuma escreve sobre a de outra.
 */

/** O que ainda não foi salvo, e sobre qual revisão foi escrito. */
export interface PlaceEdit {
    request: PlaceRequest
    base: number
}
const stored = z.object({ request: placeRequest, base: z.number().int().min(0), at: z.number() })
/** Quanto esperar a página anterior desta aba soltar a trava, numa recarga. */
const RELEASE_MS = 500

export const sameRequest = (a: PlaceRequest, b: PlaceRequest) => placeRequest.keyof().options.every((field) => a[field] === b[field])

/** Sem armazenamento, o texto continua valendo enquanto a janela estiver aberta. */
function attempt<T>(run: () => T): T | null {
    try {
        return run()
    } catch {
        return null
    }
}
const read = (key: string) => attempt(() => stored.safeParse(JSON.parse(localStorage.getItem(key) ?? "null")).data) ?? null
const write = (key: string, { request, base }: PlaceEdit) =>
    !!attempt(() => {
        localStorage.setItem(key, JSON.stringify({ request, base, at: Date.now() }))
        return true
    })
const forget = (key: string) => void attempt(() => localStorage.removeItem(key))

/** Segura a chave até a página sair. `false`: outra aba já a segura. Sem Web Locks, não há como saber. */
function hold(key: string): Promise<boolean> {
    if (!navigator.locks) return Promise.resolve(true)
    return new Promise((resolve) => {
        navigator.locks
            .request(key, { signal: AbortSignal.timeout(RELEASE_MS) }, () => {
                resolve(true)
                return new Promise<never>(() => undefined)
            })
            .catch(() => resolve(false))
    })
}
const tabs = new Map<string, Promise<string>>()
/** A chave desta aba. Recarregar mantém a mesma; duplicar a aba também a copia, e aí a cópia ganha outra. */
async function claim(name: string): Promise<string> {
    const before = attempt(() => sessionStorage.getItem(name))
    if (before && (await hold(before))) return before
    const key = `${name}:${randomId()}`
    await hold(key)
    attempt(() => sessionStorage.setItem(name, key))
    return key
}
/** A cópia mais nova entre as de abas que não estão mais abertas. */
async function abandoned(name: string): Promise<string | undefined> {
    if (!navigator.locks) return
    const held = new Set((await navigator.locks.query()).held?.map((lock) => lock.name))
    return Object.keys(localStorage)
        .filter((key) => key.startsWith(`${name}:`) && !held.has(key) && read(key))
        .sort((a, b) => read(b)!.at - read(a)!.at)[0]
}

export interface PlaceDrafts {
    /** O que esta aba, ou uma que já fechou, não conseguiu salvar. */
    kept: PlaceEdit | null
    write: (edit: PlaceEdit) => void
    /** Este texto foi salvo ou descartado. */
    remove: (request: PlaceRequest) => void
}
export async function openDrafts(name: string): Promise<PlaceDrafts> {
    const claiming = tabs.get(name) ?? claim(name)
    tabs.set(name, claiming)
    const own = await claiming
    let kept = read(own)
    if (!kept) {
        const left = await abandoned(name).catch(() => undefined)
        kept = left ? read(left) : null
        // Passa a ser desta aba; a cópia antiga só sai depois de a nova estar guardada.
        if (left && kept && write(own, kept)) forget(left)
    }
    return {
        kept,
        write: (edit) => void write(own, edit),
        remove: (request) => {
            const now = read(own)
            if (now && sameRequest(now.request, request)) forget(own)
        },
    }
}
