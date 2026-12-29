import { useEffect, useState } from "react"
import { holdShortcut, watchForeground, type ShortcutRefusal } from "@/features/desktop/audio"
import { hasCapability, useDesktop } from "@/features/desktop/runtime"
import type { Transmission } from "../call/transmission"

export type ShortcutState = "off" | "ready" | ShortcutRefusal

/** O que só o aplicativo oferece à chamada: o atalho fora da janela e o silêncio em segundo plano. Na web, nada disso liga. */
export function useDesktopCallAudio({ shortcut, listening, tx }: { shortcut: string | null; /** Ouvir com outro programa em uso. */ listening: boolean; tx: Transmission }) {
    const available = hasCapability("desktop.audio", useDesktop())
    const [state, set] = useState<ShortcutState>("off"),
        [foreground, look] = useState(true)
    const wanted = available ? shortcut : null
    useEffect(() => {
        if (!wanted) return
        const stop = holdShortcut(wanted, {
            changed: (held) => (held ? tx.press("global") : tx.release("global")),
            ready: () => set("ready"),
            refused: set,
        })
        return () => {
            stop()
            set("off")
        }
    }, [wanted, tx])
    const watching = available && !listening
    useEffect(() => {
        if (!watching) return
        const stop = watchForeground(look)
        return () => {
            stop()
            look(true)
        }
    }, [watching])
    return { available, shortcutState: state, silent: watching && !foreground }
}
