import { useEffect, useState, useRef } from "react"
import { mediaError, type session } from "@/features/livekit/client/session"
type Call = ReturnType<typeof session>
export const labels = { audioinput: "Microfone", videoinput: "Câmera", audiooutput: "Saída de áudio" }
export function useCallDevices(call: Call | null, warn: (s: string) => void, mic: boolean, video: boolean) {
    const [devices, set] = useState<MediaDeviceInfo[]>([])
    const [pending, wait] = useState(false)
    const current = useRef(call)
    useEffect(() => {
        current.current = call
        wait(false)
        set([])
        return () => {
            current.current = null
        }
    }, [call])
    const [revision, refresh] = useState(0)
    useEffect(() => {
        if (!call || !navigator.mediaDevices?.enumerateDevices) return
        let active = true,
            seq = 0
        const lost = (kind: MediaDeviceKind) => warn(`Dispositivo indisponível: ${labels[kind]}. Escolha outro dispositivo.`)
        call.onLost(lost)
        async function list() {
            const request = ++seq
            try {
                const items = await navigator.mediaDevices.enumerateDevices()
                if (!active || seq !== request || !call) return
                set(items.filter((d) => d.deviceId))
                for (const kind of Object.keys(labels) as MediaDeviceKind[]) {
                    if (!active || seq !== request) return
                    if (kind === "audiooutput" && !call.outputSelection) continue
                    const id = call.device(kind)
                    if (id && id !== "default" && !items.some((d) => d.kind === kind && d.deviceId === id)) {
                        lost(kind)
                        if (kind === "audiooutput") await call.select(kind, "default")
                        else await call.disconnectInput(kind)
                    }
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
    }, [call, warn, mic, video, revision])
    async function select(kind: MediaDeviceKind, id: string) {
        wait(true)
        warn("")
        try {
            await call?.select(kind, id)
            if (call === current.current) refresh((n) => n + 1)
        } catch (e) {
            if (call === current.current) warn(mediaError(e, labels[kind]))
        } finally {
            if (call === current.current) wait(false)
        }
    }
    return { devices, select, pending, outputSelection: call?.outputSelection, selected: (kind: MediaDeviceKind) => call?.device(kind) }
}
