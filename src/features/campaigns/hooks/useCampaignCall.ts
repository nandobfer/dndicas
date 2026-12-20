import { useCallback, useEffect, useRef, useState } from "react"
import { usePushToTalk } from "./usePushToTalk"
import { useCallDevices } from "./useCallDevices"
import { useQueryClient } from "@tanstack/react-query"
import { isAxiosError } from "axios"
import { api, unwrapApi } from "@/lib/api"
import type { ApiResponse } from "@/lib/types/api"
import type { CampaignCallAccess } from "@/features/livekit/types"
import { session, mediaError, type Snapshot } from "@/features/livekit/client/session"
import type { Campaign } from "../types"

export function useCampaignCall(campaign: Campaign) {
    const { id, accessVersion } = campaign
    const client = useQueryClient(),
        user = campaign.me.userId
    const [joined, join] = useState(false),
        [snapshot, set] = useState<Snapshot>(),
        [status, label] = useState(""),
        [error, warn] = useState(""),
        [busy, wait] = useState(false)
    const current = useRef<ReturnType<typeof session> | null>(null)
    const moderation = useRef<AbortController | null>(null)
    const [ptt, setPtt] = useState(false),
        [only, setOnly] = useState(false)
    const me = snapshot?.peers.find((p) => p.local)
    const transmit = useCallback((on: boolean) => {
        const call = current.current
        void call?.microphone(on)?.catch((e) => {
            if (call === current.current) warn(mediaError(e, "microfone"))
        })
    }, [])
    const devices = useCallDevices(me ? current.current : null, warn, !!me?.mic, !!me?.video)
    const hold = usePushToTalk(ptt && !!me && !snapshot?.reconnecting && !devices.pending && !busy, transmit)
    useEffect(() => {
        if (!me?.mic) hold.release()
    }, [me?.mic, hold.release])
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
        setOnly(false)
        setPtt(false)
        roster(new Map())
        warn("")
        wait(false)
        label("Preparando chamada…")
        function fail(message: string) {
            if (signal.aborted) return
            ac.abort()
            join(false)
            set(undefined)
            warn(message)
        }
        const call = (current.current = session(
            signal,
            (s) => {
                set(s)
                label(s.reconnecting ? "Reconectando à chamada…" : "Conectado")
            },
            (reason) => {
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
        ))
        async function start(retry = true): Promise<void> {
            if (!window.isSecureContext) return fail("Abra a campanha por HTTPS para usar a chamada.")
            if (!window.RTCPeerConnection) return fail("Este navegador não oferece suporte a chamadas WebRTC.")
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
        void start().catch(() => fail("Chamada indisponível. Confira seu acesso e tente novamente."))
        return () => {
            ac.abort()
            moderation.current?.abort()
            current.current = null
        }
    }, [id, joined, accessVersion, client, user])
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
            else await call?.toggle(device)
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
            hold.release()
            transmit(false)
            setPtt(!ptt)
        },
        async changeOnly() {
            const call = current.current
            wait(true)
            warn("")
            try {
                await call?.audioOnly(!only)
                if (call === current.current) setOnly(!only)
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
        enter: () => join(true),
        leave: () => {
            join(false)
            set(undefined)
            warn("")
        },
    }
}
