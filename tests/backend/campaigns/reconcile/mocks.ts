import { vi } from "vitest"
import { block } from "../chapters/mocks"

/** Quem propõe os ajustes, simulado (DND-134): lê os itens e os acontecimentos do próprio pedido, como a IA faria. */
type Call = { instructions: string; prompt: string; consumption: { origin: string }; consumptionKey: string; endUser?: string }
export interface AskedItem {
    item: string
    kind: string
    place: string
    causes: { code: string; how: string }[]
    canArchive: boolean
    fields: { field: string; label: string; text: string }[]
    earlier?: { field: string; text: string }[][]
}
export type Answer = { item: string; action: string; why: string; causes: string[]; fields?: { field: string; text: string }[] }
const json = <T>(prompt: string, tag: string): T[] => JSON.parse(block(prompt, tag) || "[]") as T[]
export const itemsOf = (prompt: string) => json<AskedItem>(prompt, "preparacao")
export const fixedOf = (prompt: string) => json<{ title: string; why: string; text: string }>(prompt, "fixo")
export const titleOf = (item: AskedItem) => item.fields.find((row) => row.label === "Nome")!.text

const field = (item: AskedItem, text: string) => item.fields.find((row) => row.label !== "Nome" && row.text.includes(text))
/** Troca "inimigo" por "guia" onde aparece; o resto continua servindo. */
export const turnToGuide = (item: AskedItem): Answer => {
    const own = field(item, "inimigo")
    const base = { item: item.item, why: "Brakka agora guia o grupo.", causes: item.causes.map((row) => row.code) }
    return own ? { ...base, action: "adapt", fields: [{ field: own.field, text: own.text.replace("inimigo", "guia") }] } : { ...base, action: "keep", fields: [] }
}
export const ai = {
    answer: turnToGuide as (item: AskedItem, prompt: string) => unknown,
    before: null as ((prompt: string) => unknown) | null,
    generate: vi.fn(async ({ prompt }: Call) => {
        await ai.before?.(prompt)
        return { text: JSON.stringify({ items: itemsOf(prompt).map((item) => ai.answer(item, prompt)) }) }
    }),
}
export const prompts = () => ai.generate.mock.calls.map(([call]) => call.prompt)
export const asked = () => prompts().flatMap(itemsOf).map(titleOf).sort()
export const stream = { generateAiText: ai.generate }
export { structurer, agent } from "../divergence/mocks"
