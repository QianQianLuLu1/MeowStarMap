import assert from 'node:assert/strict'
import fs from 'node:fs'
import {tmpdir} from 'node:os'
import path from 'node:path'

export const scratch=process.env.MEOW_EDITOR_TEMP_PROFILE==='1'?path.join(tmpdir(),'meow-editor-qa'):path.resolve('.lab')

// Fixtures may only change the test library inside the disposable client.
export function checkProfile(profile,staging){
  assert.equal(fs.realpathSync(path.dirname(profile)),scratch)
  assert.equal(fs.realpathSync(profile),profile)
  assert.match(path.basename(profile),/^profile-[a-zA-Z0-9]{6}$/)
  assert.equal(fs.realpathSync(staging),path.join(profile,'样片'))
  assert.equal(fs.realpathSync(path.join(profile,'installer.cjs')),path.join(profile,'installer.cjs'))
}
