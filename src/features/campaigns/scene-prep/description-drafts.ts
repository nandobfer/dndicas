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
/** Entre as abas do navegador, ou só desta. */
const shared = () => localStorage,
    tabOnly = () => sessionStorage
const read = (key: string, storage: () => Storage = shared) => attempt(() => stored.safeParse(JSON.parse(storage().getItem(key) ?? "null")).data) ?? null
const write = (key: string, { request, base }: PlaceEdit, storage: () => Storage = shared) =>
    !!attempt(() => {
        storage().setItem(key, JSON.stringify({ request, base, at: Date.now() }))
        return true
    })
const forget = (key: string, storage: () => Storage = shared) => void attempt(() => storage().removeItem(key))

/** Segura a chave até a página sair. `false`: outra aba já a segura. */
function hold(key: string): Promise<boolean> {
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
/**
 * Passa para esta aba a cópia mais nova entre as de abas que já fecharam. Cada origem é lida e apagada com a trava dela: uma aba
 * que reabriu nesse meio-tempo já a segura, e o texto continua dela.
 */
async function adopt(name: string, own: string): Promise<PlaceEdit | null> {
    const others = Object.keys(localStorage)
        .filter((key) => key.startsWith(`${name}:`) && key !== own && read(key))
        .sort((a, b) => (read(b)?.at ?? 0) - (read(a)?.at ?? 0))
    for (const key of others) {
        const adopted = await navigator.locks.request(key, { ifAvailable: true }, (lock) => {
            const kept = lock && (read(own) ?? read(key))
            // A cópia antiga só sai depois de a nova estar guardada.
            if (kept && !read(own) && write(own, kept)) forget(key)
            return kept
        })
        if (adopted) return adopted
    }
    return null
}

export interface PlaceDrafts {
    /** O que esta aba, ou uma que já fechou, não conseguiu salvar. */
    kept: PlaceEdit | null
    write: (edit: PlaceEdit) => void
    /** Este texto foi salvo ou descartado. */
    remove: (request: PlaceRequest) => void
}
const draftsAt = (own: string, storage: () => Storage, kept: PlaceEdit | null): PlaceDrafts => ({
    kept,
    write: (edit) => void write(own, edit, storage),
    remove: (request) => {
        const now = read(own, storage)
        if (now && sameRequest(now.request, request)) forget(own, storage)
    },
})
export async function openDrafts(name: string): Promise<PlaceDrafts> {
    // Sem Web Locks (página sem HTTPS) não há como saber se outra aba usa a mesma chave: o texto fica no armazenamento da própria
    // aba. Duplicá-la copia o texto, e dali em diante cada uma tem o seu.
    if (!navigator.locks) return draftsAt(`${name}:draft`, tabOnly, read(`${name}:draft`, tabOnly))
    const claiming = tabs.get(name) ?? claim(name)
    tabs.set(name, claiming)
    const own = await claiming
    return draftsAt(own, shared, read(own) ?? (await adopt(name, own).catch(() => null)))
}
