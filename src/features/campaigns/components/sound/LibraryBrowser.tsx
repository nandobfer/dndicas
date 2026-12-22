import { useState, type ReactNode } from "react"
import { Play } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { OptionTabs } from "@/components/ui/opex/option-tabs"
import { SearchInput } from "@/components/ui/search-input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/core/ui/select"
import { categories, channels, factoryTracks, kindLabels, type Channel, type Track } from "../../sound/schema"
import { filtering, noFilter, searchTracks, type SoundFilter } from "../../sound/search"
import { clock } from "../../sound/playback"
import type { CampaignSoundState } from "../../hooks/useCampaignSound"

const kindOptions = [
    { value: "all", label: "Todos" },
    { value: "musica", label: "Música" },
    { value: "ambiente", label: "Ambiente" },
] as const

export function TrackRow({ track, playing, children }: { track: Track; playing?: boolean; children: ReactNode }) {
    return (
        <li className={`flex items-center gap-2 rounded-lg border p-2 ${playing ? "border-primary/60 bg-primary/10" : "border-white/10"}`}>
            <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium" title={track.title}>
                    {track.title}
                </p>
                <p className="truncate text-xs text-muted-foreground">
                    {[kindLabels[track.kind], track.scene, clock(track.durationMs), playing && "na mesa"].filter(Boolean).join(" · ")}
                </p>
            </div>
            {children}
        </li>
    )
}
export function PlayButton({ track, sound }: { track: Track; sound: CampaignSoundState }) {
    return (
        <Button
            size="sm"
            variant="secondary"
            aria-label={`Tocar ${track.title} em ${kindLabels[track.kind]}`}
            onClick={() => void sound.command({ action: "play", channel: track.kind as Channel, trackId: track.id })}
        >
            <Play />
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
    const groups = categories
        .map((category) => ({ category, tracks: found.filter((track) => track.category === category) }))
        .filter((group) => group.tracks.length)
    return (
        <div className="grid gap-3">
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
                value={filter.kind === "efeito" ? "all" : filter.kind}
                onChange={(kind) => set((current) => ({ ...current, kind }))}
            />
            <Select value={filter.category} onValueChange={(category) => set((current) => ({ ...current, category }))}>
                <SelectTrigger aria-label="Categoria">
                    <SelectValue />
                </SelectTrigger>
                <SelectContent>
                    <SelectItem value="all">Todas as categorias</SelectItem>
                    {categories.map((category) => (
                        <SelectItem key={category} value={category}>
                            {category}
                        </SelectItem>
                    ))}
                </SelectContent>
            </Select>
            <p role="status" className="text-xs text-muted-foreground">
                {found.length} {found.length === 1 ? "faixa" : "faixas"}
            </p>
            {groups.map(({ category, tracks }) => (
                <section key={category} aria-label={category} className="grid gap-1.5">
                    <h4 className="text-xs font-bold text-muted-foreground">{category}</h4>
                    <ul className="grid gap-1.5">
                        {tracks.map((track) => (
                            <TrackRow key={track.id} track={track} playing={onTable(sound, track.id)}>
                                <PlayButton track={track} sound={sound} />
                            </TrackRow>
                        ))}
                    </ul>
                </section>
            ))}
            {!found.length && (
                <div className="grid justify-items-center gap-2 rounded-lg border border-dashed p-4 text-center text-sm text-muted-foreground">
                    Nenhuma faixa encontrada.
                    {filtering(filter) && (
                        <Button size="sm" variant="outline" onClick={() => (set(noFilter), clear((count) => count + 1))}>
                            Limpar filtros
                        </Button>
                    )}
                </div>
            )}
        </div>
    )
}
