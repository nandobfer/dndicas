import { singleD20 } from "../../dice/composition"
import { CombatFacts, type CombatFactKind, type HpSource } from "../../models/combat-facts"
import { DiceRolls } from "../../models/dice-rolls"
import { MemberModel } from "../../models"
import { events, lines, people, type LineDoc } from "../../models/recordings"
import { objectiveFeatsOf, within, type RollFact, type Span } from "../../analysis/feats"
import { publicRolls } from "../dice-access"
import { userLabels } from "../dto"
import { loadCast } from "../recordings/transcription/attribution"
import type { Draft } from "./items"
import { evidenceAt, spansOf, type AnalysisSource } from "./source"

/**
 * Etapa `facts` (DND-103): o que o sistema registrou na sessão, sem IA. Só nomes de personagens e NPCs: nada de ficha,
 * bloco de estatísticas ou nota do mestre. Tudo dentro do período da sessão (`spansOf`; pausas da gravação ficam fora).
 */
export type CombatEntry = {
    id: string
    kind: CombatFactKind
    at: number
    encounter: string
    round: number
    name?: string
    member: string | null
    npc: boolean
    source?: HpSource
    before?: { hp: number; temp: number }
    after?: { hp: number; temp: number }
    actors?: string[]
}
export type SessionFacts = {
    people: { id: string; name: string; owner: boolean; characters: string[] }[]
    intervals: Span[]
    markers: { at: number; title: string }[]
    rolls: (RollFact & { actor: string; label: string })[]
    combat: CombatEntry[]
    speech: Record<string, number>
}

export const speakerOf = (line: Pick<LineDoc, "member" | "edit">) => line.edit?.speaker ?? line.member
export const textOf = (line: Pick<LineDoc, "machine" | "edit">) => (line.edit?.text ?? line.machine.text).trim()
/** Falas úteis: sem as vazias, as prováveis invenções do modelo e o eco de outro microfone. */
export const usable = (line: Pick<LineDoc, "machine" | "edit" | "uncertain">) =>
    !!textOf(line) && (line.edit?.text !== undefined || !line.uncertain.some((mark) => mark === "ruido" || mark === "eco"))

/** Quem participou: os microfones gravados ou, sem gravação, quem está na campanha. */
async function participantsOf({ campaignId, recordings }: AnalysisSource): Promise<{ id: string; name: string; owner: boolean }[]> {
    const rows = await people().find({ session: { $in: recordings.map((r) => r._id) } }).toArray()
    if (rows.length) return [...new Map(rows.map((p) => [p.member, { id: p.member, name: p.name, owner: p.role === "owner" }])).values()]
    const members = await MemberModel.find({ campaignId, status: "joined" }).sort({ role: 1, joinedAt: 1, _id: 1 }).select({ userId: 1, role: 1 }).lean()
    const labels = await userLabels(members.map((member) => member.userId))
    return members.map((member) => ({ id: String(member._id), name: labels.get(member.userId)?.name ?? (member.role === "owner" ? "Mestre" : "Jogador"), owner: member.role === "owner" }))
}

export async function loadFacts(source: AnalysisSource): Promise<SessionFacts> {
    const { campaignId } = source
    const ids = source.recordings.map((r) => r._id)
    const intervals = spansOf(source)
    const range = { $gte: new Date(source.startedAt), $lte: new Date(source.endedAt) }
    const [members, marks, rolls, combat, spoken, cast] = await Promise.all([
        participantsOf(source),
        events().find({ session: { $in: ids }, kind: "markers" }).sort({ at: 1 }).toArray(),
        // O material da análise é publicado aos jogadores: rolagem secreta ou privada não entra nem na versão do mestre.
        DiceRolls.find({ campaignId, createdAt: range, ...publicRolls }).sort({ createdAt: 1 }).lean(),
        CombatFacts.find({ campaignId, at: range }).sort({ at: 1, _id: 1 }).lean(),
        lines().find({ session: { $in: ids } }).toArray(),
        loadCast(campaignId, source.id),
    ])
    const speech: Record<string, number> = {}
    for (const line of spoken) if (usable(line)) speech[speakerOf(line)] = (speech[speakerOf(line)] ?? 0) + Math.max(0, line.end - line.at)
    return {
        people: members.map((p) => ({ ...p, characters: cast.characters.filter((c) => c.member === p.id).map((c) => c.label) })),
        intervals,
        markers: marks.map((m) => ({ at: m.at, title: m.title ?? "" })),
        rolls: rolls
            .map((row) => {
                const { result } = row
                return {
                    id: row.rollId,
                    member: row.memberId,
                    at: row.createdAt.getTime(),
                    natural: singleD20(result.terms) ? (result.selectedD20?.kept ?? result.terms[0]?.results[0] ?? null) : null,
                    total: result.total,
                    dice: result.terms.reduce((sum, term) => sum + term.results.length, 0),
                    actor: row.author.name,
                    label: row.label ?? "",
                }
            })
            .filter((roll) => within(roll.at, intervals)),
        combat: combat
            .map((fact) => ({
                id: String(fact._id),
                kind: fact.kind,
                at: fact.at.getTime(),
                encounter: fact.encounter,
                round: fact.round,
                member: fact.member ?? null,
                npc: !!fact.key?.startsWith("npc:"),
                ...(fact.name ? { name: fact.name } : {}),
                ...(fact.source ? { source: fact.source } : {}),
                ...(fact.before && fact.after ? { before: fact.before, after: fact.after } : {}),
                ...(fact.actors?.length ? { actors: fact.actors.map((actor) => actor.name) } : {}),
            }))
            .filter((fact) => within(fact.at, intervals)),
        speech,
    }
}

/** Fato de combate em uma frase. A vida do NPC é privada: dele só sai a queda, nunca os valores. */
export function describeCombat(fact: CombatEntry): string | null {
    if (fact.kind === "start") return `Combate iniciado${fact.actors?.length ? ` com ${fact.actors.join(", ")}` : ""}`
    if (fact.kind === "end") return `Combate encerrado na rodada ${fact.round}`
    if (fact.kind === "round") return `Início da rodada ${fact.round}`
    if (!fact.before || !fact.after || !fact.name) return null
    if (fact.before.hp > 0 && fact.after.hp === 0) return `${fact.name} caiu a 0 pontos de vida`
    if (fact.before.hp === 0 && fact.after.hp > 0) return `${fact.name} voltou de 0 pontos de vida`
    if (fact.npc) return null
    const change = fact.after.hp + fact.after.temp - fact.before.hp - fact.before.temp
    if (!change || fact.source === "set") return null
    return change < 0 ? `${fact.name} sofreu ${-change} de dano` : `${fact.name} recuperou ${change} pontos de vida`
}

/** Feitos calculados: saem com os fatos, mesmo sem IA. */
export function objectiveDrafts(source: Pick<AnalysisSource, "id" | "recordings">, facts: SessionFacts): Draft[] {
    const nameOf = new Map(facts.people.map((p) => [p.id, p.name]))
    const feats = objectiveFeatsOf({
        players: facts.people.filter((p) => !p.owner).map((p) => p.id),
        intervals: facts.intervals,
        rolls: facts.rolls,
        hp: facts.combat.flatMap((f) => (f.kind === "hp" && f.source && f.before && f.after ? [{ id: f.id, member: f.member, at: f.at, source: f.source, before: f.before, after: f.after }] : [])),
        speech: facts.speech,
    })
    return feats.map((feat) => ({
        section: "objective",
        identity: feat.key,
        machine: {
            key: feat.key,
            title: feat.label,
            criterion: feat.criterion,
            value: feat.value,
            members: feat.members.map((id) => ({ id, name: nameOf.get(id) ?? "Jogador" })),
            sources: feat.sources.slice(0, 50),
        },
        evidence: feat.sources.slice(0, 10).map(({ at }) => evidenceAt(source, at)),
        alerts: [],
    }))
}
