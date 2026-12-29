import { readFileSync } from "node:fs"
import { expect, it } from "vitest"
import { z } from "zod"
import { UPDATE_PHASES, updateStatusSchema } from "@/features/desktop/update-contract"

/** Contrato do site antes de existir a espera pela verificação. Cópia congelada: não acompanha o atual. */
const PREVIOUS_PHASES = ["unavailable", "idle", "checking", "current", "available", "download-held", "downloading", "verifying", "ready", "install-held", "scheduled", "installing", "failed"] as const
const count = z.number().int().nonnegative()
const version = z.string().min(1).max(40)
const notes = z.string().max(20_000)
const previousSchema = z.object({
    page: count.nullable(),
    phase: z.enum(PREVIOUS_PHASES),
    release: z.object({ version, published: z.string().max(40), notes }).nullable(),
    progress: z.object({ received: count, total: count }).nullable(),
    holds: z.array(z.string().max(40)).max(40),
    checkedAt: count.nullable(),
    failure: z.string().max(40).nullable(),
    outcome: z.object({ ending: z.enum(["confirmed", "not-completed"]), version, notes }).nullable(),
    report: z.object({
        checks: count, detected: count, downloadsStarted: count, downloadsCompleted: count, installsRequested: count, installsConfirmed: count, deferrals: count,
        failures: z.record(z.string(), count), checkMs: count.nullable(), downloadMs: count.nullable(), installMs: count.nullable(), lost: count,
    }),
})

/** O teste `update_state.rs` confere que o aplicativo responde neste formato. */
const waiting = JSON.parse(readFileSync("desktop/src-tauri/tests/fixtures/awaiting-check.json", "utf8"))

it("um site anterior entende a resposta do aplicativo durante a espera", () => {
    expect(previousSchema.parse(waiting)).toMatchObject({ page: 7, phase: "installing", release: { version: "0.2.1" } })
    expect(updateStatusSchema.parse(waiting).awaitingCheck).toBe(5)
})

it("o site atual entende um aplicativo que não informa a espera", () => {
    const before = { ...waiting }
    delete before.awaitingCheck
    expect(updateStatusSchema.parse(before).awaitingCheck).toBeUndefined()
})

it("aplicativo e site só usam as fases que todo site publicado conhece", () => {
    const phases = readFileSync("desktop/src-tauri/src/update/mod.rs", "utf8").match(/pub enum Phase \{([^}]*)\}/)![1]
    const names = [...phases.matchAll(/^\s*([A-Z]\w*),/gm)].map(([, name]) => name.replace(/\B[A-Z]/g, "-$&").toLowerCase())
    expect(names).toEqual([...PREVIOUS_PHASES])
    expect(UPDATE_PHASES).toEqual(PREVIOUS_PHASES)
})
