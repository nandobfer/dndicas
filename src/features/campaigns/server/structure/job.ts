import type { ClientSession } from "mongoose"
import type { CampaignStructurerSettings } from "@/features/ai/campaign-structurer"
import type { StructureFailure } from "../../structure/constants"
import { structures, type StructureDoc } from "../../models/structure"

/** Uma passada do worker sobre a estruturação de uma campanha, enquanto a posse e a geração forem dela. */
export const LEASE = 60000
const RENEW = 15000
export const backoff = (attempts: number) => Math.min(60000, 2000 * 2 ** Math.max(0, attempts))
/** Pronto para uma passada: chegou a hora e ninguém o tem. */
export const free = (now: number) => ({ next: { $lte: now }, $or: [{ until: { $exists: false } }, { until: { $lte: now } }] })
export class LostLease extends Error {}
/** `final`: tentar de novo sozinho não muda nada. */
export class StageError extends Error {
    constructor(
        readonly code: StructureFailure,
        readonly final = false,
    ) {
        super(code)
    }
}
/** A resposta não coube, ou passou do tempo pela segunda vez: quem pede divide o pedido, se puder. Repeti-lo igual não adianta. */
export class TooLong extends StageError {
    constructor() {
        super("length", true)
    }
}
export const failureOf = (error: unknown): { code: StructureFailure; final: boolean } => (error instanceof StageError ? error : { code: "internal", final: false })

/** Mantém a posse enquanto `run` trabalha; o sinal cai quando outra passada, ou o mestre, a toma. */
export async function leased(renew: () => Promise<{ matchedCount: number }>, run: (signal: AbortSignal) => Promise<void>) {
    const lease = new AbortController()
    const timer = setInterval(
        () =>
            void renew()
                .then((result) => {
                    if (!result.matchedCount) lease.abort()
                })
                .catch(() => {}),
        RENEW,
    )
    timer.unref?.()
    try {
        await run(lease.signal)
    } finally {
        clearInterval(timer)
    }
}

export interface Job {
    /** Campanhas conduzidas por agente fornecem fontes, autorização e persistência próprias. */
    adapter?: {
        interview: string
        stage: import("./ai").StageJob<import("../../structure/constants").StructureStage>
        save: (set: Partial<StructureDoc>) => Promise<void>
    }
    doc: StructureDoc
    claim: string
    signal: AbortSignal
    settings: CampaignStructurerSettings
}
export const owned = (job: Job) => ({ _id: job.doc._id, claim: job.claim, generation: job.doc.generation, state: "running" as const })

export function alive(job: Job) {
    if (job.signal.aborted) throw new LostLease()
}
/** Grava só se a posse e a geração ainda forem desta passada. */
export async function commit(job: Job, set: Partial<StructureDoc>, { unset = [], bump = false, session }: { unset?: (keyof StructureDoc)[]; bump?: boolean; session?: ClientSession } = {}) {
    if (job.adapter) return job.adapter.save(set)
    const now = Date.now()
    const saved = await structures().updateOne(
        owned(job),
        { $set: { until: now + LEASE, updatedAt: now, ...set }, ...(unset.length ? { $unset: Object.fromEntries(unset.map((key) => [key, 1])) } : {}), ...(bump ? { $inc: { revision: 1 } } : {}) },
        { session },
    )
    if (!saved.matchedCount) throw new LostLease()
}

/** Refazer um item só não é uma rodada nova. */
export const operationOf = ({ redo }: Pick<StructureDoc, "redo">) => (redo ? "structure.redo" : "structure.run")
