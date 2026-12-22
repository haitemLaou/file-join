/* file-ordering.js – state, adding files, ordering and rank validation */
let files=[],pending={},insertAt=null,uid=0,custom=false,dragId=null,resultBlob=null;
function getSelectedFiles(){return files.filter(f=>f.selected!==false&&(f.size||0)<=MAX)}
function extractQueuePathMeta(rawItem,f){
  const fromObj=rawItem&&typeof rawItem==="object"&&!(rawItem instanceof Blob);
  const rawRel=(fromObj&&rawItem.relativePath)||f.webkitRelativePath||f._relativePath||"";
  const normalized=String(rawRel).replace(/\\/g,"/").replace(/^\/+/,"");
  const parts=normalized.split("/").filter(Boolean);
  const folderName=(fromObj&&rawItem.folderName)||(parts.length>1?parts[0]:"");
  const subfolderPath=(fromObj&&rawItem.subfolderPath)||(parts.length>1?parts.slice(0,-1).join("/"):"");
  return{relativePath:normalized,folderName,subfolderPath};
}
async function addFiles(list,at){
  const errs=[];const arr=[...list];
  const add=[];
  for(const rawItem of arr){
    const isWrapped=rawItem&&typeof rawItem==="object"&&!(rawItem instanceof Blob)&&rawItem.file;
    const f=isWrapped?rawItem.file:rawItem;
    if(!f)continue;
    if(typeof isSkippableSystemFile==="function"&&isSkippableSystemFile(f.name))continue;
    const d=(isWrapped&&rawItem.detected)||await detect(f);
    const meta=extractQueuePathMeta(rawItem,f);
    const selected=f.size>MAX?false:(isWrapped&&typeof rawItem.selected==="boolean"?rawItem.selected:true);
    add.push({id:++uid,file:f,name:f.name,size:f.size,selected,...meta,...d});
    if(d.badKey||d.bad)errs.push(`${f.name}: ${d.badKey?t(d.badKey,d.badParams||{}):d.bad}`);
  }
  const i=at==null?files.length:at;files.splice(i,0,...add);pending={};
  showErr(errs);refresh();
}
function showErr(a){$("#errs").innerHTML=a.map(e=>`<div class="err">${esc(e)}</div>`).join("")}
const move=(i,j)=>{if(j<0||j>=files.length)return;const[x]=files.splice(i,1);files.splice(j,0,x);pending={};showErr([]);refresh()};
function applyRanks(){
  const n=files.length,vals=files.map(f=>pending[f.id]!==undefined?pending[f.id]:String(files.indexOf(f)+1)),errs=[];
  const nums=vals.map(v=>/^\d+$/.test(v.trim())?+v:NaN);
  nums.forEach((v,i)=>{if(isNaN(v)||v<1||v>n)errs.push(t("queue.errInvalidRank",{name:files[i].name,val:vals[i],max:n}))});
  const seen={};nums.forEach((v,i)=>{if(!isNaN(v))(seen[v]=seen[v]||[]).push(files[i].name)});
  Object.entries(seen).forEach(([k,v])=>{if(v.length>1)errs.push(t("queue.errDupRank",{rank:k,names:v.join(", ")}))});
  if(errs.length){showErr(errs);render();return}
  files=files.map((f,i)=>[nums[i],i,f]).sort((a,b)=>a[0]-b[0]).map(x=>x[2]);pending={};showErr([]);refresh();
}