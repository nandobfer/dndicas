import { Gauge } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import {
    GlassDropdownMenu,
    GlassDropdownMenuContent,
    GlassDropdownMenuLabel,
    GlassDropdownMenuRadioGroup,
    GlassDropdownMenuRadioItem,
    GlassDropdownMenuTrigger,
} from "@/components/ui/glass-dropdown-menu"
import { qualities, qualityLabels, setQuality, useQuality, type Quality } from "../../table/quality"

const hints: Record<Quality, string> = {
    auto: "Conforme o aparelho",
    high: "Nitidez total, desfoques e dados 3D",
    medium: "Menos nitidez, sem desfoques",
    low: "Sem desfoques, dados animados nem mapa em vídeo",
}

/** Qualidade do desenho neste aparelho. Não muda posições, resultados nem o que cada pessoa pode ver. */
export function TableQuality() {
    const { quality, limited } = useQuality()
    return (
        <GlassDropdownMenu>
            <GlassDropdownMenuTrigger asChild>
                <Button size="sm" variant="ghost" aria-label={`Qualidade gráfica · ${qualityLabels[quality]}`}>
                    <Gauge />
                    Qualidade
                </Button>
            </GlassDropdownMenuTrigger>
            <GlassDropdownMenuContent align="end" collisionPadding={8} className="bg-slate-950/90">
                <GlassDropdownMenuLabel>Qualidade gráfica</GlassDropdownMenuLabel>
                <GlassDropdownMenuRadioGroup value={quality} onValueChange={(value) => setQuality(value as Quality)}>
                    {qualities.map((option) => (
                        <GlassDropdownMenuRadioItem key={option} value={option} className="min-h-11">
                            <span className="flex flex-col">
                                {qualityLabels[option]}
                                <span className="text-xs text-slate-400">{hints[option]}</span>
                            </span>
                        </GlassDropdownMenuRadioItem>
                    ))}
                </GlassDropdownMenuRadioGroup>
                {limited && (
                    <p role="status" className="max-w-64 px-2 py-1.5 text-xs text-amber-300">
                        Reduzida agora para poupar a memória do aparelho. Sua escolha volta sozinha.
                    </p>
                )}
            </GlassDropdownMenuContent>
        </GlassDropdownMenu>
    )
}
