import type { NextRequest } from "next/server"
import { requirePermissionActor } from "@/features/auth/server/actor"
import { crossOriginRefusal } from "@/features/external-apps/server/request-origin"
import { epicDiagnostics } from "@/features/telemetry/server/epic-diagnostics"
import type { Series } from "@/features/telemetry/series"
import { ok } from "@/lib/api/responses"
import { DomainError, withRoute } from "@/lib/api/route"
import { APP_VERSION } from "@/lib/config/version"
import { LOT_BYTES, lotSchema, type CollectionReply } from "../engine/diagnostic-contract"
import { requireCampaignMember } from "./access"
import { requirePlayable } from "./adventures/playable"

const MINUTE_MS = 60_000
const PER_MINUTE = 30
/** Reenvios reconhecidos por este tempo, mais longo que a validade de um lote na página. */
const KNOWN_MS = 10 * MINUTE_MS
const MAX_KNOWN = 5_000

/** Em memória: o app roda em processo único. */
const store = globalThis as typeof globalThis & { __engineDiagnostics?: { hits: Map<string, { since: number; count: number }>; known: Map<string, { at: number; batch: string }> } }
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
const off: CollectionReply = { enabled: false, publication: null, available: false, batch: null, confirmed: [], lost: [] }
/** Quem pede para não ser medido não é, mesmo que a página envie. */
const refused = ({ headers }: NextRequest) => headers.get("dnt") === "1" || headers.get("sec-gpc") === "1"
function reply(batch: string | null) {
    const status = epicDiagnostics()?.status()
    return ok<CollectionReply>(status?.enabled ? { ...status, batch } : off, { headers: { "Cache-Control": "no-store" } })
}

/** Se há coleta neste ambiente e o que o Opex já confirmou. */
export const diagnosticsStatusRoute = withRoute<{ id: string }>(async ({ req, params }) => {
    await player(params.id)
    return refused(req) ? ok(off, { headers: { "Cache-Control": "no-store" } }) : reply(null)
})

/** Agregados de um minuto de mesa. A pessoa e a campanha servem só para autorizar: não seguem com os dados nem são gravadas. */
export const diagnosticsRoute = withRoute<{ id: string }>(async ({ req, params }) => {
    const refusal = crossOriginRefusal(req, { requireJson: true })
    if (refusal) throw new DomainError(refusal.status, "Envie o diagnóstico pela mesa do D&Dicas.", refusal.code)
    const person = await player(params.id),
        emitter = epicDiagnostics()
    if (!emitter?.enabled || refused(req)) return ok(off, { headers: { "Cache-Control": "no-store" } })
    limit(person)
    const large = new DomainError(413, "O diagnóstico enviado é grande demais.", "PAYLOAD_TOO_LARGE")
    if (Number(req.headers.get("content-length")) > LOT_BYTES) throw large
    const text = await req.text()
    if (Buffer.byteLength(text) > LOT_BYTES) throw large
    let raw: unknown
    try {
        raw = JSON.parse(text)
    } catch {
        raw = null
    }
    const lot = lotSchema.safeParse(raw).data
    if (!lot) {
        emitter.refuse()
        throw new DomainError(400, "O diagnóstico enviado não é válido.", "INVALID_DIAGNOSTICS")
    }
    if (lot.publication !== emitter.status().publication || lot.release !== APP_VERSION)
        throw new DomainError(409, "A mesa foi atualizada. Recarregue a página para voltar a enviar o diagnóstico.", "DIAGNOSTICS_STALE")
    const { known } = memory(),
        key = `${person}:${lot.id}`,
        now = Date.now()
    for (const [old, { at }] of known) {
        if (now - at < KNOWN_MS && known.size < MAX_KNOWN) break
        known.delete(old)
    }
    let batch = known.get(key)?.batch
    if (!batch) known.set(key, { at: now, batch: (batch = emitter.accept(lot.series as Series[])) })
    return reply(batch)
})
