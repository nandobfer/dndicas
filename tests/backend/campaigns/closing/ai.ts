import { randomUUID } from "node:crypto"
import { defaults } from "@/features/ai/session-analysis"
import { edits, events, lines, people, sessions, transcripts, type LineDoc, type Recording } from "@/features/campaigns/models/recordings"
import { analyses, items, stages, versions } from "@/features/campaigns/models/session-analysis"
import { playNotes, plays } from "@/features/campaigns/models/plays"
import { CampaignPlans } from "@/features/campaigns/models/plan"
import { sessionBlocks, sessionPreps, sessionVersions } from "@/features/campaigns/models/session-prep"
import { normalizeSearch } from "@/features/campaigns/recordings/transcript-types"
import { sweepAnalyses } from "@/features/campaigns/server/analysis/worker"
import { deployment } from "@/lib/integrations/deployment"
import { world } from "../world/fixture"
import { U } from "../world/mocks"
import { ai, generate } from "./mocks"

/** IA simulada da revisão da partida (DND-132): cada teste diz o que cada etapa responde, a partir do prompt que recebeu. */
export const settings = (over: Partial<typeof defaults> = {}, enabled = true) => ({ ...defaults, attempts: 2, automaticImages: 0, ...over, analysis: { ...defaults.analysis, enabled, provider: "openai" as const, model: "m" } })

const STARTS = { digest: "Extraia", recap: "Escreva a recap", points: "Liste os pontos", analysis: "Analise", feats: "Sugira feitos", highlights: "Escolha até", wiki: "Proponha o que registrar", plan: "Compare o que ocorreu", state: "Descreva como a campanha" }
export type Stage = keyof typeof STARTS
export const stageOf = (prompt: string) => (Object.keys(STARTS) as Stage[]).find((stage) => prompt.startsWith(STARTS[stage]))
export const prompts = (stage?: Stage) => generate.mock.calls.map(([request]) => request.prompt as string).filter((prompt) => !stage || stageOf(prompt) === stage)
/** Código (`L1`, `W2`, `E3`…) da linha do prompt que contém o texto. */
export const codeOf = (prompt: string, text: string) => prompt.split("\n").find((row) => /^[A-Z]\d+ \| /.test(row) && row.includes(text))?.split(" | ")[0] ?? "X0"
const EMPTY: Record<Stage, unknown> = { digest: { events: [] }, recap: { title: "Sessão", summary: [] }, points: { items: [] }, analysis: { items: [] }, feats: { feats: [] }, highlights: { highlights: [] }, wiki: { entries: [] }, plan: { items: [] }, state: { items: [] } }
export type Answers = Partial<Record<Stage, (prompt: string) => unknown>>
export const answer = (answers: Answers = {}) =>
    generate.mockImplementation(async ({ prompt }: { prompt: string }) => {
        const stage = stageOf(prompt)
        if (!stage) throw new Error(`Etapa desconhecida: ${prompt.slice(0, 60)}`)
        return { text: JSON.stringify(answers[stage]?.(prompt) ?? EMPTY[stage]), usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2, costUsd: 0 }, durationMs: 1 }
    })

export async function resetAnalysis() {
    for (const rows of [sessions(), people(), events(), transcripts(), lines(), edits(), analyses(), stages(), items(), versions(), plays(), playNotes(), sessionPreps(), sessionBlocks(), sessionVersions()] as { deleteMany: (filter: object) => Promise<unknown> }[]) await rows.deleteMany({})
    await CampaignPlans.deleteMany({})
    ai.settings = settings()
    answer()
}
export async function drain(times = 5) {
    for (let i = 0; i < times; i++) {
        await sweepAnalyses({ schedule: false })
        await stages().updateMany({}, { $set: { next: 0 } })
        await analyses().updateMany({}, { $set: { next: 0 } })
    }
}

/** Uma gravação com a transcrição pronta, a partir de `startedAt`; cada fala é `[membro, texto, narração?]`. */
export async function addRecording(startedAt: number, spoken: [member: string, text: string][], { visibility = "owner", status = "done" }: { visibility?: Recording["visibility"]; status?: "done" | "queued" } = {}) {
    const _id = randomUUID()
    const scope = { instance: deployment("livekit").instance, campaignId: world.id, createdBy: U.gm }
    const endedAt = startedAt + 600_000
    await sessions().insertOne({ _id, ...scope, open: false, intervals: [{ start: startedAt, end: endedAt }], storage: "s", days: 30, warning: false, waiting: false, next: 0, startedAt, endedAt, status: "completed", revision: 1, visibility, audioStatus: "available", expiresAt: endedAt, count: 1, duration: 600_000 } as Recording)
    await transcripts().insertOne({ _id, ...scope, status, revision: 1, next: 0, spoken: 0, ...(status === "done" ? { analyze: randomUUID() } : {}), createdAt: startedAt, updatedAt: startedAt })
    if (spoken.length)
        await lines().insertMany(spoken.map(([member, text], n): LineDoc => ({ _id: `${_id}-${n}`, session: _id, chunk: "k", member, at: startedAt + (n + 1) * 10_000, end: startedAt + (n + 1) * 10_000 + 5000, machine: { text }, uncertain: [], search: normalizeSearch(text), attributed: false, revision: 1 })))
    return _id
}
export async function addPeople(recording: string, rows: { member: string; user: string; name: string; owner?: boolean }[]) {
    await people().insertMany(rows.map(({ member, user, name, owner }) => ({ _id: randomUUID(), session: recording, member, user, name, color: "#fff", role: owner ? ("owner" as const) : ("player" as const), periods: [] })))
}
export const generateCount = () => generate.mock.calls.length
