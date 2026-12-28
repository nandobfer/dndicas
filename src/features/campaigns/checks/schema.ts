import { z } from "zod"
import { DiceRollModeSchema } from "@/features/dice-roller/schemas"
import type { DiceRollMode } from "@/features/dice-roller/types"
import { SKILL_ATTRIBUTE_MAP } from "@/features/character-sheets/utils/dnd-calculations"
import { abilities } from "../combat/rolls"
import { answer, modifierPart, visibilities, type Roll, type Visibility } from "../dice/schema"

export const MAX_TARGETS = 12
/** Sobra espaço para as parcelas da própria ficha dentro do limite de uma rolagem. */
export const MAX_CHECK_PARTS = 6
export const MAX_REASON = 200
const id = z.string().regex(/^[a-f\d]{24}$/)
export const checkKinds = { skill: "Perícia", ability: "Atributo", save: "Salvaguarda" } as const
export type CheckKind = keyof typeof checkKinds
/** Além dos testes do formulário, o pedido de iniciativa, que sai do menu do token e pertence a um encontro. */
export type CheckRequestKind = CheckKind | "initiative"

export const checkOpen = z
    .strictObject({
        operation: z.uuid(),
        characters: z.array(id).min(1).max(MAX_TARGETS),
        kind: z.enum(["skill", "ability", "save"]),
        choice: z.string().max(80),
        mode: DiceRollModeSchema,
        modifierParts: z.array(modifierPart).max(MAX_CHECK_PARTS),
        visibility: z.enum(visibilities),
        /** Dificuldade. Fica só no pedido; o jogador a recebe apenas com `showDc`. */
        dc: z.int().min(1).max(99).optional(),
        showDc: z.boolean().optional(),
        reason: z.string().trim().max(MAX_REASON).optional(),
    })
    .refine((c) => new Set(c.characters).size === c.characters.length)
    .refine((c) => Object.hasOwn(c.kind === "skill" ? SKILL_ATTRIBUTE_MAP : abilities, c.choice))
/** Sempre público, em modo normal e sem modificadores: o servidor calcula com a ficha e o total entra na ordem. */
export const checkInitiative = z.strictObject({ operation: z.uuid(), character: id, encounter: z.string().min(1).max(40) })
export const checkCancel = z.strictObject({
    operation: z.uuid(),
    check: id,
    /** Operação do alvo. Ausente, cancela todos os pendentes do pedido. */
    target: z.uuid().optional(),
})
export const checkRoll = answer
/** O jogador fecha a confirmação de um alvo seu já respondido. */
export const checkDismiss = z.strictObject({ operation: z.uuid(), check: id, target: z.uuid() })
/** Pedidos que a tela ainda mostra em aberto, reenviados na reconexão para receber o desfecho. */
export const MAX_KNOWN = 100
export const knownChecks = z
    .string()
    .transform((list) => list.split(","))
    .pipe(z.array(id).max(MAX_KNOWN))
    .default([])
export type CheckOpen = z.infer<typeof checkOpen>
export type CheckInitiative = z.infer<typeof checkInitiative>
export type CheckCancel = z.infer<typeof checkCancel>
export type CheckMessage =
    | ({ type: "check-open" } & CheckOpen)
    | ({ type: "check-initiative" } & CheckInitiative)
    | ({ type: "check-cancel" } & CheckCancel)
    | ({ type: "check-roll" } & z.infer<typeof checkRoll>)
    | ({ type: "check-dismiss" } & z.infer<typeof checkDismiss>)

export type Part = z.infer<typeof modifierPart>
export type CheckStatus = "pending" | "done" | "cancelled"
export type CheckTargetView = {
    /** UUID da resposta, criado pelo servidor: todas as abas do jogador respondem com ele. */
    operation: string
    memberId: string
    /** Só para o mestre: a ficha do alvo. */
    characterId?: string
    name: string
    status: CheckStatus
    /** Só para quem pode ler a rolagem. No teste às cegas, o jogador não o recebe. */
    result?: Roll
    success?: boolean
    /** Só para o jogador: ele já fechou a confirmação, nesta ou em outra aba. */
    dismissed?: boolean
    /** Parcelas atuais do teste, só para o jogador que vai rolar. */
    parts?: Part[]
}
export type CheckView = {
    id: string
    revision: number
    createdAt: string
    kind: CheckRequestKind
    choice: string
    mode: DiceRollMode
    modifierParts: Part[]
    visibility: Visibility
    reason?: string
    /** Ausente quando não há dificuldade e também quando o jogador não pode saber dela. */
    dc?: number
    /** Só para o mestre: informa se o jogador vê a dificuldade. */
    dcShown?: boolean
    targets: CheckTargetView[]
}
export type CheckEvent = { type: "check-state"; check: CheckView } | { type: "check-ack" | "check-refused"; operation: string }

export function checkTitle({ kind, choice }: Pick<CheckView, "kind" | "choice">) {
    if (kind === "initiative") return "Iniciativa"
    if (kind === "skill") return choice
    const name = abilities[choice as keyof typeof abilities] ?? choice
    return kind === "save" ? `Salvaguarda de ${name}` : `Teste de ${name}`
}
export const isOpen = (check: CheckView) => check.targets.some((t) => t.status === "pending")
/** Alvo respondido às cegas: o jogador só recebe a confirmação, sem resultado. */
export const isBlind = (check: Pick<CheckView, "visibility">, target: CheckTargetView) =>
    check.visibility === "secret" && target.status === "done" && !target.result
/** Eventos podem chegar fora de ordem em relação à consulta: vale sempre a maior revisão. */
export function mergeChecks(prev: CheckView[], next: CheckView[]) {
    const rows = new Map(prev.map((c) => [c.id, c]))
    for (const row of next) if ((rows.get(row.id)?.revision ?? 0) <= row.revision) rows.set(row.id, row)
    return [...rows.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt))
}
