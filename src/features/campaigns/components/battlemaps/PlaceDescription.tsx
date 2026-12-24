import type { ReactNode } from "react"
import { Loader2, Sparkles, Square } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { ENVIRONMENT_LABELS } from "../../battlemaps/environment"
import type { StageAvailability } from "../../battlemaps/schema"
import { unavailableMessage } from "../../battlemaps/flow"
import type { PlaceDescriptionState } from "../../hooks/usePlaceDescription"
import { isManual, sameScale, sameSize, type PlaceScale, type PlaceSize } from "../../scene-prep/description"
import { confirmations } from "./battlemap-confirmations"
import type { Ask, Confirmed } from "./BattlemapConfirm"

const warning = "flex flex-wrap items-center gap-2 rounded-xl border border-amber-500/40 bg-amber-500/10 p-2.5 text-sm"
const Notice = ({ children }: { children: ReactNode }) => (
    <div role="status" className={warning}>
        {children}
    </div>
)
const confirmed =
    (run: () => Promise<string | null>): Confirmed =>
    (o) =>
        void run().then((failed) => (failed ? o.onError(failed) : o.onSuccess()))

/** Descrição do lugar vinda da cena do roteiro (DND-154): gerar, conferir o que ficou fora do mapa e decidir qual texto vale. */
export function PlaceDescription({ place, plan, ask }: { place: PlaceDescriptionState; plan?: StageAvailability; ask: Ask }) {
    const { dto, request, problem } = place
    if (!dto || !request) return null
    const { suggestion, source, canEdit, generation } = dto
    const generating = !!generation
    const manual = isManual(request.description, suggestion)
    const differs = !!suggestion && (suggestion.description !== request.description.trim() || suggestion.environment !== request.environment)
    const apply = () => suggestion && place.update({ ...request, description: suggestion.description, environment: suggestion.environment })
    return (
        <div className="space-y-3 text-sm">
            {!canEdit && <p className="text-xs text-muted-foreground">Esta descrição fica só para consulta: a cena já aconteceu ou a campanha está arquivada.</p>}
            {source.summary && (
                <details className="rounded-xl border bg-muted/20 p-3">
                    <summary className="cursor-pointer text-xs font-semibold text-muted-foreground">Ver o resumo da cena</summary>
                    <p className="mt-2 whitespace-pre-wrap">{source.summary}</p>
                </details>
            )}
            {generation ? (
                <div role="status" className="flex flex-wrap items-center gap-3 rounded-xl border border-primary/40 bg-primary/10 p-3">
                    <Loader2 className="h-4 w-4 shrink-0 animate-spin text-primary" aria-hidden />
                    <span className="mr-auto">Gerando a descrição… Se você mudar o texto agora, o resultado vira só uma sugestão.</span>
                    <Button size="sm" variant="ghost" onClick={() => ask(confirmations.stopDescription(), confirmed(() => place.stop(generation)))}>
                        <Square aria-hidden /> Parar
                    </Button>
                </div>
            ) : (
                canEdit && (
                    <div className="flex flex-wrap items-center gap-3">
                        <Button variant="outline" disabled={!plan?.available || problem?.type === "conflict"} onClick={() => ask(confirmations.describe(manual, dto.manualSize || !sameSize(request, dto.request)), confirmed(() => place.generate(request)))}>
                            <Sparkles aria-hidden /> {suggestion ? "Gerar outra descrição" : "Gerar descrição com IA"}
                        </Button>
                        <p className="min-w-0 flex-1 text-xs text-muted-foreground">
                            {!plan ? "Consultando disponibilidade…" : plan.available ? "A IA descreve só o lugar da cena e sugere o tamanho do mapa. Pode gerar cobrança." : `${unavailableMessage("plan", plan.reason)} Você pode escrever a descrição à mão.`}
                        </p>
                    </div>
                )
            )}
            {dto.failure && (
                <p role="alert" className="rounded-xl border border-destructive/40 bg-destructive/10 p-2.5 text-destructive">
                    {dto.failure}
                </p>
            )}
            {dto.changed && <Notice>A cena mudou depois desta descrição. Confira o texto ou gere outra.</Notice>}
            {differs && !generating && (
                <div className="space-y-2 rounded-xl border bg-muted/20 p-3">
                    <p className="text-xs font-semibold text-muted-foreground">Sugestão da IA · {ENVIRONMENT_LABELS[suggestion.environment]}</p>
                    <p className="whitespace-pre-wrap">{suggestion.description}</p>
                    {canEdit && (
                        <Button
                            size="sm"
                            variant="outline"
                            onClick={() =>
                                manual
                                    ? ask(confirmations.useSuggestion(), (o) => {
                                          apply()
                                          o.onSuccess()
                                      })
                                    : apply()
                            }
                        >
                            Usar sugestão
                        </Button>
                    )}
                </div>
            )}
            {!!suggestion?.outside.length && (
                <div>
                    <p className="text-xs font-semibold text-muted-foreground">Ficou fora do mapa</p>
                    <ul className="list-inside list-disc">
                        {suggestion.outside.map((row) => (
                            <li key={row}>{row}</li>
                        ))}
                    </ul>
                </div>
            )}
        </div>
    )
}

const measure = (value: number) => value.toLocaleString("pt-BR", { maximumFractionDigits: 2 })
const sizeText = ({ columns, rows }: PlaceSize, { distance, unit }: PlaceScale) => `${columns} × ${rows} (${measure(columns * distance)} × ${measure(rows * distance)} ${unit})`

/** O tamanho que a IA sugeriu junto com a descrição (DND-156). O que o mestre ajustou só muda quando ele pede. */
export function PlaceSizeSuggestion({ place }: { place: PlaceDescriptionState }) {
    const { dto, request, problem } = place
    if (!dto?.suggestion || !request || dto.generating) return null
    const { size } = dto.suggestion
    if (!size) return dto.canEdit ? <Notice>Esta descrição veio sem um tamanho sugerido. Confira as colunas e linhas antes de pedir a planta.</Notice> : null
    // Os mesmos eixos em outra escala são outro lugar: a medida mostrada é a da sugestão, e aplicá-la leva a escala junto.
    const scaled = sameScale(size, request)
    return (
        <div className="flex flex-wrap items-center gap-3 text-sm">
            <p className="text-muted-foreground">
                Tamanho sugerido: {sizeText(size, size)}
                {!scaled && `, com células de ${measure(size.distance)} ${size.unit}. A escala do pedido agora é outra.`}
            </p>
            {dto.canEdit && !(scaled && sameSize(size, request)) && (
                <Button size="sm" variant="outline" disabled={problem?.type === "conflict"} onClick={() => place.update({ ...request, ...size })}>
                    {scaled ? "Usar tamanho sugerido" : "Usar tamanho e escala sugeridos"}
                </Button>
            )}
        </div>
    )
}

/** Situação do salvamento automático e, em conflito, a escolha entre os dois textos. */
export function PlaceSaveStatus({ place }: { place: PlaceDescriptionState }) {
    const { problem, dto, saving, pending } = place
    if (!dto?.canEdit) return null
    if (problem?.type === "conflict")
        return (
            <div role="alert" className={`${warning} flex-col items-stretch`}>
                <p>Esta descrição mudou em outra janela. O seu texto continua aqui, sem salvar.</p>
                <details>
                    <summary className="cursor-pointer text-xs font-semibold">Ver o texto salvo</summary>
                    <p className="mt-2 whitespace-pre-wrap">
                        {ENVIRONMENT_LABELS[dto.request.environment]} · {sizeText(dto.request, dto.request)} · {dto.request.description || "Sem descrição."}
                    </p>
                </details>
                <div className="flex flex-wrap justify-end gap-2">
                    <Button size="sm" variant="ghost" onClick={place.useSaved}>
                        Usar o texto salvo
                    </Button>
                    <Button size="sm" variant="outline" disabled={saving} onClick={() => void place.keepMine()}>
                        Manter o meu texto
                    </Button>
                </div>
            </div>
        )
    if (problem)
        return (
            <div role="alert" className={warning}>
                <span className="mr-auto">{problem.message}</span>
                <Button size="sm" variant="ghost" disabled={saving} onClick={() => void place.flush()}>
                    Salvar de novo
                </Button>
            </div>
        )
    return (
        <p role="status" className="text-xs text-muted-foreground">
            {saving || pending ? "Salvando…" : dto.revision ? "Salvo na cena." : "O que você escrever fica salvo na cena."}
        </p>
    )
}
