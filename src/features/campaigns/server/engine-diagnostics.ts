import { createHash, randomUUID } from "node:crypto"
import type { NextRequest } from "next/server"
import { requirePermissionActor } from "@/features/auth/server/actor"
import { crossOriginRefusal } from "@/features/external-apps/server/request-origin"
import { epicDiagnostics } from "@/features/telemetry/server/epic-diagnostics"
import type { Series } from "@/features/telemetry/series"
import { ok } from "@/lib/api/responses"
import { DomainError, withRoute } from "@/lib/api/route"
import { APP_VERSION } from "@/lib/config/version"
import { LOT_BYTES, lotSchema, type CollectionReply, type LotResult, type Receipt } from "../engine/diagnostic-contract"
import { requireCampaignMember } from "./access"
import { requirePlayable } from "./adventures/playable"

const MINUTE_MS = 60_000
const PER_MINUTE = 30
/** Folga para a diferença entre os relógios. */
const AHEAD_MS = MINUTE_MS
const MAX_KNOWN = 5_000
/** Mais do que a página espera por uma confirmação. */
const KNOWN_MS = 25 * MINUTE_MS

/** Um lote já respondido. `hash`: o reenvio tem o mesmo conteúdo. */
type Known = { at: number; person: string; hash: string; receipt: Receipt; result: LotResult }
/** `generation` nasce com `known`: um lote de outra geração pode já ter sido somado, e aqui ninguém lembra. */
type Memory = { generation: string; hits: Map<string, { since: number; count: number }>; known: Map<string, Known> }
/** Em memória: o app roda em processo único. */
const store = globalThis as typeof globalThis & { __engineDiagnostics?: Memory }
const memory = () => (store.__engineDiagnostics ??= { generation: randomUUID(), hits: new Map(), known: new Map() })

/** `who`: a pessoa, com um prefixo para as consultas não gastarem a cota dos envios. */
function limit(who: string) {
    const { hits } = memory(),
        now = Date.now()
    for (const [key, { since }] of hits) if (now - since >= MINUTE_MS) hits.delete(key)
    const own = hits.get(who)
    if (!own) hits.set(who, { since: now, count: 1 })
    else if (++own.count > PER_MINUTE) throw new DomainError(429, "Muitos envios de diagnóstico. Aguarde um minuto.", "RATE_LIMITED")
}
async function player(id: string) {
    const { id: person } = await requirePermissionActor("campaigns.play")
    requirePlayable((await requireCampaignMember(id, person)).campaign)
    return person
}
const nothing: Receipt = { batch: null, accepted: 0, discarded: 0 }
/** Quem pede para não ser medido não é, mesmo que a página envie. */
const refused = ({ headers }: NextRequest) => headers.get("dnt") === "1" || headers.get("sec-gpc") === "1"
const answer = (reply: Omit<CollectionReply, "now">) => ok<CollectionReply>({ ...reply, now: Date.now() }, { headers: { "Cache-Control": "no-store" } })
const off = () => answer({ enabled: false, publication: null, generation: null, period: null, rates: [], result: null, available: false, confirmed: [], lost: [], ...nothing })
/** Só sai o que venceu: esquecer antes deixaria um reenvio somar de novo. */
function remembered() {
    const { known } = memory(),
        now = Date.now()
    for (const [old, { at }] of known) {
        if (now - at < KNOWN_MS) break
        known.delete(old)
    }
    return known
}
/** Desligado no meio, ainda diz o que houve com os envios anteriores. Cada pessoa só sabe dos que levam medições dela. */
function reply(person: string, result: LotResult = null, receipt = nothing) {
    const status = epicDiagnostics()?.status()
    if (!status) return off()
    const own = new Set([...remembered().values()].flatMap((each) => (each.person === person && each.receipt.batch ? [each.receipt.batch] : []))),
        mine = (batches: string[]) => batches.filter((batch) => own.has(batch))
    return answer({ ...status, generation: memory().generation, result, confirmed: mine(status.confirmed), lost: mine(status.lost), ...receipt })
}
/** Para de ler assim que passa do limite, com ou sem `Content-Length`. */
async function readLot(req: NextRequest) {
    const large = new DomainError(413, "O diagnóstico enviado é grande demais.", "PAYLOAD_TOO_LARGE")
    if (Number(req.headers.get("content-length")) > LOT_BYTES) throw large
    const reader = req.body?.getReader(),
        chunks: Uint8Array[] = []
    let size = 0
    for (let part = await reader?.read(); part && !part.done; part = await reader?.read()) {
        size += part.value.byteLength
        if (size > LOT_BYTES) {
            // Quem envia pode nunca responder ao cancelamento.
            void reader?.cancel().catch(() => {})
            throw large
        }
        chunks.push(part.value)
    }
    try {
        return JSON.parse(Buffer.concat(chunks).toString()) as unknown
    } catch {
        return undefined
    }
}

/** Se há coleta neste ambiente e o que o Opex já confirmou. */
export const diagnosticsStatusRoute = withRoute<{ id: string }>(async ({ req, params }) => {
    const person = await player(params.id)
    if (refused(req)) return off()
    limit(`status:${person}`)
    return reply(person)
})

/** Agregados de um minuto de mesa. A pessoa e a campanha servem só para autorizar e devolver o recibo: não seguem com os dados nem são gravadas. */
export const diagnosticsRoute = withRoute<{ id: string }>(async ({ req, params }) => {
    const refusal = crossOriginRefusal(req, { requireJson: true })
    if (refusal) throw new DomainError(refusal.status, "Envie o diagnóstico pela mesa do D&Dicas.", refusal.code)
    const person = await player(params.id),
        emitter = epicDiagnostics()
    if (refused(req)) return off()
    limit(`send:${person}`)
    if (!emitter) return off()
    const raw = await readLot(req),
        { publication, release } = (raw ?? {}) as { publication?: unknown; release?: unknown }
    // Antes do formato: a página de outra implantação pode falar outro. As perdas dela não são desta.
    if ((typeof publication === "string" && publication !== emitter.status().publication) || (typeof release === "string" && release !== APP_VERSION))
        throw new DomainError(409, "A mesa foi atualizada. Recarregue a página para voltar a enviar o diagnóstico.", "DIAGNOSTICS_STALE")
    const lot = lotSchema.safeParse(raw).data
    if (!lot || lot.window.to > Date.now() + AHEAD_MS) {
        if (emitter.enabled) emitter.refuse()
        throw new DomainError(400, "O diagnóstico enviado não é válido.", "INVALID_DIAGNOSTICS")
    }
    if (lot.generation !== memory().generation) return reply(person, "unknown")
    const known = remembered(),
        key = `${person}:${lot.id}`,
        hash = createHash("sha256").update(JSON.stringify(lot)).digest("hex"),
        before = known.get(key)
    if (before && before.hash !== hash) throw new DomainError(409, "Este envio de diagnóstico já foi recebido com outro conteúdo.", "DIAGNOSTICS_CONFLICT")
    if (before) return reply(person, before.result, before.receipt)
    // Sem lugar para o recibo, um reenvio somaria de novo.
    if (known.size >= MAX_KNOWN) throw new DomainError(429, "Muitos envios de diagnóstico. Aguarde um minuto.", "DIAGNOSTICS_FULL")
    const { period } = emitter.status(),
        // A página pode não ter sabido de uma pausa entre dois envios: o que ela mediu desde outro período não entra.
        result = period !== null && lot.period === period && lot.window.from >= period ? "received" : "refused",
        receipt = result === "received" ? emitter.accept(lot.series as Series[], lot.window, lot.sampling) : nothing
    // A recusa também fica: religar a coleta antes do reenvio não muda a resposta.
    known.set(key, { at: Date.now(), person, hash, receipt, result })
    return reply(person, result, receipt)
})
