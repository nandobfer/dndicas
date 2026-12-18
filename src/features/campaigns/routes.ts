const root = "/campanhas"
const detail = (id: string) => `${root}/${encodeURIComponent(id)}`
export const campaignRoutes = {
    list: () => root,
    detail,
    invite: (token: string) => `${root}/convite/${encodeURIComponent(token)}`,
}
