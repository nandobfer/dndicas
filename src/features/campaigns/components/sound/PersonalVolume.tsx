import { useId, useState } from "react"
import { ChevronDown, Headphones, Volume2, VolumeX } from "lucide-react"
import { cn } from "@/core/utils"
import { Button } from "@/components/ui/opex/button"
import { kinds, type Kind } from "../../sound/schema"
import type { Personal } from "../../sound/preferences"
import { SliderField, SwitchRow, WindowSection } from "../window"

const labels: Record<Kind, string> = { musica: "Música", ambiente: "Ambiente", efeito: "Efeitos" }

/** `folded` começa recolhido: na janela do mestre, a biblioteca vem primeiro. */
export function PersonalVolume({ value, change, folded = false }: { value: Personal; change: (next: Personal) => void; folded?: boolean }) {
    const body = useId()
    const [open, show] = useState(!folded)
    return (
        <WindowSection
            title="Só para você"
            Icon={Headphones}
            aside={
                folded && (
                    <Button
                        type="button"
                        size="icon"
                        variant="ghost"
                        className="size-8"
                        aria-expanded={open}
                        aria-controls={body}
                        aria-label={open ? "Recolher ajustes só para você" : "Ajustar só para você"}
                        onClick={() => show(!open)}
                    >
                        <ChevronDown className={cn("transition-transform motion-reduce:transition-none", open && "rotate-180")} aria-hidden />
                    </Button>
                )
            }
        >
            <p className="text-xs text-muted-foreground">Vale neste aparelho e não muda o som dos outros.</p>
            <div id={body} hidden={!open} className={cn(open && "space-y-3")}>
                {kinds.map((kind) => {
                    const muted = value.muted[kind]
                    return (
                        <SliderField
                            key={kind}
                            label={labels[kind]}
                            name={`Meu volume: ${labels[kind]}`}
                            value={value.level[kind]}
                            max={100}
                            step={1}
                            format={(level) => (muted ? "Mudo" : `${level}%`)}
                            set={(level) => change({ ...value, level: { ...value.level, [kind]: level }, muted: { ...value.muted, [kind]: false } })}
                        >
                            <Button
                                type="button"
                                size="icon"
                                variant="ghost"
                                className="size-8"
                                aria-pressed={muted}
                                aria-label={`Silenciar ${labels[kind]} só para você`}
                                onClick={() => change({ ...value, muted: { ...value.muted, [kind]: !muted } })}
                            >
                                {muted ? <VolumeX className="text-amber-400" aria-hidden /> : <Volume2 aria-hidden />}
                            </Button>
                        </SliderField>
                    )
                })}
                <SwitchRow
                    label="Abaixar o som quando alguém falar na chamada"
                    hint="Use fones: com caixas de som, o microfone pode captar a música."
                    value={value.duck}
                    set={(duck) => change({ ...value, duck })}
                />
            </div>
        </WindowSection>
    )
}
