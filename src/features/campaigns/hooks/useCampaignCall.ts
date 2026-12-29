import { useCallback, useEffect, useRef, useState } from "react"
import { usePushToTalk } from "./usePushToTalk"
import { useCallDevices } from "./useCallDevices"
import { useDesktopCallAudio } from "./useDesktopCallAudio"
import { useAudioPreferences } from "../call/audio-preferences"
import { Transmission } from "../call/transmission"
import { useQueryClient } from "@tanstack/react-query"
import { useTelemetry } from "@nandobfer/integracoes/telemetria/react"
import type { TelemetryInteraction } from "@nandobfer/integracoes/telemetria/browser"
import { isAxiosError } from "axios"
import { api, unwrapApi } from "@/lib/api"
import type { ApiResponse } from "@/lib/types/api"
import type { CampaignCallAccess } from "@/features/livekit/types"
import { session, mediaError, type Snapshot } from "@/features/livekit/client/session"
import type { TelemetryOperation } from "@/features/telemetry/catalog"
import type { Campaign } from "../types"
import { useUpdateHold } from "@/features/desktop/update-activity"

export function useCampaignCall(campaign: Campaign) {
    const { id, accessVersion } = campaign
    const client = useQueryClient(),
        user = campaign.me.userId
    const [joined, join] = useState(false),
        [snapshot, set] = useState<Snapshot>(),
        [status, label] = useState(""),
        [error, warn] = useState(""),
        [busy, wait] = useState(false)
    // Entrar, conversar, reconectar e revalidar o acesso: tudo é chamada até a pessoa sair.
    useUpdateHold("call", joined)
    const current = useRef<ReturnType<typeof session> | null>(null)
    const moderation = useRef<AbortController | null>(null)
    // Medição (DND-108). Fica fora do efeito da chamada: revalidar o acesso reabre a conexão, mas não é outra entrada.
    const telemetry = useTelemetry<TelemetryOperation>(),
        entering = useRef<TelemetryInteraction>(undefined),
        recovering = useRef<TelemetryInteraction>(undefined)
    useEffect(() => {
        if (!joined) return
        return () => {
            entering.current?.cancel()
            recovering.current?.cancel()
            entering.current = recovering.current = undefined
        }
    }, [joined])
    const { audio, change: setAudio } = useAudioPreferences(user)
    const { ptt, only } = audio
    const onlyNow = useRef(only)
    useEffect(() => void (onlyNow.current = only), [only])
    const me = snapshot?.peers.find((p) => p.local),
        ready = !!me && !snapshot?.reconnecting
    const [silenced, silence] = useState(false),
        [wanted, want] = useState(false),
        [paused, pauseShortcut] = useState(false),
        [sharing, share] = useState(false)
    const opening = useRef<Promise<void>>(undefined),
        interrupt = useRef(() => {})
    const transmit = useCallback((on: boolean) => {
        const call = current.current
        want(on)
        opening.current = call?.microphone(on)?.catch((e) => {
            if (call !== current.current) return
            interrupt.current()
            warn(mediaError(e, "microfone"))
        })
    }, [])
    const [tx] = useState(() => new Transmission(transmit))
    useEffect(() => void (interrupt.current = () => tx.interrupt()), [tx])
    useEffect(() => tx.configure(ready, ptt), [tx, ready, ptt])
    useEffect(() => () => tx.interrupt(), [tx])
    const devices = useCallDevices(me ? current.current : null, warn, !!me?.mic, !!me?.video, audio, setAudio)
    const hold = usePushToTalk(ptt && ready, tx)
    const desktop = useDesktopCallAudio({
        shortcut: ready && ptt && audio.global && !paused ? audio.shortcut : null,
        listening: !joined || audio.background,
        tx,
    })
    const [names, roster] = useState(new Map<string, string>())
    const members = campaign.members.map((m) => m.id).join(",")
    const missing = snapshot?.peers
        .filter((p) => !p.local && !names.has(p.identity))
        .map((p) => p.identity)
        .sort()
        .join(",")
    useEffect(() => {
        if (!joined) return
        const ac = new AbortController(),
            { signal } = ac
        set(undefined)
        share(false)
        roster(new Map())
        warn("")
        wait(false)
        label("Preparando chamada…")
        /** `cause`: erro capturado ou categoria. Sem causa, foi escolha de alguém ou regra da chamada. */
        function fail(message: string, cause?: unknown) {
            if (signal.aborted) return
            if (cause) entering.current?.error(cause)
            ac.abort()
            join(false)
            set(undefined)
            warn(message)
        }
        const call = (current.current = session(
            signal,
            (s) => {
                entering.current?.ok()
                if (s.reconnecting) recovering.current ??= telemetry.start("campaigns.call.reconnect")
                else {
                    recovering.current?.ok()
                    recovering.current = undefined
                }
                set(s)
                label(s.reconnecting ? "Reconectando à chamada…" : "Conectado")
            },
            (reason) => {
                if (reason === "lost") (recovering.current ?? telemetry.start("campaigns.call.reconnect")).error("network")
                if (reason === "removed") {
                    set(undefined)
                    label("Revalidando acesso…")
                    void client.invalidateQueries({ queryKey: ["campaigns", user, id], exact: true })
                    const timer = setTimeout(() => fail("Conexão encerrada. Confira seu acesso e tente novamente."), 5000)
                    signal.addEventListener("abort", () => clearTimeout(timer), { once: true })
                    return
                }
                fail(reason === "duplicate" ? "Chamada aberta em outra aba ou dispositivo." : "Conexão encerrada. Tente novamente.")
            },
            () => tx.interrupt(),
        ))
        if (onlyNow.current) void call.audioOnly(true)
        async function start(retry = true): Promise<void> {
            if (!window.isSecureContext) return fail("Abra a campanha por HTTPS para usar a chamada.", "validation")
            if (!window.RTCPeerConnection) return fail("Este navegador não oferece suporte a chamadas WebRTC.", "validation")
            const response = await api.post<ApiResponse<CampaignCallAccess>>(`/campaigns/${id}/call/access`, { accessVersion }, { signal })
            const g = unwrapApi(response.data)
            if (signal.aborted) return
            roster(new Map(g.participants.map((p) => [p.identity, p.memberId])))
            label("Conectando…")
            try {
                await call.connect(g)
            } catch (e) {
                if (retry && !signal.aborted && Date.parse(g.expiresAt) <= Date.now()) return start(false)
                throw e
            }
        }
        window.addEventListener("pagehide", () => fail("Chamada encerrada."), { signal })
        // A rota responde com status; o que não tem status falhou no transporte da chamada.
        void start().catch((e) => fail("Chamada indisponível. Confira seu acesso e tente novamente.", isAxiosError(e) ? e : "network"))
        return () => {
            ac.abort()
            moderation.current?.abort()
            current.current = null
        }
    }, [id, joined, accessVersion, client, user, telemetry, tx])
    useEffect(() => {
        if (!joined || !missing) return
        const ac = new AbortController()
        let timer: ReturnType<typeof setTimeout> | undefined
        let delay = 1000
        async function refresh() {
            try {
                const { data } = await api.get<ApiResponse<CampaignCallAccess["participants"]>>(`/campaigns/${id}/call/access`, {
                    signal: ac.signal,
                    timeout: 10000,
                })
                if (ac.signal.aborted) return
                const next = new Map(unwrapApi(data).map((p) => [p.identity, p.memberId]))
                roster(next)
                if (missing?.split(",").every((identity) => next.has(identity))) return
            } catch (e) {
                if (!ac.signal.aborted && isAxiosError(e) && [401, 403, 404].includes(e.response?.status ?? 0)) {
                    join(false)
                    set(undefined)
                    warn("Confira seu acesso à campanha antes de entrar novamente.")
                    return
                }
                // Uma atualização do lobby pode chegar antes da associação de mídia.
            }
            if (!ac.signal.aborted) {
                timer = setTimeout(refresh, delay)
                delay = Math.min(delay * 2, 15000)
            }
        }
        void refresh()
        return () => {
            ac.abort()
            clearTimeout(timer)
        }
    }, [members, id, joined, accessVersion, missing])
    async function toggle(device: "microfone" | "câmera" | "áudio") {
        const call = current.current
        wait(true)
        warn("")
        try {
            if (device === "áudio") await call?.listen()
            else if (device === "câmera") await call?.toggleCamera()
            else {
                // Com a fonte calada pelo sistema, o microfone pedido ainda não está no ar, e o clique desiste dele.
                const on = !me?.mic && !wanted
                if (on) silence(false)
                tx.open(on)
                await opening.current
            }
        } catch (e) {
            if (call === current.current) warn(mediaError(e, device))
        } finally {
            if (call === current.current) wait(false)
        }
    }
    return {
        me,
        devices,
        ptt,
        hold,
        only,
        changePtt() {
            tx.interrupt()
            setAudio({ ptt: !ptt })
        },
        audio,
        setAudio,
        /** Pediu para falar, e o microfone ainda não está no ar. */
        opening: wanted && !me?.mic,
        silenced,
        /** Mudo pedido pela pessoa: nenhum atalho fala enquanto ele valer. */
        changeSilenced(on: boolean) {
            tx.mute(on)
            silence(on)
        },
        /** O aplicativo aceita atalho global e sabe quando está em segundo plano. */
        native: desktop.available,
        shortcutState: desktop.shortcutState,
        silent: desktop.silent,
        pauseShortcut,
        sharing,
        async changeSharing() {
            const call = current.current
            share(true)
            warn("")
            try {
                await call?.share(!me?.screen)
            } catch {
                if (call === current.current) warn("Não foi possível compartilhar a tela. Tente novamente.")
            } finally {
                if (call === current.current) share(false)
            }
        },
        async changeOnly() {
            const call = current.current
            wait(true)
            warn("")
            try {
                await call?.audioOnly(!only)
                if (call === current.current) setAudio({ only: !only })
            } catch {
                if (call === current.current) warn("Não foi possível alterar o modo de vídeo.")
            } finally {
                if (call === current.current) wait(false)
            }
        },
        async mute(memberId: string) {
            if (moderation.current) return
            const ac = new AbortController()
            moderation.current = ac
            warn("")
            try {
                await api.post(`/campaigns/${id}/call/mute`, { memberId, accessVersion }, { signal: ac.signal, timeout: 15000 })
            } catch {
                if (!ac.signal.aborted) warn("Não foi possível silenciar. Confira se a pessoa ainda está na chamada e tente novamente.")
            } finally {
                moderation.current = null
            }
        },
        snapshot,
        joined,
        status,
        error,
        busy,
        toggle,
        names,
        enter: () => {
            entering.current = telemetry.start("campaigns.call.join")
            // O mudo vale até a pessoa tirar: renovar o acesso passa pelo efeito da chamada, mas não por aqui.
            silence(false)
            tx.mute(false)
            join(true)
        },
        leave: () => {
            join(false)
            set(undefined)
            warn("")
        },
    }
}
