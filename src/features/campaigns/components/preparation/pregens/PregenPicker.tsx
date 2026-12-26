"use client"
import { useEffect, useRef, useState } from "react"
import { Eye, TriangleAlert, Undo2, UserCheck, UserRoundCheck } from "lucide-react"
import { GlassButton } from "@/components/ui/glass-button"
import { GlassSheetCard } from "@/components/ui/glass-sheet-card"
import { ErrorState } from "@/components/ui/error-state"
import { Button } from "@/core/ui/button"
import { cn } from "@/core/utils"
import type { CharacterSheet } from "@/features/character-sheets/types/character-sheet.types"
import { characterOptionsOf } from "../../../character-options"
import { usePregens, type Claim, type Pregen } from "../../../hooks/usePregens"
import { PREGEN_ROLE_LABELS } from "../../../pregens/constants"
import type { Campaign } from "../../../types"
import { CampaignSheetEditor } from "../CampaignSheetEditor"
import { CharactersSkeleton } from "../PreparationSkeletons"
import { PreparationToolbar } from "../PreparationToolbar"
import { PregenClaimDialog } from "./PregenClaimDialog"

const badge = "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-semibold"

/** Os personagens que o mestre ofereceu: o jogador compara, confirma e recebe a própria ficha. */
export function PregenPicker({
    campaign,
    paused,
    active,
    held,
    claim,
    claiming,
    abandon,
    claimed,
    giveBack,
}: {
    campaign: Campaign
    paused: boolean
    active: boolean
    /** Ficha do personagem preparado que está com a pessoa. */
    held?: CharacterSheet & { pregenId?: string | null }
    claim: (claim: Claim) => Promise<CharacterSheet>
    claiming: boolean
    /** A pessoa desistiu depois de uma falha. */
    abandon: () => void
    claimed: (sheet: CharacterSheet) => void
    giveBack: () => void
}) {
    const options = characterOptionsOf(campaign.characterOptions)
    const { query, rows } = usePregens(campaign, { active, paused })
    const [viewing, view] = useState<string>(),
        [choice, choose] = useState<Pregen>(),
        [notice, tell] = useState("")
    const list = useRef<HTMLElement>(null)
    useEffect(() => {
        if (notice) list.current?.focus()
    }, [notice])
    const only = !options.create && !options.link
    if (!options.pregens) return null
    if (!rows.length && !notice && !choice) {
        if (query.isError)
            return <ErrorState card size="sm" title="Não foi possível carregar os personagens preparados." onRetry={() => void query.refetch()} isRetrying={query.isFetching} />
        // Quem também pode criar ou vincular não espera por uma lista que talvez nem exista.
        return query.isLoading && only ? <CharactersSkeleton /> : null
    }
    // Lista antiga: serve para consultar, mas não diz quem ainda está livre.
    const stale = query.isError,
        editable = campaign.status === "active" && !paused && !stale,
        me = campaign.me.id
    const rank = (p: Pregen) => (!p.claimedBy ? 0 : p.claimedBy === me ? 1 : 2)
    const sorted = [...rows].sort((a, b) => rank(a) - rank(b)),
        free = rows.filter((p) => !p.claimedBy).length
    const ownerOf = (p: Pregen) => campaign.members.find((m) => m.id === p.claimedBy)?.name ?? "outra pessoa"
    const canChoose = (p: Pregen) => editable && !p.claimedBy && (!held || options.swap)
    const shown = rows.find((p) => p._id === viewing),
        target = choice && rows.find((p) => p._id === choice._id)
    const blocked = !choice
        ? undefined
        : !target
          ? `${choice.name} não está mais disponível. Escolha outro personagem.`
          : target.claimedBy
            ? `${choice.name} acabou de ser escolhido. Escolha outro personagem.`
            : undefined
    const chooseButton = (p: Pregen) =>
        canChoose(p) && (
            <GlassButton
                size="sm"
                className="min-h-9 gap-1.5 bg-primary/80 hover:bg-primary"
                aria-label={held ? `Trocar para ${p.name}` : `Escolher ${p.name}`}
                onClick={() => {
                    tell("")
                    choose(p)
                }}
            >
                <UserRoundCheck className="size-4" aria-hidden />
                {held ? "Trocar" : "Escolher"}
            </GlassButton>
        )
    return (
        <section ref={list} data-pregens tabIndex={-1} aria-label="Personagens preparados pelo mestre" className="scroll-mt-24 space-y-3 rounded-2xl outline-none focus-visible:ring-2 focus-visible:ring-primary/60">
            <PreparationToolbar
                icon={UserRoundCheck}
                title="Personagens preparados pelo mestre"
                refreshing={query.isFetching && !query.isLoading}
                filters={
                    <span className="text-sm tabular-nums text-white/70">
                        {free} de {rows.length} {rows.length === 1 ? "disponível" : "disponíveis"}
                        {stale && " na última atualização"}
                    </span>
                }
            />
            {stale && (
                <div role="alert" className="flex flex-wrap items-center gap-3 rounded-xl border border-amber-400/25 bg-amber-500/10 px-3 py-2 text-sm text-amber-100">
                    <TriangleAlert className="size-4 shrink-0" aria-hidden />
                    <span className="mr-auto">Não foi possível atualizar a disponibilidade. Dá para ver as fichas, mas a escolha espera a lista ficar em dia.</span>
                    <Button size="sm" variant="ghost" disabled={query.isFetching} onClick={() => void query.refetch()}>
                        Tentar de novo
                    </Button>
                </div>
            )}
            {notice && (
                <p role="alert" className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-sm text-amber-100">
                    {notice}
                </p>
            )}
            <p className="text-sm text-white/60">
                {!editable
                    ? "Só consulta por enquanto."
                    : held && !options.swap
                      ? "Você já tem um personagem. Para trocar ou devolver, fale com o mestre."
                      : held
                        ? "Você já tem um personagem. Dá para trocar por um dos livres."
                        : free
                          ? "Veja as fichas à vontade. O personagem só fica com você depois de confirmar."
                          : "Todos já foram escolhidos. Fale com o mestre se precisar de outro."}
            </p>
            <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                {sorted.map((p) => {
                    const mine = p.claimedBy === me,
                        taken = !!p.claimedBy && !mine
                    return (
                        <li key={p._id} aria-label={p.name} className={cn("min-w-0 transition-opacity motion-reduce:transition-none", taken && "opacity-60")}>
                            <GlassSheetCard
                                sheet={p}
                                showDelete={false}
                                onOpen={() => view(p._id)}
                                footer={
                                    <>
                                        {(p.role || p.concept) && (
                                            <p className="basis-full text-sm text-white/80">
                                                {p.role && <strong>{PREGEN_ROLE_LABELS[p.role]}</strong>}
                                                {p.role && p.concept && " · "}
                                                {p.concept}
                                            </p>
                                        )}
                                        {mine ? (
                                            <span className={cn(badge, "bg-primary/25 text-white")}>
                                                <UserCheck className="size-3.5" aria-hidden />
                                                Com você
                                            </span>
                                        ) : taken ? (
                                            <span className={cn(badge, "bg-white/10 text-white")}>Escolhido por {ownerOf(p)}</span>
                                        ) : (
                                            <span className={cn(badge, stale ? "bg-white/10 text-white/70" : "bg-emerald-500/15 text-emerald-300")}>
                                                {stale ? "Livre na última atualização" : p.resumes ? "Livre · você já jogou" : "Livre"}
                                            </span>
                                        )}
                                        <span className="ml-auto flex flex-wrap items-center gap-2">
                                            <GlassButton size="sm" variant="secondary" className="min-h-9 gap-1.5" aria-label={`Ver ficha de ${p.name}`} onClick={() => view(p._id)}>
                                                <Eye className="size-4" aria-hidden />
                                                Ver ficha
                                            </GlassButton>
                                            {chooseButton(p)}
                                            {mine && held && editable && options.swap && (
                                                <GlassButton size="sm" variant="secondary" className="min-h-9 gap-1.5" aria-label={`Devolver ${p.name}`} onClick={giveBack}>
                                                    <Undo2 className="size-4" aria-hidden />
                                                    Devolver
                                                </GlassButton>
                                            )}
                                        </span>
                                    </>
                                }
                            />
                        </li>
                    )
                })}
            </ul>
            {shown && !choice && (
                <CampaignSheetEditor
                    key={shown._id}
                    campaign={campaign}
                    card={shown}
                    kind="pregens"
                    readOnly
                    description={
                        shown.claimedBy === me
                            ? "Modelo do mestre, só para leitura. A sua ficha fica em Personagens vinculados à campanha."
                            : shown.claimedBy
                              ? `Escolhido por ${ownerOf(shown)} · Somente leitura`
                              : "Personagem preparado pelo mestre · Somente leitura"
                    }
                    toolbar={chooseButton(shown)}
                    close={() => view(undefined)}
                />
            )}
            {choice && (
                <PregenClaimDialog
                    key={choice._id}
                    pregen={choice}
                    current={held}
                    blocked={blocked}
                    refresh={stale ? { retry: () => void query.refetch(), retrying: query.isFetching } : undefined}
                    pending={claiming}
                    claim={claim}
                    claimed={(sheet) => {
                        choose(undefined)
                        view(undefined)
                        claimed(sheet)
                    }}
                    refused={(message) => {
                        choose(undefined)
                        view(undefined)
                        tell(message)
                    }}
                    cancel={() => {
                        abandon()
                        choose(undefined)
                    }}
                />
            )}
        </section>
    )
}
