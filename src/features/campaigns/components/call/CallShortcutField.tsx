import { useEffect, useId, useState } from "react"
import { Button } from "@/components/ui/opex/button"
import { DEFAULT_SHORTCUT, shortcutLabel, shortcutOf } from "@/features/desktop/shortcut"
import { useCall } from "./CampaignCallProvider"

const MODIFIERS = ["Control", "Alt", "AltGraph", "Shift", "Meta"]

/** Combinação do atalho global. As teclas só são lidas depois de **Alterar atalho**, com o foco no botão. */
export function CallShortcutField({ disabled }: { disabled?: boolean }) {
    const { audio, setAudio, shortcutState, pauseShortcut } = useCall()
    const [editing, edit] = useState(false),
        [problem, explain] = useState("")
    const label = useId(),
        help = useId()
    // Registrada, a combinação atual não chegaria a esta janela.
    useEffect(() => {
        if (!editing) return
        pauseShortcut(true)
        return () => pauseShortcut(false)
    }, [editing, pauseShortcut])
    const choose = (shortcut: string) => {
        setAudio({ shortcut })
        edit(false)
        explain("")
    }
    const refused = !editing && (shortcutState === "conflict" || shortcutState === "failed")
    return (
        <div role="group" aria-labelledby={label} className="grid gap-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
                <span id={label} className="text-xs font-semibold">
                    Atalho para falar
                </span>
                <kbd className="rounded-md border border-white/15 bg-white/5 px-2 py-1 text-xs">{shortcutLabel(audio.shortcut)}</kbd>
            </div>
            <div className="flex flex-wrap gap-2">
                <Button
                    type="button"
                    size="sm"
                    variant={editing ? "default" : "outline"}
                    disabled={disabled}
                    aria-describedby={help}
                    onClick={() => {
                        edit(true)
                        explain("")
                    }}
                    onBlur={() => edit(false)}
                    onKeyDown={(e) => {
                        if (!editing || e.key === "Tab") return
                        e.preventDefault()
                        e.stopPropagation()
                        if (e.key === "Escape") return edit(false)
                        if (e.repeat || MODIFIERS.includes(e.key)) return
                        const shortcut = shortcutOf(e.nativeEvent)
                        if (shortcut) choose(shortcut)
                        else explain("Use Ctrl ou Alt com outra tecla, ou uma tecla de F1 a F24.")
                    }}
                    // Soltar Espaço ou Enter clicaria no botão de novo.
                    onKeyUp={(e) => editing && e.preventDefault()}
                >
                    {editing ? "Pressione a combinação…" : "Alterar atalho"}
                </Button>
                <Button type="button" size="sm" variant="ghost" disabled={disabled || audio.shortcut === DEFAULT_SHORTCUT} onClick={() => choose(DEFAULT_SHORTCUT)}>
                    Restaurar padrão
                </Button>
            </div>
            <p id={help} role="status" className="text-xs text-muted-foreground">
                {editing ? problem || "Esc cancela." : "Funciona em outros programas enquanto você estiver na chamada."}
            </p>
            {refused && (
                <p role="alert" className="text-xs text-red-300">
                    Este atalho já está em uso ou não está disponível. Escolha outra combinação ou use o botão para falar.
                </p>
            )}
        </div>
    )
}
