import { DomainError } from "@/lib/api/route"
import { CHAPTER_LIMITS } from "../../chapters/constants"
import type { ChapterStartInput } from "../../chapters/schema"
import type { OneShotRunDoc } from "../../models/oneshot"
import type { StructureDoc } from "../../models/structure"
import type { OneShotStep } from "../../oneshot/constants"
import type { WorkState } from "../../oneshot/rules"
import type { PrepStartInput } from "../../session-prep/schema"
import type { StructureStartInput } from "../../structure/schema"
import { cancelChapter, retryChapter, startChapters } from "../chapters/commands"
import { estimateChapters } from "../chapters/queries"
import { pacingOf } from "../defaults"
import type { Master } from "../materials/access"
import { houseRulesOf } from "../plan/house-rules"
import { cancelReady } from "../ready/commands"
import { cancelPrep, retryPrep, startPreps } from "../session-prep/commands"
import { estimatePreps } from "../session-prep/queries"
import { cancelStructure, retryStructure, startStructure } from "../structure/commands"
import { estimateStructure } from "../structure/queries"
import type { OneShotLoaded } from "./sources"

/** O que cada etapa de texto pede às filas que já existem (DND-174): a revisão de cada recurso, o preço previsto e o comando. */
export interface OneShotRequest {
    /** Revisão de cada recurso antes do pedido. */
    revisions: Record<string, number>
    estimate: () => Promise<number | null>
    send: () => Promise<unknown>
}

const BATCH = CHAPTER_LIMITS.batch
const storyInput = ({ materials, idea, houseRules, freedom, levels, chapters }: StructureDoc["config"]): StructureStartInput => ({ materials: materials.map((row) => row.materialId), idea, houseRules, freedom, levels, chapters })

function storyRequest(master: Master, { structure, run }: OneShotLoaded, story: StructureStartInput | null): OneShotRequest | null {
    if (structure) return { revisions: { story: structure.revision }, estimate: async () => (await estimateStructure(master, storyInput(structure.config))).usd, send: () => retryStructure(master, structure.revision, run?.operation) }
    if (!story) return null
    return { revisions: { story: 0 }, estimate: async () => (await estimateStructure(master, story)).usd, send: () => startStructure(master, 0, story, run?.operation) }
}
/** Quanto o grupo joga e quanta liberdade a IA tem: o que já valia na história. */
async function voiceOf(master: Master, { structure, pacing }: OneShotLoaded) {
    const { pacing: known, planned } = await pacingOf(master.campaignId, pacing)
    return { ...(known ?? { minutes: planned, pace: "normal" }), freedom: structure?.config.freedom ?? "balanced", guidance: "" } as const
}
const sum = (rows: readonly (number | null)[]) => rows.reduce<number | null>((total, usd) => (total === null || usd === null ? null : total + usd), 0)

/** O que falta e o que falhou, até o limite de um lote. O que já foi pago de uma tentativa anterior serve de novo. */
async function lotRequest(kind: "chapter" | "session", rows: readonly { id: string; revision: number; retry: boolean }[], start: (rows: readonly { id: string; revision: number; scopes: null }[]) => { estimate: () => Promise<number | null>; send: () => Promise<unknown> }, retry: (id: string, revision: number) => Promise<unknown>): Promise<OneShotRequest | null> {
    const chosen = rows.slice(0, BATCH)
    if (!chosen.length) return null
    const input = (list: typeof chosen) => list.map(({ id, revision }) => ({ id, revision, scopes: null }))
    const fresh = chosen.filter((row) => !row.retry)
    return {
        revisions: Object.fromEntries(chosen.map(({ id, revision }) => [`${kind}:${id}`, revision])),
        estimate: () => start(input(chosen)).estimate(),
        send: async () => {
            for (const row of chosen) if (row.retry) await retry(row.id, row.revision)
            if (fresh.length) await start(input(fresh)).send()
        },
    }
}

/** Os recursos da etapa que ainda não foram pedidos nesta rodada. O que ela já pediu e falhou espera o mestre. */
export async function requestOf(master: Master, loaded: OneShotLoaded, step: OneShotStep, open: (key: string, revision: number) => boolean, story: StructureStartInput | null): Promise<OneShotRequest | null> {
    const { sources } = loaded
    // Marca cada execução com esta rodada: parar só alcança as dela.
    const by = loaded.run?.operation
    const take = (kind: "chapter" | "session", rows: readonly { id: string; run: { state: string; revision: number } | null }[]) =>
        rows.flatMap(({ id, run }) => (open(`${kind}:${id}`, run?.revision ?? 0) ? [{ id, revision: run?.revision ?? 0, retry: run?.state === "failed" || run?.state === "canceled" }] : []))
    if (step === "story") return open("story", loaded.structure?.revision ?? 0) ? storyRequest(master, loaded, story) : null
    if (step === "chapters") {
        const voice = await voiceOf(master, loaded)
        const start = (chapters: ChapterStartInput["chapters"]) => ({ estimate: async () => sum((await estimateChapters(master, { chapters, ...voice })).chapters.map((row) => row.usd)), send: () => startChapters(master, { chapters, ...voice }, by) })
        return lotRequest("chapter", take("chapter", sources.chapters.filter(({ run, sessions }) => run?.state !== "running" && !sessions && run?.state !== "ready")), (rows) => start([...rows]), (id, revision) => retryChapter(master, id, revision, by))
    }
    if (step === "scripts") {
        const [voice, houseRules] = await Promise.all([voiceOf(master, loaded), houseRulesOf(master.campaignId)])
        const start = (sessions: PrepStartInput["sessions"]) => ({ estimate: async () => sum((await estimatePreps(master, { sessions, ...voice, houseRules })).sessions.map((row) => row.usd)), send: () => startPreps(master, { sessions, ...voice, houseRules }, by) })
        return lotRequest("session", take("session", sources.sessions.filter(({ lived, blocks, run }) => !lived && run?.state !== "running" && (!blocks || run?.state === "failed"))), (rows) => start([...rows]), (id, revision) => retryPrep(master, id, revision, by))
    }
    return null
}

/** Para, pelo comando de cada recurso, o que esta rodada pediu e ainda corre. O que o mestre começou à parte, até no mesmo recurso, continua. */
export async function stopAsked(master: Master, { operation: by, resources }: Pick<OneShotRunDoc, "operation" | "resources">, { sources, ready }: OneShotLoaded) {
    const mine = (run: WorkState | null) => run?.state === "running" && run.by === by
    // Outra janela pode ter mudado o mesmo recurso neste instante: parar o resto continua valendo.
    const quiet = (stopping: Promise<unknown>) =>
        stopping.catch((error: unknown) => {
            if (!(error instanceof DomainError)) throw error
        })
    if (mine(sources.story.run)) await quiet(cancelStructure(master, by))
    for (const { id, run } of sources.chapters) if (mine(run)) await quiet(cancelChapter(master, id, by))
    for (const { id, run } of sources.sessions) if (mine(run)) await quiet(cancelPrep(master, id, run!.revision))
    for (const [id, { operation }] of Object.entries(resources)) if (ready.get(id)?.operation === operation) await quiet(cancelReady(master, id, operation))
}
