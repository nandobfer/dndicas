import { User } from "@/features/users/models/user"
import { protectedRoute } from "@/features/perfix/server/route"
import { objectId } from "@/features/perfix/schemas"
import { inviteAccount } from "@/features/auth/server/account-invites"
import { DomainError } from "@/lib/api/route"

/**
 * Envia (ou reenvia) o convite por e-mail de uma conta que ainda não definiu a senha (DND-79, módulo Autenticação).
 * Exige `users.create`, como criar a conta. A falha de envio não é erro: volta `{ enviado: false, motivo }`.
 */
export const POST = protectedRoute<{ id: string }>(["users.create"], async (_req, { id }, access) => {
    const user = await User.findOne({ _id: objectId.parse(id), deleted: { $ne: true } }).select({ passwordSetupRequired: 1, status: 1 }).lean()
    if (!user) throw new DomainError(404, "Usuário não encontrado")
    if (user.status !== "active") throw new DomainError(400, "O usuário está inativo: reative-o antes de convidar.")
    if (!user.passwordSetupRequired) throw new DomainError(400, "Este usuário já definiu a senha.")
    return inviteAccount(id, { userId: access.realUserId, name: access.name })
})
