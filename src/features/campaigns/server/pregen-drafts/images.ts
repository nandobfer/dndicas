import { randomUUID } from "node:crypto"
import { DomainError } from "@/lib/api/route"
import type { ImageFailure } from "../../cast/constants"
import { cleanup } from "../covers"
import { actor, type Actor } from "../media/access"
import { backoff, LostLease } from "../structure/job"
import { commit, type DraftJob } from "./job"
import { PregenError, savePart } from "./stages"

/** Retrato de um personagem criado pela IA (DND-170). Falhar aqui não mexe na ficha nem nos textos. */

const POLL = 3000
const ATTEMPTS = 4
const FRAME = { scale: 1, offsetX: 0, offsetY: 0 }
/** Começo da operação dos retratos criados aqui: separa o custo deles do das outras imagens da campanha. */
export const PORTRAIT_OPERATION = "pregen:"
const lost = (code: ImageFailure) => new PregenError(code)

/** O pedido leva só a aparência que a etapa pública escreveu. */
const promptOf = ({ doc }: DraftJob) => [doc.look, doc.parts.portrait.guidance].filter(Boolean).join("\n\n").slice(0, 4000)

/** Arquivo pronto da biblioteca, ou nulo enquanto a geração não termina. */
async function generated(job: DraftJob, a: Actor): Promise<string | null> {
    const { doc } = job
    const { history, requeueUnsent, reserve, settings } = await import("../media/generations")
    await settings().catch(() => {
        throw lost("unavailable")
    })
    let row
    try {
        // Uma operação por rodada: retomar devolve a mesma geração, sem pagar outra.
        row = await reserve(a, `${PORTRAIT_OPERATION}${doc._id}:${doc.parts.portrait.round}`, { kind: "pregens", target: doc.pregenId, description: promptOf(job), references: [], ratio: "1:1" })
        if (row.status === "running" || row.status === "saving") row = (await history(a, row.id)) as typeof row
    } catch (error) {
        if (error instanceof DomainError) throw lost("rejected")
        throw error
    }
    if (row.status === "done" && row.assetId) return row.assetId
    if (row.status === "failed") {
        if (row.cause === "limit") throw lost("limit")
        if (row.counts) throw lost(row.cause === "provider" || row.cause === "oversize" ? row.cause : row.cause === "local" ? "storage" : "unknown")
        if (doc.attempts + 1 >= ATTEMPTS) throw lost("unavailable")
        await requeueUnsent(a, row.id).catch(() => {
            throw lost("unavailable")
        })
        await commit(job, { attempts: doc.attempts + 1, next: Date.now() + backoff(doc.attempts + 1) })
        return null
    }
    await commit(job, { next: Date.now() + POLL })
    return null
}

/** Devolve `false` quando ainda espera a geração. */
export async function runPortrait(job: DraftJob): Promise<boolean> {
    const { campaignId, ownerId, pregenId, parts } = job.doc
    let key: string | undefined
    try {
        const a = await actor(campaignId, ownerId, null, true)
        const assetId = await generated(job, a)
        if (!assetId) return false
        key = `campaigns/${campaignId}/media/${assetId}/variants/${randomUUID()}`
        const { crop } = await import("../media/files")
        await crop(a, { assetId, framing: FRAME }, key).catch((error: unknown) => {
            throw error instanceof DomainError ? lost("source") : error
        })
        let previous: string | undefined
        // Sem mudar a versão da ficha: quem está com o editor aberto não perde o que escreveu.
        await savePart(
            job,
            "portrait",
            (doc) => {
                previous = doc.portraitKey
                doc.portraitKey = key
                doc.portraitAsset = assetId
                doc.portraitFrame = FRAME
                doc.sheet.photo = `/api/campaigns/${campaignId}/pregens/${pregenId}/portrait?v=${doc.revision}-${parts.portrait.round}`
            },
            {},
            false,
        )
        if (previous) await cleanup(previous)
        return true
    } catch (error) {
        if (key) await cleanup(key)
        if (error instanceof LostLease || error instanceof PregenError || error instanceof DomainError || job.signal.aborted) throw error
        // Falha passageira de armazenamento ou rede: nada aqui chega a pagar outra geração.
        if (job.doc.attempts + 1 >= ATTEMPTS) throw lost("storage")
        await commit(job, { attempts: job.doc.attempts + 1, next: Date.now() + backoff(job.doc.attempts + 1) })
        return false
    }
}
