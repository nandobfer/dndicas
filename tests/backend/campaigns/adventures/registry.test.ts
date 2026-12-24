import { readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import { COPY_RULES, isCopied } from "@/features/campaigns/adventures/registry"

const DIR = join(process.cwd(), "src/features/campaigns/models")

/** Nomes de coleção escritos nos modelos, com os que são montados por prefixo (`"campaign_recording_" + name`). */
function declared(): string[] {
    const names = new Set<string>()
    for (const file of readdirSync(DIR)) {
        const text = readFileSync(join(DIR, file), "utf8")
        const prefix = /"(campaign_[a-z]+_)" \+ name/.exec(text)?.[1]
        if (prefix) for (const [, name] of text.matchAll(/\bcollection<\w+>\("([a-z_]+)"\)/g)) names.add(prefix + name)
        else for (const [, name] of text.matchAll(/(?:collection: |collection(?:<\w+>)?\()"(campaign_[a-z_]+)"/g)) names.add(name!)
    }
    return [...names].sort()
}

describe("Registro da cópia de preparação", () => {
    it("tem uma decisão para cada coleção de campanha, e nenhuma para o que não existe", () => {
        expect(declared().length).toBeGreaterThan(90)
        expect(Object.keys(COPY_RULES).sort()).toEqual(declared())
    })

    it("nunca copia o que é de um grupo ou de uma pessoa", () => {
        for (const name of ["campaign_members", "campaign_characters", "campaign_journal_notes", "campaign_journal_moments", "campaign_plays", "campaign_recording_lines", "campaign_media_shares", "campaign_rewards", "campaign_reward_moves"]) expect(isCopied(name), name).toBe(false)
    })
})
