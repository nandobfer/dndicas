import { useId } from "react"
import { Volume2, VolumeX } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { Slider } from "@/components/ui/opex/slider"
import { Checkbox } from "@/core/ui/checkbox"
import { kinds, type Kind } from "../../sound/schema"
import type { Personal } from "../../sound/preferences"

const labels: Record<Kind, string> = { musica: "Música", ambiente: "Ambiente", efeito: "Efeitos" }

export function PersonalVolume({ value, change }: { value: Personal; change: (next: Personal) => void }) {
    const duck = useId()
    return (
        <section aria-label="Só para você" className="grid gap-2 rounded-xl border border-white/10 bg-black/20 p-3">
            <div>
                <h3 className="text-sm font-semibold">Só para você</h3>
                <p className="text-xs text-muted-foreground">Vale neste aparelho e não muda o som dos outros.</p>
            </div>
            {kinds.map((kind) => {
                const muted = value.muted[kind]
                return (
                    <div key={kind} className="flex items-center gap-2">
                        <Button
                            size="icon"
                            variant="ghost"
                            aria-pressed={muted}
                            aria-label={`Silenciar ${labels[kind]} só para você`}
                            onClick={() => change({ ...value, muted: { ...value.muted, [kind]: !muted } })}
                        >
                            {muted ? <VolumeX className="text-amber-400" /> : <Volume2 />}
                        </Button>
                        <span className="w-20 shrink-0 text-sm">{labels[kind]}</span>
                        <Slider
                            value={value.level[kind]}
                            min={0}
                            max={100}
                            aria-label={`Meu volume: ${labels[kind]}`}
                            formatValue={(level) => `${level}% só para você`}
                            onChange={(level) => change({ ...value, level: { ...value.level, [kind]: level }, muted: { ...value.muted, [kind]: false } })}
                        />
                        <span className="w-10 text-right text-xs tabular-nums">{muted ? "Mudo" : `${value.level[kind]}%`}</span>
                    </div>
                )
            })}
            <div className="flex items-center gap-2">
                <Checkbox id={duck} checked={value.duck} onCheckedChange={(next) => change({ ...value, duck: next })} />
                <label htmlFor={duck} className="text-sm">
                    Abaixar o som quando alguém falar na chamada
                </label>
            </div>
            <p className="text-xs text-muted-foreground">Use fones: com caixas de som, o microfone pode captar a música.</p>
        </section>
    )
}
