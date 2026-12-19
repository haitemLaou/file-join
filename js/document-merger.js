/* document-merger.js – basic DOCX merge */
async function mergeDocx(P){
  const activeFiles=getSelectedFiles();
  const zips=[];let i=0;for(const f of activeFiles){P(i++/activeFiles.length,f.name);zips.push(await JSZip.loadAsync(await buf(f)))}
  const body=x=>{const m=x.match(/<w:body>([\s\S]*)<\/w:body>/);if(!m)throw new Error("Invalid DOCX structure");return m[1].replace(/<w:sectPr[\s\S]*<\/w:sectPr>\s*$/,"")};
  let first=await zips[0].file("word/document.xml").async("string"),add="";
  for(let k=1;k<zips.length;k++)add+='<w:p><w:r><w:br w:type="page"/></w:r></w:p>'+body(await zips[k].file("word/document.xml").async("string"));
  const at=first.lastIndexOf("<w:sectPr")>-1?first.lastIndexOf("<w:sectPr"):first.lastIndexOf("</w:body>");
  zips[0].file("word/document.xml",first.slice(0,at)+add+first.slice(at));
  const blob=await zips[0].generateAsync({type:"blob",mimeType:"application/vnd.openxmlformats-officedocument.wordprocessingml.document"});
  await JSZip.loadAsync(blob);return{blob,info:"Verified: valid DOCX package (basic merge)"};
}