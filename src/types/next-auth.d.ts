import type { DefaultSession, DefaultUser } from "next-auth"
import type { JWT as DefaultJWT } from "next-auth/jwt"
import type { UserStatus } from "@/features/users/types/user.types"

declare module "next-auth" {
    interface Session {
        user: DefaultSession["user"] & {
            id: string
            username: string | null
            status: UserStatus
        }
    }

    interface User extends DefaultUser {
        username?: string | null
        status?: UserStatus
    }
}

declare module "next-auth/jwt" {
    interface JWT extends DefaultJWT {
        id?: string
        username?: string | null
        status?: UserStatus
        /** Versão das sessões do usuário quando o token foi emitido (DND-79). */
        sessionVersion?: number
        /** Última renovação da sessão (segundos): o prazo e o intervalo de renovação contam a partir dela (DND-79). */
        sessionRenewedAt?: number
        /** Só na sessão isolada do Dndicas Desktop: identifica o login com o Google que a abriu (DND-193). */
        desktopLogin?: string
    }
}
