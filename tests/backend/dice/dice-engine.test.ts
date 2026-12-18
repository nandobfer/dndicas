import { describe, expect, it } from "vitest"
import { rollDice } from "@/features/dice-roller/server/dice-engine"

describe("dice engine", () => {
    const d20 = { terms: [{ dice: "d20" as const, quantity: 1 }], source: "manual" as const, modifier: -2 }
    it("uses a single random draw for a normal d20 and keeps named parts", () => {
        const modifierParts = [{ label: "Exaustão", value: -2 }]
        let calls = 0
        const roll = rollDice({ ...d20, mode: "normal", modifierParts }, { randomInt() { calls++; return 11 } })
        expect(calls).toBe(1)
        expect(roll).toMatchObject({ diceTotal: 11, total: 9, modifierParts, selectedD20: { kept: 11, reason: "normal" } })
    })
    it.each(["advantage", "disadvantage"] as const)("checks all 400 ordered pairs for %s", mode => {
        const counts = Array<number>(21).fill(0)
        let ties = 0
        for (let a = 1; a <= 20; a++) {
            for (let b = 1; b <= 20; b++) {
                const pair = [a, b]
                const result = rollDice({ ...d20, mode }, { randomInt(min, max) {
                    expect([min, max]).toEqual([1, 21])
                    return pair.shift()!
                } })
                expect(pair).toHaveLength(0)
                const kept = mode === "advantage" ? Math.max(a, b) : Math.min(a, b)
                expect(result.selectedD20).toEqual({ kept, discarded: a + b - kept, reason: mode })
                expect(result.terms[0].results).toEqual([kept])
                expect([result.diceTotal, result.total]).toEqual([kept, kept - 2])
                counts[kept]++
                if (result.selectedD20?.discarded === kept) ties++
            }
        }
        expect(ties).toBe(20)
        expect(counts[20]).toBe(mode === "advantage" ? 39 : 1)
        for (let face = 1; face <= 20; face++) expect(counts[face]).toBe(mode === "advantage" ? 2 * face - 1 : 41 - 2 * face)
    })

    it("consumes a d4 override once, independently of both natural d20s", () => {
        const values = [3, 20, 2]
        const result = rollDice({ ...d20, mode: "advantage", terms: [...d20.terms, { dice: "d4", quantity: 2 }] },
            { override: { dice: "d4", exact: 4 }, randomInt: () => values.shift()! })
        expect(result.selectedD20).toEqual({ kept: 20, discarded: 3, reason: "advantage" })
        expect(result.terms[1].results).toEqual([4, 2])
        expect(result.total).toBe(24)
    })

    it.each([{ exact: 8 }, { min: 8 }, { max: 8 }, { min: 10, max: 8 }])("keeps intentional overrides %j", override => {
        const result = rollDice({ ...d20, mode: "advantage" }, { override: { dice: "d20", ...override },
            randomInt: (min, max) => Math.min(max - 1, Math.max(min, 8)) })
        expect(result.selectedD20?.kept).toBe(8)
        expect(result.selectedD20!.discarded).toBeLessThanOrEqual(8)
    })
    it("rolls multiple terms with a modifier", () => {
        const values = [4, 2, 3]
        const result = rollDice(
            {
                terms: [
                    { dice: "d6", quantity: 1 },
                    { dice: "d4", quantity: 2 },
                ],
                modifier: 2,
                mode: "normal",
                source: "manual",
            },
            {
                randomInt: () => values.shift()!,
                now: new Date("2026-01-01T00:00:00.000Z"),
                rollId: "roll-1",
            }
        )

        expect(result.diceTotal).toBe(9)
        expect(result.total).toBe(11)
        expect(result.terms).toEqual([
            { dice: "d6", quantity: 1, results: [4] },
            { dice: "d4", quantity: 2, results: [2, 3] },
        ])
    })

    it("keeps the highest primary d20 with advantage", () => {
        const result = rollDice(
            {
                terms: [{ dice: "d20", quantity: 1 }],
                modifier: 0,
                mode: "advantage",
                source: "manual",
            },
            {
                randomInt: (min, max) => max - 1,
            }
        )

        expect(result.selectedD20).toEqual({ kept: 20, discarded: 20, reason: "advantage" })
        expect(result.total).toBe(20)
    })

    it("uses an exact override for the kept d20 before applying modifier", () => {
        const result = rollDice(
            {
                terms: [{ dice: "d20", quantity: 1 }],
                modifier: 5,
                mode: "disadvantage",
                source: "manual",
            },
            {
                override: { dice: "d20", exact: 17 },
                randomInt: (min) => min,
            }
        )

        expect(result.selectedD20?.kept).toBe(17)
        expect(result.diceTotal).toBe(17)
        expect(result.total).toBe(22)
    })

    it("clamps range overrides to dice faces", () => {
        const result = rollDice(
            {
                terms: [{ dice: "d4", quantity: 1 }],
                modifier: 0,
                mode: "normal",
                source: "manual",
            },
            {
                override: { dice: "d4", min: 10, max: 20 },
                randomInt: (min) => min,
            }
        )

        expect(result.total).toBe(4)
    })

    it("rolls d100 values", () => {
        const result = rollDice(
            {
                terms: [{ dice: "d100", quantity: 1 }],
                modifier: 0,
                mode: "normal",
                source: "manual",
            },
            {
                randomInt: (min, max) => {
                    expect(min).toBe(1)
                    expect(max).toBe(101)
                    return 88
                },
            }
        )

        expect(result.terms).toEqual([{ dice: "d100", quantity: 1, results: [88] }])
        expect(result.total).toBe(88)
    })

    it("clamps d100 overrides to percentile faces", () => {
        const result = rollDice(
            {
                terms: [{ dice: "d100", quantity: 1 }],
                modifier: 0,
                mode: "normal",
                source: "manual",
            },
            {
                override: { dice: "d100", exact: 120 },
                randomInt: (min) => min,
            }
        )

        expect(result.total).toBe(100)
    })

    it("forces advantage to normal when there is more than one d20", () => {
        const values = [12, 3]
        const result = rollDice(
            {
                terms: [{ dice: "d20", quantity: 2 }],
                modifier: 0,
                mode: "advantage",
                source: "manual",
            },
            {
                randomInt: () => values.shift()!,
            }
        )

        expect(result.mode).toBe("normal")
        expect(result.selectedD20).toEqual({ kept: 12, reason: "normal" })
        expect(result.total).toBe(15)
    })

    it("DND-69: keeps advantage on the primary d20 with an extra die of another type (Orientação +1d4)", () => {
        const values = [12, 5, 3]
        const result = rollDice(
            {
                terms: [
                    { dice: "d20", quantity: 1 },
                    { dice: "d4", quantity: 1 },
                ],
                modifier: 4,
                mode: "advantage",
                source: "sheet",
            },
            {
                randomInt: () => values.shift()!,
            }
        )

        expect(result.mode).toBe("advantage")
        expect(result.selectedD20).toEqual({ kept: 12, discarded: 5, reason: "advantage" })
        expect(result.terms).toEqual([
            { dice: "d20", quantity: 1, results: [12] },
            { dice: "d4", quantity: 1, results: [3] },
        ])
        expect(result.total).toBe(19)
    })

    it("DND-69: a d20 after another die is not the primary d20 (mode stays normal)", () => {
        const values = [3, 12]
        const result = rollDice(
            {
                terms: [
                    { dice: "d4", quantity: 1 },
                    { dice: "d20", quantity: 1 },
                ],
                modifier: 0,
                mode: "advantage",
                source: "manual",
            },
            { randomInt: () => values.shift()! }
        )
        expect(result.mode).toBe("normal")
    })
})
