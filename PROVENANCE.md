# Provenance

Copied from [LTCook](https://github.com/markur4/LTCook) (MIT) at revision
`530b08378e26817a565d522e0684788bf2c0c139`.

| Here | LTCook source | Changes |
| --- | --- | --- |
| `plugin/skills/design/SKILL.md` | `modules/modes/ltcook-design/skills/design.md` | Skill header added. Managed-session and Paseo directions replaced. |
| `plugin/skills/design/references/design-template.md` | `modules/modes/ltcook-design/templates/DESIGN.md` | None |
| `plugin/skills/design/references/change-scope.md` | `runtime/resources/modes/scope.md` | None |
| `plugin/skills/plan/SKILL.md` | `modules/modes/ltcook-plan/skills/plan.md` | Skill header and the Pass and Task definitions added. Managed-session directions replaced. |
| `plugin/skills/plan/references/plan-template.md` | `modules/modes/ltcook-plan/templates/PLAN.md` | None |
| `plugin/skills/goal/SKILL.md` | `modules/modes/ltcook-goal/skills/goal.md` | Skill header added. Managed-session directions replaced. |
| `plugin/skills/goal/references/goal-template.md` | `modules/modes/ltcook-goal/templates/GOAL.md` | Two references to managed records replaced. |

`src/deliver/seam.ts` is new code. Its outcome names and its rule to authorize
each mutation come from LTCook's `runtime/src/operations/deliver-service.ts`.
