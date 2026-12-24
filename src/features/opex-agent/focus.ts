import { z } from "zod"

/**
 * Foco da mensagem (DND-144, módulo puro): o que a pessoa tem aberto ou selecionado na tela da campanha. É só uma dica: o servidor confere
 * cada id contra a campanha e contra o que ela vê antes de contar ao modelo.
 */

export const OPEX_FOCUS_KINDS = ["session", "scene", "entry", "token"] as const
export type OpexFocusKind = (typeof OPEX_FOCUS_KINDS)[number]
export const OPEX_FOCUS_LABELS: Record<OpexFocusKind, string> = { session: "Sessão", scene: "Cena", entry: "Diário", token: "Token" }
export const OPEX_FOCUS_MAX = 12

const shared = z.string().trim().toLowerCase()
export const opexFocusSchema = z
    .array(
        z.discriminatedUnion("kind", [
            z.strictObject({ kind: z.enum(["session", "scene"]), id: shared.pipe(z.uuid()) }),
            z.strictObject({ kind: z.literal("entry"), id: shared.regex(/^[a-f0-9]{24}$/) }),
            z.strictObject({ kind: z.literal("token"), id: z.string().trim().min(1).max(100) }),
        ]),
    )
    .max(OPEX_FOCUS_MAX, `Até ${OPEX_FOCUS_MAX} itens em foco`)
export type OpexFocusInput = z.output<typeof opexFocusSchema>

/** O que a tela mostra em etiqueta e envia sem o rótulo. */
export interface OpexFocusItem {
    kind: OpexFocusKind
    id: string
    label: string
}
export const focusKey = ({ kind, id }: Pick<OpexFocusItem, "kind" | "id">) => `${kind}:${id}`

/** Junta o foco de cada parte da tela, sem repetir nem passar do limite, e tira o que a pessoa dispensou. */
export function mergeFocus(sources: Iterable<readonly OpexFocusItem[]>, dismissed: ReadonlySet<string> = new Set()): OpexFocusItem[] {
    const items = new Map<string, OpexFocusItem>()
    for (const source of sources) for (const item of source) if (!dismissed.has(focusKey(item))) items.set(focusKey(item), item)
    return [...items.values()].slice(0, OPEX_FOCUS_MAX)
}
export const focusInput = (items: readonly OpexFocusItem[]): OpexFocusInput => items.map(({ kind, id }) => ({ kind, id })) as OpexFocusInput
