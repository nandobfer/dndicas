import { useLayoutEffect, useRef } from "react"
import type { Track } from "livekit-client"
import type { Person } from "./CampaignCallProvider"
import type { Preferences } from "../../call/preferences"
function Audio({ track, volume }: { track: Track; volume: number }) {
    const ref = useRef<HTMLAudioElement>(null)
    useLayoutEffect(() => {
        const el = ref.current!
        track.attach(el)
        return () => {
            track.detach(el)
        }
    }, [track])
    useLayoutEffect(() => {
        const el = ref.current!
        el.volume = volume / 100
        el.muted = volume === 0
    }, [volume, track])
    return <audio autoPlay ref={ref} />
}
export function CallAudio({ people, prefs }: { people: Person[]; prefs: Preferences }) {
    return (
        <>
            {people.map(({ peer, member }) =>
                !peer.local && peer.audio ? <Audio key={peer.identity} track={peer.audio} volume={prefs.volume[member.id] ?? 100} /> : null,
            )}
        </>
    )
}
