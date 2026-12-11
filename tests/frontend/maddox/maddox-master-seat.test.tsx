/** @vitest-environment happy-dom */
import { describe, expect, it } from "vitest"
import { render, screen } from "@testing-library/react"
import { MasterRevertNotice, MasterSeatBadge } from "@/features/maddox/components/game/MasterSeatBadge"
import { masterBannerText, masterRevertNotice, masterSeatLabel, seatStatus, turnProgress } from "@/features/maddox/game-view"
import type { MaddoxGameParticipantDto, MaddoxGameStateDto } from "@/features/maddox/game-types"

/** DND-28: selo do mestre no terminal, faixa de espera e aviso de volta ao Maddox do servidor. */

const harness = { engine: "harness" as const, ownerName: "Ana", awaitingSince: new Date().toISOString(), task: "narration", revertedAt: null }
const turn = { number: 2, phase: "master", startedAt: null, generating: true, failed: false, awaitingChecks: false, pendingChecks: [] } as unknown as MaddoxGameStateDto["turn"]

describe("mestre no terminal (web)", () => {
    it("selo e faixa de espera com o nome do dono", () => {
        render(<MasterSeatBadge master={harness} color="#fff" />)
        expect(screen.getByTestId("master-seat-badge").textContent).toBe("Mestre: IA de Ana (terminal)")
        expect(masterBannerText({ turn, master: harness })).toContain("aguardando o mestre (terminal de Ana)")
    })

    it("com o Maddox do servidor não há selo; a faixa segue a de sempre", () => {
        const server = { ...harness, engine: "server" as const, awaitingSince: null }
        const { container } = render(<MasterSeatBadge master={server} color="#fff" />)
        expect(container.textContent).toBe("")
        expect(masterSeatLabel(undefined)).toBeNull()
        expect(masterBannerText({ turn, master: server })).toContain("o Maddox está narrando")
    })

    it("quem joga pelo terminal conta como presente na situação do assento e no contador, mesmo fora do Pusher", () => {
        const owner = { memberId: "m1", userId: "u1", name: "Ana", characterName: "Lyra", portraitUrl: null, role: "owner", ready: true, eligible: true, declared: false, presence: "terminal" } as MaddoxGameParticipantDto
        const playersTurn = { status: "active", turn: { ...turn, phase: "players" } } as Pick<MaddoxGameStateDto, "status" | "turn">
        const pusher = { available: true, online: new Set<string>() }
        expect(seatStatus(owner, playersTurn, pusher)).toBe("waiting")
        expect(turnProgress({ participants: [owner] }, pusher)).toEqual({ declared: 0, total: 1 })
        expect(seatStatus({ ...owner, presence: null }, playersTurn, pusher)).toBe("offline")
    })

    it("aviso de reversão recente aparece; antigo ou com o terminal de volta, não", () => {
        const reverted = { ...harness, engine: "server" as const, awaitingSince: null, revertedAt: new Date().toISOString() }
        render(<MasterRevertNotice master={reverted} />)
        expect(screen.getByTestId("master-revert-notice").textContent).toContain("Maddox do servidor assumiu")
        expect(masterRevertNotice({ ...reverted, revertedAt: new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString() })).toBeNull()
        expect(masterRevertNotice({ ...harness, revertedAt: new Date().toISOString() })).toBeNull()
    })
})
