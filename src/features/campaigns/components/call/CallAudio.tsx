import { useLayoutEffect, useMemo, useRef } from "react"
import type { RemoteAudioTrack } from "livekit-client"
import type { Person } from "./CampaignCallProvider"
import type { Preferences } from "../../call/preferences"
function Audio({ track, volume, silent, context }: { track: RemoteAudioTrack; volume: number; silent?: boolean; context?: AudioContext }) {
    const ref = useRef<HTMLAudioElement>(null)
    const audible = volume > 0,
        level = silent ? 0 : volume / 100
    // O ganho interno do LiveKit começa em 1. Atenue antes dele, desde o primeiro bloco.
    const gain = useMemo(() => context?.createGain(), [context])
    useLayoutEffect(() => {
        if (gain) gain.gain.value = level
        else track.setVolume(level)
    }, [level, track, gain])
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
/** `silent`: em segundo plano sem escuta. As faixas continuam ligadas, e cada volume volta como estava. */
export function CallAudio({ people, prefs, silent }: { people: Person[]; prefs: Preferences; silent?: boolean }) {
    return (
        <>
            {people.map(({ peer, member }) =>
                !peer.local && peer.audio ? (
                    <Audio key={peer.identity} track={peer.audio} context={peer.audioContext} silent={silent} volume={prefs.volume[member.id] ?? 100} />
                ) : null,
            )}
        </>
    )
}
