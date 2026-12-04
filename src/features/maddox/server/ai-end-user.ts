import { aiEndUserOf } from "@/lib/ai/end-user"

/**
 * Usuário final das gerações do Maddox (DND-80, D1): quem enviou, quando a geração responde a uma pessoa (pergunta,
 * conversa, lembrete, trocas do descanso, entrevista, declaração, ajuste de combate, troca de magia, imagem pedida);
 * o dono da campanha nas gerações coletivas (narração, preparação de combate, imagem automática, marco, restauração,
 * NPCs Opex) e no lugar de um Personagem Opex (`opex:<memberId>`), cuja ficha e retrato também ficam com o dono.
 */
export function maddoxEndUser(campaign: { ownerId: string } | null | undefined, actorUserId?: string | null): string | null {
    return aiEndUserOf(actorUserId) ?? aiEndUserOf(campaign?.ownerId ?? null)
}
