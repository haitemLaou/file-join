/* spreadsheet-merger.js – XLSX/XLS/CSV merging */
async function readWb(f){return f.kind==="csv"?XLSX.read(await decode(f),{type:"string"}):XLSX.read(await buf(f),{type:"array"})}
async function mergeSheets(P,fmt){
  const activeFiles=getSelectedFiles();
  const mode=$("#sm").value,wb=XLSX.utils.book_new(),used=new Set();let hdr=null,rows=[],i=0;
  for(const f of activeFiles){
    P(i++/activeFiles.length,f.name);const w=await readWb(f),base=f.name.replace(/\.[^.]+$/,"");
    for(const sn of w.SheetNames){
      if(mode==="sheets"){
        let n=(w.SheetNames.length>1?`${base}_${sn}`:base).replace(/[\\/?*\[\]:]/g,"").slice(0,31)||"Sheet",k=n,c=1;
        while(used.has(k.toLowerCase()))k=n.slice(0,28)+"_"+(++c);used.add(k.toLowerCase());XLSX.utils.book_append_sheet(wb,w.Sheets[sn],k);
      }else{
        const r=XLSX.utils.sheet_to_json(w.Sheets[sn],{header:1,defval:""});if(!r.length)continue;
        if(hdr&&JSON.stringify(r[0])===hdr)r.shift();else if(!hdr)hdr=JSON.stringify(r[0]);rows.push(...r);
      }
    }
  }
  if(mode==="single")XLSX.utils.book_append_sheet(wb,XLSX.utils.aoa_to_sheet(rows),"Combined");
  if(fmt==="csv"){const csv=XLSX.utils.sheet_to_csv(wb.Sheets[wb.SheetNames[0]]);return{blob:new Blob([csv],{type:"text/csv;charset=utf-8"}),info:t("toasts.csvGenInfo")}}
  const out=XLSX.write(wb,{type:"array",bookType:"xlsx"});XLSX.read(out,{type:"array"});
  return{blob:new Blob([out],{type:"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"}),info:t("toasts.verifiedSheetsInfo",{count:wb.SheetNames.length})};
}