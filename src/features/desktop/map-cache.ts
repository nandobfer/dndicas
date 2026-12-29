import { MAP_CACHE_HEADER, MAP_KEY_HEADER, MAX_CACHED_MAP, type CachedMapKind, type FoundMap, type MapAddress, type MapCacheTarget } from "./cache-contract"
import { desktopUsage, type CacheFault, type MapOutcome } from "./cache-telemetry"
import { connectDesktop, findMap, forgetStoredMaps, hasCapability, isDesktop, readStoredMap, storeMap } from "./runtime"

/** Mapa publicado que a tela espera abrir, e para quem. */
export type PublishedMap = {
    account: string
    campaign: string
    member: string
    role: string
    access: number
    scene: string
    revision: number
    /** A mesa já é outra: confira de novo o que está publicado. */
    outdated: () => void
}
export type MapReading<T> = {
    kind: CachedMapKind
    url: string
    signal: AbortSignal
    /** A pessoa e o acesso ainda são os da abertura. */
    current: () => boolean
    decode: (bytes: Blob) => Promise<T>
    /** O servidor confirmou o acesso e disse qual é o arquivo, antes de os bytes chegarem. */
    confirmed?: (tag: string) => void
    /** Acompanha os bytes enquanto estão na memória. Devolve como soltá-los. */
    hold: (bytes: number) => () => void
}

/** Um disco lento não segura a abertura: depois disto, o mapa vem da rede. */
const FIND_MS = 1_500
const READ_MS = 10_000
export const canStoreMaps = () => hasCapability("desktop.mapCache")

async function within<T>(work: Promise<T>, ms: number) {
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
        return await Promise.race([work, new Promise<never>((_, reject) => (timer = setTimeout(() => reject(new Error("Sem resposta do aplicativo")), ms)))])
    } finally {
        clearTimeout(timer)
    }
}
/** `undefined`: o cache não ajudou, e a abertura segue pela rede. */
async function attempt<T>(fault: CacheFault, work: Promise<T>, ms: number): Promise<T | undefined> {
    try {
        return await within(work, ms)
    } catch {
        desktopUsage.fault(fault)
    }
}

/** Apaga o que deixou de valer. Falha não impede nada: sem a chave do servidor, o arquivo que sobrou não abre. */
export async function forgetMaps(target: MapCacheTarget): Promise<void> {
    if (!isDesktop()) return
    await connectDesktop()
    if (canStoreMaps()) await attempt("forget", forgetStoredMaps(target), READ_MS)
}
/** Nenhuma conta tem este nome: apaga o de todas. */
export const forgetEveryone = () => forgetMaps({ kind: "others", account: "-" })

/**
 * Lê um arquivo do mapa publicado. Toda leitura passa pelo servidor, uma vez: com cópia local, ele só a confirma e entrega a chave; sem
 * ela, manda o arquivo. Sem resposta do servidor, nada abre, mesmo com a cópia no disco.
 */
export async function readPublishedMap<T>(map: PublishedMap, { kind, url, signal, current, decode, confirmed, hold }: MapReading<T>): Promise<T> {
    const { account, campaign, scene } = map,
        slot = `${scene}:${kind}`,
        at: MapAddress = { account, campaign, access: `${map.member}:${map.role}:${map.access}`, slot }
    let outcome: MapOutcome = "failed",
        /** Deixa de ser quando o servidor recusa ou responde com o que não pode ser guardado. */
        eligible = true,
        /** Só a geração desta abertura vale para gravar: uma nova desfaria a limpeza feita no meio do caminho. */
        target: FoundMap | undefined
    const check = () => {
        if (!signal.aborted && current()) return
        outcome = "cancelled"
        throw new Error("Abertura encerrada")
    }
    const ask = async (tag?: string) => {
        const reply = await fetch(url, {
            cache: "no-store",
            credentials: "same-origin",
            headers: { [MAP_CACHE_HEADER]: `${scene}:${map.revision}`, ...(tag ? { "If-None-Match": tag } : {}) },
            signal,
        })
        check()
        if (reply.ok || (tag && reply.status === 304)) {
            eligible = lasting(reply) && reply.headers.has(MAP_KEY_HEADER)
            return reply
        }
        void reply.body?.cancel().catch(() => {})
        outcome = "refused"
        if ([401, 403, 404].includes(reply.status)) void forgetMaps({ kind: "campaign", campaign })
        else if (reply.status === 409) map.outdated()
        else outcome = "failed"
        eligible = outcome === "failed"
        throw new Error("Mapa recusado")
    }
    const lasting = (reply: Response) => !/no-store/i.test(reply.headers.get("cache-control") ?? "")
    const open = async (bytes: ArrayBuffer, type: string) => {
        const release = hold(bytes.byteLength)
        try {
            const image = await decode(new Blob([bytes], { type }))
            check()
            return image
        } finally {
            release()
        }
    }
    /** A cópia confirmada. Ilegível ou sem chave, não vale nada. */
    async function local({ entry }: FoundMap, reply: Response) {
        const key = reply.headers.get(MAP_KEY_HEADER)
        if (!entry || !key || !lasting(reply)) return
        confirmed?.(entry.tag)
        const start = performance.now(),
            bytes = await attempt("read", readStoredMap(at, entry.tag, key), READ_MS)
        check()
        if (!bytes) return
        const ms = performance.now() - start
        try {
            const image = await open(bytes, "")
            desktopUsage.recovered(bytes.byteLength, ms)
            outcome = "hit"
            return { image }
        } catch (error) {
            if (outcome === "cancelled") throw error
            check()
            desktopUsage.fault("read")
            // O descarte muda a geração: a próxima abertura volta a guardar.
            target = undefined
            void forgetMaps({ kind: "slot", account, campaign, slot })
        }
    }
    async function remote(reply: Response) {
        const tag = reply.headers.get("etag"),
            key = reply.headers.get(MAP_KEY_HEADER)
        if (tag) confirmed?.(tag)
        const bytes = await reply.arrayBuffer()
        desktopUsage.downloaded(bytes.byteLength)
        if (!tag || bytes.byteLength > MAX_CACHED_MAP) eligible = false
        check()
        const image = await open(bytes, reply.headers.get("content-type") ?? "")
        outcome = "miss"
        if (!lasting(reply)) void forgetMaps({ kind: "slot", account, campaign, slot })
        else if (target && tag && key && bytes.byteLength <= MAX_CACHED_MAP) {
            const release = hold(bytes.byteLength)
            // Sem espera: o mapa já pode aparecer. A geração impede que ela desfaça uma limpeza.
            void attempt("write", storeMap({ at, tag, key, generation: target.generation }, bytes), READ_MS).finally(release)
        }
        return image
    }
    try {
        const found = (target = await attempt("find", findMap(at), FIND_MS))
        check()
        const reply = await ask(found?.entry?.tag)
        if (reply.status !== 304) return await remote(reply)
        const kept = await local(found!, reply)
        if (kept) return kept.image
        // Uma única volta à rede, sem o validador que levaria ao mesmo 304. A cópia ilegível sai do disco sem mudar a geração.
        return await remote(await ask())
    } catch (error) {
        if (signal.aborted) outcome = "cancelled"
        throw error
    } finally {
        desktopUsage.finished(outcome, eligible)
    }
}
