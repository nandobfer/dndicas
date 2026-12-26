"use client"

import { useEffect, useMemo, useState } from "react"
import type { PlayDto } from "../play/dto"
import { nextTick, paceScenes, readPacing, type PaceReading } from "../play/pacing"
import { preview, queueOf } from "../play/queue"
import type { PlayState } from "../play/types"
import { clockOffset, usePlay, usePlays, type PlayQueueControl } from "./useCampaignPlay"

/**
 * O ritmo da partida agora (DND-172), contado aqui: nenhum pedido ao servidor sai do relógio. A tela só se refaz quando algum número
 * muda. `null`: sem partida, ou uma que não guardou a linha do tempo.
 */
export function usePlayPacing(dto: PlayDto | null, state: PlayState, offset: number): PaceReading | null {
    const [clock, tick] = useState(() => Date.now())
    const script = dto?.script
    const scenes = useMemo(() => (script ? paceScenes(script.scenes, script.blocks, script.route?.scenes) : []), [script])
    const endedAt = dto?.play.endedAt ?? null
    const { pace, scenes: marks } = state
    const reading = useMemo(() => (pace ? readPacing({ pace, marks, scenes, endedAt }, clock + offset) : null), [pace, marks, scenes, endedAt, clock, offset])
    useEffect(() => {
        const wait = reading && nextTick(reading)
        if (wait === null) return
        // A conta pode ter sido refeita por uma mudança no meio do intervalo: a espera é do que falta dele.
        const timer = setTimeout(() => tick(Date.now()), Math.max(1, reading!.now + wait - (Date.now() + offset)))
        return () => clearTimeout(timer)
    }, [reading, offset])
    const closed = reading?.closed ?? true
    useEffect(() => {
        if (closed) return
        // Com a aba escondida ou o aparelho suspenso, o temporizador atrasa.
        const back = () => document.visibilityState === "visible" && tick(Date.now())
        document.addEventListener("visibilitychange", back)
        return () => document.removeEventListener("visibilitychange", back)
    }, [closed])
    return reading
}

/** O aviso do ritmo da partida em andamento, para o botão do Escudo com a janela fechada. */
export function useOpenPacing(campaignId: string, queue: PlayQueueControl): PaceReading["alert"] {
    const list = usePlays(campaignId)
    const query = usePlay(campaignId, list.data?.open?.id ?? null)
    const play = list.data?.open ? (query.data ?? null) : null
    const offset = clockOffset(query)
    const state = useMemo(() => (play ? preview(play.state, queueOf(queue.queue, play.play.id), offset) : NOTHING), [play, queue.queue, offset])
    return usePlayPacing(play, state, offset)?.alert ?? null
}
const NOTHING: PlayState = { current: { sceneId: null, revision: 0 }, scenes: {}, clues: {}, notes: [] }
