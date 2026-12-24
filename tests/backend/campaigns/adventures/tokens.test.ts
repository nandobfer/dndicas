import { describe, expect, it } from "vitest"
import { stepsInOrder, tokenBefore, type TokenPast, type TokenStep } from "@/features/campaigns/server/adventures/clean/board"
import { inParallel } from "@/features/campaigns/server/adventures/files"
import type { Token } from "@/features/campaigns/tokens/schema"

const token = (over: object = {}): Token => ({ id: "t", kind: "npc", npcId: "n", name: "Goblin", hidden: false, position: { x: 100, y: 10 }, revision: 1, ...over }) as unknown as Token
const step = (sequence: number, fields: string[], over: Partial<TokenStep> = {}): TokenStep => ({ sceneId: "salao", sequence, fields: new Set(fields), ...over })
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
        expect(tokenBefore(row(token({ position: moved, revision: 12 })), { steps: [], blanks: [{ sceneId: "salao", sequence: 8 }] })).toMatchObject({ token: "lost" })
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
        expect(tokenBefore({ ...row(live), sceneId: "torre" }, past(step(8, ["position", "groupId"], { to: "torre", before: token() })))).toMatchObject({ token: { position: { x: 100 } }, sceneId: "salao" })
    })
    describe("entre andares, vale por onde o token andou, em qualquer ordem de registro", () => {
        const place = ["position", "groupId"]
        const at = (x: number, revision: number) => token({ position: { x, y: 0 }, revision })
        const up = (live: Token) => ({ ...row(live), sceneId: "torre" })
        const walked = step(9, ["position"], { before: token() })
        const crossed = step(10, place, { to: "torre", before: at(400, 9) })
        const upstairs = step(2, ["position"], { sceneId: "torre", before: token({ position: moved }) })

        it("movido, atravessou e foi movido lá em cima: o lugar é o de antes de tudo", () => {
            for (const steps of [[walked, crossed, upstairs], [crossed, upstairs, walked], [upstairs, walked, crossed]]) {
                expect(stepsInOrder(steps, "torre")).toEqual({ home: "salao", steps: [walked, crossed, upstairs] })
                expect(tokenBefore(up(at(700, 2)), past(...steps))).toMatchObject({ token: { position: { x: 100 } }, sceneId: "salao" })
            }
            // Sem o lugar de antes, fica de fora: o da chegada nunca serve.
            expect(tokenBefore(up(at(700, 2)), past(crossed, upstairs, step(9, ["position"])))).toMatchObject({ token: "lost" })
            expect(tokenBefore(up(at(700, 2)), { steps: [crossed, upstairs], blanks: [{ sceneId: "salao", sequence: 9 }] })).toMatchObject({ token: "lost" })
            // O contador do outro andar não diz nada sobre este.
            expect(tokenBefore(up(at(700, 2)), { steps: [step(10, place, { to: "torre", before: token() })], blanks: [{ sceneId: "torre", sequence: 1 }] })).toMatchObject({ token: { position: { x: 100 } } })
        })
        it("foi, voltou e foi de novo: cada visita fica no seu lugar", () => {
            const back = step(5, place, { sceneId: "torre", to: "salao" })
            const later = step(30, ["rotation"], { before: token({ rotation: 90 }) })
            const again = step(31, place, { to: "torre", before: at(400, 30) })
            const last = step(40, ["rotation"], { sceneId: "torre", before: token({ rotation: 180 }) })
            expect(stepsInOrder([last, later, back, again, upstairs, crossed, walked], "torre")?.steps).toEqual([walked, crossed, upstairs, back, later, again, last])
        })
        it("volta antiga, que não guardou quando foi: o lugar é certo, e o resto não é adivinhado", () => {
            const back = step(Infinity, place, { sceneId: "torre", to: "salao" })
            const shown = step(3, ["hidden"], { sceneId: "torre", before: token({ hidden: false }) })
            expect(tokenBefore(row(at(400, 12)), past(shown, back, crossed, walked))).toMatchObject({ token: { position: { x: 100 }, hidden: true }, sceneId: "salao" })
        })
        it("falta uma troca no histórico: fica de fora", () => {
            expect(tokenBefore(up(at(700, 2)), past(crossed, step(7, place, { sceneId: "porao", to: "sotao" })))).toMatchObject({ token: "lost" })
            expect(tokenBefore(row(at(400, 12)), past(upstairs))).toMatchObject({ token: "lost" })
        })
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
