import { useEffect, useState, useRef } from "react"
import { DeviceRecovery, interruptedAudio } from "@/features/desktop/audio-diagnostics"
import { mediaError, type session } from "@/features/livekit/client/session"
import type { AudioPreferences } from "../call/audio-preferences"
type Call = ReturnType<typeof session>
type Preferred = Pick<AudioPreferences, "audioinput" | "audiooutput">
export const labels = { audioinput: "Microfone", videoinput: "Câmera", audiooutput: "Saída de áudio" }
const none: Preferred = { audioinput: "", audiooutput: "" }
const isAudio = (kind: MediaDeviceKind): kind is keyof Preferred => kind !== "videoinput"

/** `preferred` é a escolha guardada; o aparelho em uso vem da chamada. Um aparelho desconectado não apaga a escolha. */
export function useCallDevices(
    call: Call | null,
    warn: (s: string) => void,
    mic: boolean,
    video: boolean,
    preferred: Preferred = none,
    save: (choice: Partial<Preferred>) => void = () => {},
) {
    const [devices, set] = useState<MediaDeviceInfo[]>([])
    const [pending, wait] = useState(false)
    const current = useRef(call)
    const [recovery] = useState(() => new DeviceRecovery())
    useEffect(() => {
        current.current = call
        wait(false)
        set([])
        return () => {
            current.current = null
            recovery.settle()
        }
    }, [call, recovery])
    const [revision, refresh] = useState(0)
    // O aparelho em uso vem da chamada, que não avisa quando a troca termina.
    const [, repaint] = useState(0)
    const { audioinput, audiooutput } = preferred
    useEffect(() => {
        if (!call || !navigator.mediaDevices?.enumerateDevices) return
        let active = true,
            seq = 0
        const wanted: Preferred = { audioinput, audiooutput }
        const lost = (kind: MediaDeviceKind) => {
            const next = kind === "audiooutput" ? "O som voltou para a saída do sistema." : "Escolha outro dispositivo."
            warn(`Dispositivo indisponível: ${labels[kind]}. ${next}`)
            if (isAudio(kind)) recovery.lost(kind)
        }
        call.onLost((kind) => {
            if (kind === "audioinput") interruptedAudio()
            lost(kind)
            void list()
        })
        async function list() {
            const request = ++seq
            const stale = () => !active || seq !== request
            try {
                const items = await navigator.mediaDevices.enumerateDevices()
                if (stale() || !call) return
                set(items.filter((d) => d.deviceId))
                for (const kind of Object.keys(labels) as MediaDeviceKind[]) {
                    if (stale()) return
                    if (kind === "audiooutput" && !call.outputSelection) continue
                    const present = (id: string) => items.some((d) => d.kind === kind && d.deviceId === id)
                    const id = call.device(kind)
                    if (id && id !== "default" && !present(id)) {
                        lost(kind)
                        if (kind === "audiooutput") await call.select(kind, "default")
                        else await call.disconnectInput(kind)
                        repaint((n) => n + 1)
                        if (stale()) return
                    }
                    if (!isAudio(kind)) continue
                    // O aparelho preferido voltou. A entrada espera a fala terminar, e escolher não abre o microfone.
                    if (wanted[kind] && wanted[kind] !== call.device(kind) && present(wanted[kind]) && !(kind === "audioinput" && mic)) {
                        await call.select(kind, wanted[kind])
                        repaint((n) => n + 1)
                    }
                    if (items.some((d) => d.kind === kind && d.deviceId)) recovery.recovered(kind)
                }
            } catch {
                if (active) warn("Confira os dispositivos e as permissões no navegador.")
            }
        }
        void list()
        navigator.mediaDevices.addEventListener("devicechange", list)
        return () => {
            active = false
            call.onLost(() => {})
            navigator.mediaDevices.removeEventListener("devicechange", list)
        }
    }, [call, warn, mic, video, revision, audioinput, audiooutput, recovery])
    async function select(kind: MediaDeviceKind, id: string) {
        wait(true)
        warn("")
        try {
            await call?.select(kind, id)
            if (call !== current.current) return
            if (isAudio(kind)) save({ [kind]: id })
            refresh((n) => n + 1)
        } catch (e) {
            if (call === current.current) warn(mediaError(e, labels[kind]))
        } finally {
            if (call === current.current) wait(false)
        }
    }
    return {
        devices,
        select,
        pending,
        outputSelection: call?.outputSelection,
        selected: (kind: MediaDeviceKind) => call?.device(kind),
        /** A escolha guardada está desconectada, e outro aparelho está em uso. */
        away: (kind: MediaDeviceKind) =>
            isAudio(kind) && !!preferred[kind] && devices.some((d) => d.kind === kind) && !devices.some((d) => d.kind === kind && d.deviceId === preferred[kind]),
    }
}
