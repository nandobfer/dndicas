import mongoose from "mongoose"
import { AccessRole } from "@/features/perfix/server/models"

const users = () => mongoose.connection.collection("users")

/** Contas ativas com `campaigns.play`: avisos e "Ver como" conferem a conta e o perfil reais. */
export async function seedPlayers(ids: readonly string[]) {
    const role = await AccessRole.findOneAndUpdate({ slug: "mesa" }, { $set: { nome: "Mesa", permissoes: ["campaigns.play"], ativo: true } }, { upsert: true, returnDocument: "after" })
    await users().deleteMany({ _id: { $in: ids.map((id) => new mongoose.Types.ObjectId(id)) } })
    await users().insertMany(ids.map((id) => ({ _id: new mongoose.Types.ObjectId(id), username: id, name: "Jogador", email: `${id}@example.com`, status: "active", deleted: false, roles: [String(role!._id)], createdAt: new Date(), updatedAt: new Date() })))
}
export const changeAccount = (id: string, set: Record<string, unknown>) => users().updateOne({ _id: new mongoose.Types.ObjectId(id) }, { $set: set })
