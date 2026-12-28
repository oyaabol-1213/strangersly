import { useEffect, useState } from "react";
import { ArrowLeft, ShieldCheck, AlertTriangle, Users, Eye, Ban, RefreshCw } from "lucide-react";
import { apiUrl } from "./config.js";

async function call(path, token, options={}) {
  const res = await fetch(apiUrl(path),{...options,headers:{"Content-Type":"application/json",Authorization:`Bearer ${token}`,...(options.headers||{})}});
  const data=await res.json().catch(()=>({})); if(!res.ok) throw new Error(data.error||"Request failed"); return data;
}
export default function AdminDashboard({token,onBack}) {
 const [overview,setOverview]=useState(null),[reports,setReports]=useState([]),[images,setImages]=useState({}),[error,setError]=useState(""),[busy,setBusy]=useState(false);
 async function load(){setBusy(true);setError("");try{const [o,r]=await Promise.all([call('/api/admin/overview',token),call('/api/admin/reports',token)]);setOverview(o);setReports(r.reports);}catch(e){setError(e.message)}finally{setBusy(false)}}
 useEffect(()=>{load()},[]);
 async function showEvidence(id){try{const res=await fetch(apiUrl(`/api/admin/reports/${id}/evidence`),{headers:{Authorization:`Bearer ${token}`}});if(!res.ok)throw new Error('Evidence could not be loaded');const blob=await res.blob();setImages(v=>({...v,[id]:URL.createObjectURL(blob)}));}catch(e){setError(e.message)}}
 async function review(id,action){if(!confirm(action==='confirm-ban'?'Confirm permanent suspension of this account?':'Dismiss this report?'))return;try{await call(`/api/admin/reports/${id}/resolve`,token,{method:'POST',body:JSON.stringify({action})});await load()}catch(e){setError(e.message)}}
 return <main className="admin-shell"><header className="admin-header"><div><div className="admin-kicker"><ShieldCheck size={16}/> STRANGERSLY CONTROL CENTER</div><h1>Admin dashboard</h1><p>Review safety reports, evidence.</p></div><div className="admin-actions"><button className="secondary-btn" onClick={load}><RefreshCw size={15}/> Refresh</button><button className="secondary-btn" onClick={onBack}><ArrowLeft size={15}/> Back to chat</button></div></header>
 {error&&<div className="admin-error">{error}</div>}
 <section className="admin-stats">{[[Users,'Users',overview?.users],[AlertTriangle,'Open reports',overview?.openReports],[Ban,'Safety holds',overview?.suspended]].map(([Icon,label,value])=><article className="admin-stat" key={label}><Icon size={19}/><span>{label}</span><strong>{value??'â€”'}</strong></article>)}</section>
 <section className="admin-section"><div className="admin-section-head"><div><h2>Safety reports</h2><p>Reports marked for urgent review appear first. Evidence is only stored when a user submits a report.</p></div></div>{reports.length===0?<div className="admin-empty">No reports yet.</div>:reports.map(r=><article className="report-card" key={r.id}><div className="report-card-top"><div><span className={`status-chip ${r.status}`}>{r.status.replace('_',' ')}</span><h3>Report #{r.id} Â· {r.reason}</h3><p>Reported account: <b>{r.reported_username}</b> Â· Submitted by {r.reporter_username}</p><small>{new Date(r.created_at+'Z').toLocaleString()}</small></div>{r.hasEvidence&&<button className="secondary-btn" onClick={()=>showEvidence(r.id)}><Eye size={15}/> View evidence</button>}</div>{r.details&&<p className="report-details">{r.details}</p>}{images[r.id]&&<img className="evidence-image" src={images[r.id]} alt={`Report ${r.id} evidence`}/>}<div className="report-actions"><button className="secondary-btn" onClick={()=>review(r.id,'dismiss')}>Dismiss / clear hold</button><button className="danger-btn" onClick={()=>review(r.id,'confirm-ban')}><Ban size={15}/> Confirm permanent ban</button></div></article>)}</section>
 
 <p className="admin-footnote">Administrative actions require the secret-key admin session. Keep ADMIN_SECRET_KEY private and rotate it if it may be exposed.</p></main>;
}
