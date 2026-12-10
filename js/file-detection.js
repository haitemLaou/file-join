/* file-detection.js – type + signature detection */
const EXT={pdf:"pdf",jpg:"img",jpeg:"img",png:"img",webp:"img",txt:"txt",log:"txt",md:"txt",csv:"csv",xlsx:"xls",xls:"xls",docx:"docx"};
async function detect(file){
  const ext=(file.name.split(".").pop()||"").toLowerCase(), b=new Uint8Array(await file.slice(0,12).arrayBuffer());
  const h=(...a)=>a.every((v,i)=>b[i]===v), t=String.fromCharCode(...b.slice(0,4)), w=String.fromCharCode(...b.slice(8,12));
  const sig=h(0x25,0x50,0x44,0x46)?"pdf":h(0x89,0x50,0x4e,0x47)?"png":h(0xff,0xd8,0xff)?"jpg":(t==="RIFF"&&w==="WEBP")?"webp":h(0x50,0x4b)?"zip":h(0xd0,0xcf,0x11,0xe0)?"ole":null;
  let kind=EXT[ext]||"other",bad="",img=null;
  if(kind==="pdf"&&sig!=="pdf"){kind="other";bad="Not a valid PDF (signature mismatch)"}
  if(kind==="img"){if(["png","jpg","webp"].includes(sig))img=sig;else{kind="other";bad="Not a valid image (signature mismatch)"}}
  if(kind==="docx"&&sig!=="zip"){kind="other";bad="Not a valid DOCX (signature mismatch)"}
  if(ext==="xlsx"&&sig!=="zip"||ext==="xls"&&!["ole","zip"].includes(sig)&&b.length>8){kind="other";bad="Not a valid spreadsheet (signature mismatch)"}
  if(kind==="other"&&!bad)bad=`“.${ext||"?"}” can’t be concatenated safely – joining bytes would corrupt it. It can be packaged in a ZIP.`;
  if(file.size>MAX){kind="other";bad="File exceeds the 300 MB limit"}
  return{ext,kind,img,bad,url:img&&file.size<15e6?URL.createObjectURL(file):null};
}