import { useState, type ReactNode } from "react"
import { AudioLines, Music2, Play, SearchX, Trees, Zap } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { OptionTabs } from "@/components/ui/opex/option-tabs"
import { SearchInput } from "@/components/ui/search-input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/core/ui/select"
import { channels, factoryTracks, kindLabels, type Channel, type Track } from "../../sound/schema"
import { changeField, changeKind, filtering, libraryCategories, musicOptions, noFilter, searchTracks, type SoundFilter } from "../../sound/search"
import { clock } from "../../sound/playback"
import type { CampaignSoundState } from "../../hooks/useCampaignSound"
import { WindowState } from "../window"

const kindIcons = { musica: Music2, ambiente: Trees, efeito: Zap }
const kindOptions = [
    { value: "all", label: "Todos" },
    { value: "musica", label: "Música" },
    { value: "ambiente", label: "Ambiente" },
] as const
const selectors = [
    ["category", "Categoria", "Todas as categorias"],
    ["situation", "Situação", "Todas as situações"],
    ["emotion", "Emoção", "Todas as emoções"],
    ["intensity", "Intensidade", "Todas as intensidades"],
] as const

export function TrackRow({ track, playing, children }: { track: Track; playing?: boolean; children: ReactNode }) {
    const Icon = playing ? AudioLines : kindIcons[track.kind]
    return (
        <div
            data-playing={playing || undefined}
            className="flex items-center gap-2 rounded-xl border border-white/10 bg-white/5 p-2 transition-colors data-playing:border-primary data-playing:bg-primary/15"
        >
            <Icon className={`size-4 shrink-0 ${playing ? "text-primary" : "text-muted-foreground"}`} aria-hidden />
            <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium" title={track.title}>
                    {track.title}
                </p>
                <p className="text-xs text-muted-foreground">
                    {[kindLabels[track.kind], track.scene, clock(track.durationMs)].filter(Boolean).join(" · ")}
                </p>
                {track.situation && (
                    <p className="text-xs text-muted-foreground">
                        {track.situation} · {track.emotion} · Intensidade {track.intensity?.toLowerCase()}
                    </p>
                )}
                {playing && <p className="text-xs font-semibold text-primary">Na mesa agora</p>}
            </div>
            {children}
        </div>
    )
}
export function PlayButton({ track, sound }: { track: Track; sound: CampaignSoundState }) {
    return (
        <Button
            type="button"
            size="sm"
            variant="secondary"
            aria-label={`Tocar ${track.title} em ${kindLabels[track.kind]}`}
            onClick={() => void sound.command({ action: "play", channel: track.kind as Channel, trackId: track.id })}
        >
            <Play aria-hidden />
            Tocar
        </Button>
    )
}
export const onTable = (sound: CampaignSoundState, id: string) => channels.some((name) => sound.channels?.[name].trackId === id)

/** Acervo de fábrica: igual para todas as campanhas e só para leitura. */
export function LibraryBrowser({ sound }: { sound: CampaignSoundState }) {
    const [filter, set] = useState<SoundFilter>(noFilter),
        [cleared, clear] = useState(0)
    const found = searchTracks(factoryTracks, filter)
    const { kind } = filter
    const categories = libraryCategories[kind]
    const musicFilters = kind !== "ambiente" && !libraryCategories.ambiente.includes(filter.category)
    const groups = categories
        .map((category) => ({ category, tracks: found.filter((track) => track.category === category) }))
        .filter((group) => group.tracks.length)
    return (
        <>
            {/* O campo guarda o texto digitado e o devolveria ao limpar por fora: limpar monta um campo novo. */}
            <SearchInput
                key={cleared}
                aria-label="Buscar no acervo"
                placeholder="Buscar por nome, cenário ou clima…"
                debounceMs={150}
                value={filter.query}
                onChange={(query) => set((current) => ({ ...current, query }))}
            />
            <OptionTabs
                aria-label="Tipo"
                size="xs"
                options={kindOptions}
                value={kind}
                onChange={(value) => set((current) => changeKind(current, value))}
            />
            <div className="grid grid-cols-2 gap-2">
                {selectors.map(([key, label, all]) => {
                    if (key !== "category" && !musicFilters) return null
                    return (
                        <Select key={key} value={filter[key]} onValueChange={(value) => set((current) => changeField(current, key, value))}>
                            <SelectTrigger aria-label={label} className={musicFilters ? "min-w-0" : "col-span-2 min-w-0"}>
                                <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                                <SelectItem value="all">{all}</SelectItem>
                                {(key === "category" ? categories : musicOptions[key]).map((value) => (
                                    <SelectItem key={value} value={value}>{value}</SelectItem>
                                ))}
                            </SelectContent>
                        </Select>
                    )
                })}
            </div>
            <div className="flex items-center justify-between gap-2">
                <p role="status" className="text-xs text-muted-foreground">
                    {found.length} {found.length === 1 ? "faixa" : "faixas"}
                </p>
                {filtering(filter) && (
                    <Button type="button" size="sm" variant="ghost" onClick={() => {
                        set(noFilter)
                        clear((count) => count + 1)
                    }}>
                        Limpar filtros
                    </Button>
                )}
            </div>
            {groups.map(({ category, tracks }) => (
                <section key={category} aria-label={category} className="grid gap-1.5">
                    <h4 className="text-xs font-semibold text-muted-foreground">{category}</h4>
                    <ul className="grid gap-1.5">
                        {tracks.map((track) => (
                            <li key={track.id} className="min-w-0">
                                <TrackRow track={track} playing={onTable(sound, track.id)}>
                                    <PlayButton track={track} sound={sound} />
                                </TrackRow>
                            </li>
                        ))}
                    </ul>
                </section>
            ))}
            <WindowState
                empty={
                    !found.length && {
                        icon: SearchX,
                        title: "Nenhuma faixa encontrada",
                    }
                }
            />
        </>
    )
}
