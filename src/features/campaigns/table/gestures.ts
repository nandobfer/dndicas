export type Gesture = { memberId: string; sceneId: string; version: number; kind: string; sequence: number; at: number }
export const GESTURE_TTL = 1500
export function gestureScope(sceneId: string, version: number) {
    const seen = new Map<string, { sequence: number; at: number; received: number; cancelled?: boolean }>()
    let closed = false
    return {
        accept(g: Gesture, now = Date.now()) {
            if (
                closed ||
                g.sceneId !== sceneId ||
                g.version !== version ||
                !Number.isSafeInteger(g.sequence) ||
                !Number.isFinite(g.at) ||
                g.at > now ||
                now - g.at >= GESTURE_TTL
            )
                return false
            for (const [key, value] of seen) if (now - value.received >= GESTURE_TTL) seen.delete(key)
            const key = JSON.stringify([g.memberId, g.kind]),
                last = seen.get(key)
            if (last && (g.sequence <= last.sequence || g.at < last.at || now - last.received < 50)) return false
            if (!last && seen.size >= 1024) return false
            seen.set(key, { sequence: g.sequence, at: g.at, received: now })
            return true
        },
        cancel(memberId: string, kind: string, sequence?: number, now = Date.now()) {
            // Encerra o gesto, mantendo sequência e limite de frequência até a expiração.
            const key = JSON.stringify([memberId, kind])
            const last = seen.get(key)
            if (sequence !== undefined) {
                if (closed || !Number.isSafeInteger(sequence) || (last && sequence <= last.sequence) || (!last && seen.size >= 1024))
                    return false
                seen.set(key, { sequence, at: now, received: now, cancelled: true })
                return true
            }
            if (!last || last.cancelled) return false
            last.cancelled = true
            return true
        },
        destroy() {
            closed = true
            seen.clear()
        },
    }
}
