import type { NextRequest } from "next/server"
import { requirePermissionActor } from "@/features/auth/server/actor"
import { crossOriginRefusal } from "@/features/external-apps/server/request-origin"
import { epicDiagnostics } from "@/features/telemetry/server/epic-diagnostics"
import type { Series } from "@/features/telemetry/series"
import { ok } from "@/lib/api/responses"
import { DomainError, withRoute } from "@/lib/api/route"
import { APP_VERSION } from "@/lib/config/version"
import { AGE_MS, LOT_BYTES, lotSchema, type CollectionReply, type Receipt } from "../engine/diagnostic-contract"
import { requireCampaignMember } from "./access"
import { requirePlayable } from "./adventures/playable"

const MINUTE_MS = 60_000
const PER_MINUTE = 30
/** Folga para a diferença entre os relógios. */
const AHEAD_MS = MINUTE_MS
const MAX_KNOWN = 5_000

/** Em memória: o app roda em processo único. */
const store = globalThis as typeof globalThis & { __engineDiagnostics?: { hits: Map<string, { since: number; count: number }>; known: Map<string, { at: number; receipt: Receipt }> } }
const memory = () => (store.__engineDiagnostics ??= { hits: new Map(), known: new Map() })

function limit(person: string) {
    const { hits } = memory(),
        now = Date.now()
    for (const [key, { since }] of hits) if (now - since >= MINUTE_MS) hits.delete(key)
    const own = hits.get(person)
    if (!own) hits.set(person, { since: now, count: 1 })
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
const off = () => answer({ enabled: false, publication: null, available: false, confirmed: [], lost: [], ...nothing })
/** Desligado no meio, ainda diz o que houve com os envios anteriores. */
function reply(receipt = nothing) {
    const status = epicDiagnostics()?.status()
    return status ? answer({ ...status, ...receipt }) : off()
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
        return lotSchema.safeParse(JSON.parse(Buffer.concat(chunks).toString())).data
    } catch {
        return undefined
    }
}

/** Se há coleta neste ambiente e o que o Opex já confirmou. */
export const diagnosticsStatusRoute = withRoute<{ id: string }>(async ({ req, params }) => {
    await player(params.id)
    return refused(req) ? off() : reply()
})

/** Agregados de um minuto de mesa. A pessoa e a campanha servem só para autorizar: não seguem com os dados nem são gravadas. */
export const diagnosticsRoute = withRoute<{ id: string }>(async ({ req, params }) => {
    const refusal = crossOriginRefusal(req, { requireJson: true })
    if (refusal) throw new DomainError(refusal.status, "Envie o diagnóstico pela mesa do D&Dicas.", refusal.code)
    const person = await player(params.id),
        emitter = epicDiagnostics()
    if (refused(req)) return off()
    if (!emitter?.enabled) return reply()
    limit(person)
    const lot = await readLot(req)
    if (!lot || lot.window.to > Date.now() + AHEAD_MS) {
        emitter.refuse()
        throw new DomainError(400, "O diagnóstico enviado não é válido.", "INVALID_DIAGNOSTICS")
    }
    if (lot.publication !== emitter.status().publication || lot.release !== APP_VERSION)
        throw new DomainError(409, "A mesa foi atualizada. Recarregue a página para voltar a enviar o diagnóstico.", "DIAGNOSTICS_STALE")
    const { known } = memory(),
        key = `${person}:${lot.id}`,
        now = Date.now()
    for (const [old, { at }] of known) {
        if (now - at < AGE_MS && known.size < MAX_KNOWN) break
        known.delete(old)
    }
    let receipt = known.get(key)?.receipt
    if (!receipt) known.set(key, { at: now, receipt: (receipt = emitter.accept(lot.series as Series[], lot.window)) })
    return reply(receipt)
})
