import { z } from "zod"
import { audioNoticeSchema } from "./contracts"
import { discardedAudio } from "./audio-diagnostics"
import { readAudioStatus, registerShortcut, unregisterShortcut } from "./runtime"
import { isAppFocused, onAppFocus } from "./windows/bridge"

const EVENT = "dndicas-desktop-audio"
/** Com o atalho apertado, a página confere se o aplicativo ainda o vê assim: um aviso perdido não pode deixar a fala aberta. */
const CONFIRM_MS = 1_000
/** Passar de uma janela da mesa a outra deixa todas sem foco por um instante. */
const SETTLE_MS = 300

export type ShortcutRefusal = "conflict" | "failed"
const refusal = z.object({ code: z.literal("conflict") })

// Os comandos do aplicativo podem terminar fora de ordem: um pedido só sai depois do anterior.
let queue: Promise<unknown> = Promise.resolve()

/** Registra a combinação até a função devolvida ser chamada. `changed(false)` também vale para o fim do registro. */
export function holdShortcut(shortcut: string, on: { changed: (held: boolean) => void; ready: () => void; refused: (reason: ShortcutRefusal) => void }) {
    let stopped = false,
        id: number | undefined,
        sequence = 0,
        held = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const set = (next: boolean) => {
        clearTimeout(timer)
        if (next) timer = setTimeout(() => void confirm(), CONFIRM_MS)
        if (held === next) return
        held = next
        on.changed(next)
    }
    async function confirm() {
        const { registration } = await readAudioStatus().catch(() => ({ registration: null }))
        if (!stopped && held) set(registration?.id === id && registration?.held === true)
    }
    const notice = (event: Event) => {
        const { data } = audioNoticeSchema.safeParse((event as CustomEvent<unknown>).detail)
        if (!data || data.id !== id || data.sequence <= sequence) return discardedAudio()
        sequence = data.sequence
        set(data.held)
    }
    window.addEventListener(EVENT, notice)
    queue = queue.then(async () => {
        if (stopped) return
        try {
            id = await registerShortcut(shortcut)
            if (!stopped) on.ready()
        } catch (error) {
            if (!stopped) on.refused(refusal.safeParse(error).success ? "conflict" : "failed")
        }
    })
    return () => {
        if (stopped) return
        stopped = true
        window.removeEventListener(EVENT, notice)
        set(false)
        queue = queue.then(() => (id === undefined ? undefined : unregisterShortcut(id).catch(() => undefined)))
    }
}

/** Acompanha se o Dndicas é o programa em uso, contando as janelas destacadas e as perguntas nativas dele. */
export function watchForeground(changed: (foreground: boolean) => void) {
    let stopped = false
    let timer: ReturnType<typeof setTimeout> | undefined
    async function look() {
        clearTimeout(timer)
        if (isAppFocused()) return changed(true)
        const foreground = await readAudioStatus().then(
            (status) => status.foreground,
            () => false,
        )
        if (stopped) return
        changed(foreground || isAppFocused())
        clearTimeout(timer)
        // Uma pergunta nativa pode dar lugar a outro programa sem que a página perceba.
        if (!isAppFocused()) timer = setTimeout(() => void look(), CONFIRM_MS)
    }
    const moved = () => {
        clearTimeout(timer)
        if (isAppFocused()) changed(true)
        else timer = setTimeout(() => void look(), SETTLE_MS)
    }
    const stop = onAppFocus(moved)
    moved()
    return () => {
        stopped = true
        clearTimeout(timer)
        stop()
    }
}
