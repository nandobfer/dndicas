import { randomUUID } from "node:crypto"
import type { ClientSession } from "mongoose"
import { DomainError } from "@/lib/api/route"
import { timingRevisions, type TimingRevisionDoc } from "../../models/timing"
import type { PrepBlock } from "../../session-prep/types"
import { emptyBlock } from "../../session-prep/types"
import { suggestionsIn } from "../../timing/compare"
import type { TimingApplyInput } from "../../timing/schema"
import type { TimingAppliedDto } from "../../timing/types"
import { holdPlan } from "../cast/distribution/hold"
import { ownerTransaction } from "../journal/entries"
import { requireWritable, type Master } from "../materials/access"
import { countSuggestions } from "../preparation-telemetry"
import { isPlayed, playedScene, prepConflict, sessionMissing } from "../session-prep/access"
import { storePrepBlocks } from "../session-prep/blocks"
import { announce } from "../session-prep/commands"
import { openScript, placedBlock, rewritten } from "../session-prep/edit"
import { kinOf } from "./family"
import { readTiming } from "./queries"

/**
 * Grava só a duração das cenas que o mestre escolheu (DND-180), todas ou nenhuma. O roteiro de antes vai para as versões da sessão, e as
 * partidas, com as versões que usaram, não mudam. `X-Operation` repetido devolve o que já foi feito.
 */
export async function applyTiming(master: Master, operation: string, input: TimingApplyInput): Promise<TimingAppliedDto> {
    const { campaignId, userId } = master
    requireWritable(master)
    const _id = `${campaignId}:${operation}`
    const stored = (session?: ClientSession) => timingRevisions().findOne({ _id }, { session, projection: { scenes: 1 } })
    const done = await stored()
    if (done) return { applied: done.scenes.length }

    const saved = await ownerTransaction(campaignId, userId, async (viewer, session) => {
        const known = await stored(session)
        if (known) return { scenes: known.scenes, fresh: null }
        // A conta é refeita aqui, sobre os mesmos dados que a escrita vê. Quem mexe no roteiro disputa o preparo com `openScript`: se alguém
        // gravar depois desta leitura, a transação recomeça e a sugestão é conferida outra vez.
        const timing = await readTiming(viewer, session)
        const places = new Map(timing.sessions.flatMap((row) => row.scenes.map((scene) => [scene.id, { session: row.id, scene }] as const)))
        const suggested = new Map(suggestionsIn(timing.sessions, new Set(input.without)).map(({ scene, minutes }) => [scene.id, minutes]))
        for (const { id, revision, suggested: seen } of input.scenes) {
            const place = places.get(id)
            if (!place) throw sessionMissing()
            if (place.scene.played) throw playedScene()
            if (place.scene.revision !== revision) throw prepConflict()
            // O acesso a uma execução, a versão da cena ou uma partida nova podem ter mudado o que sustentava a sugestão.
            if (suggested.get(id) !== seen) throw new DomainError(409, `As execuções que se comparam com “${place.scene.title}” mudaram, e a sugestão que você viu não vale mais. Nada foi gravado.`, "TIMING_CONFLICT")
        }
        const bySession = Map.groupBy(input.scenes, ({ id }) => places.get(id)!.session)
        const identities = new Map((await kinOf(campaignId, input.scenes.map((scene) => scene.id), session)).map((kin) => [kin.id, kin.identity]))
        const scenes: TimingRevisionDoc["scenes"] = []
        for (const [sessionId, wanted] of bySession) {
            const editing = await openScript(viewer, session, sessionId, { keep: true })
            const before = editing.blocks
            for (const { id, minutes, revision } of wanted) {
                if (!editing.scenes.some((scene) => scene.id === id)) throw prepConflict()
                if (isPlayed(editing.content, id, editing.lived)) throw playedScene()
                const block = editing.blocks.find((row) => row.sceneId === id && !row.removed && row.content.kind === "pace")
                if ((block?.revision ?? null) !== revision) throw prepConflict()
                const from = block?.content.kind === "pace" ? block.content.minutes : null
                scenes.push({ id, identity: identities.get(id)!, from, to: minutes })
                if (from === minutes) continue
                editing.blocks = await withMinutes(editing, sessionId, id, block, minutes)
            }
            await storePrepBlocks(campaignId, before, editing.blocks, session)
        }
        // Remover ou mover uma cena pela Linha do Tempo grava só o plano: sem escrever nele aqui, a transação não veria que ele mudou.
        await holdPlan(campaignId, session)
        await timingRevisions().insertOne({ _id, campaignId, ownerId: viewer.ownerId, scenes, at: Date.now() }, { session })
        return { scenes, fresh: { bySession, suggested } }
    }).catch(async (error: { code?: number }) => {
        if (error.code !== 11000) throw error
        // O mesmo pedido, ao mesmo tempo, já gravou; se não foi ele, alguém mexeu no roteiro.
        const known = await stored()
        if (!known) throw prepConflict()
        return { scenes: known.scenes, fresh: null }
    })
    if (saved.fresh) {
        for (const [sessionId, scenes] of saved.fresh.bySession) await announce(master, sessionId, "aplicar-duracoes", { scenes: scenes.length })
        countDecisions(input, saved.fresh.suggested)
    }
    return { applied: saved.scenes.length }
}

type Editing = Awaited<ReturnType<typeof openScript>>
async function withMinutes(editing: Editing, sessionId: string, sceneId: string, block: PrepBlock | undefined, minutes: number): Promise<PrepBlock[]> {
    if (block?.content.kind !== "pace") return placedBlock(editing, sessionId, { id: randomUUID(), sceneId, index: 0, content: { ...emptyBlock("pace"), minutes } })
    const next = await rewritten(editing, block, { ...block.content, minutes })
    return editing.blocks.map((row) => (row === block ? next : row))
}

function countDecisions({ scenes, dismissed }: TimingApplyInput, suggested: ReadonlyMap<string, number>) {
    const accepted = scenes.filter((scene) => suggested.get(scene.id) === scene.minutes).length
    const taken = new Set(scenes.map((scene) => scene.id))
    countSuggestions("timing", "accepted", accepted)
    countSuggestions("timing", "adjusted", scenes.length - accepted)
    countSuggestions("timing", "discarded", new Set(dismissed.filter((id) => suggested.has(id) && !taken.has(id))).size)
}
