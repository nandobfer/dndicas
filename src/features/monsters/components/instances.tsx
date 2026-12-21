import * as React from "react"
import { AnimatePresence, motion } from "framer-motion"
import { BookOpen, ChevronRight, Loader2, Plus, Shield, Skull, Swords, Trash2, UserRound } from "lucide-react"
import { cn } from "@/core/utils"
import { GlassButton } from "@/components/ui/glass-button"
import { GlassNumberInput } from "@/components/ui/glass-number-input"
import { GlassDropdownMenu, GlassDropdownMenuContent, GlassDropdownMenuItem, GlassDropdownMenuTrigger } from "@/components/ui/glass-dropdown-menu"
import { GlassImage } from "@/components/ui/glass-image"
import {
    GlassModal,
    GlassModalContent,
    GlassModalDescription,
    GlassModalFooter,
    GlassModalHeader,
    GlassModalTitle,
} from "@/components/ui/glass-modal"
import { SimpleGlassTooltip } from "@/components/ui/glass-tooltip"
import { InfiniteScrollSentinel } from "@/components/ui/infinite-scroll-sentinel"
import { SearchInput } from "@/components/ui/search-input"
import { HpDicePanel } from "@/features/dice-roller/components/hp-dice-panel"
import { parseHpDiceFormula, parseStaticHpValue } from "@/features/dice-roller/utils/hp-dice"
import { useInfiniteMonsters } from "@/features/monsters/api/monsters-queries"
import { NpcPreview } from "@/features/monsters/components/npc-preview"
import type { Monster } from "@/features/monsters/types/monsters.types"
import { getMonsterHitPointAverage } from "@/features/monsters/utils/monster-calculations"
import { rarityColors } from "@/lib/config/colors"
import { getHpBarColor, hpPercent } from "../utils/hp-bar-utils"
export interface NpcRow {
    id: string
    sourceKind: PickerMode
    source: Monster | null
    hpCurrent: number
    hpMax: number
    hpTemp: number
}
export type PickerMode = "userNpc" | "monster"

export function InlineStatus({ tone = "neutral", message }: { tone?: "neutral" | "error"; message: string }) {
    return (
        <div
            className={cn(
                "rounded-2xl border px-4 py-3 text-sm",
                tone === "error" ? "border-rose-500/30 bg-rose-500/10 text-rose-100" : "border-white/10 bg-white/5 text-white/70",
            )}
        >
            {message}
        </div>
    )
}

/**
 * @deprecated Use `getHpBarColor` from `./hp-bar-utils` directly.
 * Mantido para compatibilidade com testes existentes.
 */
export function getNpcHpBarColor(current: number, max: number) {
    return getHpBarColor(current, max)
}

function getSourceLabel(sourceKind: PickerMode) {
    return sourceKind === "userNpc" ? "NPC" : "Monstro"
}

function NpcAvatar({ monster }: { monster: Monster | null }) {
    if (monster?.image) {
        return (
            <GlassImage src={monster.image} alt={monster.name} className="h-12 w-12 rounded-lg" imageClassName="object-cover" enableExpand={false} />
        )
    }
    return (
        <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-lg border border-white/10 bg-white/[0.04]">
            <Skull className="h-5 w-5 text-white/35" />
        </div>
    )
}

function HpAdjustmentInput<T extends NpcRow>({ npc, onApply }: { npc: T; onApply: (npc: T, delta: number) => void }) {
    const [value, setValue] = React.useState("")

    return (
        <input
            aria-label={`Ajustar vida de ${npc.source?.name ?? "NPC"}`}
            type="text"
            inputMode="numeric"
            value={value}
            placeholder="+/-"
            onClick={(event) => event.stopPropagation()}
            onChange={(event) => {
                const next = event.target.value.replace(/[^\d-]/g, "").replace(/(?!^)-/g, "")
                setValue(next)
            }}
            onKeyDown={(event) => {
                if (event.key !== "Enter") return
                event.preventDefault()
                event.stopPropagation()
                if (!/^-?\d+$/.test(value)) return
                onApply(npc, Number(value))
                setValue("")
            }}
            className="h-9 w-20 rounded-lg border border-white/10 bg-black/20 px-2 text-center text-sm font-semibold text-white outline-none [appearance:textfield] placeholder:text-white/25 focus:border-emerald-300/40"
        />
    )
}

function TempHpInput<T extends NpcRow>({ npc, isPending, onCommit }: { npc: T; isPending: boolean; onCommit: (npc: T, hpTemp: number) => void }) {
    const hpTemp = npc.hpTemp ?? 0
    const [draft, setDraft] = React.useState(String(hpTemp))

    React.useEffect(() => {
        setDraft(String(hpTemp))
    }, [hpTemp])

    const commit = React.useCallback(() => {
        if (!/^\d+$/.test(draft)) return
        const next = Number(draft)
        if (next === hpTemp) return
        onCommit(npc, next)
    }, [draft, hpTemp, npc, onCommit])

    return (
        <input
            aria-label={`Vida temporária de ${npc.source?.name ?? "NPC"}`}
            type="text"
            inputMode="numeric"
            disabled={isPending}
            value={draft}
            placeholder="Temp"
            onClick={(event) => event.stopPropagation()}
            onChange={(event) => setDraft(event.target.value.replace(/\D/g, ""))}
            onBlur={commit}
            onKeyDown={(event) => {
                if (event.key !== "Enter") return
                event.preventDefault()
                event.stopPropagation()
                commit()
            }}
            className="h-9 w-20 rounded-lg border border-cyan-300/20 bg-cyan-500/10 px-2 text-center text-sm font-semibold text-cyan-50 outline-none [appearance:textfield] placeholder:text-cyan-100/35 focus:border-cyan-200/50 disabled:opacity-50"
        />
    )
}

export function RoomNpcRow<T extends NpcRow>({
    npc,
    duplicateIndex,
    isExpanded,
    isPending,
    onToggle,
    onApplyHpDelta,
    onCommitTempHp,
    editable = true,
    campaign = false,
    onAddToInitiative,
    onRequestRemove,
    details,
    footer,
}: {
    /** Conteúdo extra no topo do painel expandido (ajustes do consumidor). */
    details?: React.ReactNode
    /** Rodapé opcional dentro da borda da linha (ações do consumidor). */
    footer?: React.ReactNode
    npc: T
    duplicateIndex?: number
    isExpanded: boolean
    isPending: boolean
    onToggle: () => void
    onApplyHpDelta: (npc: T, delta: number) => void
    onCommitTempHp: (npc: T, hpTemp: number) => void
    editable?: boolean
    campaign?: boolean
    onAddToInitiative?: (npc: T) => void
    onRequestRemove?: (npc: T) => void
}) {
    const source = npc.source
    const percent = hpPercent(npc.hpCurrent, npc.hpMax)
    const width = `${percent}%`
    const hpColor = getNpcHpBarColor(npc.hpCurrent, npc.hpMax)
    const tempPercent = hpPercent(npc.hpTemp ?? 0, npc.hpMax)

    return (
        <div className="rounded-2xl border border-white/10 bg-black/20">
            <div className="flex flex-wrap items-center gap-3 p-3 text-left transition-colors hover:bg-white/[0.03]">
                <button type="button" onClick={onToggle} className="flex flex-1 min-w-48 items-center gap-3 text-left">
                    <NpcAvatar monster={source} />
                    <div className="min-w-0">
                        <div className="flex min-w-0 items-center gap-2">
                            <motion.span
                                animate={{ rotate: isExpanded ? 90 : 0 }}
                                transition={{ duration: 0.18, ease: "easeOut" }}
                                className="inline-flex h-4 w-4 shrink-0 items-center justify-center text-white/35"
                            >
                                <ChevronRight className="h-4 w-4" />
                            </motion.span>
                            <div className="flex items-center gap-2">
                                <p className="truncate text-sm font-semibold text-white">{source?.name ?? "NPC indisponível"}</p>
                                {duplicateIndex !== undefined && (
                                    <span className="inline-flex h-5 items-center justify-center rounded-full bg-white/10 px-2 text-[10px] font-bold text-white/70">
                                        {duplicateIndex}
                                    </span>
                                )}
                            </div>
                            <span className="rounded-full border border-white/10 bg-white/[0.04] px-2 py-0.5 text-[10px] font-bold uppercase tracking-widest text-white/35">
                                {getSourceLabel(npc.sourceKind)}
                            </span>
                        </div>
                        <div className="mt-2 w-56 shrink-0 max-w-full" data-testid={`npc-hp-bar-track-${npc.id}`}>
                            <div className="mb-1 text-xs font-medium text-white/60">
                                {npc.hpCurrent}/{npc.hpMax} PV
                            </div>
                            <div className="h-1.5 overflow-hidden rounded-full bg-white/10">
                                <div
                                    data-testid={`npc-hp-bar-${npc.id}`}
                                    className="h-full rounded-full transition-all"
                                    style={{ width, backgroundColor: hpColor }}
                                />
                            </div>
                            {(npc.hpTemp ?? 0) > 0 && (
                                <div className="mt-1 h-1 overflow-hidden rounded-full bg-cyan-950/40">
                                    <div
                                        data-testid={`npc-temp-hp-bar-${npc.id}`}
                                        className="h-full rounded-full transition-all"
                                        style={{ width: `${tempPercent}%`, backgroundColor: rarityColors.divine }}
                                    />
                                </div>
                            )}
                        </div>
                    </div>
                </button>

                {editable && <HpAdjustmentInput npc={npc} onApply={onApplyHpDelta} />}
                {editable ? <TempHpInput npc={npc} isPending={isPending} onCommit={onCommitTempHp} /> : <span>{npc.hpTemp} Temp</span>}

                {onAddToInitiative && (
                    <SimpleGlassTooltip content="Adicionar a iniciativa" side="top">
                        <button
                            type="button"
                            aria-label={`Adicionar ${source?.name ?? "NPC"} a iniciativa`}
                            disabled={isPending}
                            onClick={(event) => {
                                event.stopPropagation()
                                onAddToInitiative(npc)
                            }}
                            className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-amber-300/20 bg-amber-500/10 text-amber-200 transition-colors hover:bg-amber-500/20 disabled:opacity-50"
                        >
                            <Swords className="h-4 w-4" />
                        </button>
                    </SimpleGlassTooltip>
                )}

                {onRequestRemove && (
                    <button
                        type="button"
                        aria-label={`Remover ${source?.name ?? "NPC"}`}
                        disabled={isPending}
                        onClick={(event) => {
                            event.stopPropagation()
                            onRequestRemove(npc)
                        }}
                        className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-rose-500/20 bg-rose-500/10 text-rose-300 transition-colors hover:bg-rose-500/20 disabled:opacity-50"
                    >
                        {isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />}
                    </button>
                )}
            </div>

            <AnimatePresence initial={false}>
                {isExpanded && (
                    <motion.div
                        key="preview"
                        initial={{ height: 0, opacity: 0, y: -8 }}
                        animate={{ height: "auto", opacity: 1, y: 0 }}
                        exit={{ height: 0, opacity: 0, y: -8 }}
                        transition={{ duration: 0.2, ease: "easeOut" }}
                        className="overflow-hidden border-t border-white/10"
                    >
                        <div className="space-y-4 p-4">
                            {details}
                            {source ? (
                                <NpcPreview
                                    monster={source}
                                    entityType={npc.sourceKind === "userNpc" ? "NPC" : "Monstro"}
                                    instance={campaign}
                                    hideActionIcons
                                />
                            ) : (
                                <InlineStatus tone="error" message="O NPC ou monstro vinculado não está mais disponível." />
                            )}
                        </div>
                    </motion.div>
                )}
            </AnimatePresence>
            {footer && (
                <div data-npc-row-footer="" className="flex flex-wrap items-center gap-2 border-t border-white/10 px-3 py-2">
                    {footer}
                </div>
            )}
        </div>
    )
}

export function MonsterPickerModal({
    mode,
    useNpcs,
    campaign = false,
    isOpen,
    onClose,
    onSelect,
}: {
    mode: PickerMode | null
    campaign?: boolean
    useNpcs: (
        filters: { search: string; status: "active" },
        options: { enabled: boolean; limit: number },
    ) => ReturnType<typeof import("../api/npcs-queries").useInfiniteNpcs>
    isOpen: boolean
    onClose: () => void
    onSelect: (monster: Monster, sourceKind: PickerMode) => void
}) {
    const [search, setSearch] = React.useState("")
    const sourceKind: PickerMode = mode === "monster" ? "monster" : "userNpc"
    const title = mode === "monster" ? "Catálogo de Monstros" : "Meus NPCs"
    const description =
        mode === "monster" ? "Selecione um monstro do catálogo para adicioná-lo à sala." : "Selecione um NPC da sua conta para adicioná-lo à sala."
    const filters = React.useMemo(() => ({ search, status: "active" as const }), [search])
    const npcsQuery = useNpcs(filters, { enabled: isOpen && mode === "userNpc", limit: 12 })
    const monstersQuery = useInfiniteMonsters(filters, { enabled: isOpen && mode === "monster", limit: 12 })
    const query = mode === "monster" ? monstersQuery : npcsQuery
    const items = query.data?.pages.flatMap((page) => page.items) ?? []

    React.useEffect(() => {
        if (!isOpen) {
            setTimeout(() => setSearch(""), 0)
        }
    }, [isOpen])

    return (
        <GlassModal open={isOpen} onOpenChange={(open) => !open && onClose()}>
            <GlassModalContent size="full" className="max-w-3xl">
                <GlassModalHeader>
                    <GlassModalTitle>{title}</GlassModalTitle>
                    <GlassModalDescription>{campaign ? description.replace("à sala", "à campanha") : description}</GlassModalDescription>
                </GlassModalHeader>

                <div className="mt-5 space-y-4">
                    <SearchInput value={search} onChange={setSearch} isLoading={query.isFetching} placeholder="Buscar por nome..." />
                    <div className="max-h-[56vh] space-y-2 overflow-auto pr-1">
                        {query.isLoading ? (
                            <div className="flex min-h-48 items-center justify-center">
                                <Loader2 className="h-7 w-7 animate-spin text-blue-300" />
                            </div>
                        ) : items.length === 0 ? (
                            <div className="rounded-2xl border border-dashed border-white/10 bg-black/20 p-8 text-center text-sm text-white/50">
                                Nenhum resultado encontrado.
                            </div>
                        ) : (
                            items.map((monster) => (
                                <button
                                    key={monster._id}
                                    type="button"
                                    onClick={() => onSelect(monster, sourceKind)}
                                    className="flex w-full items-center gap-3 rounded-2xl border border-white/10 bg-white/[0.03] p-3 text-left transition-colors hover:bg-white/[0.07]"
                                >
                                    <NpcAvatar monster={monster} />
                                    <div className="min-w-0">
                                        <p className="truncate text-sm font-semibold text-white">{monster.name}</p>
                                        <p className="mt-1 text-xs text-white/45">
                                            CR {monster.challengeRating || "0"} • PV {monster.hitPointsFormula}
                                        </p>
                                    </div>
                                </button>
                            ))
                        )}
                        {items.length > 0 && (
                            <InfiniteScrollSentinel
                                hasNextPage={!!query.hasNextPage}
                                isFetchingNextPage={!!query.isFetchingNextPage}
                                onLoadMore={() => void query.fetchNextPage()}
                            />
                        )}
                    </div>
                </div>
            </GlassModalContent>
        </GlassModal>
    )
}

export function InitialHpModal({
    monster,
    sourceKind,
    isOpen,
    isPending,
    onClose,
    onConfirm,
    campaign = false,
    rollRequest,
}: {
    rollRequest?: React.ComponentProps<typeof HpDicePanel>["rollRequest"]
    campaign?: boolean
    monster: Monster | null
    sourceKind: PickerMode
    isOpen: boolean
    isPending: boolean
    onClose: () => void
    onConfirm: (sourceKind: PickerMode, monster: Monster, hp: number, method?: "average" | "roll" | "manual", animationId?: string) => Promise<void>
}) {
    const [manualHp, setManualHp] = React.useState<number | "">("")

    const staticHp = React.useMemo(() => (monster ? parseStaticHpValue(monster.hitPointsFormula) : null), [monster])
    const average = React.useMemo(() => (monster ? getMonsterHitPointAverage(monster.hitPointsFormula) : null), [monster])

    const parsedDice = React.useMemo(() => {
        if (!monster) return null
        const parsed = parseHpDiceFormula(monster.hitPointsFormula)
        if (!parsed) return null

        if (parsed.modifier === 0 && monster.attributes?.constitution !== undefined) {
            const conMod = Math.floor((monster.attributes.constitution - 10) / 2)
            const numDice = parsed.terms.reduce((acc, term) => acc + term.quantity, 0)
            parsed.modifier = conMod * numDice
        }
        return parsed
    }, [monster])

    React.useEffect(() => {
        if (isOpen && monster) {
            setTimeout(() => {
                if (staticHp !== null) {
                    setManualHp(staticHp)
                } else if (average !== null) {
                    setManualHp(average)
                } else {
                    setManualHp("")
                }
            }, 0)
        }
    }, [isOpen, monster, staticHp, average])

    if (!monster) return null

    return (
        <GlassModal open={isOpen} onOpenChange={(open) => !open && onClose()}>
            <GlassModalContent size="lg">
                <GlassModalHeader>
                    <GlassModalTitle>Definir PV inicial</GlassModalTitle>
                    <GlassModalDescription>
                        Escolha a média ou role os dados de vida para adicionar {monster.name} {campaign ? "à campanha" : "à sala"}.
                    </GlassModalDescription>
                </GlassModalHeader>

                <div className="mt-5 space-y-4">
                    <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-4">
                        <p className="text-sm font-semibold text-white">{monster.name}</p>
                        <p className="mt-1 text-xs text-white/45">Fórmula de PV: {monster.hitPointsFormula}</p>
                    </div>

                    {staticHp !== null && (
                        <button
                            type="button"
                            disabled={isPending}
                            onClick={() => void onConfirm(sourceKind, monster, staticHp, "average")}
                            className="flex w-full items-center justify-between rounded-2xl border border-emerald-300/20 bg-emerald-500/10 p-4 text-left text-emerald-50 transition-colors hover:bg-emerald-500/15 disabled:opacity-50"
                        >
                            <span className="text-sm font-semibold">Valor fixo</span>
                            <span className="text-lg font-black">{staticHp} PV</span>
                        </button>
                    )}

                    {average !== null && staticHp === null && (
                        <button
                            type="button"
                            disabled={isPending}
                            onClick={() => void onConfirm(sourceKind, monster, average, "average")}
                            className="flex w-full items-center justify-between rounded-2xl border border-emerald-300/20 bg-emerald-500/10 p-4 text-left text-emerald-50 transition-colors hover:bg-emerald-500/15 disabled:opacity-50"
                        >
                            <span className="text-sm font-semibold">Usar média</span>
                            <span className="text-lg font-black">{average} PV</span>
                        </button>
                    )}

                    {parsedDice && staticHp === null && (
                        <div className="rounded-2xl border border-white/10 bg-black/10 p-3">
                            <HpDicePanel
                                rollRequest={rollRequest}
                                label={`PV inicial de ${monster.name}`}
                                terms={parsedDice.terms}
                                modifier={parsedDice.modifier}
                                modifierParts={
                                    parsedDice.modifier
                                        ? [{ label: "Constituição (pelos dados de vida)", value: parsedDice.modifier, color: "constitution" }]
                                        : undefined
                                }
                                sourceRef={{ fieldId: "owlbear-npc-hp" }}
                                onRollResolved={(total, result) => {
                                    void onConfirm(sourceKind, monster, Math.max(0, total), "roll", result?.rollId)
                                }}
                            />
                        </div>
                    )}

                    <div className="space-y-3 rounded-2xl border border-white/10 bg-white/[0.03] p-4">
                        <span className="text-sm font-semibold text-white">Manual</span>
                        <div className="flex gap-3">
                            <div className="flex-1">
                                <GlassNumberInput value={manualHp} onChange={setManualHp} placeholder="PV" min={1} allowEmpty />
                            </div>
                            <GlassButton
                                type="button"
                                disabled={isPending || manualHp === ""}
                                onClick={() => {
                                    if (typeof manualHp === "number") {
                                        void onConfirm(sourceKind, monster, Math.max(0, manualHp))
                                    }
                                }}
                            >
                                Definir
                            </GlassButton>
                        </div>
                    </div>
                </div>
            </GlassModalContent>
        </GlassModal>
    )
}

export function RemoveNpcDialog({
    npc,
    isPending,
    onClose,
    onConfirm,
    campaign = false,
}: {
    campaign?: boolean
    npc: NpcRow | null
    isPending: boolean
    onClose: () => void
    onConfirm: () => void
}) {
    return (
        <GlassModal open={npc !== null} onOpenChange={(open) => !open && onClose()}>
            <GlassModalContent size="md">
                <GlassModalHeader>
                    <GlassModalTitle>{campaign ? "Desvincular NPC" : "Remover NPC da sala"}</GlassModalTitle>
                    <GlassModalDescription>
                        {campaign
                            ? "Apenas esta instância será desvinculada da campanha."
                            : "Esta ação remove apenas o vínculo com a sala atual do Owlbear."}
                    </GlassModalDescription>
                </GlassModalHeader>
                <div className="mt-5 rounded-2xl border border-white/10 bg-white/[0.03] p-4 text-sm text-white/75">
                    {npc?.source?.name ?? "NPC indisponível"}
                </div>
                <GlassModalFooter className="mt-6">
                    <GlassButton type="button" variant="ghost" disabled={isPending} onClick={onClose}>
                        Cancelar
                    </GlassButton>
                    <GlassButton type="button" variant="danger" disabled={isPending} onClick={onConfirm}>
                        {isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                        Remover
                    </GlassButton>
                </GlassModalFooter>
            </GlassModalContent>
        </GlassModal>
    )
}

export function AddNpcMenu({ onCreate, onPick }: { onCreate: () => void; onPick: (mode: PickerMode) => void }) {
    return (
        <GlassDropdownMenu>
            <GlassDropdownMenuTrigger asChild>
                <GlassButton type="button" className="gap-2">
                    <Plus className="h-4 w-4" />
                    Adicionar NPC
                </GlassButton>
            </GlassDropdownMenuTrigger>
            <GlassDropdownMenuContent align="end" className="w-56">
                <GlassDropdownMenuItem onSelect={onCreate}>
                    <UserRound className="h-4 w-4" />
                    Criar NPC
                </GlassDropdownMenuItem>
                <GlassDropdownMenuItem onSelect={() => onPick("userNpc")}>
                    <Shield className="h-4 w-4" />
                    Meus NPCs
                </GlassDropdownMenuItem>
                <GlassDropdownMenuItem onSelect={() => onPick("monster")}>
                    <BookOpen className="h-4 w-4" />
                    Catálogo de Monstros
                </GlassDropdownMenuItem>
            </GlassDropdownMenuContent>
        </GlassDropdownMenu>
    )
}
