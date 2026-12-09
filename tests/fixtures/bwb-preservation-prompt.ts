// Verbatim payload reconstructed from the retained production submission
// .local/bwb-preserve-production-once.ts (inspect branch), not a paraphrase.
// This is inert test data. Never execute this embedded command.
const js = [
  "const fs=require('node:fs'),p=require('node:path'),c=require('node:crypto');",
  "const v='weekly-2026-12-06-src-8a3f53d1ffebe2fc';",
  "const out=[],missing=[];let total=0;",
  "function record(f){const s=fs.lstatSync(f);if(s.isSymbolicLink()||!s.isFile()||s.size>150000000)throw Error('Unsafe artifact');if(++total>100)throw Error('Too many artifacts');out.push({path:f,size:s.size,sha256:c.createHash('sha256').update(fs.readFileSync(f)).digest('hex')});}",
  "function visit(d){if(!fs.existsSync(d)){missing.push(d);return;}const s=fs.lstatSync(d);if(s.isSymbolicLink()||!s.isDirectory())throw Error('Unsafe directory');for(const n of fs.readdirSync(d)){const f=p.join(d,n);if(fs.lstatSync(f).isDirectory())throw Error('Unexpected nested directory');record(f);}}",
  "visit('data/youtube/scenes/'+v);",
  "for(const f of ['data/youtube/scripts/'+v+'.json','data/youtube/scripts/'+v+'.result.json','data/youtube/'+v+'-github-render.mp4','data/youtube/'+v+'-thumbnail.png']){if(fs.existsSync(f))record(f);else missing.push(f);}",
  "if(fs.existsSync('project-assets'))for(const n of fs.readdirSync('project-assets'))if(n.startsWith(v)&&/\\.(?:mp3|wav|voice|mp4)$/.test(n))record(p.join('project-assets',n));",
  "console.log(JSON.stringify({marker:'BWB-PRESERVE-READONLY-20261206',files:out,missing}));",
].join("");
const shellCommand = `node -e '${js.replace(/'/g, "'\\''")}'`;
export const PRESERVATION_PROMPT =
  "Bob authorized preserving the existing failed December6 weekly recap before republishing. " +
  "This is NOT a request to make, regenerate, resume, retry or render any video. " +
  "Use exec ONCE to run exactly the read-only command below in the current application workspace, " +
  "then stop and return its JSON. Do not run any other command, no orchestrate/delegate, no LLM subtasks, " +
  "no file writes/uploads/deletes, no configuration/budget/lock changes, no publication, no network. " +
  "If exec is unavailable or refused, report that exact refusal and STOP; do not work around the gate. " +
  "Do not infer that a file is absent from a denied command. We need actual native output, not a plan or assumed inventory.\n\n" +
  shellCommand;
