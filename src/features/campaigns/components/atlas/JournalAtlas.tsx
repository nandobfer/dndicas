"use client"

import { useCallback, useState } from "react"
import { useViewAs } from "../../hooks/useViewAs"
import { AtlasView, type AtlasSpot } from "./AtlasView"

/** Aba "Atlas" do diário: só leitura, com o que o servidor liberou para este leitor. */
export function JournalAtlas({ campaignId }: { campaignId: string }) {
    const as = useViewAs()
    const [location, setLocation] = useState<AtlasSpot>({ atlas: null, spot: null })
    const go = useCallback((next: Partial<AtlasSpot>) => setLocation((before) => ({ ...before, ...next })), [])
    return <AtlasView campaignId={campaignId} as={as} location={location} onGo={go} />
}
