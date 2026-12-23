import type { Place } from "../floors/schema"

/** O que muda para os jogadores ao publicar uma cena, dito antes de confirmar. */
export function publishText(active: { name: string } | null | undefined, place: Pick<Place, "name" | "floors"> | undefined): string {
    const whole = place && place.floors.length > 1 ? `Todos os andares de “${place.name}” vão juntos para a mesa. ` : ""
    return active ? `${whole}A publicação substituirá “${active.name}” na mesa de todos os participantes.` : `${whole}Esta cena ficará visível para todos os participantes.`
}
