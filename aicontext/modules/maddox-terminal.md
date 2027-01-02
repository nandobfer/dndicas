# Jogar Campanhas Maddox pelo terminal

Em novas confirmações, aguarde a [preparação da aventura](maddox-plan.md) antes de iniciar. Você pode criar o personagem enquanto isso. Se houver pergunta ou falha, o dono pode responder ou retomar no lobby. O terminal pessoal recebe a abertura e o que o grupo já conhece; as consultas ao plano completo são exclusivas do narrador do servidor.

Guia para jogar uma campanha Maddox **sozinho** pelo terminal, com um harness de IA de linha de comando (OpenCode,
Claude Code e similares). A IA do seu terminal é o **mestre** da campanha; você joga o seu personagem. O Maddox do
servidor continua fazendo as entrevistas e jogando os Personagens Opex. Dados, testes, combate e regras são sempre
calculados pelo servidor.

## O que é preciso

- A permissão de jogar Campanhas Maddox (`maddox.play`). Para adicionar Personagens Opex, também `maddox.opex`.
- Um **token MCP pessoal**: gere em **Perfil › Token MCP** (`/profile`). O valor completo aparece uma única vez.
- O Agente Maddox configurado pelo administrador (se você sumir, é ele quem assume a narração).

## Configurar o harness

Endereço: `https://<seu-dndicas>/api/mcp/maddox` (servidor MCP `dndicas-campanhas`, HTTP). O token vai sempre no
cabeçalho `Authorization` — nunca na URL.

**OpenCode** (`opencode.jsonc`):

```jsonc
{
  "mcp": {
    "dndicas-campanhas": {
      "type": "remote",
      "url": "https://<seu-dndicas>/api/mcp/maddox",
      "headers": { "Authorization": "Bearer dndicas_mcp_..." }
    }
  }
}
```

**Claude Code**:

```bash
claude mcp add --transport http dndicas-campanhas https://<seu-dndicas>/api/mcp/maddox --header "Authorization: Bearer dndicas_mcp_..."
```

Peça à IA para começar por `get_started`: ela recebe o guia e a lista das suas campanhas.

## Fluxo

1. **Criar a campanha**: `create_campaign` (nome e rigor). Ela nasce com o mestre no terminal e sem convite. Uma
   campanha criada na web passa para o terminal com `take_master_seat` (só se você for o único humano nela).
2. **Entrevista de cenário**: `start_interview` (kind `scenario`), `send_interview_message` até o Maddox propor a
   síntese, `complete_interview`.
3. **Seu personagem**: `start_interview` (kind `character`); cards de atributos e PV com `roll_ability_scores`,
   `submit_ability_scores`, `roll_hit_points`, `submit_hit_points`; `complete_interview`.
4. **Personagens Opex** (opcional): `add_opex_character` e a entrevista dele (`get_opex_interview`,
   `approve_opex_draft`, `complete_opex_interview`).
5. **Iniciar**: `start_campaign`. A abertura é a primeira tarefa do mestre.
6. **Jogar**: `get_game` (com `waitSeconds` para esperar até 60 s) diz o que fazer em `next`.
   - Como **mestre**: `get_master_task` → ferramentas do narrador (sempre com `campaignId` e `taskId`) →
     `submit_narration`, `answer_question` ou `submit_task_result`.
   - Como **jogador**: `declare_action` ou `pass_turn`, `roll_check`, `talk_to_master`; no combate,
     `get_combat_state` → `combat_action` → `roll_combat_action` → `end_combat_turn`; no descanso,
     `roll_rest_hit_die`, `request_rest_exchange`, `finish_rest_exchange`.
7. **Consultar**: `get_campaign_diary`, `search_campaign_history`, `list_known_npcs`, `get_party`.
8. **Memórias do Maddox**: aprendizados que valem em todas as campanhas com `save_maddox_memory`.

## Regras importantes

- **Só singleplayer**: campanhas com outros jogadores humanos não aparecem no terminal; jogue-as pela web. Uma
  campanha jogada pelo terminal não aceita convites.
- **Lease da tarefa**: o `taskId` vale por 2 minutos e é renovado a cada chamada com ele. Perdeu? Chame
  `get_master_task` de novo.
- **Ausência**: com uma tarefa do mestre aberta e nenhuma chamada sua por 10 minutos, o Maddox do servidor assume a
  campanha. A mesa na web mostra o aviso. Para voltar, use `take_master_seat`.
- **Na web**: a mesa mostra o selo "Mestre: IA de <você> (terminal)", a faixa "Aguardando o mestre (terminal de <você>)"
  e um ícone de terminal ao lado de quem está jogando por ele.
- Ficam só na web: voltar a um turno, reiniciar a campanha e editar a ficha (inclusive a subida de nível do seu
  personagem).
