import type { ClientSession } from "mongoose"
import { z } from "zod"
import { logger } from "@/lib/logger"
import { aiEndUserOf } from "@/lib/ai/end-user"
import { Characters, Npcs } from "../../../models/preparation"
import { lines, people, type TranscriptDoc } from "../../../models/recordings"
import { NARRATION_LABEL, UNKNOWN_CHARACTER_LABEL, type CharacterRef, type Suggestion } from "../../../recordings/transcript-types"
import type { SessionTranscriptionSettings } from "@/features/ai/session-transcription"

/**
 * Atribuição de personagem nas falas (DND-101, D1): automática e determinística para o jogador de um só personagem;
 * sugestão por IA, sempre incerta, para as falas do mestre e de quem tem várias opções. A IA recebe só o texto das
 * falas e os NOMES dos candidatos — nunca notas do mestre, ficha ou bloco de estatísticas.
 */

export const SUGGESTION_THRESHOLD = 0.7
const WINDOW = 80

export type Candidate = CharacterRef & { id: string; member?: string; controller?: string }
export type Cast = { characters: Candidate[]; npcs: Candidate[]; roles: Map<string, string> }

/**
 * Personagens e NPCs ativos da campanha, só com o nome, e o papel de cada participante da sessão gravada. Com `transaction`, tudo é lido
 * nela, uma consulta por vez: o Mongo não aceita operações paralelas na mesma transação.
 */
export async function loadCast(campaignId: string, session: string, transaction: ClientSession | null = null): Promise<Cast> {
    const chars = await Characters.find({ campaignId, active: true }).select("memberId sheet.name").session(transaction).lean()
    const npcs = await Npcs.find({ campaignId, active: true }).select("controllerMemberId instanceNumber statBlock.name").session(transaction).lean()
    const members = await people().find({ session }, { session: transaction ?? undefined }).project<{ member: string; role: string }>({ member: 1, role: 1 }).toArray()
    return {
        characters: chars.map((c) => ({ kind: "character", id: String(c._id), label: c.sheet?.name?.trim() || "Personagem", member: c.memberId })),
        npcs: npcs.map((n) => {
            const name = String((n.statBlock as { name?: unknown } | null)?.name ?? "").trim() || "NPC"
            return { kind: "npc", id: String(n._id), label: n.instanceNumber > 1 ? `${name} #${n.instanceNumber}` : name, controller: n.controllerMemberId ?? undefined }
        }),
        roles: new Map(members.map((m) => [m.member, m.role])),
    }
}

/** Opções de quem o participante pode interpretar. */
export function optionsOf(cast: Cast, member: string): Candidate[] {
    if (cast.roles.get(member) === "owner") return [{ kind: "narration", id: "narration", label: NARRATION_LABEL }, ...cast.npcs]
    return [...cast.characters.filter((c) => c.member === member), ...cast.npcs.filter((n) => n.controller === member)]
}

/** Personagem determinístico: jogador com exatamente um personagem ativo e nenhum NPC controlado. */
export function autoCharacter(cast: Cast, member: string): CharacterRef | null {
    if (cast.roles.get(member) === "owner") return null
    const options = optionsOf(cast, member)
    const only = options[0]
    return options.length === 1 && only?.kind === "character" ? { kind: "character", id: only.id, label: only.label } : null
}

/** Todos os candidatos (para o mestre corrigir a atribuição). */
export function candidatesOf(cast: Cast): CharacterRef[] {
    return [
        { kind: "narration", label: NARRATION_LABEL } as CharacterRef,
        ...[...cast.characters, ...cast.npcs].map(({ kind, id, label }): CharacterRef => ({ kind, id, label })),
    ]
}

/** Termos de D&D que a transcrição costuma errar; vêm depois dos nomes da campanha, que têm prioridade. */
export const DND_VOCABULARY = ["d20", "iniciativa", "classe de armadura", "pontos de vida", "teste de resistência", "vantagem", "desvantagem", "truque", "magia", "mestre"]

/** Vocabulário da sessão para o modelo de transcrição: só os NOMES de personagens e NPCs (sem o número da instância). */
export function vocabularyOf(cast: Cast): string[] {
    const placeholders = new Set(["Personagem", "NPC"])
    const names = [...cast.characters, ...cast.npcs].map((c) => c.label.replace(/\s+#\d+$/, "").trim()).filter((n) => n && !placeholders.has(n))
    return [...names, ...DND_VOCABULARY]
}

const answer = z.object({
    lines: z.array(z.object({ id: z.string(), candidate: z.string(), confidence: z.number().min(0).max(1) })).max(WINDOW * 2),
})

/** Lê a resposta da IA: JSON validado; candidato fora da lista do falante ou confiança baixa viram `unknown`. */
export function parseSuggestions(text: string, window: { id: string; options: Candidate[] }[], keys: Map<string, Candidate>) {
    const raw = /\{[\s\S]*\}/.exec(text)?.[0]
    if (!raw) return null
    let json: unknown
    try {
        json = JSON.parse(raw)
    } catch {
        return null
    }
    const parsed = answer.safeParse(json)
    if (!parsed.success) return null
    const out = new Map<string, Suggestion>()
    for (const row of parsed.data.lines) {
        const line = window.find((w) => w.id === row.id)
        if (!line) continue
        const candidate = keys.get(row.candidate)
        const valid = candidate && line.options.some((o) => o.id === candidate.id) && row.confidence >= SUGGESTION_THRESHOLD
        out.set(
            row.id,
            valid
                ? { kind: candidate.kind, ...(candidate.kind === "narration" ? {} : { id: candidate.id }), label: candidate.label, confidence: row.confidence }
                : { kind: "unknown", label: UNKNOWN_CHARACTER_LABEL, confidence: row.confidence },
        )
    }
    return out
}

/**
 * Passada de sugestões sobre as linhas sem personagem do mestre e de quem tem várias opções. Grava `suggestion` só
 * onde o mestre ainda não corrigiu (condição na escrita). Falha da IA não interrompe a transcrição.
 */
export async function suggestCharacters(t: TranscriptDoc, settings: SessionTranscriptionSettings["attribution"], signal?: AbortSignal) {
    if (!settings.enabled || !settings.provider || !settings.model) return
    const cast = await loadCast(t.campaignId, t._id)
    const eligible = [...cast.roles.keys()].filter((member) => optionsOf(cast, member).length > 1 || cast.roles.get(member) === "owner")
    if (!eligible.length) return
    const pending = await lines()
        .find({ session: t._id, member: { $in: eligible }, attributed: false, suggestion: { $exists: false }, "edit.character": { $exists: false } })
        .sort({ at: 1, _id: 1 })
        .toArray()
    const keys = new Map<string, Candidate>()
    const all = [{ kind: "narration" as const, id: "narration", label: NARRATION_LABEL }, ...cast.characters, ...cast.npcs]
    all.forEach((c, i) => keys.set(`C${i + 1}`, c))
    const keyOf = new Map([...keys].map(([k, c]) => [c.id, k]))
    const { generateAiText } = await import("@/lib/ai/stream")
    for (let k = 0; k < pending.length; k += WINDOW) {
        if (signal?.aborted) return
        const slice = pending.slice(k, k + WINDOW)
        const window = slice.map((l, i) => ({ id: `L${i + 1}`, line: l, options: optionsOf(cast, l.edit?.speaker ?? l.member) }))
        const prompt = [
            "Candidatos:",
            ...all.map((c) => `${keyOf.get(c.id)} | ${c.kind === "narration" ? "narração" : c.kind === "npc" ? "NPC" : "personagem"} | ${c.label}`),
            "",
            "Falas (id | falante | candidatos permitidos | texto):",
            ...window.map(
                (w) =>
                    `${w.id} | ${cast.roles.get(w.line.member) === "owner" ? "mestre" : "jogador"} | ${w.options.map((o) => keyOf.get(o.id)).join(",")} | ${(w.line.edit?.text ?? w.line.machine.text).replace(/\s+/g, " ").slice(0, 400)}`,
            ),
            "",
            'Responda só com JSON: {"lines":[{"id":"L1","candidate":"C1","confidence":0.8}]}. Use "unknown" como candidato quando não houver evidência no texto.',
        ].join("\n")
        try {
            const { text } = await generateAiText({
                provider: settings.provider,
                model: settings.model,
                agent: settings.agent,
                variant: settings.variant,
                temperature: settings.temperature,
                maxOutputTokens: settings.maxOutputTokens,
                instructions: settings.instructions.trim(),
                prompt,
                title: "Transcrição de sessões",
                signal,
                endUser: aiEndUserOf(t.createdBy),
                consumption: { origin: "campaign-recording-attribution", subject: t._id },
                // A posse entra na chave: repetir depois de uma resposta inválida é outra cobrança.
                consumptionKey: `attribution:${t._id}:${slice[0]!._id}:${slice.length}:${t.claim ?? ""}`,
                dispatch: async () => {},
            })
            const parsed = parseSuggestions(text, window, keys)
            if (!parsed) {
                logger.warn({ session: t._id, code: "invalid" }, "Sugestão de personagem com resposta inválida.")
                continue
            }
            await Promise.all(
                window.map(async (w) => {
                    const suggestion = parsed.get(w.id)
                    if (!suggestion) return
                    await lines().updateOne(
                        { _id: w.line._id, attributed: false, suggestion: { $exists: false }, "edit.character": { $exists: false } },
                        { $set: { suggestion }, $inc: { revision: 1 } },
                    )
                }),
            )
        } catch {
            if (signal?.aborted) return
            logger.warn({ session: t._id, code: "provider" }, "Falha na sugestão de personagem.")
        }
    }
}
