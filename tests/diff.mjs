import assert from 'node:assert/strict'
import vm from 'node:vm'
import {readFileSync} from 'node:fs'
const {parsePatch,examplePatch}=vm.runInNewContext(readFileSync('src/diff-core.js','utf8')+
   '\n;({parsePatch,examplePatch})',{TextDecoder,TextEncoder})
const example=parsePatch(examplePatch)
assert.equal(example.files.length,2)
assert.equal(example.files[0].blocks.length,2)
assert.equal(example.files[0].blocks[1].after[0].n,8)
assert.equal(example.files[1].kind,'新增')
const input='--- a/old name.txt\t\n+++ /dev/null\n@@ -5,2 +4,0 @@\n--- tricky\n-gone\n\\ No newline at end of file'
const deleted=parsePatch(input.replaceAll('\n','\r\n')).files[0]
assert.equal(deleted.path,'old name.txt')
assert.equal(deleted.kind,'删除')
assert.equal(deleted.blocks[0].before[0].text,'-- tricky')
assert.equal(deleted.del,2)
const path='--- "a/\\346\\265\\213.kt"\n+++ "b/\\346\\265\\213.kt"\n@@ -1 +1 @@\n-foo\n+bar'
assert.equal(parsePatch(path).files[0].path,'测.kt')
assert.throws(()=>parsePatch('@@ -2 +2 @@\n-only'))
assert.throws(()=>parsePatch('no changes'))
const long=parsePatch('@@ -0,0 +1,34 @@\n'+'+hi\n'.repeat(34)).files[0]
assert.equal(long.blocks[1].after[0].n,33)
assert.equal(long.add,34)
console.log('OK: unified patches, line numbers, CRLF, deleted files, quoted paths, large blocks')
