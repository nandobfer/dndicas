"use client"

import { ArrowLeft, ClipboardList, FileStack, Globe2, History, Hourglass, Layers, Library, Map as MapIcon, MapPinned, Route, ScanSearch, Shield, Sparkles, Waypoints, type LucideIcon } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import type { PreparationArea } from "../../../world/constants"
import type { PreparationNavigation } from "../preparation-navigation"

const RESOURCES: readonly { area: PreparationArea; label: string; text: string; icon: LucideIcon }[] = [
    { area: "estruturar", label: "Estruturar", text: "A proposta da história, item por item.", icon: Sparkles },
    { area: "linha-do-tempo", label: "Linha do tempo", text: "Capítulos, sessões e marcos do plano.", icon: Route },
    { area: "materiais", label: "Materiais", text: "Livros, anotações e links que você enviou.", icon: FileStack },
    { area: "mundo", label: "Mundo", text: "As fichas de pessoas, lugares, itens e missões.", icon: Globe2 },
    { area: "npcs", label: "NPCs", text: "Quem você controla na mesa.", icon: Shield },
    { area: "mapas", label: "Mapas", text: "Os mapas de batalha da one-shot.", icon: MapIcon },
    { area: "cenas", label: "Cenas", text: "O que aparece na mesa a cada momento.", icon: Layers },
    { area: "biblioteca", label: "Biblioteca", text: "Imagens e arquivos para usar na mesa.", icon: Library },
    { area: "arcos-e-tempo", label: "Arcos e tempo", text: "Arcos, relógios e calendário.", icon: Hourglass },
    { area: "coerencia", label: "Coerência", text: "O que não combina no plano.", icon: ScanSearch },
    { area: "atlas", label: "Atlas", text: "Mapas do mundo com os lugares marcados.", icon: MapPinned },
    { area: "rede", label: "Rede", text: "Como pessoas, lugares e fatos se ligam.", icon: Waypoints },
    { area: "historico", label: "Histórico", text: "O que já aconteceu antes de usar o app.", icon: History },
]

/** `library`: a aventura guardada não tem história vivida para reconstruir. */
export function MoreResources({ navigation, library = false }: { navigation: PreparationNavigation; library?: boolean }) {
    return (
        <section aria-label="Mais recursos" className="space-y-3 pt-4">
            <p className="flex items-center gap-2 text-sm text-white/70">
                <ClipboardList className="size-4 shrink-0 text-primary" aria-hidden /> Nada aqui é obrigatório para jogar a one-shot.
            </p>
            <ul className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,15rem),1fr))] gap-2">
                {RESOURCES.filter(({ area }) => !library || area !== "historico").map(({ area, label, text, icon: Icon }) => (
                    <li key={area}>
                        <button type="button" onClick={() => navigation.go({ area, fromNetwork: false })} className="flex h-full min-h-16 w-full items-start gap-3 rounded-xl border border-white/10 bg-white/[0.03] p-3 text-left outline-none transition-colors hover:border-primary/50 focus-visible:ring-2 focus-visible:ring-primary motion-reduce:transition-none">
                            <Icon className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden />
                            <span className="min-w-0">
                                <span className="block text-sm font-semibold text-white">{label}</span>
                                <span className="block text-xs text-white/60">{text}</span>
                            </span>
                        </button>
                    </li>
                ))}
            </ul>
        </section>
    )
}

/** Numa ferramenta que não tem aba própria, o caminho de volta. */
export function BackToMore({ navigation }: { navigation: PreparationNavigation }) {
    return (
        <Button size="sm" variant="ghost" className="mt-4" onClick={() => navigation.go({ area: "mais-recursos" })}>
            <ArrowLeft aria-hidden /> Mais recursos
        </Button>
    )
}
