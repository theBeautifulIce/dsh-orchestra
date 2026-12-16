// Static retirement gate, not a natural-language classifier or authorization check.
import { readdirSync, readFileSync, existsSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
export const retiredFiles = [
  'src/service/legacy-chat-classifier.ts', 'src/service/semantic-interpreter.ts',
  'src/service/semantic-admission.ts', 'src/service/semantic-draft-checkpoints.ts',
  'src/client/api/chat-routing.ts','src/client/panel/chat-routing-settings.tsx',
]
const retiredNames = /\b(?:classifyChatTask|shouldDeferTask|ChatTaskIntent|createDshSemanticInterpreter|createSemanticSession|createSemanticDraftCheckpoints|interpretSemanticAdmission|semanticResponseNeedsCorrection|semanticCorrectionHint|SEMANTIC_INSTRUCTIONS|SemanticInput|SemanticRequest|SemanticOutcome|SemanticLaunchOrigin|DRAFT_KEY_PREFIX|isOrdinaryChat|orchestraCommand|createChatRoutingApi|ChatRoutingSettings|nativeChatRoutingEnabled)\b/u
const retiredImports = /(?:["'`](?:[^"'`\n]*\/)?(?:legacy-chat-classifier|semantic-interpreter|chat-routing-api|semantic-admission|semantic-draft-checkpoints|chat-routing-settings|api\/chat-routing)(?:\.[a-z]+)?["'`]|["'`][^"'`\n]*(?:tests\/fixtures|legacy-admission)[^"'`\n]*["'`])/u
export function retirementViolation(text) {return retiredNames.test(text)||retiredImports.test(text)}
export function auditProduction(root) {
  const issues=retiredFiles.filter(p=>existsSync(join(root,p)))
  function visit(dir){for(const entry of readdirSync(dir,{withFileTypes:true})){
    const path=join(dir,entry.name)
    if(entry.isSymbolicLink()){issues.push(relative(root,path));continue}
    if(entry.isDirectory())visit(path)
    else if(/\.(?:ts|tsx|mts|cts|js|jsx|mjs|cjs)$/u.test(path)&&retirementViolation(readFileSync(path,'utf8')))issues.push(relative(root,path))
  }}
  visit(join(root,'src'));return [...new Set(issues)].sort()
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const issues=auditProduction(fileURLToPath(new URL('..',import.meta.url)))
  if(issues.length){console.error('Retired task admission reachable or present in production:\n'+issues.join('\n'));process.exitCode=1}
  else console.log('PASS: retired task admission absent from production source; explicit preparation only')
}
