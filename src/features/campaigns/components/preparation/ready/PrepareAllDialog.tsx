"use client"

import { useId, useState } from "react"
import { Loader2, Sparkles } from "lucide-react"
import { GlassModal, GlassModalContent, GlassModalDescription, GlassModalFooter, GlassModalHeader, GlassModalTitle } from "@/components/ui/glass-modal"
import { Button } from "@/components/ui/opex/button"
import { OptionTabs } from "@/components/ui/opex/option-tabs"
import { Checkbox } from "@/core/ui/checkbox"
import { useReadyEstimate, type ReadyActions } from "../../../hooks/useCampaignReady"
import { READY_LEVEL_HINTS, READY_LEVEL_LABELS, READY_LEVELS, type ReadyLevel } from "../../../ready/constants"
import type { ReadyDto, ReadyEstimateDto, ReadyItemDto } from "../../../ready/dto"
import type { ReadyScope } from "../../../ready/schema"
import { REPAIR_OPTION } from "../../battlemaps/battlemap-confirmations"
import { costText } from "../materials/materials-ui"
import { LimitField, parseLimit } from "./LimitField"

/** Sem preço conhecido nunca vira zero: a soma diz que está incompleta. */
function Estimate({ data }: { data: ReadyEstimateDto }) {
    const parts = data.parts.filter((part) => part.count > 0)
    if (!data.pending) return <>Não falta nada para preparar com esta escolha.</>
    if (!parts.length) return <>{data.pending === 1 ? "1 recurso a preparar" : `${data.pending} recursos a preparar`}, sem custo de IA.</>
    const priced = parts.some((part) => part.usd !== null)
    return (
        <>
            <ul className="space-y-1">
                {parts.map((part) => (
                    <li key={part.key} className="flex justify-between gap-3">
                        <span>
                            {part.label}: {part.count}
                        </span>
                        <span className="shrink-0 text-white/60">{part.usd === null ? "sem estimativa" : part.usd === 0 ? "sem custo" : costText(part.usd)}</span>
                    </li>
                ))}
            </ul>
            <p className="mt-2 font-medium text-white">{!priced ? "Não há como estimar o custo antes." : `Custo estimado: ${costText(data.usd)}${data.partial ? ", mais o que está sem estimativa" : ""}.`}</p>
            {data.unknownRest && <p className="text-xs text-white/60">O roteiro vem primeiro. O elenco, os lugares e os documentos dele só têm custo conhecido depois.</p>}
        </>
    )
}

/** Escolhe até onde ir e mostra o custo antes de qualquer gasto. Com `items`, prepara só eles. */
export function PrepareAllDialog({ dto, items, initial = "reuse", actions, onClose }: { dto: ReadyDto; items: readonly ReadyItemDto[] | null; initial?: ReadyLevel; actions: ReadyActions; onClose: () => void }) {
    const id = useId()
    const places = !!items?.every((item) => item.kind === "place")
    const levels = READY_LEVELS.filter((level) => !places || level !== "narrative")
    const [level, setLevel] = useState<ReadyLevel>(initial)
    const open = dto.scenes.filter((scene) => !scene.played)
    const [part, setPart] = useState<"all" | "some">("all")
    const [scenes, setScenes] = useState<string[]>([])
    const [limited, limit] = useState(false)
    const [repair, authorize] = useState(true)
    const [typed, setTyped] = useState("5")
    const limitUsd = limited ? parseLimit(typed) : null
    const missing = part === "some" && !scenes.length
    const scope: ReadyScope = { level, scenes: items || part === "all" ? null : scenes, ...(items ? { only: items.map((item) => item.key) } : {}) }
    const estimate = useReadyEstimate(dto.campaignId, dto.sessionId, scope, !missing)
    const { data } = estimate
    const nothing = data?.pending === 0
    const start = async () => {
        if (await actions.start({ ...scope, limitUsd, ...(level === "full" ? { repair } : {}) })) onClose()
    }
    return (
        <GlassModal open onOpenChange={(value) => !value && !actions.busy && onClose()}>
            <GlassModalContent size="xl" data-testid="ready-prepare">
                <GlassModalHeader>
                    <GlassModalTitle>{!items ? "Preparar tudo para jogar" : items.length === 1 ? `Preparar ${items[0]!.name}` : `Gerar só o que falta: ${items.length} lugares`}</GlassModalTitle>
                    <GlassModalDescription>Cuida só do que falta. O que está pronto ou aprovado não é refeito, e nada é revelado aos jogadores.</GlassModalDescription>
                </GlassModalHeader>
                <div className="mt-4 max-h-[60dvh] space-y-4 overflow-y-auto pr-1 text-sm">
                    <div className="space-y-1.5">
                        <OptionTabs<ReadyLevel> aria-label="Até onde preparar" value={level} options={levels.map((value) => ({ value, label: READY_LEVEL_LABELS[value] }))} onChange={setLevel} />
                        <p className="text-xs text-white/60">{READY_LEVEL_HINTS[level]}</p>
                    </div>
                    {!items && open.length > 1 && (
                        <div className="space-y-2">
                            <OptionTabs aria-label="Parte da sessão" value={part} options={[{ value: "all", label: "Sessão inteira" }, { value: "some", label: "Escolher cenas" }]} onChange={setPart} />
                            {part === "some" &&
                                open.map((scene) => (
                                    <div key={scene.id} className="flex min-h-8 items-center gap-2 pointer-coarse:min-h-11">
                                        <Checkbox id={`${id}-${scene.id}`} checked={scenes.includes(scene.id)} onCheckedChange={(on) => setScenes(on ? [...scenes, scene.id] : scenes.filter((other) => other !== scene.id))} />
                                        <label htmlFor={`${id}-${scene.id}`} className="cursor-pointer break-words">
                                            {scene.title}
                                            {scene.out && <span className="text-white/60"> (fora do caminho em uso)</span>}
                                        </label>
                                    </div>
                                ))}
                        </div>
                    )}
                    <div role="status" className="rounded-xl border border-white/10 bg-white/[0.03] p-3 text-white/80">
                        {missing ? (
                            "Escolha ao menos uma cena."
                        ) : estimate.isFetching ? (
                            <>
                                <Loader2 className="mr-1 inline size-4 animate-spin motion-reduce:animate-none" aria-hidden /> Calculando o custo…
                            </>
                        ) : data ? (
                            <Estimate data={data} />
                        ) : (
                            "Não foi possível estimar o custo agora."
                        )}
                    </div>
                    {level === "full" && (!items || places) && (
                        <div className="flex min-h-8 items-start gap-2 pointer-coarse:min-h-11">
                            <Checkbox id={`${id}-repair`} className="mt-0.5" checked={repair} onCheckedChange={(on) => authorize(!!on)} />
                            <label htmlFor={`${id}-repair`} className="cursor-pointer">
                                {REPAIR_OPTION}
                            </label>
                        </div>
                    )}
                    <LimitField limited={limited} typed={typed} onLimited={limit} onTyped={setTyped} />
                </div>
                <GlassModalFooter>
                    <Button variant="ghost" disabled={actions.busy} onClick={onClose}>
                        Cancelar
                    </Button>
                    <Button disabled={actions.busy || missing || estimate.isFetching || nothing || (limited && limitUsd === null)} onClick={() => void start()}>
                        <Sparkles aria-hidden /> Preparar
                    </Button>
                </GlassModalFooter>
            </GlassModalContent>
        </GlassModal>
    )
}
