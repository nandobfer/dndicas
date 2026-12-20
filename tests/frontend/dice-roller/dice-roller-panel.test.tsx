/** @vitest-environment happy-dom */
import { render, screen, fireEvent, waitFor, within, act } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { DiceRollerPanel } from "@/features/dice-roller/components/dice-roller-panel"
import { DiceRollerProvider } from "@/features/dice-roller/components/dice-roll-context"
import { DiceRollerFab } from "@/features/dice-roller/components/dice-roller-fab"
import { WindowProvider } from "@/core/context/window-context"
import { requestDiceRoll } from "@/features/dice-roller/dice-api"
import { VISUAL_TIMEOUT_MS } from "@/features/dice-roller/visual/dice-surface"
import { getDiceBoxPoolStats, resetDiceBoxPoolForTests, warmDiceBoxPool } from "@/features/dice-roller/dice-box-loader"
import { colors } from "@/lib/config/colors"

const diceBoxMocks = vi.hoisted(() => ({
    clearDice: vi.fn(),
    constructor: vi.fn(),
    dicePositions: [] as Array<{ x: number, y: number, z: number }>,
    initialize: vi.fn(),
    render: vi.fn(),
    roll: vi.fn(),
    setDimensions: vi.fn(),
    simulateThrow: vi.fn(),
    spawnDice: vi.fn(),
    startClickThrow: vi.fn(),
    swapDiceFace: vi.fn(),
}))

vi.mock("@/features/dice-roller/dice-api", () => ({
    requestDiceRoll: vi.fn(),
}))

const requestDiceRollMock = vi.mocked(requestDiceRoll)

describe("DiceRollerPanel", () => {
    beforeEach(() => {
        vi.clearAllMocks()
        resetDiceBoxPoolForTests()
        diceBoxMocks.dicePositions.length = 0
        diceBoxMocks.initialize.mockResolvedValue(undefined)
        diceBoxMocks.roll.mockResolvedValue([])
        diceBoxMocks.startClickThrow.mockImplementation((notation: string) => {
            const values = notation.split("@")[1]?.split(/[!,]/).map((value) => Number(value)).filter(Number.isFinite) ?? []
            return {
                vectors: values.map((value) => ({ value })),
                result: values,
            }
        })
        globalThis.__DNDICAS_DICE_BOX_LOADER__ = async () => class MockDiceBox {
            diceList: Array<{
                body: {
                    angularVelocity: { set: (x: number, y: number, z: number) => void }
                    position: { copy: (position: { x?: number, y?: number, z?: number }) => void }
                    sleepState?: number
                    type?: number
                    velocity: { set: (x: number, y: number, z: number) => void }
                }
                getLastValue: () => { value: number }
                position: { x: number, y: number, z: number, set: (x: number, y: number, z: number) => void }
            }> = []
            display = { containerWidth: 160, containerHeight: 120, scale: 10 }
            container = { clientWidth: 240, clientHeight: 190 }
            setDimensions = diceBoxMocks.setDimensions
            renderer = { render: diceBoxMocks.render }
            scene = {}
            camera = {}

            constructor(container: string, config?: Record<string, unknown>) {
                diceBoxMocks.constructor(container, config)
            }

            clearDice = diceBoxMocks.clearDice
            initialize = diceBoxMocks.initialize
            roll = diceBoxMocks.roll
            simulateThrow = diceBoxMocks.simulateThrow
            startClickThrow = diceBoxMocks.startClickThrow
            swapDiceFace = diceBoxMocks.swapDiceFace
            spawnDice = (vector: unknown) => {
                diceBoxMocks.spawnDice(vector)
                const position = {
                    x: 0,
                    y: 0,
                    z: 0,
                    set: (x: number, y: number, z: number) => {
                        position.x = x
                        position.y = y
                        position.z = z
                        diceBoxMocks.dicePositions.push({ x, y, z })
                    },
                }
                this.diceList.push({
                    body: {
                        angularVelocity: { set: vi.fn() },
                        position: {
                            copy: (nextPosition) => {
                                position.x = nextPosition.x ?? position.x
                                position.y = nextPosition.y ?? position.y
                                position.z = nextPosition.z ?? position.z
                            },
                        },
                        velocity: { set: vi.fn() },
                    },
                    getLastValue: () => ({ value: 0 }),
                    position,
                })
            }
        } as never
        requestDiceRollMock.mockResolvedValue({
            rollId: "roll-1",
            label: "Rolagem manual",
            terms: [{ dice: "d20", quantity: 1, results: [14] }],
            mode: "normal",
            selectedD20: { kept: 14, reason: "normal" },
            diceTotal: 14,
            modifier: 2,
            total: 16,
            createdAt: "2026-01-01T00:00:00.000Z",
        })
    })

    afterEach(() => {
        resetDiceBoxPoolForTests()
        globalThis.__DNDICAS_DICE_BOX_LOADER__ = undefined
    })

    it("renders the manual roller and submits a roll", async () => {
        render(<DiceRollerPanel />)

        expect(screen.queryByText("Dice Roller")).not.toBeInTheDocument()
        expect(screen.queryByText("Rolagem manual")).not.toBeInTheDocument()
        expect(screen.queryByText("Resultado gerado pelo servidor. Overrides ocultos afetam só o valor bruto do dado.")).not.toBeInTheDocument()
        expect(screen.queryByText("Nome da rolagem")).not.toBeInTheDocument()
        expect(screen.queryByText("Fórmula")).not.toBeInTheDocument()
        expect(screen.queryByRole("button", { name: "Rolar dados" })).not.toBeInTheDocument()
        expect(screen.getByRole("button", { name: "JOGAR" })).toBeInTheDocument()
        expect(screen.getByRole("button", { name: "d20" })).toBeInTheDocument()
        expect(screen.getAllByTestId("dice-visual-die")).toHaveLength(1)
        expect(screen.queryByText("preparando dados")).not.toBeInTheDocument()
        expect(screen.getByTestId("dice-loading-ellipsis")).toBeInTheDocument()

        await waitFor(() => {
            expect(diceBoxMocks.constructor).toHaveBeenCalledWith(
                expect.any(String),
                expect.objectContaining({
                    baseScale: 67,
                    theme_customColorset: expect.objectContaining({ texture: "stainedglass" }),
                })
            )
        })
        await waitFor(() => {
            expect(diceBoxMocks.startClickThrow).toHaveBeenCalledWith("1d20@20")
            expect(diceBoxMocks.spawnDice).toHaveBeenCalledTimes(1)
            expect(diceBoxMocks.simulateThrow).not.toHaveBeenCalled()
            expect(diceBoxMocks.render).toHaveBeenCalled()
            expect(diceBoxMocks.roll).not.toHaveBeenCalled()
        })

        fireEvent.click(screen.getByRole("button", { name: "JOGAR" }))

        await waitFor(() => {
            expect(screen.getByText("16")).toBeInTheDocument()
        })
        await waitFor(() => {
            expect(diceBoxMocks.roll).toHaveBeenCalledWith("1d20@14!!")
        })
    })

    it("uses the Owlbear-friendly controls layout", () => {
        render(<DiceRollerPanel />)

        expect(screen.getByTestId("dice-add-grid")).toHaveClass("grid-cols-4")
        expect(screen.getByTestId("dice-combination-modifier-grid")).toHaveClass("xl:grid-cols-2")

        const row = screen.getByTestId("dice-combination-row-d20")
        expect(row).toHaveClass("min-h-[40px]", "items-center")
        expect(within(row).getByRole("button", { name: "Remover d20" })).toBeInTheDocument()
        expect(within(row).getByText("1d20")).toHaveClass("flex-1", "text-center")
        expect(within(row).getByRole("button", { name: "Adicionar d20" })).toBeInTheDocument()
    })

    it("can hide dice configuration controls while keeping the preset roll button", async () => {
        render(
            <DiceRollerPanel
                preset={{
                    label: "Atributo",
                    terms: [{ dice: "d6", quantity: 4 }],
                    modifier: 0,
                    mode: "normal",
                    source: "manual",
                }}
                hideConfigurationControls
            />
        )

        expect(screen.getByRole("button", { name: "JOGAR" })).toBeInTheDocument()
        expect(screen.queryByTestId("dice-add-grid")).not.toBeInTheDocument()
        expect(screen.queryByTestId("dice-combination-card")).not.toBeInTheDocument()
        expect(screen.queryByText("Modificador")).not.toBeInTheDocument()

        fireEvent.click(screen.getByRole("button", { name: "JOGAR" }))

        await waitFor(() => {
            expect(requestDiceRollMock).toHaveBeenCalledWith(expect.objectContaining({
                terms: [{ dice: "d6", quantity: 4 }],
                modifier: 0,
                mode: "normal",
            }))
        })
    })

    it("uses a custom roll request and button label (Maddox check) and can hide the roll button for replays", async () => {
        const rollRequest = vi.fn(async () => ({
            rollId: "check-1",
            label: "Furtividade (Destreza)",
            terms: [{ dice: "d20" as const, quantity: 1, results: [12] }],
            mode: "advantage" as const,
            selectedD20: { kept: 12, discarded: 7, reason: "advantage" as const },
            diceTotal: 12,
            modifier: 5,
            total: 17,
            createdAt: "2026-01-01T00:00:00.000Z",
        }))
        const preset = { label: "Furtividade (Destreza)", terms: [{ dice: "d20" as const, quantity: 1 }], modifier: 5, mode: "advantage" as const, source: "sheet" as const }
        const { unmount } = render(<DiceRollerPanel preset={preset} hideConfigurationControls rollButtonLabel="Rolar" rollRequest={rollRequest} />)

        expect(screen.queryByRole("button", { name: "JOGAR" })).not.toBeInTheDocument()
        fireEvent.click(screen.getByRole("button", { name: "Rolar" }))
        await waitFor(() => expect(rollRequest).toHaveBeenCalledWith(expect.objectContaining({ terms: [{ dice: "d20", quantity: 1 }], modifier: 5, mode: "advantage" })))
        expect(requestDiceRollMock).not.toHaveBeenCalled()
        unmount()

        render(<DiceRollerPanel preset={preset} hideConfigurationControls hideRollButton />)
        expect(screen.queryByRole("button", { name: "Rolar" })).not.toBeInTheDocument()
        expect(screen.queryByRole("button", { name: "JOGAR" })).not.toBeInTheDocument()
    })

    it("DND-47: envia as parcelas do preset e o total do resumo abre o tooltip com a conta; modificador digitado descarta as parcelas", async () => {
        const parts = [{ label: "Constituição", value: 2, color: "constitution" as const }]
        const rollRequest = vi.fn(async () => ({ rollId: "hp-1", label: "PV ao subir de nível", terms: [{ dice: "d8" as const, quantity: 1, results: [5] }], mode: "normal" as const, diceTotal: 5, modifier: 2, modifierParts: parts, total: 7, createdAt: "2026-01-01T00:00:00.000Z" }))
        const preset = { label: "PV ao subir de nível", terms: [{ dice: "d8" as const, quantity: 1 }], modifier: 2, modifierParts: parts, source: "sheet" as const }
        const { unmount } = render(<DiceRollerPanel preset={preset} hideConfigurationControls rollRequest={rollRequest} />)
        fireEvent.click(screen.getByRole("button", { name: "JOGAR" }))
        await waitFor(() => expect(rollRequest).toHaveBeenCalledWith(expect.objectContaining({ modifier: 2, modifierParts: parts })))
        const summary = await screen.findByTestId("dice-result-summary")
        act(() => within(summary).getByTestId("dice-result-tooltip-trigger").focus())
        const tooltip = screen.getByRole("tooltip")
        expect(within(tooltip).getAllByTestId("dice-tooltip-line").map((line) => line.textContent)).toEqual(["Dados (1d8)5", "Constituição+2"])
        expect(within(tooltip).getByTestId("dice-tooltip-equation")).toHaveTextContent("5 + 2 = 7")
        unmount()

        render(<DiceRollerPanel preset={{ ...preset, terms: [{ dice: "d20" as const, quantity: 1 }] }} rollRequest={rollRequest} />)
        const modifierInput = screen.getByRole("spinbutton")
        fireEvent.change(modifierInput, { target: { value: "4" } })
        fireEvent.blur(modifierInput)
        fireEvent.click(screen.getByRole("button", { name: "JOGAR" }))
        await waitFor(() => expect(rollRequest).toHaveBeenCalledTimes(2))
        expect((rollRequest.mock.calls as unknown as [Record<string, unknown>][])[1]![0]).not.toHaveProperty("modifierParts")
    })

    it("by default keeps the framed stage, the full-width roll button and the result summary (unchanged layout)", async () => {
        render(<DiceRollerPanel />)
        const stage = screen.getByTestId("dice-visual-stage")
        expect(stage).toHaveAttribute("data-variant", "frame")
        expect(stage).toHaveAttribute("data-size", "default")
        expect(stage.className.split(" ")).toEqual(expect.arrayContaining(["min-h-[260px]", "w-full", "border", "rounded-[2rem]"]))
        expect(screen.getByRole("button", { name: "JOGAR" }).className.split(" ")).toContain("w-full")
        expect(screen.queryByTestId("dice-roller-inline")).not.toBeInTheDocument()
        fireEvent.click(screen.getByRole("button", { name: "JOGAR" }))
        expect(await screen.findByTestId("dice-result-summary")).toBeInTheDocument()
    })

    it("inline check die: no stage before rolling; a bare compact die while rolling that leaves after the hide delay", async () => {
        const settled = vi.fn()
        const rollRequest = vi.fn(async () => ({
            rollId: "check-crit",
            label: "Furtividade",
            terms: [{ dice: "d20" as const, quantity: 1, results: [20] }],
            mode: "normal" as const,
            selectedD20: { kept: 20, reason: "normal" as const },
            diceTotal: 20,
            modifier: 5,
            total: 25,
            createdAt: "2026-01-01T00:00:00.000Z",
        }))
        const preset = { label: "Furtividade", terms: [{ dice: "d20" as const, quantity: 1 }], modifier: 5, mode: "normal" as const, source: "sheet" as const }
        render(
            <DiceRollerPanel
                preset={preset}
                hideConfigurationControls
                appearance="inline"
                stageVariant="bare"
                stageSize="compact"
                stageVisibility="roll"
                stageHideDelayMs={40}
                rollButtonClassName="h-9 w-auto px-4 text-xs"
                rollButtonLabel="Rolar"
                rollRequest={rollRequest}
                onRollSettled={settled}
            />,
        )
        expect(screen.getByTestId("dice-roller-inline")).toBeInTheDocument()
        expect(screen.queryByTestId("dice-visual-stage")).not.toBeInTheDocument()
        expect(screen.getByRole("button", { name: "Rolar" }).className.split(" ")).toEqual(expect.arrayContaining(["h-9", "w-auto", "px-4", "text-xs"]))

        fireEvent.click(screen.getByRole("button", { name: "Rolar" }))
        const stage = await screen.findByTestId("dice-visual-stage")
        expect(stage).toHaveAttribute("data-variant", "bare")
        expect(stage).toHaveAttribute("data-size", "compact")
        expect(stage.className.split(" ")).toEqual(expect.arrayContaining(["h-[190px]", "w-[240px]"]))
        for (const cls of ["border", "rounded-[2rem]", "min-h-[260px]"]) expect(stage.className.split(" ")).not.toContain(cls)
        expect(stage.getAttribute("style") ?? "").not.toContain("box-shadow")

        await waitFor(() => expect(settled).toHaveBeenCalledWith(expect.objectContaining({ rollId: "check-crit" })))
        // Sem selo de crítico, sem etiquetas dos dados e sem o resumo (o card mostra o resultado).
        expect(screen.queryByTestId("dice-critical-banner")).not.toBeInTheDocument()
        expect(screen.queryByTestId("dice-visual-die")).not.toBeInTheDocument()
        expect(screen.queryByTestId("dice-result-summary")).not.toBeInTheDocument()
        await waitFor(() => expect(screen.queryByTestId("dice-visual-stage")).not.toBeInTheDocument())
        // Não volta para o mesmo resultado.
        await new Promise((resolve) => setTimeout(resolve, 60))
        expect(screen.queryByTestId("dice-visual-stage")).not.toBeInTheDocument()
    })

    it("inline replay: the stage appears only with the external result and leaves after the delay", async () => {
        const settled = vi.fn()
        const preset = { label: "Furtividade", terms: [{ dice: "d20" as const, quantity: 1 }], modifier: 5, mode: "normal" as const, source: "sheet" as const }
        const external = { rollId: "replay-1", label: "Furtividade", terms: [{ dice: "d20" as const, quantity: 1, results: [12] }], mode: "normal" as const, selectedD20: { kept: 12, reason: "normal" as const }, diceTotal: 12, modifier: 5, total: 17, createdAt: "2026-01-01T00:00:00.000Z" }
        const props = { preset, hideConfigurationControls: true, hideRollButton: true, appearance: "inline" as const, stageVariant: "bare" as const, stageSize: "compact" as const, stageVisibility: "roll" as const, stageHideDelayMs: 40, onRollSettled: settled }
        const view = render(<DiceRollerPanel {...props} externalResult={null} />)
        expect(screen.queryByTestId("dice-visual-stage")).not.toBeInTheDocument()
        view.rerender(<DiceRollerPanel {...props} externalResult={external} />)
        expect(await screen.findByTestId("dice-visual-stage")).toHaveAttribute("data-variant", "bare")
        await waitFor(() => expect(settled).toHaveBeenCalledWith(expect.objectContaining({ rollId: "replay-1" })))
        await waitFor(() => expect(screen.queryByTestId("dice-visual-stage")).not.toBeInTheDocument())
    })

    it("mantém o resumo remoto ao concluir o lançamento local mais antigo sem republicar o remoto", async () => {
        let finish!: () => void
        diceBoxMocks.roll.mockReturnValueOnce(new Promise<void>(resolve => { finish = resolve }))
        const props = { onRollResolved: vi.fn(), onRollCreated: vi.fn(), onRollSettled: vi.fn() }
        const view = render(<DiceRollerPanel {...props} />)
        fireEvent.click(screen.getByRole("button", { name: "JOGAR" }))
        await waitFor(() => expect(diceBoxMocks.roll).toHaveBeenCalledTimes(1))
        const remote = { rollId: "remote", terms: [{ dice: "d20" as const, quantity: 1, results: [20] }], mode: "normal" as const,
            selectedD20: { kept: 20, reason: "normal" as const }, diceTotal: 20, modifier: 3, total: 23, createdAt: "" }
        view.rerender(<DiceRollerPanel {...props} externalResult={remote} />)
        await screen.findByText("23")
        expect(props.onRollResolved).not.toHaveBeenCalled()
        await act(async () => finish())
        view.rerender(<DiceRollerPanel {...props} externalResult={{ ...remote }} />)
        expect(screen.getByText("23")).toBeInTheDocument()
        expect(props.onRollCreated).toHaveBeenCalledTimes(1)
        expect(props.onRollSettled).toHaveBeenCalledTimes(2)
        expect(props.onRollResolved).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ rollId: "roll-1" }))
        expect(diceBoxMocks.roll).toHaveBeenCalledTimes(2)
    })

    it("renders one visual die per selected die", async () => {
        render(
            <DiceRollerPanel
                preset={{
                    label: "Dano",
                    terms: [
                        { dice: "d6", quantity: 2 },
                        { dice: "d4", quantity: 1 },
                    ],
                    source: "sheet",
                }}
            />
        )

        expect(screen.getAllByTestId("dice-visual-die")).toHaveLength(3)
        expect(screen.getAllByTestId("dice-visual-die").map((node) => node.getAttribute("data-dice"))).toEqual(["d6", "d6", "d4"])
        expect(screen.getAllByTestId("dice-visual-die").map((node) => node.getAttribute("data-value"))).toEqual(["6", "6", "4"])
        await waitFor(() => {
            expect(diceBoxMocks.constructor).toHaveBeenCalled()
        })
        await waitFor(() => {
            expect(diceBoxMocks.startClickThrow).toHaveBeenCalledWith("1d6+1d6+1d4@6,6,4")
        })
        expect(new Set(diceBoxMocks.dicePositions.map((position) => position.x)).size).toBeGreaterThan(1)
        expect(diceBoxMocks.roll).not.toHaveBeenCalled()
    })

    it("sends Owlbear player context and publishes the result independently from animation", async () => {
        const onRollCreated = vi.fn()
        diceBoxMocks.roll.mockReturnValue(new Promise<never[]>(() => undefined))
        render(
            <DiceRollerPanel
                requestContext={{
                    source: "owlbear",
                    playerName: "Nando",
                    owlbearRoomId: "room-1",
                    owlbearPlayerId: "player-nando",
                }}
                onRollCreated={onRollCreated}
            />
        )

        fireEvent.click(screen.getByRole("button", { name: "JOGAR" }))

        await waitFor(() => {
            expect(requestDiceRollMock).toHaveBeenCalledWith(expect.objectContaining({
                source: "owlbear",
                playerName: "Nando",
                owlbearRoomId: "room-1",
                owlbearPlayerId: "player-nando",
            }))
        })
        expect(onRollCreated).toHaveBeenCalledWith(expect.objectContaining({
            rollId: "roll-1",
            total: 16,
        }))
    })

    it("wraps standby dice into additional rows when the selection is wide", async () => {
        render(
            <DiceRollerPanel
                preset={{
                    label: "Muitos dados",
                    terms: [
                        { dice: "d6", quantity: 4 },
                        { dice: "d4", quantity: 3 },
                    ],
                    source: "manual",
                }}
            />
        )

        await waitFor(() => {
            expect(diceBoxMocks.startClickThrow).toHaveBeenCalledWith("1d6+1d6+1d6+1d6+1d4+1d4+1d4@6,6,6,6,4,4,4")
        })
        expect(diceBoxMocks.dicePositions).toHaveLength(7)
        expect(new Set(diceBoxMocks.dicePositions.map((position) => position.y)).size).toBeGreaterThan(1)
    })

    it("renders the 3D stage with D&D dice types", () => {
        render(
            <DiceRollerPanel
                preset={{
                    label: "Shapes",
                    terms: [
                        { dice: "d4", quantity: 1 },
                        { dice: "d6", quantity: 1 },
                        { dice: "d8", quantity: 1 },
                        { dice: "d10", quantity: 1 },
                        { dice: "d12", quantity: 1 },
                        { dice: "d20", quantity: 1 },
                        { dice: "d100", quantity: 1 },
                    ],
                    source: "manual",
                }}
            />
        )

        expect(screen.getByTestId("dice-box-canvas-stage")).toBeInTheDocument()
        expect(screen.getAllByTestId("dice-visual-die").map((node) => node.getAttribute("data-dice"))).toEqual([
            "d4",
            "d6",
            "d8",
            "d10",
            "d12",
            "d20",
            "d10",
            "d10",
        ])
    })

    it("renders d100 as two visual d10 dice", () => {
        render(<DiceRollerPanel />)

        const d100Button = screen.getByRole("button", { name: "d100" })
        expect(d100Button).toBeInTheDocument()
        expect(d100Button).toHaveStyle({ color: colors.rarity.divine })

        fireEvent.click(d100Button)

        const d100Dice = screen.getAllByTestId("dice-visual-die").filter((node) => node.getAttribute("data-source-dice") === "d100")
        expect(d100Dice).toHaveLength(2)
        expect(d100Dice.map((node) => node.getAttribute("data-dice"))).toEqual(["d10", "d10"])
    })

    it("rolls d100 in the 3D stage as two predetermined d10 dice", async () => {
        requestDiceRollMock.mockResolvedValueOnce({
            rollId: "roll-d100",
            label: "Rolagem manual",
            terms: [{ dice: "d100", quantity: 1, results: [88] }],
            mode: "normal",
            diceTotal: 88,
            modifier: 0,
            total: 88,
            createdAt: "2026-01-01T00:00:00.000Z",
        })

        render(
            <DiceRollerPanel
                preset={{
                    label: "Percentil",
                    terms: [{ dice: "d100", quantity: 1 }],
                    source: "manual",
                }}
            />
        )

        fireEvent.click(screen.getByRole("button", { name: "JOGAR" }))

        await waitFor(() => {
            expect(screen.getAllByText("88").length).toBeGreaterThan(0)
        })
        await waitFor(() => {
            expect(diceBoxMocks.roll).toHaveBeenCalledWith("1d100+1d10@80,8!!")
        })

        const d100Dice = screen.getAllByTestId("dice-visual-die").filter((node) => node.getAttribute("data-source-dice") === "d100")
        expect(d100Dice).toHaveLength(2)
        expect(d100Dice.map((node) => node.getAttribute("data-value"))).toEqual(["8", "8"])
    })

    it("mostra o aviso e o total ao expirar uma animação e reutiliza o motor sem aviso na próxima", async () => {
        const warning = "Animação interrompida. Exibindo o resultado oficial."
        const settled = vi.fn()
        diceBoxMocks.roll.mockReturnValueOnce(new Promise<void>(() => {}))
        const view = render(<DiceRollerPanel onRollSettled={settled} />)
        await waitFor(() => expect(diceBoxMocks.initialize).toHaveBeenCalled())
        vi.useFakeTimers()
        try {
            fireEvent.click(screen.getByRole("button", { name: "JOGAR" }))
            await act(async () => { await vi.advanceTimersByTimeAsync(0) })
            expect(diceBoxMocks.roll).toHaveBeenCalledTimes(1)
            await act(async () => { await vi.advanceTimersByTimeAsync(VISUAL_TIMEOUT_MS - 1) })
            expect(screen.queryByText(warning)).not.toBeInTheDocument()
            expect(settled).not.toHaveBeenCalled()
            await act(async () => { await vi.advanceTimersByTimeAsync(1) })
            expect(screen.getByText(warning)).toBeInTheDocument()
            expect(within(screen.getByTestId("dice-result-summary")).getByText("16")).toBeInTheDocument()
            expect(settled).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ rollId: "roll-1", total: 16 }))

            const next = { rollId: "roll-2", terms: [{ dice: "d20" as const, quantity: 1, results: [12] }],
                mode: "normal" as const, diceTotal: 12, modifier: 3, total: 15, createdAt: "" }
            view.rerender(<DiceRollerPanel onRollSettled={settled} externalResult={next} />)
            await act(async () => { await vi.advanceTimersByTimeAsync(0) })
            expect(screen.queryByText(warning)).not.toBeInTheDocument()
            expect(diceBoxMocks.roll).toHaveBeenCalledTimes(2)
            expect(diceBoxMocks.roll.mock.contexts[1]).toBe(diceBoxMocks.roll.mock.contexts[0])
            expect(within(screen.getByTestId("dice-result-summary")).getByText("15")).toBeInTheDocument()
            expect(settled).toHaveBeenCalledTimes(2)
        } finally {
            vi.useRealTimers()
        }
    })

    it("keeps the numeric result visible when the 3D stage cannot initialize", async () => {
        // Sem `Once`: o painel monta o palco duas vezes no primeiro render, e o motor do segundo também precisa falhar.
        diceBoxMocks.initialize.mockRejectedValue(new Error("WebGL unavailable"))

        render(<DiceRollerPanel />)

        await waitFor(() => {
            expect(screen.getByText("Visual 3D indisponível neste navegador.")).toBeInTheDocument()
        })

        fireEvent.click(screen.getByRole("button", { name: "JOGAR" }))

        await waitFor(() => {
            expect(screen.getByText("16")).toBeInTheDocument()
        })
    })

    it("shows the official number on a bare inline stage without WebGL", async () => {
        diceBoxMocks.initialize.mockRejectedValue(new Error("WebGL unavailable"))
        const settled = vi.fn()
        render(<DiceRollerPanel appearance="inline" stageVariant="bare" stageVisibility="roll" onRollSettled={settled} />)
        fireEvent.click(screen.getByRole("button", { name: "JOGAR" }))
        expect(await screen.findByText("16")).toBeInTheDocument()
        expect(settled).toHaveBeenCalledTimes(1)
    })

    it("renders two d20s in the stage for advantage and disadvantage", async () => {
        render(<DiceRollerPanel />)

        fireEvent.click(screen.getByRole("button", { name: "Vantagem" }))

        await waitFor(() => {
            const d20Dice = screen.getAllByTestId("dice-visual-die").filter((node) => node.getAttribute("data-dice") === "d20")
            expect(d20Dice).toHaveLength(2)
            expect(d20Dice.map((node) => node.getAttribute("data-roll-role"))).toEqual(["kept", "discarded"])
        })
        await waitFor(() => {
            expect(diceBoxMocks.startClickThrow).toHaveBeenCalledWith("1d20+1d20@20,20")
        })
        expect(new Set(diceBoxMocks.dicePositions.slice(-2).map((position) => position.x)).size).toBe(2)

        fireEvent.click(screen.getByRole("button", { name: "Desvantagem" }))

        await waitFor(() => {
            const d20Dice = screen.getAllByTestId("dice-visual-die").filter((node) => node.getAttribute("data-dice") === "d20")
            expect(d20Dice).toHaveLength(2)
            expect(d20Dice.map((node) => node.getAttribute("data-roll-role"))).toEqual(["kept", "discarded"])
        })
    })

    it("renders kept and discarded d20 results after an advantage roll", async () => {
        requestDiceRollMock.mockResolvedValueOnce({
            rollId: "roll-adv",
            label: "Rolagem manual",
            terms: [{ dice: "d20", quantity: 1, results: [18] }],
            mode: "advantage",
            selectedD20: { kept: 18, discarded: 7, reason: "advantage" },
            diceTotal: 18,
            modifier: 2,
            total: 20,
            createdAt: "2026-01-01T00:00:00.000Z",
        })

        render(<DiceRollerPanel />)

        fireEvent.click(screen.getByRole("button", { name: "Vantagem" }))
        fireEvent.click(screen.getByRole("button", { name: "JOGAR" }))

        await waitFor(() => {
            expect(screen.getByText("20")).toBeInTheDocument()
        })

        const d20Dice = screen.getAllByTestId("dice-visual-die").filter((node) => node.getAttribute("data-dice") === "d20")
        expect(d20Dice).toHaveLength(2)
        expect(d20Dice.map((node) => node.getAttribute("data-roll-role"))).toEqual(["kept", "discarded"])
        await waitFor(() => {
            expect(diceBoxMocks.roll).toHaveBeenCalledWith("1d20+1d20@18,7!!")
        })

        await waitFor(() => {
            expect(screen.getAllByText("18").length).toBeGreaterThan(0)
            expect(d20Dice.map((node) => node.getAttribute("data-value"))).toEqual(["18", "7"])
        })
    })

    it("highlights critical success and keeps it active until returning to standby", async () => {
        requestDiceRollMock.mockResolvedValueOnce({
            rollId: "roll-crit-success",
            label: "Rolagem manual",
            terms: [{ dice: "d20", quantity: 1, results: [20] }],
            mode: "normal",
            selectedD20: { kept: 20, reason: "normal" },
            diceTotal: 20,
            modifier: 0,
            total: 20,
            createdAt: "2026-01-01T00:00:00.000Z",
        })

        render(<DiceRollerPanel />)

        fireEvent.click(screen.getByRole("button", { name: "JOGAR" }))

        await waitFor(() => {
            expect(screen.getByTestId("dice-visual-stage")).toHaveAttribute("data-critical-state", "critical-success")
        })
        expect(screen.getByTestId("dice-visual-stage")).toHaveAttribute("data-border-color", colors.rarity.uncommon)
        expect(screen.getByTestId("dice-critical-banner")).toHaveTextContent("Sucesso crítico")
        expect(screen.getByTestId("dice-result-summary")).toHaveAttribute("data-critical-state", "critical-success")
        expect(screen.getByTestId("dice-critical-summary-badge")).toHaveTextContent("Sucesso crítico")

        fireEvent.click(screen.getByRole("button", { name: "d4" }))

        expect(screen.getByTestId("dice-visual-stage")).toHaveAttribute("data-critical-state", "none")
        expect(screen.queryByTestId("dice-critical-banner")).not.toBeInTheDocument()
        expect(screen.queryByTestId("dice-result-summary")).not.toBeInTheDocument()
    })

    it("treats only the kept die as critical during disadvantage", async () => {
        requestDiceRollMock.mockResolvedValueOnce({
            rollId: "roll-crit-failure",
            label: "Rolagem manual",
            terms: [{ dice: "d20", quantity: 1, results: [1] }],
            mode: "disadvantage",
            selectedD20: { kept: 1, discarded: 20, reason: "disadvantage" },
            diceTotal: 1,
            modifier: 0,
            total: 1,
            createdAt: "2026-01-01T00:00:00.000Z",
        })

        render(<DiceRollerPanel />)

        fireEvent.click(screen.getByRole("button", { name: "Desvantagem" }))
        fireEvent.click(screen.getByRole("button", { name: "JOGAR" }))

        await waitFor(() => {
            expect(screen.getByTestId("dice-visual-stage")).toHaveAttribute("data-critical-state", "critical-failure")
        })
        expect(screen.getByTestId("dice-visual-stage")).toHaveAttribute("data-border-color", colors.rarity.artifact)
        expect(screen.getByTestId("dice-critical-banner")).toHaveTextContent("Falha crítica")
        expect(screen.getByTestId("dice-critical-summary-badge")).toHaveTextContent("Falha crítica")
    })

    it("clears the result and resets the visual stage when the combination changes", async () => {
        render(<DiceRollerPanel />)

        fireEvent.click(screen.getByRole("button", { name: "JOGAR" }))

        await waitFor(() => {
            expect(screen.getByText("16")).toBeInTheDocument()
        })

        fireEvent.click(screen.getByRole("button", { name: "d4" }))

        expect(screen.queryByText("16")).not.toBeInTheDocument()
        expect(screen.getAllByTestId("dice-visual-die").map((node) => node.getAttribute("data-dice"))).toEqual(["d20", "d4"])
        expect(diceBoxMocks.startClickThrow).toHaveBeenCalledWith("1d20+1d4@20,4")
        expect(diceBoxMocks.clearDice).toHaveBeenCalled()
        expect(diceBoxMocks.roll).toHaveBeenCalledTimes(1)
    })

    it("clears the result when the modifier changes", async () => {
        render(<DiceRollerPanel />)

        fireEvent.click(screen.getByRole("button", { name: "JOGAR" }))

        await waitFor(() => {
            expect(screen.getByText("16")).toBeInTheDocument()
        })

        const modifierInput = screen.getByRole("spinbutton")
        fireEvent.change(modifierInput, { target: { value: "3" } })
        fireEvent.blur(modifierInput)

        expect(screen.queryByText("16")).not.toBeInTheDocument()
    })

    it("does not mark mixed rolls as critical even when a d20 shows 20", async () => {
        requestDiceRollMock.mockResolvedValueOnce({
            rollId: "roll-mixed",
            label: "Rolagem manual",
            terms: [
                { dice: "d20", quantity: 1, results: [20] },
                { dice: "d4", quantity: 1, results: [4] },
            ],
            mode: "normal",
            diceTotal: 24,
            modifier: 0,
            total: 24,
            createdAt: "2026-01-01T00:00:00.000Z",
        })

        render(<DiceRollerPanel />)

        fireEvent.click(screen.getByRole("button", { name: "d4" }))
        fireEvent.click(screen.getByRole("button", { name: "JOGAR" }))

        await waitFor(() => {
            expect(screen.getByTestId("dice-result-summary")).toBeInTheDocument()
        })
        expect(screen.getByTestId("dice-visual-stage")).toHaveAttribute("data-critical-state", "none")
        expect(screen.getByTestId("dice-result-summary")).toHaveAttribute("data-critical-state", "none")
        expect(screen.queryByTestId("dice-critical-banner")).not.toBeInTheDocument()
        expect(screen.queryByTestId("dice-critical-summary-badge")).not.toBeInTheDocument()
    })

    it("colors the visual stage by roll mode", async () => {
        render(<DiceRollerPanel />)

        const stage = screen.getByTestId("dice-visual-stage")
        expect(stage).toHaveAttribute("data-mode", "normal")
        expect(stage).toHaveAttribute("data-border-color", colors.rarity.rare)

        fireEvent.click(screen.getByRole("button", { name: "Vantagem" }))

        await waitFor(() => {
            expect(stage).toHaveAttribute("data-mode", "advantage")
            expect(stage).toHaveAttribute("data-border-color", colors.rarity.uncommon)
        })

        fireEvent.click(screen.getByRole("button", { name: "Desvantagem" }))

        await waitFor(() => {
            expect(stage).toHaveAttribute("data-mode", "disadvantage")
            expect(stage).toHaveAttribute("data-border-color", colors.rarity.artifact)
        })
    })

    it("only shows d20 roll mode for exactly 1d20 and sends normal mode otherwise", async () => {
        render(<DiceRollerPanel />)

        expect(screen.getByRole("button", { name: "Vantagem" })).toBeInTheDocument()

        fireEvent.click(screen.getByRole("button", { name: "d4" }))

        expect(screen.queryByRole("button", { name: "Vantagem" })).not.toBeInTheDocument()
        expect(screen.queryByText("Vantagem/desvantagem afeta o primeiro d20 da rolagem.")).not.toBeInTheDocument()

        fireEvent.click(screen.getByRole("button", { name: "JOGAR" }))

        await waitFor(() => {
            expect(requestDiceRoll).toHaveBeenCalledWith(expect.objectContaining({ mode: "normal" }))
        })
    })

    it("DND-69: primaryD20Mode keeps the preset advantage with an extra d4 after the d20", async () => {
        requestDiceRollMock.mockResolvedValueOnce({
            rollId: "guidance", createdAt: "", mode: "advantage", modifier: 4, diceTotal: 23, total: 27,
            terms: [{ dice: "d20", quantity: 1, results: [20] }, { dice: "d4", quantity: 1, results: [3] }],
            selectedD20: { kept: 20, discarded: 7, reason: "advantage" },
        })
        render(<DiceRollerPanel primaryD20Mode hideConfigurationControls preset={{ label: "Sobrevivência", terms: [{ dice: "d20", quantity: 1 }, { dice: "d4", quantity: 1 }], modifier: 4, mode: "advantage", source: "sheet" }} />)

        fireEvent.click(screen.getByRole("button", { name: "JOGAR" }))

        await waitFor(() => {
            expect(requestDiceRoll).toHaveBeenCalledWith(expect.objectContaining({ mode: "advantage", terms: [{ dice: "d20", quantity: 1 }, { dice: "d4", quantity: 1 }] }))
        })
        expect(await screen.findByText("27")).toBeInTheDocument()
        expect(screen.getByTestId("dice-visual-stage")).toHaveAttribute("data-critical-state", "critical-success")
        expect(diceBoxMocks.roll).toHaveBeenCalledWith("1d20+1d20+1d4@20,7,3!!")
    })

    it("locks dice controls while advantage or disadvantage is selected", async () => {
        render(<DiceRollerPanel />)

        fireEvent.click(screen.getByRole("button", { name: "Vantagem" }))

        await waitFor(() => {
            expect(screen.getByRole("button", { name: "d4" })).toBeDisabled()
            expect(screen.getByRole("button", { name: "Adicionar d20" })).toBeDisabled()
            expect(screen.getByRole("button", { name: "Remover d20" })).toBeDisabled()
        })

        fireEvent.click(screen.getByRole("button", { name: "Padrão" }))

        await waitFor(() => {
            expect(screen.getByRole("button", { name: "d4" })).not.toBeDisabled()
            expect(screen.getByRole("button", { name: "Adicionar d20" })).not.toBeDisabled()
            expect(screen.getByRole("button", { name: "Remover d20" })).not.toBeDisabled()
        })
    })

    it("clears the roller without restoring the default d20", () => {
        render(<DiceRollerPanel />)

        fireEvent.click(screen.getByRole("button", { name: "limpar" }))

        expect(screen.queryAllByTestId("dice-visual-die")).toHaveLength(0)
        expect(screen.queryByText("1d20")).not.toBeInTheDocument()

        fireEvent.click(screen.getByRole("button", { name: "JOGAR" }))

        expect(screen.getByText("Adicione pelo menos um dado.")).toBeInTheDocument()
    })

    it("renders the dice fab as icon only", () => {
        render(
            <WindowProvider>
                <DiceRollerProvider>
                    <DiceRollerFab />
                </DiceRollerProvider>
            </WindowProvider>
        )

        expect(screen.getByLabelText("Abrir rolagem de dados")).toBeInTheDocument()
        expect(screen.queryByText("Dados")).not.toBeInTheDocument()
    })

    it("releases the play button after 1 second even if the animation is still running", async () => {
        render(<DiceRollerPanel />)

        await waitFor(() => {
            expect(diceBoxMocks.startClickThrow).toHaveBeenCalled()
        })

        // Mock roll to return a promise that never resolves (so animation stays active)
        diceBoxMocks.roll.mockReturnValue(new Promise(() => {}))

        fireEvent.click(screen.getByRole("button", { name: "JOGAR" }))

        // The button should say "Rolando..." and be disabled initially
        await waitFor(() => {
            expect(screen.getByRole("button", { name: "Rolando..." })).toBeDisabled()
        })

        // The button should eventually be released (after 1 second) and say "JOGAR" again
        await waitFor(() => {
            expect(screen.getByRole("button", { name: "JOGAR" })).not.toBeDisabled()
        }, { timeout: 2500 })
    })

    it("hides the roll results, critical glows, and result total until the animation completes", async () => {
        render(<DiceRollerPanel />)

        await waitFor(() => {
            expect(diceBoxMocks.startClickThrow).toHaveBeenCalled()
        })

        let resolveRoll: (val: unknown[]) => void = () => {}
        diceBoxMocks.roll.mockImplementation(() => new Promise((resolve) => {
            resolveRoll = resolve
        }))

        fireEvent.click(screen.getByRole("button", { name: "JOGAR" }))

        // Wait for requestDiceRoll to resolve and animation to start
        await waitFor(() => {
            expect(diceBoxMocks.roll).toHaveBeenCalled()
        })

        // The summary showing the total "16" should NOT be in the document
        expect(screen.queryByText("16")).not.toBeInTheDocument()

        // The critical state glows should not be active (data-critical-state should be "none")
        const stage = screen.getByTestId("dice-visual-stage")
        expect(stage.getAttribute("data-critical-state")).toBe("none")

        // The die visual chip should not show the rolled value (data-value should be undefined/null)
        const die = screen.getByTestId("dice-visual-die")
        expect(die.getAttribute("data-value")).toBeNull()

        // Resolve the roll animation
        await act(async () => {
            resolveRoll([])
        })

        // Now the summary showing "16" should be visible
        await waitFor(() => {
            expect(screen.getByText("16")).toBeInTheDocument()
        })

        // The die visual chip should now show the rolled value "14"
        expect(die.getAttribute("data-value")).toBe("14")
    })

    describe("indicador de preparação (DND-48)", () => {
        const preset = { label: "Espada Curta · Ataque", terms: [{ dice: "d20" as const, quantity: 1 }], modifier: 6, mode: "normal" as const, source: "sheet" as const }
        const attack = { rollId: "attack-1", label: "Espada Curta · Ataque", terms: [{ dice: "d20" as const, quantity: 1, results: [11] }], mode: "normal" as const, selectedD20: { kept: 11, reason: "normal" as const }, diceTotal: 11, modifier: 6, total: 17, createdAt: "2026-01-01T00:00:00.000Z" }
        const inlineProps = { preset, hideConfigurationControls: true, appearance: "inline" as const, stageVariant: "bare" as const, stageSize: "compact" as const, stageVisibility: "roll" as const, rollButtonLabel: "Rolar ataque" }

        function deferred<T>() {
            let resolve!: (value: T) => void
            const promise = new Promise<T>((done) => {
                resolve = done
            })
            return { promise, resolve }
        }

        it("o '...' aparece só enquanto espera a resposta e nunca cobre o dado rolando", async () => {
            const request = deferred<typeof attack>()
            const animation = deferred<unknown[]>()
            diceBoxMocks.roll.mockReturnValue(animation.promise)
            render(<DiceRollerPanel {...inlineProps} stageHideDelayMs={40} rollRequest={() => request.promise} />)

            fireEvent.click(screen.getByRole("button", { name: "Rolar ataque" }))
            await screen.findByTestId("dice-visual-stage")
            await waitFor(() => expect(diceBoxMocks.startClickThrow).toHaveBeenCalled())
            // Esperando o servidor: preparação.
            expect(screen.getByTestId("dice-loading-ellipsis")).toBeInTheDocument()

            await act(async () => request.resolve(attack))
            await waitFor(() => expect(diceBoxMocks.roll).toHaveBeenCalledWith("1d20@11!!"))
            // A animação começou ainda dentro da folga de 500 ms do botão: nada por cima do dado.
            expect(screen.queryByTestId("dice-loading-ellipsis")).not.toBeInTheDocument()
            expect(screen.getByRole("button", { name: "Rolando..." })).toBeDisabled()

            await act(async () => animation.resolve([]))
            expect(screen.queryByTestId("dice-loading-ellipsis")).not.toBeInTheDocument()
        })

        it("ajusta o canvas ao palco antes da primeira rolagem", async () => {
            render(<DiceRollerPanel {...inlineProps} rollRequest={async () => attack} />)
            fireEvent.click(screen.getByRole("button", { name: "Rolar ataque" }))
            await waitFor(() => expect(diceBoxMocks.roll).toHaveBeenCalled())
            expect(diceBoxMocks.setDimensions).toHaveBeenCalledWith({ x: 240, y: 190 })
            expect(diceBoxMocks.setDimensions.mock.invocationCallOrder[0]).toBeLessThan(diceBoxMocks.roll.mock.invocationCallOrder[0]!)
        })

        it("avisa quando o palco daquele resultado terminou de sair", async () => {
            const hidden = vi.fn()
            const settled = vi.fn(() => screen.queryByTestId("dice-visual-stage") !== null)
            render(<DiceRollerPanel {...inlineProps} stageHideDelayMs={20} rollRequest={async () => attack} onRollSettled={settled} onStageHidden={hidden} />)
            fireEvent.click(screen.getByRole("button", { name: "Rolar ataque" }))
            // O fim da animação e a remoção do DOM podem ocorrer em renders diferentes.
            await waitFor(() => {
                expect(hidden).toHaveBeenCalledWith(expect.objectContaining({ rollId: "attack-1" }))
                expect(screen.queryByTestId("dice-visual-stage")).not.toBeInTheDocument()
            })
            expect(settled).toHaveBeenCalledWith(expect.objectContaining({ rollId: "attack-1" }))
            expect(settled).toHaveReturnedWith(true)
            expect(settled).toHaveBeenCalledBefore(hidden)
            expect(hidden).toHaveBeenCalledTimes(1)
        })

        it("painel comum: numa nova jogada o '...' aparece na espera e some quando o dado rola", async () => {
            render(<DiceRollerPanel />)
            fireEvent.click(screen.getByRole("button", { name: "JOGAR" }))
            await waitFor(() => expect(screen.getByText("16")).toBeInTheDocument())

            const request = deferred<Awaited<ReturnType<typeof requestDiceRoll>>>()
            requestDiceRollMock.mockReturnValueOnce(request.promise)
            const animation = deferred<unknown[]>()
            diceBoxMocks.roll.mockReturnValueOnce(animation.promise)
            await waitFor(() => expect(screen.getByRole("button", { name: "JOGAR" })).not.toBeDisabled())
            fireEvent.click(screen.getByRole("button", { name: "JOGAR" }))
            expect(screen.getByTestId("dice-loading-ellipsis")).toBeInTheDocument()

            await act(async () => request.resolve({ ...attack, rollId: "roll-2" }))
            await waitFor(() => expect(diceBoxMocks.roll).toHaveBeenLastCalledWith("1d20@11!!"))
            expect(screen.queryByTestId("dice-loading-ellipsis")).not.toBeInTheDocument()
            await act(async () => animation.resolve([]))
        })
    })

    describe("motores aquecidos (DND-61)", () => {
        const roll = { rollId: "warm-1", label: "Perícia", terms: [{ dice: "d20" as const, quantity: 1, results: [11] }], mode: "normal" as const, selectedD20: { kept: 11, reason: "normal" as const }, diceTotal: 11, modifier: 2, total: 13, createdAt: "2026-01-01T00:00:00.000Z" }
        const inline = { preset: { label: "Perícia", terms: [{ dice: "d20" as const, quantity: 1 }], modifier: 2, mode: "normal" as const, source: "sheet" as const }, hideConfigurationControls: true, appearance: "inline" as const, stageVariant: "bare" as const, stageSize: "compact" as const, stageVisibility: "roll" as const }

        it("com o motor aquecido, o palco monta pronto, sem o '...'", async () => {
            await warmDiceBoxPool(1)
            diceBoxMocks.constructor.mockClear()
            render(<DiceRollerPanel />)
            expect(screen.getByTestId("dice-visual-stage")).toBeInTheDocument()
            expect(screen.queryByTestId("dice-loading-ellipsis")).not.toBeInTheDocument()
            expect(diceBoxMocks.constructor).not.toHaveBeenCalled()
        })

        it("duas superfícies rolando juntas usam os motores do pool, sem criar outro", async () => {
            await warmDiceBoxPool(2)
            diceBoxMocks.constructor.mockClear()
            render(
                <>
                    <DiceRollerPanel {...inline} rollButtonLabel="Rolar perícia" rollRequest={async () => roll} />
                    <DiceRollerPanel {...inline} rollButtonLabel="Rolar ataque" rollRequest={async () => ({ ...roll, rollId: "warm-2" })} />
                </>
            )
            fireEvent.click(screen.getByRole("button", { name: "Rolar perícia" }))
            fireEvent.click(screen.getByRole("button", { name: "Rolar ataque" }))
            await waitFor(() => expect(diceBoxMocks.roll).toHaveBeenCalledTimes(2))
            expect(diceBoxMocks.constructor).not.toHaveBeenCalled()
            expect(getDiceBoxPoolStats()).toEqual({ idle: 0, warming: 0, inUse: 2 })
        })

        it("o palco que sai devolve o motor ao pool para a próxima rolagem", async () => {
            await warmDiceBoxPool(1)
            diceBoxMocks.constructor.mockClear()
            const { unmount } = render(<DiceRollerPanel />)
            expect(getDiceBoxPoolStats().inUse).toBe(1)
            unmount()
            expect(getDiceBoxPoolStats()).toEqual({ idle: 1, warming: 0, inUse: 0 })
            render(<DiceRollerPanel />)
            expect(screen.queryByTestId("dice-loading-ellipsis")).not.toBeInTheDocument()
            expect(diceBoxMocks.constructor).not.toHaveBeenCalled()
        })
    })
})
