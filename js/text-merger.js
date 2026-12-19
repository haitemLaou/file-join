/* text-merger.js – encoding detection + text concatenation */
async function decode(f){
  const b=new Uint8Array(await buf(f));
  if(b[0]===0xff&&b[1]===0xfe)return new TextDecoder("utf-16le").decode(b.slice(2));
  if(b[0]===0xfe&&b[1]===0xff)return new TextDecoder("utf-16be").decode(b.slice(2));
  try{return new TextDecoder("utf-8",{fatal:true}).decode(b).replace(/^\uFEFF/,"")}catch{return new TextDecoder("windows-1252").decode(b)}
}
async function mergeText(P){
  const activeFiles=getSelectedFiles();
  const sep=($("#sep").value||"").replace(/\\n/g,"\n").replace(/\\t/g,"\t"),hd=$("#hd").value==="1",parts=[];let i=0;
  for(const f of activeFiles){P(i++/activeFiles.length,f.name);parts.push((hd?`=== ${f.name} ===\n`:"")+await decode(f))}
  return{blob:new Blob([parts.join(sep)],{type:"text/plain;charset=utf-8"}),info:t("toasts.textJoinedInfo",{count:activeFiles.length})};
}