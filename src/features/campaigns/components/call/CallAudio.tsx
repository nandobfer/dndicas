import { useLayoutEffect, useRef } from "react"
import type { RemoteAudioTrack } from "livekit-client"
import type { Person } from "./CampaignCallProvider"
import type { Preferences } from "../../call/preferences"
function Audio({ track, volume }: { track: RemoteAudioTrack; volume: number }) {
    const ref = useRef<HTMLAudioElement>(null)
    const audible = volume > 0
    // O SDK guarda o ganho e o reaplica ao anexar ou reconstruir o grafo de áudio.
    useLayoutEffect(() => {
        track.setVolume(volume / 100)
    }, [volume, track])
    useLayoutEffect(() => {
        // Um novo GainNode começa em 1 e só chega a zero gradualmente no LiveKit.
        if (!audible) return
        const el = ref.current!
        track.attach(el)
        return () => {
            track.detach(el)
        }
    }, [track, audible])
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
