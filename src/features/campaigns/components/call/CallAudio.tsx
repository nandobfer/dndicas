import { useLayoutEffect, useMemo, useRef } from "react"
import type { RemoteAudioTrack } from "livekit-client"
import type { Person } from "./CampaignCallProvider"
import type { Preferences } from "../../call/preferences"
function Audio({ track, volume, context }: { track: RemoteAudioTrack; volume: number; context?: AudioContext }) {
    const ref = useRef<HTMLAudioElement>(null)
    const audible = volume > 0
    // O ganho interno do LiveKit começa em 1. Atenue antes dele, desde o primeiro bloco.
    const gain = useMemo(() => context?.createGain(), [context])
    useLayoutEffect(() => {
        if (gain) gain.gain.value = volume / 100
        else track.setVolume(volume / 100)
    }, [volume, track, gain])
    useLayoutEffect(() => {
        if (!audible) return
        const el = ref.current!
        if (gain) track.setWebAudioPlugins([gain])
        track.attach(el)
        return () => {
            track.detach(el)
            if (gain) track.setWebAudioPlugins([])
        }
    }, [track, audible, gain])
    return <audio autoPlay ref={ref} />
}
export function CallAudio({ people, prefs }: { people: Person[]; prefs: Preferences }) {
    return (
        <>
            {people.map(({ peer, member }) =>
                !peer.local && peer.audio ? (
                    <Audio key={peer.identity} track={peer.audio} context={peer.audioContext} volume={prefs.volume[member.id] ?? 100} />
                ) : null,
            )}
        </>
    )
}
