"use client"

import * as React from "react"

export interface CharacterSheetClientConfig {
    apiBase: string
    scope?: readonly string[]
    draft?: (dirty: boolean) => void
    pendingControl?: (key: string, active: boolean) => void
    adjustHp?: (action: 'damage' | 'heal', amount: number) => Promise<void>
    hpBusy?: boolean
    transport?: typeof fetch
    portrait?: (file: File | null) => Promise<string>
    getHeaders?: () => Record<string, string>
}

const DEFAULT_CONFIG: CharacterSheetClientConfig = {
    apiBase: "/api/character-sheets",
}

const Context = React.createContext(DEFAULT_CONFIG)
export const useSheetConfig = () => React.useContext(Context)
export function CharacterSheetClientProvider({ config, children }: { config: CharacterSheetClientConfig; children: React.ReactNode }) {
    const instance = React.useId()
    const value = React.useMemo(() => (config.scope ? config : { ...config, scope: [config.apiBase, instance] }), [config, instance])
    return <Context.Provider value={value}>{children}</Context.Provider>
}
