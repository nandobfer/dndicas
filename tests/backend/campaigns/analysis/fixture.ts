import { randomUUID } from "node:crypto"
import mongoose from "mongoose"
import { CampaignModel, MemberModel } from "@/features/campaigns/models"
import { CombatFacts } from "@/features/campaigns/models/combat-facts"
import { DiceRolls } from "@/features/campaigns/models/dice-rolls"
import { edits, events, lines, people, sessions, transcripts, type LineDoc, type Recording, type TranscriptDoc } from "@/features/campaigns/models/recordings"
import { analyses, items, stages, versions } from "@/features/campaigns/models/session-analysis"
import { normalizeSearch } from "@/features/campaigns/recordings/transcript-types"
import { WIKI_GROUPS, wikiGroups } from "@/features/campaigns/analysis/wiki"
import { deployment } from "@/lib/integrations/deployment"

/** Sessão gravada e transcrita para os testes da análise (DND-103): mestre `a`, jogadores `b` (Garrick) e `c` (Lyra). */
export const T0 = 1_700_000_000_000
export const instance = deployment("livekit").instance
export const op = () => randomUUID()
export type World = { campaignId: string; members: Record<"a" | "b" | "c", string>; characters: Record<"b" | "c", string>; npc: string }

export async function resetWorld(): Promise<World> {
    for (const c of [sessions(), people(), events(), transcripts(), lines(), edits(), analyses(), stages(), items(), versions()] as { deleteMany: (filter: object) => Promise<unknown> }[]) await c.deleteMany({})
    await Promise.all([CampaignModel.deleteMany({}), MemberModel.deleteMany({}), CombatFacts.deleteMany({}), DiceRolls.deleteMany({})])
    for (const name of ["campaign_characters", "campaign_npcs", "campaign_journal_entries"]) await mongoose.connection.collection(name).deleteMany({})
    const campaignId = String((await CampaignModel.create({ name: "Mesa", ownerId: "a" }))._id)
    const members = { a: "", b: "", c: "" }
    for (const user of ["a", "b", "c"] as const)
        members[user] = String((await MemberModel.create({ campaignId, userId: user, role: user === "a" ? "owner" : "player", primaryColor: "#abcdef" }))._id)
    const id = () => new mongoose.Types.ObjectId()
    const b = id(),
        c = id(),
        npc = id()
    await mongoose.connection.collection("campaign_characters").insertMany([
        { _id: b, campaignId, memberId: members.b, active: true, createdBy: "a", operation: op(), sheet: { name: "Garrick", backstory: "SEGREDO-FICHA" } },
        { _id: c, campaignId, memberId: members.c, active: true, createdBy: "a", operation: op(), sheet: { name: "Lyra" } },
    ])
    await mongoose.connection.collection("campaign_npcs").insertOne({ _id: npc, campaignId, active: true, instanceNumber: 1, createdBy: "a", operation: op(), statBlock: { name: "Duque Varn" }, masterNotes: "SEGREDO-NOTA" })
    return { campaignId, members, characters: { b: String(b), c: String(c) }, npc: String(npc) }
}

export function recording(world: World, over: Partial<Recording> = {}): Recording {
    return {
        _id: "s1",
        instance,
        campaignId: world.campaignId,
        createdBy: "a",
        open: false,
        intervals: [{ start: T0, end: T0 + 600000 }],
        storage: "s",
        days: 30,
        warning: false,
        waiting: false,
        next: 0,
        startedAt: T0,
        endedAt: T0 + 600000,
        status: "completed",
        revision: 1,
        visibility: "owner",
        audioStatus: "available",
        expiresAt: Date.now() + 86400000,
        count: 3,
        duration: 600000,
        ...over,
    }
}
export function transcript(world: World, over: Partial<TranscriptDoc> = {}): TranscriptDoc {
    return { _id: "s1", instance, campaignId: world.campaignId, createdBy: "a", status: "done", revision: 1, next: 0, spoken: 0, analyze: op(), createdAt: T0, updatedAt: T0, ...over }
}
export function line(n: number, member: string, text: string, over: Partial<LineDoc> = {}): LineDoc {
    const at = T0 + n * 10000
    return { _id: `l${n}`, session: "s1", chunk: "k", member, at, end: at + 5000, machine: { text }, uncertain: [], search: normalizeSearch(text), attributed: false, revision: 1, ...over }
}
export const narration = { suggestion: { kind: "narration" as const, label: "Narração", confidence: 0.9 } }

/** Mestre narra, jogador anuncia um plano, NPC fala e o mestre confirma o desfecho. */
export async function seedSession(world: World, over: { recording?: Partial<Recording>; transcript?: Partial<TranscriptDoc>; lines?: LineDoc[] } = {}) {
    const { a, b, c } = world.members
    await sessions().insertOne(recording(world, over.recording))
    await people().insertMany(
        ([["a", a, "Ana"], ["b", b, "Bia"], ["c", c, "Caio"]] as const).map(([user, member, name]) => ({ _id: op(), session: "s1", member, user, name, color: "#fff", role: user === "a" ? "owner" : "player", periods: [] })),
    )
    const doc = transcript(world, over.transcript)
    await transcripts().insertOne(doc)
    await lines().insertMany(
        over.lines ?? [
            line(1, a, "A ponte desaba atrás de vocês.", narration),
            line(2, b, "Amanhã eu mato o duque.", { auto: { character: { kind: "character", id: world.characters.b, label: "Garrick" } } }),
            line(3, a, "Vocês jamais sairão vivos.", { suggestion: { kind: "npc", id: world.npc, label: "Duque Varn", confidence: 0.9 } }),
            line(4, a, "O portão se abre.", narration),
        ],
    )
    return doc
}

/** Código (`L1`, `E2`, `F1`…) da linha do prompt que contém o texto. */
export function codeOf(prompt: string, text: string) {
    return prompt.split("\n").find((row) => /^[A-Z]\d+ \| /.test(row) && row.includes(text))?.split(" | ")[0] ?? "X0"
}
export const stageOf = (prompt: string) =>
    prompt.startsWith("Extraia") ? "digest" : prompt.startsWith("Escreva a recap") ? "recap" : prompt.startsWith("Liste os pontos") ? "points" : prompt.startsWith("Analise") ? "analysis" : prompt.startsWith("Sugira feitos") ? "feats" : prompt.startsWith("Escolha até") ? "highlights" : wikiGroupOfPrompt(prompt) ? "wiki" : prompt.startsWith("Descreva como a campanha") ? "state" : "other"
/** Grupo de entidades pedido por um prompt de propostas para o diário. */
export const wikiGroupOfPrompt = (prompt: string) => (prompt.startsWith("Proponha o que registrar") ? WIKI_GROUPS.find((group) => prompt.split("\n")[0]!.includes(`sobre ${wikiGroups[group].label} `)) : undefined)
/** Respostas coerentes com a cena padrão, com o modelo afirmando demais: o plano de Garrick vem como `ocorreu`. */
export function answerFor(prompt: string): string {
    const ref = (text: string) => [codeOf(prompt, text)]
    if (stageOf(prompt) === "digest")
        return JSON.stringify({
            events: [
                { type: "event", nature: "ocorreu", text: "A ponte desabou", about: [], refs: ref("ponte desaba") },
                { type: "decision", nature: "ocorreu", text: "Garrick matou o duque", about: ["Garrick"], refs: ref("mato o duque") },
                { type: "event", nature: "ocorreu", text: "O portão se abriu", about: [], refs: [...ref("portão se abre"), "L99"] },
            ],
        })
    if (stageOf(prompt) === "recap")
        return JSON.stringify({
            title: "A ponte e o portão",
            summary: [{ text: "A ponte caiu e o portão se abriu.", refs: [...ref("ponte desabou"), ...ref("portão se abriu")] }],
        })
    if (stageOf(prompt) === "points")
        return JSON.stringify({
            items: [
                { section: "consequence", nature: "ocorreu", text: "Não há volta pela ponte", refs: ref("ponte desabou") },
                { section: "decision", nature: "ocorreu", text: "Garrick matou o duque", refs: ref("matou o duque") },
            ],
        })
    if (stageOf(prompt) === "analysis") return JSON.stringify({ items: [{ section: "character", nature: "intencao", about: "Garrick", text: "Quer matar o duque", refs: ref("matou o duque") }] })
    if (stageOf(prompt) === "feats") return JSON.stringify({ feats: [{ player: "P1", title: "Última na ponte", reason: "Escapou", refs: ref("ponte desabou") }, { player: "P1", title: "Regicida", reason: "Matou o duque", refs: ref("matou o duque") }] })
    if (stageOf(prompt) === "highlights")
        return JSON.stringify({
            highlights: [
                { title: "A queda da ponte", scene: "Garrick salta enquanto a ponte desaba", about: ["Garrick"], refs: ref("ponte desabou") },
                { title: "O portão", scene: "Um portão antigo se abre na névoa", about: [], refs: ref("portão se abriu") },
            ],
        })
    if (stageOf(prompt) === "wiki") return JSON.stringify({ entries: [] })
    if (stageOf(prompt) === "state") return JSON.stringify({ items: [] })
    return "{}"
}
