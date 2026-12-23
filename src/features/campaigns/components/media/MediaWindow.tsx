import { lazy, Suspense, useEffect, useRef, useState } from "react"
import { AnimatePresence } from "framer-motion"
import { Library as LibraryIcon } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import type { TableSession } from "../../table/realtime/session"
import type { Campaign } from "../../types"
import type { Presentation } from "../../media/schema"
import type { useCampaignPresence } from "../../hooks/useCampaignRealtime"
import { useMediaEvent } from "../../hooks/useCampaignMedia"
import { requestPlaceToken } from "../../tokens/place-token"
import { PreparationWindow } from "../table/PreparationWindow"
import { LibrarySkeleton } from "../preparation/PreparationSkeletons"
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
        [badge, mark] = useState(false),
        [attention, call] = useState(0)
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
                type="button"
                size="sm"
                aria-haspopup="dialog"
                aria-expanded={open}
                aria-label={badge ? "Biblioteca: material novo" : undefined}
                onClick={() => {
                    show(true)
                    mark(false)
                    call((count) => count + 1)
                }}
            >
                <LibraryIcon aria-hidden />
                Biblioteca{badge ? " •" : ""}
            </Button>
            <AnimatePresence>
                {open && (
                    <PreparationWindow key="library" title="Biblioteca" size="library" attention={attention} close={() => show(false)}>
                        <Suspense fallback={<LibrarySkeleton withToolbar />}>
                            <Library
                                campaign={campaign}
                                presence={presence}
                                place={
                                    place && campaign.me.role === "owner"
                                        ? (assetId, name, image, framing) => {
                                              if (room?.observing) return
                                              requestPlaceToken({ campaignId: campaign.id, origin: { kind: "image", assetId, name, framing }, image })
                                              show(false)
                                          }
                                        : undefined
                                }
                            />
                        </Suspense>
                    </PreparationWindow>
                )}
            </AnimatePresence>
            {/* Sem transição de saída: quando o mestre revoga o acesso, o material some na hora. */}
            <Suspense fallback={null}>
                {message && <Viewer key={message.presentationId} campaign={campaign} item={message} close={() => set(undefined)} />}
            </Suspense>
        </>
    )
}
