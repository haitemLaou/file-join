/* filename-generator.js – suggested/clean output names */
const suggest=()=>getSelectedFiles().map(f=>f.name.replace(/\.[^.]+$/,"").replace(/[\\/:*?"<>|\x00-\x1f\s]/g,"").slice(0,3)).join("")||"merged";
function cleanName(n,ext){n=n.replace(/[\\/:*?"<>|\x00-\x1f]/g,"").trim();const re=new RegExp("(\\."+ext+")+$","i");n=n.replace(re,"").trim();return(n||"merged")+"."+ext}