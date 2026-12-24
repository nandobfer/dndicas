import { futureOutput } from "../../history/schema"
import { EMPTY_CONTENT, effective } from "../../history/types"
import { nextPlanned } from "../../history/view"
import { planTree } from "../../plan/tree"
import { planDocOf } from "../chapters/round"
import { livedEntries } from "../plan/facts"
import { contentOf } from "../plan/plan"
import { StageError } from "../structure/job"
import { line } from "../structure/prompts"
import { loadItems } from "./items"
import { progress, runStage, type HistoryJob } from "./job"
import { futureInstructions, futurePrompt } from "./prompts"
import type { Round } from "./stages"

/** O que preparar depois do ponto atual que o mestre confirmou (DND-145): a próxima sessão do plano, ou até três capítulos e uma sessão. */
const RECENT = 30

export async function suggestNext(job: HistoryJob): Promise<Round> {
    const campaignId = job.doc._id
    const items = await loadItems(campaignId)
    const point = items.find((item) => item.kind === "point" && item.status === "approved")
    if (!point) throw new StageError("empty", true)
    const plan = contentOf(await planDocOf(campaignId))
    const { sequence, byId } = planTree(plan)
    const node = byId.get(nextPlanned(plan, sequence, await livedEntries(campaignId, plan)) ?? "") ?? null
    await progress(job, "future", 0, 1)
    const { title, text, loose } = effective(point)
    const happened = items.filter((item) => item.kind === "event" && item.status === "approved").slice(-RECENT)
    const answer = await runStage(job, "future", futureOutput, {
        instructions: futureInstructions(job.settings.structurer.instructions, node !== null),
        prompt: futurePrompt(
            [title, text, ...loose.map((row) => `- ${row}`)].filter(Boolean).join("\n"),
            happened.map((item) => `${line(effective(item).title)}: ${line(effective(item).text)}`).join("\n"),
            node ? [node.title, node.summary, ...(node.session ? [JSON.stringify(node.session)] : [])].filter(Boolean).join("\n") : "",
        ),
    })
    if (node ? !answer.changes : !answer.next) throw new StageError("invalid")
    const base = `next:${node?.id ?? "novo"}`
    // Uma sugestão já decidida não impede pedir outra.
    const decided = items.filter((item) => item.kind === "next" && item.fingerprint.startsWith(base) && (item.status === "approved" || item.status === "rejected")).length
    return {
        kinds: new Set(["next"] as const),
        facts: {},
        drafts: [
            {
                key: "next",
                kind: "next",
                fingerprint: decided ? `${base}#${decided}` : base,
                certainty: "inferred",
                target: null,
                options: [],
                sources: [],
                alerts: [],
                machine: node
                    ? { ...EMPTY_CONTENT, title: node.title, text: answer.changes, reason: "É a próxima sessão do seu plano. Nada nele será reescrito.", node: node.id }
                    : { ...EMPTY_CONTENT, title: answer.next!.title, reason: "Sugestão da IA a partir do ponto atual que você confirmou.", chapters: answer.chapters, next: answer.next! },
            },
        ],
    }
}
