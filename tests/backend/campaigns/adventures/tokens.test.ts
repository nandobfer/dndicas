import { describe, expect, it } from "vitest"
import { stepsInOrder, tokenBefore, type TokenPast, type TokenStep } from "@/features/campaigns/server/adventures/clean/board"
import { inParallel } from "@/features/campaigns/server/adventures/files"
import type { Token } from "@/features/campaigns/tokens/schema"

const token = (over: object = {}): Token => ({ id: "t", kind: "npc", npcId: "n", name: "Goblin", hidden: false, position: { x: 100, y: 10 }, revision: 1, ...over }) as unknown as Token
const step = (sequence: number, fields: string[], over: Partial<TokenStep> = {}): TokenStep => ({ at: String(sequence).padStart(4, "0"), sceneId: "salao", sequence, fields: new Set(fields), ...over })
const past = (...steps: TokenStep[]): TokenPast => ({ steps, blanks: [] })
const row = (live: Token | null, rest: { draft?: Token | null; base?: Token | null } = {}) => ({ sceneId: "salao", live, ...rest })
const moved = { x: 900, y: 900 }

describe("o token como o mestre o preparou", () => {
    it("movido, mudado na preparação e publicado de novo: fica o visual novo e volta o lugar", () => {
        const live = token({ name: "Chefe", position: moved, revision: 12 })
        expect(tokenBefore(row(live), past(step(8, ["position"], { before: token() })))).toMatchObject({ token: { name: "Chefe", position: { x: 100 } }, sceneId: "salao" })
    })
    it("vários movimentos: vale o lugar de antes do primeiro", () => {
        const steps = [step(8, ["position"], { before: token() }), step(9, ["position"], { before: token({ position: { x: 400, y: 0 }, revision: 8 }) })]
        expect(tokenBefore(row(token({ position: moved, revision: 20 })), past(...steps))).toMatchObject({ token: { position: { x: 100 } } })
    })
    it("sem o lugar de antes no histórico, fica de fora com aviso, mesmo republicado", () => {
        expect(tokenBefore(row(token({ position: moved, revision: 12 })), past(step(8, ["position"])))).toMatchObject({ token: "lost" })
        expect(tokenBefore(row(token({ position: moved, revision: 12 })), { steps: [], blanks: [{ sequence: 8 }] })).toMatchObject({ token: "lost" })
    })
    it("o lugar que o mestre escolheu depois, na preparação, vale", () => {
        const base = token({ position: moved, revision: 8 })
        expect(tokenBefore(row(base, { base, draft: { ...base, position: { x: 250, y: 0 } } }), past(step(8, ["position"])))).toMatchObject({ token: { position: { x: 250 } } })
    })
    it("revelado na mesa volta a ficar escondido, mesmo sem o histórico", () => {
        expect(tokenBefore(row(token({ revision: 12 })), past(step(8, ["hidden"])))).toMatchObject({ token: { hidden: true } })
    })
    it("trocou de andar: volta ao andar e ao lugar de onde saiu", () => {
        const live = token({ position: moved, revision: 12 })
        expect(tokenBefore({ ...row(live), sceneId: "torre" }, past(step(8, ["position", "groupId"], { crossed: true, before: token() })))).toMatchObject({ token: { position: { x: 100 } }, sceneId: "salao" })
    })
    it("pedido de troca de andar aberto antes de o grupo mexer no token: a troca só conta quando aconteceu", () => {
        const crossed = step(10, ["position", "groupId"], { at: "0005", crossed: true, before: token({ position: { x: 400, y: 0 }, revision: 9 }) })
        const walked = step(9, ["position"], { at: "0007", before: token() })
        expect(stepsInOrder([crossed, walked]).map((item) => item.sequence)).toEqual([9, 10])
        const up = { ...row(token({ position: moved, revision: 3 })), sceneId: "torre" }
        expect(tokenBefore(up, past(...stepsInOrder([crossed, walked])))).toMatchObject({ token: { position: { x: 100 } }, sceneId: "salao" })
        // Mesmo quando a mudança do meio já não diz de quem foi.
        expect(tokenBefore(up, { steps: [crossed], blanks: [{ sequence: 9 }] })).toMatchObject({ token: "lost" })
        // Entre andares, os contadores não se comparam: vale quando aconteceu.
        const upstairs = step(2, ["position"], { at: "0011", sceneId: "torre", before: token({ position: moved }) })
        expect(stepsInOrder([upstairs, crossed, walked]).map((item) => item.sequence)).toEqual([9, 10, 2])
    })
    it("nascido na mesa ou já tirado da preparação não vai; intocado vai como está", () => {
        expect(tokenBefore(row(token({ revision: 12 })), past(step(8, ["name"], { born: true })))).toBeNull()
        expect(tokenBefore(row(token(), { draft: null }), past())).toBeNull()
        expect(tokenBefore(row(token({ revision: 12 })), past())).toMatchObject({ token: { position: { x: 100 } } })
    })
})

describe("arquivos em paralelo", () => {
    it("a falha de um espera os que já estavam indo e não começa mais nenhum", async () => {
        const started: number[] = []
        const waiting = new Map<number, { done(): void; fail(error: Error): void }>()
        let over = false
        const all = inParallel(Array.from({ length: 50 }, (_, i) => i), (i) => {
            started.push(i)
            return new Promise<void>((done, fail) => void waiting.set(i, { done, fail }))
        }).finally(() => (over = true))
        const outcome = expect(all).rejects.toThrow("fora")
        const first = [...started]
        expect(first.length).toBeGreaterThan(1)
        expect(first.length).toBeLessThan(50)
        waiting.get(0)!.fail(new Error("fora"))
        for (const i of first.slice(1)) {
            await new Promise((next) => setImmediate(next))
            expect(over).toBe(false)
            waiting.get(i)!.done()
        }
        await outcome
        expect(started).toEqual(first)
    })
})
