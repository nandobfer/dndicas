import { lazy, Suspense, useEffect, useRef, useState } from "react"
import { Button } from "@/components/ui/opex/button"
import type { TableSession } from "../../table/realtime/session"
import type { Campaign } from "../../types"
import type { Presentation } from "../../media/schema"
import type { useCampaignPresence } from "../../hooks/useCampaignRealtime"
import { useMediaEvent } from "../../hooks/useCampaignMedia"
import { PreparationWindow } from "../table/PreparationWindow"
import { Library } from "./ImageSourcePicker"
const Viewer = lazy(() => import("./MediaViewer").then((m) => ({ default: m.MediaViewer })))
export function MediaWindow({
    campaign,
    room,
    presence,
    place,
}: {
    campaign: Campaign
    room?: TableSession | null
    presence: ReturnType<typeof useCampaignPresence>
    place?: boolean
}) {
    const [open, show] = useState(false),
        [message, set] = useState<Presentation>(),
        seen = useRef(new Set<string>()),
        [badge, mark] = useState(false)
    useMediaEvent(campaign, (e) => {
        if (e.shared && !open && campaign.me.role === "player") mark(true)
    })
    useEffect(() => {
        if (!room) return
        room.media = (m) => {
            if (seen.current.has(m.presentationId)) return
            seen.current.add(m.presentationId)
            set(m)
        }
        return () => {
            room.media = undefined
        }
    }, [room])
    if (room?.observing) return null
    return (
        <>
            <Button
                size="sm"
                onClick={() => {
                    show(true)
                    mark(false)
                }}
            >
                Biblioteca{badge ? " •" : ""}
            </Button>
            <Suspense fallback="Carregando…">
                {open && (
                    <PreparationWindow title="Biblioteca" close={() => show(false)}>
                        <Library
                            campaign={campaign}
                            presence={presence}
                            place={
                                place && campaign.me.role === "owner"
                                    ? (assetId, name, image, framing) => {
                                          if (room?.observing) return
                                          window.dispatchEvent(
                                              new CustomEvent("campaign-place", {
                                                  detail: { id: campaign.id, origin: { kind: "image", assetId, name, framing }, image },
                                              }),
                                          )
                                          show(false)
                                      }
                                    : undefined
                            }
                        />
                    </PreparationWindow>
                )}
                {message && <Viewer key={message.presentationId} campaign={campaign} item={message} close={() => set(undefined)} />}
            </Suspense>
        </>
    )
}
