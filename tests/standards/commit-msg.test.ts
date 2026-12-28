import { describe, expect, it } from 'vitest'
// @ts-expect-error plain .mjs script, no types
import { checkCommitMessage } from '../../scripts/commit-msg.mjs'

const expectTaken = (m: string, c?: string) => expect(checkCommitMessage(m, c), m).toBeNull()
const expectRefused = (m: string, c?: string) => expect(checkCommitMessage(m, c), m).toEqual(expect.any(String))
const SCISSORS = '# ------------------------ >8 ------------------------'

describe('commit-msg hook', () => {
  it('takes the spec examples as one-line headers', () => {
    expectTaken('feat: allow provided config object to extend other configs\n')
    expectTaken('feat!: send an email to the customer when a product is shipped\n')
    expectTaken('feat(api)!: send an email to the customer when a product is shipped\n')
    expectTaken('docs: correct spelling of CHANGELOG\n')
    expectTaken('feat(lang): add Polish language\n')
    expectTaken('fix: prevent racing of requests\n')
    expectTaken('revert: let us never again speak of the noodle incident\n')
  })
  it('takes scopes, unicode and what an editor leaves behind', () => {
    expectTaken('fix(поле): тримати деталь\n')
    expectTaken('feat(a/b): x\n')
    expectTaken('feat(a,b-c.d_e): x\n')
    expectTaken('feat: 😀')
    expectTaken('feat: x')
    expectTaken('feat: x\n\n\n')
    expectTaken('feat: x \n')
    expectTaken('feat: x\r\n')
    expectTaken('feat: x\r\n\r\n# comment\r\n')
    expectTaken('docs: x\n# Please enter the commit message\n#\tmodified:   src/a.ts\n')
    expectTaken(`ci: x\n${SCISSORS}\n# Do not modify or remove the line above.\ndiff --git a/x b/x\n+body\n`)
    expectTaken(`ci: x\n${SCISSORS}\nleft over\n`)
    expectTaken('feat: x\n; comment\n', ';')
  })
  it('lets the subjects git writes through, one line each', () => {
    expectTaken("Merge branch 'main' into feat/x\n")
    expectTaken("Merge branch 'main'\n")
    expectTaken("Merge remote-tracking branch 'origin/main'\n")
    expectTaken("Merge tag 'v1.0'\n")
    expectTaken('Merge pull request #68 from org/feat/x\n')
    expectTaken('Revert "feat: add a part"\n')
    expectTaken('Revert "feat: add a part"\n\nThis reverts commit 0123abc.\n')
    expectTaken('Reapply "feat: add a part"\n\nThis reverts commit 0123456789abcdef0123456789abcdef01234567.\n')
    expectTaken('fixup! feat: add a part\n')
  })
  it('rejects a body and trailers, however they are dressed', () => {
    expectRefused('feat: add a part\n\nlonger text\n')
    expectRefused('feat: add a part\n\nCo-Authored-By: Claude <noreply@anthropic.com>\n')
    expectRefused('feat: add a part\n\nSigned-off-by: someone <a@b.c>\n')
    expectRefused('feat: x\r\n\r\nCo-Authored-By: y\r\n')
    expectRefused('feat: x\n\n# Co-Authored-By: y <y@z>\n')
    expectRefused('ci: x\ndiff --git a/x b/x\nCo-Authored-By: y\n')
    expectRefused('feat: y\n#body\n', ';')
    expectRefused('Merge stuff\n\nCo-Authored-By: x\n')
    expectRefused("Merge branch 'main'\n\nCo-Authored-By: x\n")
    expectRefused('Merge whatever I want\n')
    expectRefused('Merge \n')
    expectRefused('fixup! x\n\nCo-Authored-By: y\n')
    expectRefused('amend! x\n\nbody\n')
    expectRefused('squash! \n')
    expectRefused('Revert "x\n\nSigned-off-by: y\n')
    expectRefused('Revert "x"\n\nThis reverts commit abc1234.\n\nSigned-off-by: y\n')
  })
  it('rejects anything not Conventional Commits', () => {
    for (const m of ['', '\n\n', 'add a part', ' feat: x', 'Feat: x', 'FEAT: x', 'feature: x', 'feat-x: y',
      'feat:x', 'feat:  x', 'feat:\tx', 'feat: x', 'feat: ', 'feat:', 'feat!:', 'feat: ​',
      'feat!(api): x', 'feat !: x', 'feat(api)! : x', 'feat!!: x', 'feat : x',
      'feat(): x', 'feat(a b): x', 'feat((a)): x', 'feat(a)(b): x', 'feat(a(b)): x', 'feat(!): x', 'feat(a:b): x',
      'EMUL-12: x']) expectRefused(m + '\n')
  })
})
