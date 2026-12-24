"use client"

import { useState, type ReactNode } from "react"
import { AnimatePresence, motion } from "framer-motion"
import { BookOpen, Check, Crosshair, Eye, MapPin, RefreshCw, X } from "lucide-react"
import { listItem } from "@/components/motion/presets"
import { Button } from "@/components/ui/opex/button"
import { ConfirmDialog } from "@/components/ui/opex/confirm-dialog"
import { OptionTabs } from "@/components/ui/opex/option-tabs"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/core/ui/select"
import { outline } from "../../atlas/tree"
import type { AssemblyReviewDto, AtlasPlaceDto } from "../../atlas/types"
import type { AtlasAssembly } from "../../hooks/useAtlasAssembly"

type Item<K extends AssemblyReviewDto["kind"]> = Extract<AssemblyReviewDto, { kind: K }>
export type PointReview = Item<"point">
export type MapSource = Item<"map">["source"]

const GROUPS = { all: "Tudo", places: "Lugares", maps: "Mapas" } as const
type Group = keyof typeof GROUPS
const groupOf = (item: AssemblyReviewDto): Group => (item.kind === "point" || item.kind === "map" ? "maps" : "places")

const PARENT: Record<Item<"parent">["reason"], string> = {
    ambiguous: "Os textos o situam em mais de um lugar. Onde ele fica?",
    uncertain: "O texto não deixa claro onde ele fica.",
    cycle: "Os textos se contradizem sobre quem fica dentro de quem.",
    unplaced: "Os textos não dizem onde ele fica. Situe-o ou confirme que ele fica no nível principal.",
    manual: "Você o colocou à mão. Os textos sugerem outro lugar.",
    released: "Os textos sugerem outro lugar. Como ele já está liberado, mudar pode alterar o que os jogadores veem.",
}

function explain(item: AssemblyReviewDto): string {
    if (item.kind === "parent") return PARENT[item.reason]
    if (item.kind === "hidden") return "Os jogadores já veem este local num ponto ou numa rota. No atlas ele entra como “Só mestre”, e some para eles até você liberar."
    if (item.kind === "new") return "Este lugar saiu de um mapa, não estava no diário e entrou no nível principal. Confira o nome e onde ele fica."
    if (item.kind === "point") return item.point ? `No mapa de ${item.placeTitle}, a IA leu “${item.read}”, mas sem certeza.` : item.read ? `A IA leu “${item.read}” no mapa de ${item.placeTitle}, sem uma posição segura.` : `A IA não o encontrou no mapa de ${item.placeTitle}.`
    if (item.failure) return item.failure
    return item.name ? `O mapa parece ser de “${item.name}”, que não está no diário. Escolha um lugar ou dispense.` : "A IA não teve certeza de que lugar é este mapa."
}

/** O que a montagem deixou para o mestre decidir (DND-155). Cada decisão vale na hora. */
export function AtlasReview({ items, places, assembly, onShow, onPosition, onSource }: { items: readonly AssemblyReviewDto[]; places: readonly AtlasPlaceDto[]; assembly: AtlasAssembly; onShow: (place: AtlasPlaceDto) => void; onPosition: (item: PointReview) => void; onSource: (source: MapSource) => void }) {
    const [group, setGroup] = useState<Group>("all")
    const [again, ask] = useState<string | null>(null)
    const { busy, decide } = assembly
    const shown = items.filter((item) => group === "all" || groupOf(item) === group)
    const free = outline(places).filter((place) => !place.hasMap)
    const reading = assembly.data?.ai.vision ?? false
    const act = (label: string, icon: ReactNode, onClick: () => void, variant: "default" | "outline" | "ghost" = "outline", name?: string) => (
        <Button size="sm" variant={variant} className="h-auto min-h-8 max-w-full whitespace-normal text-left pointer-coarse:min-h-11" disabled={busy} aria-label={name} onClick={onClick}>
            {icon} {label}
        </Button>
    )
    const actionsOf = (item: AssemblyReviewDto) => {
        const { id, title } = item
        const place = "entryId" in item ? places.find((other) => other.entryId === item.entryId) : undefined
        if (item.kind === "parent")
            return (
                <>
                    {item.options.map((option) => <span key={option.entryId} className="contents">{act(`Fica em ${option.title}`, <Check aria-hidden />, () => void decide({ id, action: "accept", target: option.entryId }), "outline", `${title} fica em ${option.title}`)}</span>)}
                    {place && !place.parentId && act("Fica no nível principal", <Check aria-hidden />, () => void decide({ id, action: "accept", target: null }), "outline", `${title} fica no nível principal`)}
                    {place && act("Mover", <MapPin aria-hidden />, () => onShow(place), "outline", `Mover ${title}`)}
                </>
            )
        if (item.kind === "hidden") return act("Pôr no atlas", <Check aria-hidden />, () => void decide({ id, action: "accept" }), "outline", `Pôr ${title} no atlas`)
        if (item.kind === "new")
            return (
                <>
                    {act("Está certo", <Check aria-hidden />, () => void decide({ id, action: "accept" }), "outline", `${title} está certo`)}
                    {place && act("Abrir", <Eye aria-hidden />, () => onShow(place), "outline", `Abrir ${title}`)}
                </>
            )
        if (item.kind === "point")
            return (
                <>
                    {item.point && act("Confirmar", <Check aria-hidden />, () => void decide({ id, action: "accept" }), "outline", `Confirmar o ponto de ${title}`)}
                    {act(item.point ? "Conferir no mapa" : "Posicionar", <Crosshair aria-hidden />, () => onPosition(item), "outline", `Posicionar ${title}`)}
                </>
            )
        return (
            <>
                {item.failure && reading && act("Ler de novo", <RefreshCw aria-hidden />, () => (item.charged ? ask(id) : void decide({ id, action: "retry" })), "outline", `Ler de novo ${title}`)}
                {!item.failure && item.options.map((option) => <span key={option.entryId} className="contents">{act(`É de ${option.title}`, <Check aria-hidden />, () => void decide({ id, action: "accept", target: option.entryId }), "outline", `O mapa ${title} é de ${option.title}`)}</span>)}
                {!item.failure && free.length > 0 && (
                    <Select value="" disabled={busy} onValueChange={(target) => void decide({ id, action: "accept", target })}>
                        <SelectTrigger aria-label={`De que lugar é o mapa ${title}`} className="h-9 w-full">
                            <SelectValue placeholder="Escolher o lugar…" />
                        </SelectTrigger>
                        <SelectContent>
                            {free.map((other) => (
                                <SelectItem key={other.id} value={other.entryId}>
                                    {other.title}
                                </SelectItem>
                            ))}
                        </SelectContent>
                    </Select>
                )}
                {act("Ver a página", <BookOpen aria-hidden />, () => onSource(item.source), "ghost", `Ver a página de ${title}`)}
            </>
        )
    }
    return (
        <div className="space-y-3 text-sm">
            <OptionTabs size="xs" aria-label="Mostrar para revisar" options={(Object.keys(GROUPS) as Group[]).map((value) => ({ value, label: `${GROUPS[value]} (${value === "all" ? items.length : items.filter((item) => groupOf(item) === value).length})` }))} value={group} onChange={setGroup} />
            {!shown.length && <p className="text-white/60">Nada para revisar aqui.</p>}
            <ul className="space-y-2">
                <AnimatePresence initial={false}>
                    {shown.map((item) => (
                        <motion.li key={item.id} variants={listItem} initial="hidden" animate="visible" exit={{ opacity: 0 }} data-testid="atlas-review-item" className="space-y-2 rounded-xl border border-white/10 bg-white/[0.03] p-2.5">
                            <p className="break-words font-medium text-white">{item.title}</p>
                            <p className="break-words text-xs text-white/70">{explain(item)}</p>
                            <div className="flex flex-wrap gap-1.5">
                                {actionsOf(item)}
                                {item.kind !== "new" && act("Dispensar", <X aria-hidden />, () => void decide({ id: item.id, action: "dismiss" }), "ghost", `Dispensar ${item.title}`)}
                            </div>
                        </motion.li>
                    ))}
                </AnimatePresence>
            </ul>
            <ConfirmDialog open={!!again} onOpenChange={(open) => !open && ask(null)} title="Ler este mapa de novo?" description="A leitura anterior chegou a ser enviada à IA e pode ter sido cobrada. Ler de novo pode gerar outra cobrança." confirmLabel="Ler de novo" pending={busy} onConfirm={() => void decide({ id: again!, action: "retry" }).then((ok) => ok && ask(null))} />
        </div>
    )
}
