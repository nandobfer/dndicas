"use client"

import { useEffect, useMemo, useState } from "react"
import { BellRing, Eye, Flag, Map as MapIcon, RotateCcw, Users } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/opex/button"
import { ConfirmDialog } from "@/components/ui/opex/confirm-dialog"
import { Label } from "@/components/ui/opex/label"
import { OptionTabs } from "@/components/ui/opex/option-tabs"
import { Textarea } from "@/components/ui/opex/textarea"
import { Checkbox } from "@/core/ui/checkbox"
import { apiErrorMessage } from "@/lib/api"
import { randomId } from "@/lib/random-id"
import { showAreas, useShownAreas } from "../../encounters/areas"
import { ALTERNATIVE_OUTCOMES, ENCOUNTER_LIMITS, OUTCOMES, OUTCOME_LABELS, type OutcomeKind } from "../../encounters/constants"
import { assess } from "../../encounters/difficulty"
import type { EncounterDto } from "../../encounters/dto"
import type { Alternative } from "../../encounters/types"
import { dueWaves, entered, inWave, stageOf } from "../../encounters/lineup"
import { groupUnits, listText, plural, startBlocker } from "../../encounters/view"
import { useCampaignEncounter, useEncounterActions, type EncounterActions as Actions } from "../../hooks/useCampaignEncounters"
import { IssueList, RatingBadge } from "../preparation/encounters/encounter-ui"
import { WindowError, WindowSkeleton } from "../window"
import { EncounterExits } from "./EncounterExits"
import { StaleNotice, StartEncounter, useSeen } from "./StartEncounterDialog"
import { useShield } from "./shield-context"

type Wave = EncounterDto["waves"][number]
type Ask = { type: "wave"; wave: Wave; operation: string; alternative?: Alternative } | { type: "outcome"; operation: string; alternative?: Alternative }

/** O encontro preparado, na mão do mestre durante a partida: iniciar, chamar reforço, revelar e encerrar com ou sem luta. */
export function EncounterActions({ sessionId, blockId }: { sessionId: string; blockId: string }) {
    const { campaign, play, paused } = useShield()
    // A partida conduz a versão do roteiro que está usando, mesmo que o de agora tenha mudado.
    const playId = play?.play.id ?? null
    const query = useCampaignEncounter(campaign.id, sessionId, blockId, playId)
    const actions = useEncounterActions(campaign.id, sessionId, blockId, playId)
    const [asked, ask] = useState<Ask>()
    const shown = useShownAreas()
    const { data: dto } = query
    const mapped = shown?.blockId === blockId
    // As áreas na mesa acompanham o plano, e somem quando a cena dele deixa de ser a do encontro.
    const { areas, scene } = dto ?? {}
    useEffect(() => {
        if (mapped && scene && areas) showAreas({ campaignId: campaign.id, blockId, sceneId: scene.id, areas })
    }, [mapped, areas, scene, campaign.id, blockId])
    const rating = useMemo(() => dto && assess(dto.units, dto.heroes, dto.waves, dto.terrain).stages[0]!.adjusted, [dto])
    if (!dto) return query.isError ? <WindowError retry={() => void query.refetch()} busy={query.isFetching}>{apiErrorMessage(query.error, "Não foi possível abrir o encontro.")}</WindowError> : <WindowSkeleton label="Abrindo o encontro" rows={1} />
    const stage = stageOf(dto)
    const blocked = paused || !dto.canEdit || actions.busy
    const inside = entered(dto.units, dto.waves)
    const veiled = inside.filter((unit) => unit.tokenId && unit.veiled)
    const due = new Set(dueWaves(dto.waves, dto.combat.status === "running" ? dto.combat.round : 0).map(({ id }) => id))
    const why = startBlocker(dto)
    const close = () => ask(undefined)
    /** Usar uma saída sempre passa pela mesma confirmação de quem a faz à mão. */
    const use = (alternative: Alternative) => {
        const operation = randomId()
        if (ALTERNATIVE_OUTCOMES[alternative.kind]) return ask({ type: "outcome", operation, alternative })
        const wave = dto.waves.find((row) => row.id === alternative.waveId)
        if (wave) ask({ type: "wave", wave, operation, alternative })
    }
    return (
        <div role="group" aria-label={dto.script.title || "Encontro"} className="space-y-3 rounded-xl border border-white/10 p-3 text-sm">
            <div className="flex flex-wrap items-center gap-2">
                <p className="mr-auto min-w-0 break-words font-semibold">{dto.script.title || "Encontro"}</p>
                {stage === "running" && <span className="rounded-full border border-primary/50 px-2.5 py-0.5 text-xs">{dto.combat.status === "running" ? `Rodada ${dto.combat.round}` : "Esperando rolagens"}</span>}
                {stage !== "resolved" && <RatingBadge rating={rating ?? null} />}
            </div>
            {stage === "resolved" ? (
                <div className="flex flex-wrap items-center gap-2">
                    <p className="mr-auto min-w-0 break-words text-muted-foreground">
                        {OUTCOME_LABELS[dto.outcome!.kind]}
                        {dto.outcome!.alternative && ` pela saída “${dto.outcome!.alternative.title}”`}
                        {dto.outcome!.note && `: ${dto.outcome!.note}`}
                    </p>
                    <Button size="sm" variant="ghost" disabled={blocked} onClick={() => void actions.settle({ outcome: null, endCombat: false })}>
                        <RotateCcw aria-hidden /> Reabrir
                    </Button>
                </div>
            ) : (
                <div className="flex flex-wrap items-center gap-1.5">
                    {stage === "ready" && <StartEncounter dto={dto} actions={actions} disabled={blocked} />}
                    {veiled.length > 0 && (
                        <Button size="sm" variant="outline" disabled={blocked} title={listText(groupUnits(veiled).map(({ name }) => name))} onClick={() => void actions.reveal({ operation: randomId(), keys: veiled.map(({ key }) => key) })}>
                            <Eye aria-hidden /> Revelar {plural(veiled.length, "oculto", "ocultos")}
                        </Button>
                    )}
                    {dto.scene?.live && dto.areas.length > 0 && (
                        <Button size="sm" variant="outline" aria-pressed={mapped} onClick={() => showAreas(mapped ? null : { campaignId: campaign.id, blockId, sceneId: dto.scene!.id, areas: dto.areas })}>
                            <MapIcon aria-hidden /> {mapped ? "Esconder áreas" : "Ver áreas no mapa"}
                        </Button>
                    )}
                    <Button size="sm" variant="outline" disabled={blocked} onClick={() => ask({ type: "outcome", operation: randomId() })}>
                        <Flag aria-hidden /> Encerrar encontro
                    </Button>
                </div>
            )}
            {stage === "ready" && why && <p className="text-xs text-muted-foreground">{why}</p>}
            {stage !== "resolved" && dto.waves.length > 0 && (
                <ul aria-label="Reforços" className="space-y-2">
                    {dto.waves.map((wave) => {
                        const units = inWave(dto.units, dto.waves, wave.id)
                        const without = wave.appliedAt ? [] : units.filter((unit) => !unit.npcId)
                        const now = stage === "running" && due.has(wave.id)
                        return (
                            <li key={wave.id} className={`flex flex-wrap items-center gap-2 rounded-lg border p-2 ${now ? "border-amber-400/60 bg-amber-500/10" : "border-white/10"}`}>
                                <div className="mr-auto min-w-0">
                                    <p className="flex items-center gap-1.5 font-medium">
                                        {now && <BellRing className="size-4 text-amber-300" aria-hidden />}
                                        {wave.name}
                                        {now && <span className="text-xs font-normal text-amber-200">Está na hora</span>}
                                    </p>
                                    <p className="break-words text-xs text-muted-foreground">{[wave.round && `Rodada ${wave.round}`, wave.trigger, units.length ? listText(groupUnits(units).map(({ name, units: rows }) => `${rows.length}× ${name}`)) : "sem criaturas"].filter(Boolean).join(" · ")}</p>
                                    {without.length > 0 && <p className="break-words text-xs text-amber-200">Sem ficha: {listText(groupUnits(without).map(({ name }) => name))}. Prepare no Elenco ou deixe de fora para chamar.</p>}
                                </div>
                                {wave.appliedAt ? (
                                    <span className="text-xs text-emerald-200">Já entrou</span>
                                ) : (
                                    stage === "running" && (
                                        <Button size="sm" variant="outline" disabled={blocked || !units.length || without.length > 0} aria-label={`Chamar ${wave.name}`} onClick={() => ask({ type: "wave", wave, operation: randomId() })}>
                                            <Users aria-hidden /> Chamar
                                        </Button>
                                    )
                                )}
                            </li>
                        )
                    })}
                </ul>
            )}
            {stage !== "resolved" && <EncounterExits dto={dto} actions={actions} blocked={blocked} use={use} />}
            {asked?.type === "wave" && dto.stamps.waves[asked.wave.id] && <WaveDialog key={asked.operation} dto={dto} wave={asked.wave} operation={asked.operation} alternative={asked.alternative} actions={actions} close={close} />}
            {asked?.type === "outcome" && <OutcomeDialog key={asked.operation} operation={asked.operation} alternative={asked.alternative} fighting={dto.combat.mine} ends={dto.combat.ends} actions={actions} close={close} />}
        </div>
    )
}

function WaveDialog({ dto, wave, operation, alternative, actions, close }: { dto: EncounterDto; wave: Wave; operation: string; alternative?: Alternative; actions: Actions; close: () => void }) {
    const [accept, agree] = useState(false)
    const [failure, fail] = useState<string>()
    const problems = dto.problems.waves[wave.id] ?? []
    const units = inWave(dto.units, dto.waves, wave.id)
    const { seen, stale, again } = useSeen(dto.stamps.waves[wave.id]!)
    const confirm = async () => {
        fail(undefined)
        const reply = await actions.wave({ operation, seen, waveId: wave.id, accept, ...(alternative ? { alternativeId: alternative.id } : {}) })
        if (!reply.ok) return fail(reply.message)
        toast.success(`“${wave.name}” entrou em cena.`)
        close()
    }
    return (
        <ConfirmDialog
            open
            onOpenChange={(open) => !open && close()}
            title={`Chamar “${wave.name}”?`}
            description="As criaturas entram na cena e na ordem do combate, com a iniciativa já rolada. A rodada e o turno de agora não mudam."
            items={groupUnits(units).map(({ name, units: rows }) => `${rows.length}× ${name}${rows.every((unit) => unit.hidden) ? ", oculto" : ""}`)}
            confirmLabel="Chamar reforço"
            pending={actions.busy}
            confirmDisabled={stale || (problems.length > 0 && !accept)}
            onConfirm={() => void confirm()}
        >
            {stale && (
                <StaleNotice
                    again={() => {
                        agree(false)
                        fail(undefined)
                        again()
                    }}
                />
            )}
            {problems.length > 0 && (
                <div className="space-y-2 rounded-xl border border-red-400/40 bg-red-500/10 p-3 text-sm">
                    <IssueList issues={problems} label="Problemas de posição" />
                    <label htmlFor="aceitar-reforco" className="flex cursor-pointer items-center gap-2">
                        <Checkbox id="aceitar-reforco" checked={accept} onCheckedChange={(on) => agree(on === true)} /> Chamar assim mesmo
                    </label>
                </div>
            )}
            {failure && (
                <p role="alert" className="text-sm text-amber-200">
                    {failure}
                </p>
            )}
        </ConfirmDialog>
    )
}

function OutcomeDialog({ operation, alternative, fighting, ends, actions, close }: { operation: string; /** A saída preparada que o mestre escolheu usar. */ alternative?: Alternative; fighting: boolean; /** O combate é só deste encontro. */ ends: boolean; actions: Actions; close: () => void }) {
    const [kind, choose] = useState<OutcomeKind>((alternative && ALTERNATIVE_OUTCOMES[alternative.kind]) || (fighting ? "defeated" : "deal"))
    const [note, write] = useState("")
    const [end, finish] = useState(true)
    return (
        <ConfirmDialog
            open
            onOpenChange={(open) => !open && close()}
            title={alternative ? `Usar “${alternative.title}”?` : "Como o encontro terminou?"}
            description="Vale para qualquer desfecho, mesmo sem luta. Só você vê, e dá para reabrir."
            confirmLabel="Encerrar encontro"
            pending={actions.busy}
            onConfirm={() => void actions.settle({ outcome: { kind, note: note.trim() }, endCombat: ends && end, operation, ...(alternative ? { alternativeId: alternative.id } : {}) }).then((ok) => ok && close())}
        >
            <div className="space-y-3 text-sm">
                <OptionTabs<OutcomeKind> aria-label="Desfecho" size="sm" className="flex-wrap" options={OUTCOMES.map((value) => ({ value, label: OUTCOME_LABELS[value] }))} value={kind} onChange={choose} />
                <div className="space-y-1">
                    <Label htmlFor="nota-do-desfecho">Anotação (opcional)</Label>
                    <Textarea id="nota-do-desfecho" rows={2} maxLength={ENCOUNTER_LIMITS.text} value={note} onChange={(event) => write(event.target.value)} />
                </div>
                {fighting && !ends && <p className="text-muted-foreground">O combate continua: há outra luta nele. Tire as criaturas deste encontro pela janela de Combate.</p>}
                {ends && (
                    <label htmlFor="encerrar-combate" className="flex cursor-pointer items-center gap-2">
                        <Checkbox id="encerrar-combate" checked={end} onCheckedChange={(on) => finish(on === true)} /> Encerrar também o combate na mesa
                    </label>
                )}
            </div>
        </ConfirmDialog>
    )
}
