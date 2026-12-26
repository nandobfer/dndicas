import { DomainError } from "@/lib/api/route"
import { encounters } from "../../models/encounters"
import { reconcileApplications, reconcileShelf, type ReconcileShelfDoc } from "../../models/reconcile"
import type { PlanCommand } from "../../plan/schema"
import { planTree } from "../../plan/tree"
import { copyCommands } from "../../reconcile/archive"
import { preparedSessions } from "../../reconcile/scope"
import type { ReuseInput } from "../../reconcile/schema"
import { aliveIn, sceneIndex } from "../../session-prep/arrange"
import { PREP_LIMITS as L } from "../../session-prep/constants"
import type { PrepBlock } from "../../session-prep/types"
import { ownerTransaction } from "../journal/entries"
import type { Master } from "../materials/access"
import { requireOpenSession } from "../session-prep/access"
import { loadBoard, type Loaded } from "./board"
import { auditReconcile } from "./realtime"
import { addedStamp } from "./undo"
import { aliveFor, encounterPlans, isDone, markPlaces, missingItem, newId, once, Writer, wrote } from "./write"

/** Reaproveitar uma cena ou um encontro que ficou de fora (DND-134): uma cópia, com os mesmos recursos, numa sessão já preparada. */

type Source = Pick<ReconcileShelfDoc, "kind" | "title" | "nodes" | "blocks">
/** Pulado ou adiado na mesa: continua no plano, e a cópia não mexe nele. */
export function ignoredIn({ content, blocks, table }: Loaded["board"], id: string): Source | null {
    const tree = planTree(content)
    const ignored = (sceneId: string | null | undefined) => Boolean(sceneId && (table.skipped.has(sceneId) || table.postponed.has(sceneId)) && !table.done.has(sceneId))
    const node = tree.byId.get(id)
    if (node?.kind === "scene") return ignored(id) ? { kind: "scene", title: node.title, nodes: tree.subtreeOf(id), blocks: blocks.filter((block) => block.sceneId === id) } : null
    const block = blocks.find((row) => row.id === id && !row.removed)
    return block?.content.kind === "encounter" && ignored(block.sceneId) && !table.fighting.has(id) ? { kind: "encounter", title: block.content.title, nodes: [], blocks: [block] } : null
}

export async function reuse(master: Master, operation: string, { source, sessionId, sceneId }: ReuseInput) {
    const { campaignId, userId } = master
    const done = await once(
        campaignId,
        operation,
        ownerTransaction(campaignId, userId, async (viewer, session) => {
            if (await isDone(campaignId, operation, session)) return null
            const loaded = await loadBoard(campaignId, session)
            const { content, lived } = loaded.board
            const target = requireOpenSession(content, sessionId, lived)
            if (!preparedSessions(loaded.board).has(sessionId)) throw new DomainError(400, "Prepare a sessão antes de levar algo para ela.", "INVALID_STATE")
            const saved = source.from === "shelf" ? await reconcileShelf().findOne({ _id: source.id, campaignId }, { session }) : null
            const from: Source | null = saved ?? (source.from === "plan" ? ignoredIn(loaded.board, source.id) : null)
            if (!from) throw missingItem()
            const live = from.blocks.filter((block) => saved?.kind === "encounter" || !block.removed)
            const plans = saved ? saved.encounters : await encounterPlans(campaignId, live, session)
            const writer = new Writer(viewer, session, operation, "reconcile")
            const script = await writer.script(sessionId)
            const scenes = script.editing.scenes
            const ids = new Map([...from.nodes, ...live].map((row) => [row.id, newId()]))
            let commands: PlanCommand[] = []

            if (from.kind === "scene") {
                if (scenes.length >= L.scenes * 2) throw new DomainError(400, `Uma sessão aceita até ${L.scenes * 2} cenas.`, "PREP_LIMIT")
                commands = copyCommands(content, from.nodes, sessionId, sceneIndex(content, sessionId, "", null), ids, await aliveFor(campaignId, from.nodes, session))
            } else {
                const place = scenes.find((scene) => scene.id === sceneId)
                if (!place) throw new DomainError(400, "Escolha a cena que vai receber o encontro.", "INVALID_REFERENCE")
                const hold = loaded.targets.get(place.id)?.hold
                if (hold === "played" || hold === "live") throw new DomainError(409, "Esta cena já foi jogada ou está na mesa agora. Escolha outra.", "ITEM_HELD")
                if (aliveIn(script.blocks, place.id).length >= L.blocks) throw new DomainError(400, `Uma cena aceita até ${L.blocks} trechos. Remova algum antes.`, "PREP_LIMIT")
            }
            const here = new Set(scenes.map((scene) => scene.id))
            const copies = live.map((block): PrepBlock => {
                // Uma pista pode apontar para uma cena que não veio.
                const moved = (id?: string | null) => (id ? (ids.get(id) ?? (here.has(id) ? id : null)) : (id ?? null))
                const base = block.content
                const next = base.kind === "clue" ? { ...base, ways: base.ways.map((way) => ({ ...way, sceneId: moved(way.sceneId) })) } : base
                const to = from.kind === "scene" ? ids.get(block.sceneId!)! : sceneId!
                return { id: ids.get(block.id)!, sessionId, sceneId: to, order: from.kind === "scene" ? block.order : aliveIn(script.blocks, to).length, content: next, trace: [], alerts: block.alerts, edited: true, locked: false, removed: false, suggestion: null, revision: 1 }
            })
            script.blocks = [...script.blocks, ...copies]
            const written = await writer.save(commands)
            await markPlaces(campaignId, content, commands, session)
            for (const { blockId, units, waves, alternatives, ...plan } of plans) {
                const original = live.find((block) => block.id === blockId)
                if (!original) continue
                // As criaturas são do elenco de cada sessão: em outra, elas entram de novo e só o lugar, as áreas e as regras vêm prontos.
                const same = original.sessionId === sessionId
                await encounters().insertOne({ _id: ids.get(blockId)!, campaignId, sessionId, ...plan, units: same ? units : [], waves: same ? waves.map((wave) => ({ ...wave, appliedAt: null })) : [], ...(alternatives ? { alternatives: same ? alternatives : alternatives.map((row) => ({ ...row, waveId: null })) } : {}), revision: 1, started: null, outcome: null, runs: [], updatedAt: Date.now() }, { session })
            }
            const id = ids.get(from.nodes[0]?.id ?? live[0]!.id)!
            const after = await loadBoard(campaignId, session)
            await reconcileApplications().insertOne(
                {
                    _id: operation, campaignId, kind: "reuse", planVersion: written.planVersion, sessionVersions: written.sessions.flatMap(({ sessionId, version }) => (version === null ? [] : [{ sessionId, version }])), at: Date.now(), by: userId, undone: null,
                    changes: [{ type: "added", targetId: id, label: from.kind === "scene" ? "Cena" : "Encontro", title: from.title, placeId: target.id, marks: [], what: from.kind, stamp: addedStamp(after.board, id)! }],
                },
                { session },
            )
            await auditReconcile(userId, campaignId, { action: "reaproveitar", kind: from.kind }, session)
            return { viewer, written }
        }),
    )
    if (!done) return
    await wrote(done.viewer, done.written)
}
