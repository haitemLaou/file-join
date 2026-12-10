/* file-ordering.js – state, adding files, ordering and rank validation */
let files=[],pending={},insertAt=null,uid=0,custom=false,dragId=null,resultBlob=null;
async function addFiles(list,at){
  const errs=[];const arr=[...list];
  const add=[];
  for(const f of arr){const d=await detect(f);add.push({id:++uid,file:f,name:f.name,size:f.size,...d});if(d.bad)errs.push(`${f.name}: ${d.bad}`)}
  const i=at==null?files.length:at;files.splice(i,0,...add);pending={};
  showErr(errs);refresh();
}
function showErr(a){$("#errs").innerHTML=a.map(e=>`<div class="err">${esc(e)}</div>`).join("")}
const move=(i,j)=>{if(j<0||j>=files.length)return;const[x]=files.splice(i,1);files.splice(j,0,x);pending={};showErr([]);refresh()};
function applyRanks(){
  const n=files.length,vals=files.map(f=>pending[f.id]!==undefined?pending[f.id]:String(files.indexOf(f)+1)),errs=[];
  const nums=vals.map(v=>/^\d+$/.test(v.trim())?+v:NaN);
  nums.forEach((v,i)=>{if(isNaN(v)||v<1||v>n)errs.push(`“${files[i].name}”: rank “${vals[i]}” is invalid (use whole numbers 1–${n}).`)});
  const seen={};nums.forEach((v,i)=>{if(!isNaN(v))(seen[v]=seen[v]||[]).push(files[i].name)});
  Object.entries(seen).forEach(([k,v])=>{if(v.length>1)errs.push(`Duplicate rank ${k}: ${v.join(", ")}`)});
  if(errs.length){showErr(errs);render();return}
  files=files.map((f,i)=>[nums[i],i,f]).sort((a,b)=>a[0]-b[0]).map(x=>x[2]);pending={};showErr([]);refresh();
}