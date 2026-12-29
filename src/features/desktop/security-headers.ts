import { DESKTOP_AUTH_PATH } from "./login-contract"

/** A autorização do desktop não pode ser enquadrada, guardada nem revelar o endereço dela a outro site. Usado em `next.config.ts`. */
export const DESKTOP_AUTH_HEADERS = {
    source: DESKTOP_AUTH_PATH,
    headers: [
        { key: "Content-Security-Policy", value: "frame-ancestors 'none'" },
        { key: "X-Frame-Options", value: "DENY" },
        { key: "Referrer-Policy", value: "same-origin" },
        { key: "Cache-Control", value: "no-store" },
    ],
}
