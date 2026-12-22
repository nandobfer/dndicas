import { useState } from "react"
import { createPortal } from "react-dom"
import { Sun } from "lucide-react"
import { OptionTabs } from "@/components/ui/opex/option-tabs"
import { Button } from "@/components/ui/opex/button"
import type { Campaign } from "../../types"
import type { Board } from "../../tokens/schema"
import { daylight, type Ambient } from "../../vision/schema"
import { Toggle } from "./TokenLightSettings"
import { ExplorationSettings } from "./ExplorationSettings"
export function VisionTools({
    board,
    campaign,
    add,
    save,
    inspect,
    observe,
}: {
    board: Board
    campaign: Campaign
    add: () => void
    save: (v: Ambient) => void
    inspect: (id: string) => void
    observe?: (id: string) => void
}) {
    const [open, show] = useState(false),
        [v, set] = useState(daylight)
    const close = () => show(false)
    return (
        <>
            <Button
                title="Iluminação e visão"
                aria-label="Iluminação e visão"
                variant="ghost"
                size="sm"
                onClick={() => {
                    set(board.vision?.ambient ?? daylight)
                    show(!open)
                }}
            >
                <Sun />
            </Button>
            {open &&
                createPortal(
                    <section
                        aria-label="Iluminação e visão"
                        data-table-tool-panel
                        className="fixed left-16 top-[max(4rem,env(safe-area-inset-top))] z-[1000] max-h-[calc(100dvh-6rem-env(safe-area-inset-bottom))] w-[min(22rem,calc(100vw-5rem))] touch-pan-y space-y-3 overflow-y-auto overscroll-contain rounded-2xl border border-white/20 bg-background/95 p-4 text-sm text-foreground shadow-xl backdrop-blur-xl"
                        onClick={(e) => e.stopPropagation()}
                    >
                        <h3 className="font-semibold">Iluminação e visão</h3>
                        <OptionTabs<Ambient["level"]>
                            size="sm"
                            value={v.level}
                            aria-label="Luz ambiente"
                            options={[
                                { label: "Luz plena", value: "bright" },
                                { label: "Penumbra", value: "dim" },
                                { label: "Escuridão", value: "dark" },
                            ]}
                            onChange={(level) => {
                                if (level && !Array.isArray(level)) set({ ...v, level })
                            }}
                        />
                        <label className="flex items-center gap-2">
                            Intensidade
                            <input
                                type="range"
                                min={0}
                                max={1}
                                step={0.01}
                                value={v.intensity}
                                onChange={(e) => set({ ...v, intensity: +e.target.value })}
                            />
                            <input
                                type="color"
                                aria-label="Cor ambiente"
                                value={v.color}
                                onChange={(e) => set({ ...v, color: e.target.value })}
                            />
                        </label>
                        <Toggle
                            label={v.shared ? "Visão compartilhada" : "Visão individual"}
                            value={v.shared}
                            set={(shared) => set({ ...v, shared })}
                        />
                        <ExplorationSettings value={v} set={set} />
                        <div className="flex gap-2">
                            <Button
                                onClick={() => {
                                    save(v)
                                    close()
                                }}
                            >
                                Aplicar
                            </Button>
                            <Button variant="secondary" onClick={close}>
                                Cancelar
                            </Button>
                        </div>
                        <Button
                            variant="secondary"
                            onClick={() => {
                                add()
                                close()
                            }}
                        >
                            Adicionar luz invisível
                        </Button>
                        {campaign.members
                            .filter((m) => m.role === "player")
                            .map((m) => (
                                <div key={m.id}>
                                    {observe && (
                                        <Button
                                            size="sm"
                                            variant="outline"
                                            onClick={() => {
                                                observe(m.id)
                                                close()
                                            }}
                                        >
                                            Ver como {m.name}
                                        </Button>
                                    )}
                                    {board.vision?.missing?.includes(m.id) && <p className="text-amber-500">{m.name} está sem visão.</p>}
                                </div>
                            ))}
                        <h4>Fontes na cena</h4>
                        {board.items
                            .filter((t) => t.light?.enabled || t.kind === "character" || t.kind === "npc")
                            .map((t) => (
                                <Button
                                    key={t.id}
                                    className="flex w-full justify-start"
                                    variant="ghost"
                                    onClick={() => {
                                        inspect(t.id)
                                        close()
                                    }}
                                >
                                    {t.light?.enabled && <Sun />}
                                    {t.name} · {campaign.members.find((m) => m.id === t.responsible)?.name ?? "Mestre"}
                                </Button>
                            ))}
                    </section>,
                    document.body,
                )}
        </>
    )
}
