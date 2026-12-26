"use client"

import { useId, useState } from "react"
import { AlertTriangle, ChevronDown, FileStack, Loader2, Sparkles } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { ConfirmDialog } from "@/components/ui/opex/confirm-dialog"
import { Input } from "@/components/ui/opex/input"
import { OptionTabs } from "@/components/ui/opex/option-tabs"
import { Textarea } from "@/components/ui/opex/textarea"
import { ErrorState } from "@/components/ui/error-state"
import { Checkbox } from "@/core/ui/checkbox"
import { Label } from "@/core/ui/label"
import { Skeleton } from "@/core/ui/skeleton"
import { cn } from "@/lib/utils"
import type { PlayTime } from "../../../format/budget"
import type { CampaignFormat } from "../../../format/constants"
import { plannedChapters, plannedLevels } from "../../../format/view"
import { useMaterials } from "../../../hooks/useCampaignMaterials"
import { useStructureEstimate, type StructureActions } from "../../../hooks/useCampaignStructure"
import { MATERIAL_CATEGORY_LABELS } from "../../../materials/constants"
import { STRUCTURE_FREEDOM_LABELS, STRUCTURE_FREEDOMS, STRUCTURE_LIMITS as L, type StructureFreedom } from "../../../structure/constants"
import type { StructureDto } from "../../../structure/dto"
import { structureStartSchema, type StructureStartInput } from "../../../structure/schema"
import { costText, countsText, KIND_ICON, plural } from "../materials/materials-ui"
import { SessionCountField } from "../../FormatFields"
import { PlayTimeSummary } from "../chapters/ChapterSetup"
import { DurationField } from "../chapters/DurationField"
import { LevelsField } from "../timeline/PlanItemPanel"

const FREEDOM_HINTS: Record<StructureFreedom, string> = {
    faithful: "Só organiza o que está nos materiais. O que faltar fica em branco.",
    balanced: "Segue os materiais e completa as lacunas. O que a IA inventar vem marcado.",
    free: "Usa os materiais como inspiração e inventa à vontade. Tudo o que for novo vem marcado.",
}

/** O que a IA vai usar (DND-128). Basta um material lido ou uma ideia; nada muda na campanha até o mestre aprovar. */
export function StructureSetup({ campaignId, format, level, data, actions, onMaterials, onClose, onDirty, submit }: { campaignId: string; format?: CampaignFormat; level?: number | null; data: StructureDto; actions: StructureActions; onMaterials: () => void; onClose?: () => void; onDirty: (dirty: boolean) => void; /** A one-shot só recolhe as escolhas aqui (DND-174): ela mesma lê os materiais e mostra o custo. */ submit?: (input: StructureStartInput) => void }) {
    const scope = useId()
    const before = data.run?.config
    const library = useMaterials(campaignId, true)
    const [picked, setPicked] = useState<readonly string[] | null>(before?.materials ?? null)
    const [idea, setIdea] = useState(before?.idea ?? "")
    const [houseRules, setHouseRules] = useState(before?.houseRules ?? "")
    const [wantedFreedom, setFreedom] = useState<StructureFreedom>(before?.freedom ?? "balanced")
    // O que a one-shot sugere vale só na primeira vez; depois, o que o mestre escolheu fica, com um atalho ao lado.
    const suggested = plannedChapters(format)
    const [levels, setLevels] = useState(before ? before.levels : plannedLevels(format, level))
    const [chapters, setChapters] = useState(String((before ? before.chapters : suggested) ?? ""))
    const [more, setMore] = useState(Boolean(before?.houseRules || levels || chapters))
    const { planning } = data
    const oneShot = planning.format === "one_shot"
    const [time, setTime] = useState<PlayTime>({ sessions: planning.defaults.sessions, minutes: planning.defaults.minutes })
    /** Digitado pela metade: não vira o valor de antes. */
    const [typing, setTyping] = useState({ sessions: false, minutes: false })
    const [error, setError] = useState<string | null>(null)
    const [checking, setChecking] = useState<StructureStartInput | null>(null)

    const readable = (library.data?.items ?? []).filter(({ current }) => current.counts.done > 0 || (submit && current.state !== "failed" && current.state !== "removing"))
    const reading = (library.data?.items.length ?? 0) - readable.length
    const chosen = readable.filter(({ id }, i) => (picked ? picked.includes(id) : i < L.materials)).map(({ id }) => id)
    // Sem material não há a que ser fiel.
    const freedom = !chosen.length && wantedFreedom === "faithful" ? "balanced" : wantedFreedom
    const touch = () => {
        setError(null)
        onDirty(true)
    }
    const toggle = (id: string) => {
        touch()
        setPicked(chosen.includes(id) ? chosen.filter((other) => other !== id) : [...chosen, id])
    }
    const retime = (change: Partial<PlayTime>) => {
        touch()
        setTime((now) => ({ ...now, ...change }))
    }
    const check = () => {
        if (oneShot && typing.sessions) return setError("Diga quantas sessões ou escolha “Não sei”.")
        if (oneShot && typing.minutes) return setError("Diga quanto dura a sessão ou escolha “Não sei”.")
        const parsed = structureStartSchema.safeParse({ materials: chosen, idea, houseRules, freedom, levels, chapters: chapters ? Number(chapters) : null, ...(oneShot ? { time } : {}) })
        if (!parsed.success) return setError(parsed.error.issues[0]?.message ?? "Confira os dados.")
        setError(null)
        if (submit) return submit(parsed.data)
        setChecking(parsed.data)
    }
    const start = async () => {
        if (!checking) return
        const result = await actions.start(checking)
        setChecking(null)
        if (result !== "saved") return
        onDirty(false)
        onClose?.()
    }
    return (
        <section aria-label="Configurar a estruturação" className="space-y-5 rounded-2xl border border-white/10 bg-white/[0.03] p-4 sm:p-5" data-testid="structure-setup">
            <div className="space-y-1">
                <h4 className="text-base font-semibold text-white">{before ? "Atualizar a proposta" : "Monte a campanha a partir do que você já tem"}</h4>
                <p className="text-sm text-white/65">
                    {before ? "O que você aprovou, editou, rejeitou ou bloqueou é mantido. Só o que mudou é lido de novo." : "Escolha materiais, escreva uma ideia ou use os dois. A IA propõe a história, os capítulos e o elenco; você revisa e aprova."}
                </p>
            </div>
            {data.ai.reason && (
                <p className="flex items-start gap-2 rounded-xl border border-amber-400/25 bg-amber-500/10 p-3 text-sm text-amber-100">
                    <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden /> {data.ai.reason}
                </p>
            )}
            <fieldset className="space-y-2">
                <legend className="text-sm font-medium text-white">Materiais {readable.length > 0 && <span className="font-normal text-white/50">({chosen.length} de {readable.length})</span>}</legend>
                {library.isPending ? (
                    <div className="grid gap-2 sm:grid-cols-2" aria-label="Carregando materiais">
                        {Array.from({ length: 4 }).map((_, i) => (
                            <Skeleton key={i} className="h-14 rounded-xl bg-white/[0.07]" />
                        ))}
                    </div>
                ) : library.isError ? (
                    <ErrorState card size="sm" title="Não foi possível carregar os materiais." onRetry={() => void library.refetch()} isRetrying={library.isFetching} />
                ) : readable.length ? (
                    <ul className="grid max-h-72 gap-2 overflow-y-auto pr-1 sm:grid-cols-2" aria-label="Materiais lidos">
                        {readable.map(({ id, title, category, current }) => {
                            const Icon = KIND_ICON[current.kind]
                            const checked = chosen.includes(id)
                            return (
                                <li key={id}>
                                    <label className={cn("flex min-h-14 cursor-pointer items-center gap-3 rounded-xl border p-2.5 transition-colors motion-reduce:transition-none", checked ? "border-primary/50 bg-primary/10" : "border-white/10 hover:border-white/25")}>
                                        <Checkbox checked={checked} disabled={!checked && chosen.length >= L.materials} onCheckedChange={() => toggle(id)} aria-label={title} />
                                        <Icon className="size-4 shrink-0 text-white/60" aria-hidden />
                                        <span className="min-w-0 flex-1">
                                            <span className="block truncate text-sm font-medium text-white">{title}</span>
                                            <span className="block truncate text-xs text-white/55">
                                                {MATERIAL_CATEGORY_LABELS[category]} · {countsText(current)}
                                            </span>
                                        </span>
                                    </label>
                                </li>
                            )
                        })}
                    </ul>
                ) : (
                    <div className="flex flex-wrap items-center gap-3 rounded-xl border border-dashed border-white/15 p-3 text-sm text-white/65">
                        <span className="mr-auto">{reading > 0 ? "Seus materiais ainda não foram lidos." : "Nenhum material enviado."} Dá para começar só com a ideia.</span>
                        <Button size="sm" variant="outline" onClick={onMaterials}>
                            <FileStack aria-hidden /> Abrir Materiais
                        </Button>
                    </div>
                )}
                {readable.length > 0 && reading > 0 && <p className="text-xs text-white/50">{plural(reading, ["material ainda sem leitura não aparece", "materiais ainda sem leitura não aparecem"])} aqui.</p>}
            </fieldset>
            <div className="space-y-1.5">
                <Label htmlFor={`${scope}-idea`}>Sua ideia {chosen.length > 0 && <span className="font-normal text-white/50">(opcional)</span>}</Label>
                <Textarea
                    id={`${scope}-idea`}
                    rows={5}
                    maxLength={L.idea}
                    value={idea}
                    placeholder="Ex.: o duque é bom, mas foi trocado por um impostor. O grupo começa preso na cidade durante o cerco…"
                    onChange={(event) => {
                        touch()
                        setIdea(event.target.value)
                    }}
                />
                {chosen.length > 0 && <p className="text-xs text-white/50">Se a sua ideia contradisser um material, vale a sua ideia.</p>}
            </div>
            <div className="space-y-1.5">
                <span id={`${scope}-freedom`} className="text-sm font-medium text-white">
                    Liberdade da IA
                </span>
                <OptionTabs
                    aria-labelledby={`${scope}-freedom`}
                    value={freedom}
                    options={STRUCTURE_FREEDOMS.map((value) => ({ value, label: STRUCTURE_FREEDOM_LABELS[value], disabled: value === "faithful" && !chosen.length }))}
                    onChange={(value) => {
                        touch()
                        setFreedom(value)
                    }}
                />
                <p className="text-xs text-white/60">{FREEDOM_HINTS[freedom]}</p>
            </div>
            {oneShot && (
                <section aria-label="Tempo de jogo" className="space-y-3">
                    <h5 className="text-sm font-semibold text-white">Tempo de jogo</h5>
                    <div className="flex flex-wrap gap-x-6 gap-y-4">
                        <SessionCountField value={time.sessions} onChange={(sessions) => retime({ sessions })} onPending={(sessions) => setTyping((now) => ({ ...now, sessions }))} />
                        <DurationField value={time.minutes} unknown="A IA estima cada parte, mas não dá para saber se tudo cabe." onChange={(minutes) => retime({ minutes })} onPending={(minutes) => setTyping((now) => ({ ...now, minutes }))} />
                    </div>
                    <PlayTimeSummary {...time} />
                    <p className="text-xs text-white/60">A IA lê tudo o que você escolheu e monta uma aventura para este tempo. Ele também passa a ser o previsto da campanha.</p>
                </section>
            )}
            <div className="space-y-3">
                <button type="button" aria-expanded={more} onClick={() => setMore(!more)} className="flex items-center gap-1.5 rounded text-sm font-medium text-white/80 outline-none hover:text-white focus-visible:ring-2 focus-visible:ring-primary/60">
                    <ChevronDown className={cn("size-4 transition-transform motion-reduce:transition-none", more && "rotate-180")} aria-hidden /> Mais opções
                </button>
                {more && (
                    <div className="space-y-4">
                        <div className="space-y-1.5">
                            <Label htmlFor={`${scope}-rules`}>Regras da casa</Label>
                            <Textarea
                                id={`${scope}-rules`}
                                rows={3}
                                maxLength={L.houseRules}
                                value={houseRules}
                                placeholder="Ex.: sem ressurreição; magia é proibida na capital."
                                onChange={(event) => {
                                    touch()
                                    setHouseRules(event.target.value)
                                }}
                            />
                        </div>
                        <LevelsField
                            id={`${scope}-levels`}
                            value={levels}
                            editable
                            onChange={(value) => {
                                touch()
                                setLevels(value)
                            }}
                        />
                        <div className="space-y-1.5">
                            <Label htmlFor={`${scope}-chapters`}>Quantos capítulos</Label>
                            <Input
                                id={`${scope}-chapters`}
                                type="number"
                                inputMode="numeric"
                                min={1}
                                max={L.chapters}
                                className="w-36"
                                placeholder={suggested === null ? "A IA decide" : String(suggested)}
                                value={chapters}
                                onChange={(event) => {
                                    touch()
                                    setChapters(event.target.value)
                                }}
                            />
                            {suggested !== null && (
                                <p className="flex min-h-7 flex-wrap items-center gap-x-1 text-xs text-white/60">
                                    Para uma one-shot, sugerimos {plural(suggested, ["capítulo", "capítulos"])}.
                                    {chapters !== String(suggested) && (
                                        <Button
                                            type="button"
                                            size="sm"
                                            variant="ghost"
                                            className="h-7 px-2 text-xs"
                                            onClick={() => {
                                                touch()
                                                setChapters(String(suggested))
                                            }}
                                        >
                                            Usar {plural(suggested, ["capítulo", "capítulos"])}
                                        </Button>
                                    )}
                                </p>
                            )}
                        </div>
                    </div>
                )}
            </div>
            {error && (
                <p role="alert" className="rounded-lg border border-amber-400/25 bg-amber-500/10 p-2 text-sm text-amber-100">
                    {error}
                </p>
            )}
            <div className="flex flex-wrap justify-end gap-2">
                {onClose && (
                    <Button
                        variant="ghost"
                        onClick={() => {
                            onDirty(false)
                            onClose()
                        }}
                    >
                        Cancelar
                    </Button>
                )}
                <Button onClick={check} disabled={!data.ai.available || library.isPending || (!chosen.length && !idea.trim())}>
                    <Sparkles aria-hidden /> {submit ? "Continuar" : before ? "Atualizar" : "Estruturar"}
                </Button>
            </div>
            {checking && <EstimateDialog campaignId={campaignId} input={checking} pending={actions.busy} onConfirm={() => void start()} onClose={() => setChecking(null)} />}
        </section>
    )
}

/** Quanto deve custar, antes de gastar. */
function EstimateDialog({ campaignId, input, pending, onConfirm, onClose }: { campaignId: string; input: StructureStartInput; pending: boolean; onConfirm: () => void; onClose: () => void }) {
    const { data, isError } = useStructureEstimate(campaignId, input)
    return (
        <ConfirmDialog open onOpenChange={(open) => !open && !pending && onClose()} title="Começar a estruturação?" description="Ela roda em segundo plano: você pode sair desta tela e voltar depois." confirmLabel="Começar" pending={pending} onConfirm={onConfirm}>
            <p className="text-sm text-white/80" role="status">
                {data ? (
                    <>
                        Cerca de {plural(data.calls, ["pedido", "pedidos"])} à IA. {data.usd === null ? "Não há como estimar o custo com o modelo escolhido." : `Custo estimado: ${costText(data.usd)}.`}
                    </>
                ) : isError ? (
                    "Não foi possível estimar o custo agora."
                ) : (
                    <>
                        <Loader2 className="mr-1 inline size-4 animate-spin motion-reduce:animate-none" aria-hidden /> Calculando o custo…
                    </>
                )}
            </p>
        </ConfirmDialog>
    )
}
