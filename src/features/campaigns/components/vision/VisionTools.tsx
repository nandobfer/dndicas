import { useLayoutEffect, useRef, useState } from "react"
import { createPortal } from "react-dom"
import { AnimatePresence } from "framer-motion"
import { ChevronRight, Eye, EyeOff, Lightbulb, LightbulbOff, Sun, Users } from "lucide-react"
import { OptionTabs } from "@/components/ui/opex/option-tabs"
import { Button } from "@/components/ui/opex/button"
import type { Campaign } from "../../types"
import type { Board } from "../../tokens/schema"
import { daylight, type Ambient } from "../../vision/schema"
import { ColorField, DraftFooter, SliderField, SwitchRow, ToolPanel, WindowSection } from "../window"
import { ExplorationSettings } from "./ExplorationSettings"
import { useUpdateHold } from "@/features/desktop/update-activity"

const tones = [
    ["#ffffff", "Neutra"],
    ["#ffd9a0", "Quente"],
    ["#ff9b5c", "Entardecer"],
    ["#9fc4ff", "Luar"],
    ["#8b7bd8", "Mágica"],
] as const

const keep = (draft: Partial<Ambient>, test: (key: keyof Ambient) => boolean) =>
    Object.fromEntries(Object.entries(draft).filter(([key]) => test(key as keyof Ambient))) as Partial<Ambient>
const differs = (draft: Partial<Ambient>, saved: Ambient, key: keyof Ambient) => (draft[key] ?? false) !== (saved[key] ?? false)
/** Só o que difere do salvo. */
const pending = (draft: Partial<Ambient>, saved: Ambient) => keep(draft, (key) => differs(draft, saved, key))

export function VisionTools({
    board,
    campaign,
    host,
    open,
    show,
    add,
    save,
    inspect,
    observe,
}: {
    board: Board
    campaign: Campaign
    /** Área do mapa: o painel abre ao lado da barra de ferramentas. */
    host: HTMLElement | null
    open: boolean
    show: (open: boolean) => void
    add: () => void
    save: (v: Ambient) => Promise<unknown>
    inspect: (id: string) => void
    observe?: (id: string) => void
}) {
    const button = useRef<HTMLButtonElement>(null)
    const close = () => {
        show(false)
        button.current?.focus()
    }
    return (
        <>
            <Button
                ref={button}
                title="Iluminação e visão"
                aria-label="Iluminação e visão"
                variant={open ? "default" : "ghost"}
                aria-pressed={open}
                size="sm"
                onClick={() => show(!open)}
            >
                <Sun />
            </Button>
            {host &&
                createPortal(
                    <AnimatePresence>
                        {open && (
                            <VisionPanel
                                key="vision"
                                {...{ board, campaign, close, save }}
                                add={leave(add)}
                                inspect={leave(inspect)}
                                observe={observe && leave(observe)}
                            />
                        )}
                    </AnimatePresence>,
                    host,
                )}
        </>
    )
    function leave<A extends unknown[]>(run: (...args: A) => void) {
        return (...args: A) => {
            run(...args)
            show(false)
        }
    }
}

function VisionPanel({
    board,
    campaign,
    close,
    add,
    save,
    inspect,
    observe,
}: {
    board: Board
    campaign: Campaign
    close: () => void
    add: () => void
    save: (v: Ambient) => Promise<unknown>
    inspect: (id: string) => void
    observe?: (id: string) => void
}) {
    // Só o que foi mexido fica no rascunho: o resto acompanha o que outra aba ou outra pessoa aplicar.
    const [draft, update] = useState<Partial<Ambient>>({}),
        [busy, wait] = useState(false),
        [error, fail] = useState("")
    const saved = board.vision?.ambient ?? daylight,
        value = { ...saved, ...draft },
        latest = useRef(saved)
    useLayoutEffect(() => {
        latest.current = saved
    }, [saved])
    const dirty = Object.keys(pending(draft, saved)).length > 0
    useUpdateHold("preparation", dirty)
    const set = (patch: Partial<Ambient>) => {
        fail("")
        // Campo que volta ao valor salvo sai do rascunho e acompanha as mudanças dos outros. Durante o envio ele fica:
        // é uma mudança sobre o que está sendo aplicado. Os demais campos não são tocados, para não perder essas mudanças.
        update((now) => (busy ? { ...now, ...patch } : { ...keep(now, (key) => !(key in patch)), ...pending(patch, saved) }))
    }
    async function apply() {
        const sent = draft
        wait(true)
        fail("")
        try {
            await save({ ...saved, ...sent })
            // Mudanças feitas durante o envio continuam no rascunho.
            update((now) => keep(now, (key) => now[key] !== sent[key]))
        } catch {
            fail("Não foi possível aplicar. Tente novamente.")
            // Na recusa, só sai o que foi enviado como mudança e outra pessoa já aplicou igual. O que já estava igual ao salvo
            // no envio, ou mudou depois dele, fica: a mudança que causou a recusa pode ainda não ter chegado aqui.
            update((now) =>
                keep(now, (key) => now[key] !== sent[key] || differs(now, latest.current, key) || !differs(sent, saved, key)),
            )
        } finally {
            wait(false)
        }
    }
    const players = campaign.members.filter((m) => m.role === "player"),
        sources = board.items.filter((t) => t.light?.enabled || t.kind === "character" || t.kind === "npc")
    const waiting = dirty && <p className="text-xs text-muted-foreground">Aplique ou descarte as alterações antes de usar.</p>
    return (
        <ToolPanel
            title="Iluminação e visão"
            Icon={Sun}
            dock="tool"
            close={close}
            footer={
                <DraftFooter
                    dirty={dirty}
                    busy={busy}
                    error={error}
                    discard={() => {
                        update({})
                        fail("")
                    }}
                    apply={() => void apply()}
                />
            }
        >
            <WindowSection title="Luz ambiente" Icon={Sun}>
                <OptionTabs<Ambient["level"]>
                    value={value.level}
                    aria-label="Luz ambiente"
                    options={[
                        { label: "Luz plena", value: "bright" },
                        { label: "Penumbra", value: "dim" },
                        { label: "Escuridão", value: "dark" },
                    ]}
                    onChange={(level) => set({ level })}
                />
                <SliderField
                    label="Intensidade"
                    name="Intensidade da luz ambiente"
                    step={0.01}
                    value={value.intensity}
                    set={(intensity) => set({ intensity })}
                />
                <ColorField label="Cor" name="Cor ambiente" colors={tones} value={value.color} set={(color) => set({ color })} />
            </WindowSection>
            <WindowSection title="Visão dos jogadores" Icon={Eye}>
                <SwitchRow
                    label="Visão compartilhada"
                    hint={value.shared ? "Todos enxergam o que qualquer personagem enxerga." : "Cada jogador enxerga só pelas próprias criaturas."}
                    value={value.shared}
                    set={(shared) => set({ shared })}
                />
                {players.length > 0 ? (
                    <ul className="space-y-1.5">
                        {players.map((m) => {
                            const blind = board.vision?.missing?.includes(m.id)
                            return (
                                <li key={m.id} className="flex min-h-8 flex-wrap items-center gap-x-2 gap-y-1 text-xs">
                                    <span className="mr-auto min-w-0 truncate font-medium">{m.name}</span>
                                    {blind && (
                                        <span className="flex items-center gap-1 text-amber-400">
                                            <EyeOff className="size-3.5" aria-hidden />
                                            {m.name} está sem visão.
                                        </span>
                                    )}
                                    {observe && (
                                        <Button
                                            size="sm"
                                            variant="secondary"
                                            aria-label={`Ver como ${m.name}`}
                                            disabled={dirty}
                                            onClick={() => observe(m.id)}
                                        >
                                            <Eye aria-hidden />
                                            Ver como
                                        </Button>
                                    )}
                                </li>
                            )
                        })}
                    </ul>
                ) : (
                    <p className="flex items-center gap-2 text-xs text-muted-foreground">
                        <Users className="size-4 shrink-0" aria-hidden />
                        Nenhum jogador nesta campanha ainda.
                    </p>
                )}
                {observe && players.length > 0 && waiting}
            </WindowSection>
            <ExplorationSettings value={value} set={set} />
            <WindowSection
                title="Fontes na cena"
                Icon={Lightbulb}
                aside={<span className="text-xs tabular-nums text-muted-foreground">{sources.length || ""}</span>}
            >
                {sources.length ? (
                    <ul className="max-h-60 space-y-1 overflow-y-auto overscroll-contain">
                        {sources.map((t) => (
                            <li key={t.id}>
                                <button
                                    type="button"
                                    disabled={dirty}
                                    className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-xs outline-none transition-colors hover:bg-white/10 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring disabled:opacity-50"
                                    onClick={() => inspect(t.id)}
                                >
                                    {t.light?.enabled ? (
                                        <Lightbulb className="size-4 shrink-0 text-amber-300" aria-label="Luz acesa" />
                                    ) : (
                                        <LightbulbOff className="size-4 shrink-0 text-muted-foreground" aria-label="Sem luz" />
                                    )}
                                    <span className="min-w-0 flex-1">
                                        <span className="block truncate font-medium">{t.name}</span>
                                        <span className="block truncate text-muted-foreground">
                                            {campaign.members.find((m) => m.id === t.responsible)?.name ?? "Mestre"}
                                        </span>
                                    </span>
                                    <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                                </button>
                            </li>
                        ))}
                    </ul>
                ) : (
                    <p className="text-xs text-muted-foreground">Nenhuma luz ou criatura nesta cena.</p>
                )}
                <Button size="sm" variant="secondary" className="w-full" disabled={dirty} onClick={add}>
                    <Lightbulb aria-hidden />
                    Adicionar luz invisível
                </Button>
                {waiting}
            </WindowSection>
        </ToolPanel>
    )
}
