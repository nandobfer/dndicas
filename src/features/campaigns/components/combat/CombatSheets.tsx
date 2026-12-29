import { createContext, useMemo, useState, type Dispatch, type ReactNode, type SetStateAction } from "react"
import { AnimatePresence, useIsPresent } from "framer-motion"
import { isAway, windowsState } from "@/features/desktop/windows/coordinator"

export type OpenedSheet = {
    id: string
    /** Chave da janela, a mesma com que ela é destacada. */
    window: string
    close: () => void
    /** `waiting`: o combate ainda não confirmou o acesso, e o conteúdo fica escondido. */
    render: (close: () => void, waiting: boolean) => ReactNode
}
type State = {
    keys: readonly string[]
    sheets: ReadonlyMap<string, OpenedSheet>
    /** Sem combate para confirmar o acesso: só estas continuam montadas. */
    kept: ReadonlySet<string> | null
}
const EMPTY: State = { keys: [], sheets: new Map(), kept: new Set() }

const hold = (state: State): State => {
    if (state.kept) return state
    const stays = (key: string) => {
        const sheet = state.sheets.get(key)
        return !!sheet && (isAway(sheet.window) || windowsState().collapsed)
    }
    return { ...state, kept: new Set(state.keys.filter(stays)) }
}

export type SheetsHost = {
    setKeys: Dispatch<SetStateAction<readonly string[]>>
    publish: (sheets: ReadonlyMap<string, OpenedSheet>) => void
    hold: () => void
    /** O combate saiu, por uma cena nova ou outra publicação. */
    leave: () => void
}
export const SheetsHostContext = createContext<SheetsHost | null>(null)
export const SheetKeysContext = createContext<readonly string[]>(EMPTY.keys)

/** Só a ficha fechada pela pessoa sai com animação; a que deixou de ser visível sai na hora. */
function Sheet({ sheet, waiting }: { sheet: OpenedSheet; waiting: boolean }) {
    const present = useIsPresent(),
        [asked, ask] = useState(false)
    if (!present && !asked) return null
    return sheet.render(() => {
        ask(true)
        sheet.close()
    }, waiting)
}

/**
 * Onde as fichas abertas são montadas. Fica acima da cena: publicar remonta o combate, e a ficha destacada, com o que está por
 * salvar, espera pelo combate novo. Com `lost`, a mesa acabou para esta pessoa e nada espera.
 */
export function CombatSheets({ lost = false, children }: { lost?: boolean; children: ReactNode }) {
    const [state, set] = useState(EMPTY)
    if (lost && state !== EMPTY) set(EMPTY)
    const host = useMemo<SheetsHost>(
        () => ({
            setKeys: (next) => set((state) => ({ ...state, keys: typeof next === "function" ? next(state.keys) : next })),
            publish: (sheets) => set((state) => ({ ...state, sheets, kept: null })),
            hold: () => set(hold),
            leave: () =>
                set((state) => {
                    const held = hold(state)
                    return { ...held, keys: held.keys.filter((key) => held.kept!.has(key)) }
                }),
        }),
        [],
    )
    const { keys, sheets, kept } = state
    return (
        <SheetsHostContext.Provider value={host}>
            <SheetKeysContext.Provider value={keys}>{children}</SheetKeysContext.Provider>
            <AnimatePresence>
                {keys.flatMap((key) => {
                    const sheet = sheets.get(key)
                    return sheet && (!kept || kept.has(key)) ? <Sheet key={sheet.id} sheet={sheet} waiting={!!kept} /> : []
                })}
            </AnimatePresence>
        </SheetsHostContext.Provider>
    )
}
