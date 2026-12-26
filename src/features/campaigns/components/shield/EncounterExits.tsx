"use client"

import { useEffect, useId, useMemo, useRef, useState } from "react"
import { useTelemetry } from "@nandobfer/integracoes/telemetria/react"
import { AlarmClock, ChevronDown } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import type { TelemetryOperation } from "@/features/telemetry/catalog"
import { cn } from "@/lib/utils"
import { countedHeroes } from "../../adventures/party"
import { exitsOf, type Exit } from "../../encounters/alternatives"
import { ALTERNATIVE_LABELS } from "../../encounters/constants"
import type { EncounterDto } from "../../encounters/dto"
import { estimateDuration, measuredRound, remainingDuration } from "../../encounters/duration"
import { fitOf } from "../../encounters/fit"
import { inWave, stageOf } from "../../encounters/lineup"
import type { Alternative } from "../../encounters/types"
import { alternativeGapText, fitAlert, gapText, MISSING_TEXT, rangeText, unknownFit } from "../../encounters/view"
import type { EncounterActions as Actions } from "../../hooks/useCampaignEncounters"
import { DraftExits } from "../preparation/encounters/DraftExits"
import { useShield } from "./shield-context"

/** Lutas em que as saídas já foram consultadas nesta visita: abrir e fechar não conta de novo. */
const consulted = new Set<string>()

/**
 * Quanto falta da luta e as saídas preparadas (DND-177), numa linha. Perto da hora reservada ela muda de cor, mas nada abre sozinho.
 * Consultar e fechar não envia nada: só usar uma saída, pela confirmação de sempre, muda o encontro.
 */
export function EncounterExits({ dto, actions, blocked, use }: { dto: EncounterDto; actions: Actions; blocked: boolean; use: (alternative: Alternative) => void }) {
    const { state, pacing } = useShield()
    const client = useTelemetry<TelemetryOperation>()
    const [open, setOpen] = useState(false)
    const asked = useRef(0)
    const id = useId()
    const { units, heroes, expected, waves, terrain, experience, alternatives, clock, combat } = dto
    const running = stageOf(dto) === "running"
    const pace = state.pace ?? null
    const { duration, left } = useMemo(() => {
        const input = { units, heroes: countedHeroes(heroes, expected ?? null), waves, terrain, experience }
        const whole = estimateDuration(input)
        return { duration: whole, left: running ? remainingDuration(input, { measured: measuredRound(clock, combat.round, pace), fighters: combat.fighters, lines: combat.lines }) : { ...whole, over: false, measured: false } }
    }, [units, heroes, expected, waves, terrain, experience, clock, combat.round, combat.fighters, combat.lines, pace, running])
    const scene = dto.place?.id ?? null
    const fit = fitOf(left, pacing, pace?.settings ?? null, scene)
    const alert = left.over ? null : fitAlert(fit)
    const exits = exitsOf(alternatives, { units, waves, extra: duration.waves }, { free: fit.free, left: left.range })
    const { started } = dto
    useEffect(() => {
        if (!open || !running) return
        const fight = `${dto.blockId}:${started}`
        if (consulted.has(fight)) return
        consulted.add(fight)
        client.record("campaigns.encounter.consult", { outcome: "ok", durationMs: performance.now() - asked.current })
    }, [open, running, started, dto.blockId, client])

    const time = left.over ? "Nenhum inimigo de pé na iniciativa" : left.range ? `${running ? "Restam" : "Deve durar"} ${rangeText(left.range, left.atLeast)}${running ? " de luta" : ""}` : left.missing ? MISSING_TEXT[left.missing] : null
    return (
        <section aria-label="Duração e saídas" className="space-y-2">
            <div className={cn("flex flex-wrap items-center gap-2 rounded-lg border px-3 py-1.5", alert ? "border-amber-400/40 bg-amber-500/10" : "border-white/10")}>
                <div className="mr-auto min-w-0 text-xs">
                    <p className="tabular-nums text-white/80">{time}</p>
                    {/* Sempre aqui: o leitor de tela só anuncia quando a situação muda, e não a cada minuto. */}
                    <div role="status" className="empty:hidden">
                        {alert && (
                            <p className="flex items-center gap-1.5 text-amber-100">
                                <AlarmClock className="size-3.5 shrink-0" aria-hidden />
                                <span className="min-w-0 break-words">{alert}</span>
                            </p>
                        )}
                    </div>
                </div>
                <Button
                    size="sm"
                    variant="ghost"
                    className="pointer-coarse:min-h-11"
                    aria-expanded={open}
                    aria-controls={open ? id : undefined}
                    onClick={() => {
                        asked.current = performance.now()
                        setOpen(!open)
                    }}
                >
                    Saídas ({alternatives.length}) <ChevronDown className={cn("transition-transform motion-reduce:transition-none", open && "rotate-180")} aria-hidden />
                </Button>
            </div>
            {open && (
                <div id={id} className="space-y-2">
                    {[unknownFit(fit), left.measured ? "Conta com o ritmo desta luta até agora." : null, ...left.gaps.filter((gap) => gap.kind !== "party").map(gapText)].map(
                        (text) =>
                            text && (
                                <p key={text} className="break-words text-xs text-muted-foreground">
                                    {text}
                                </p>
                            ),
                    )}
                    {exits.length ? (
                        <ul aria-label="Saídas do encontro" className="space-y-2">
                            {exits.map((exit) => (
                                <ExitRow key={exit.alternative.id} exit={exit} why={whyNot(exit.alternative, dto, running)} blocked={blocked} use={use} />
                            ))}
                        </ul>
                    ) : (
                        <p className="text-xs text-muted-foreground">Nenhuma saída preparada. Você ainda pode encerrar o encontro ou chamar um reforço pelos botões acima.</p>
                    )}
                    <DraftExits dto={dto} actions={actions} editable={!blocked || (dto.canEdit && dto.draft.generating)} />
                </div>
            )}
        </section>
    )
}

/** Por que esta saída não pode ser usada agora. As lacunas de texto e de tempo não impedem. */
function whyNot({ kind, waveId }: Alternative, { units, waves }: EncounterDto, running: boolean): string | null {
    if (kind !== "reinforcement") return null
    const wave = waves.find((row) => row.id === waveId)
    if (!wave) return "Escolha o reforço na preparação para usar."
    if (wave.appliedAt) return `“${wave.name}” já entrou.`
    if (!running) return "O reforço só entra com o encontro em jogo."
    const entering = inWave(units, waves, wave.id)
    if (!entering.length) return `“${wave.name}” ainda não tem criaturas.`
    return entering.some((unit) => !unit.npcId) ? "Prepare as fichas no Elenco para usar." : null
}

function ExitRow({ exit: { alternative, gaps, minutes, fits }, why, blocked, use }: { exit: Exit; why: string | null; blocked: boolean; use: (alternative: Alternative) => void }) {
    const { title, kind, condition, how, consequences } = alternative
    return (
        <li aria-label={title} className="flex flex-wrap items-start gap-2 rounded-lg border border-white/10 p-2">
            <div className="mr-auto min-w-0 flex-1 basis-48 space-y-1 text-xs">
                <p className="break-words text-sm font-medium">{title}</p>
                <p className="text-muted-foreground">
                    {[ALTERNATIVE_LABELS[kind], minutes !== null && `${kind === "reinforcement" ? "mais " : ""}cerca de ${minutes} min`].filter(Boolean).join(" · ")}
                    {fits === false && <span className="text-amber-200"> · Não cabe no tempo que resta</span>}
                </p>
                {condition && <p className="break-words">Quando: {condition}</p>}
                {how && <p className="break-words">Como: {how}</p>}
                {consequences && <p className="break-words">Depois: {consequences}</p>}
                {gaps.map((gap) => (
                    <p key={gap.kind} className="break-words text-amber-200">
                        {alternativeGapText(gap)}
                    </p>
                ))}
                {why && <p className="break-words text-muted-foreground">{why}</p>}
            </div>
            <Button size="sm" variant="outline" className="pointer-coarse:min-h-11" disabled={blocked || !!why} aria-label={`Usar ${title}`} onClick={() => use(alternative)}>
                Usar
            </Button>
        </li>
    )
}
