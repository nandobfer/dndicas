const root = "/campanhas-maddox"
const detail = (id: string) => `${root}/${encodeURIComponent(id)}`
export const maddoxRoutes = {
    list: () => root,
    detail,
    invite: (token: string) => `${root}/convite/${encodeURIComponent(token)}`,
    game: (id: string) => `${detail(id)}/mesa`,
    journal: (id: string) => `${detail(id)}/diario`,
    interview: (id: string, kind: "cenario" | "personagem") => `${detail(id)}/entrevista/${kind}`,
    opexInterview: (id: string, memberId: string) => `${detail(id)}/entrevista/opex/${encodeURIComponent(memberId)}`,
}
