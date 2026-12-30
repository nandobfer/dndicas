import { useState } from "react"

/**
 * O mestre está em "Ver como jogador". A visão de jogador só acaba quando a do mestre volta inteira: até lá, `switching` ainda
 * vale. Uma cena nova também passa por `switching`, e não é simulação.
 */
export function useSimulatedView(room: { observing?: string; switching: boolean } | null | undefined) {
    const [simulating, simulate] = useState(false)
    const player = !!room?.observing || (simulating && !!room?.switching)
    if (player !== simulating) simulate(player)
    return player
}
