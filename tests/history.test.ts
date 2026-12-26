import assert from "node:assert/strict"
import test from "node:test"
import {readEntry, violation} from "../scripts/hygiene.ts"

test("history retains tabs in file names", {timeout: 2000}, () => {
  const path = "safe\t/.en"+"v"
  const {file,meta} = readEntry("100644 blob abc\t"+path)
  assert.equal(file,path)
  assert.equal(meta,"100644 blob abc")
  assert.ok(violation(file,""))
})
