import { useCallback, useState } from "react"
import { z } from "zod"
import { DEFAULT_SHORTCUT, isShortcut } from "@/features/desktop/shortcut"

const device = z.string().max(500).catch("")
// Um valor inválido ou de outra versão não leva os demais junto.
const schema = z.object({
    /** Aparelhos escolhidos, mesmo que estejam desconectados agora. Vazio: o padrão do sistema. */
    audioinput: device,
    audiooutput: device,
    ptt: z.boolean().catch(false),
    only: z.boolean().catch(false),
    global: z.boolean().catch(false),
    shortcut: z.string().refine(isShortcut).catch(DEFAULT_SHORTCUT),
    /** Continuar ouvindo com outro programa em uso. */
    background: z.boolean().catch(true),
})
export type AudioPreferences = z.infer<typeof schema>
export const audioDefaults: AudioPreferences = schema.parse({})

const keyOf = (user: string) => `call:audio:${user}`
export function readAudioPreferences(user: string): AudioPreferences {
    try {
        return schema.parse(JSON.parse(localStorage.getItem(keyOf(user)) ?? ""))
    } catch {
        return audioDefaults
    }
}

/** Valem para a conta neste computador, em todas as campanhas. */
export function useAudioPreferences(user: string) {
    const [audio, set] = useState(() => readAudioPreferences(user))
    const change = useCallback((patch: Partial<AudioPreferences>) => {
        // Outra aba pode ter mudado o resto.
        const saved = { ...readAudioPreferences(user), ...patch }
        try {
            localStorage.setItem(keyOf(user), JSON.stringify(saved))
        } catch {
            /* Navegação privada */
        }
        set((now) => ({ ...now, ...patch }))
    }, [user])
    return { audio, change }
}
