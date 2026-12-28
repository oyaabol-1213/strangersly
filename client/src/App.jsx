import { useEffect, useRef, useState } from "react";
import { io } from "socket.io-client";
import CountrySelect, { Flag as CountryFlag } from "./CountrySelect.jsx";
import AdminDashboard from "./AdminDashboard.jsx";
import { apiUrl, SOCKET_URL } from "./config.js";
import { Video, VideoOff, MessageCircle, Shield, Globe2, Sparkles, ArrowRight, SkipForward, Send, Mic, MicOff, Camera, CameraOff, LogOut, Users, Heart, Flag, Ban, Settings2, X, Check, LoaderCircle } from "lucide-react";

const INTERESTS = ["Gaming","Music","Movies","Anime","Technology","Travel","Art","Sports","Food","Fitness","Books","Memes"];
const COUNTRIES = ["Philippines","United States","Canada","United Kingdom","Australia","India","Japan","South Korea","Singapore","Malaysia","Indonesia","Thailand","Vietnam","China","Other"];
const LANGUAGES = ["English","Filipino","Japanese","Korean","Chinese","Spanish","French","German","Portuguese","Hindi","Arabic","Indonesian","Thai","Vietnamese","Malay"];
const REGIONS = ["Southeast Asia","East Asia","South Asia","Europe","North America","South America","Oceania","Africa","Middle East"];
const ICE_SERVERS = [{ urls: "stun:stun.l.google.com:19302" }, { urls: "stun:stun1.l.google.com:19302" }];

async function api(path, token, options = {}) {
  const response = await fetch(apiUrl(path), { ...options, headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(options.headers || {}) } });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || "Something went wrong.");
  return data;
}
function Avatar({ name = "S", small = false }) { return <div className={`avatar ${small ? "small" : ""}`}>{name.slice(0,1).toUpperCase()}</div>; }

export default function App() {
  const [token,setToken] = useState("");
  const [user,setUser] = useState({ id:"guest", username:"Guest", country:"", interests:["Gaming","Music"], language:"English", isAdmin:false });
  const [mode,setMode] = useState("video");
  const [filters,setFilters] = useState({ country:"", region:"", language:"", interests:[] });
  const [status,setStatus] = useState("idle");
  const [waitCountdown,setWaitCountdown] = useState(0);
  const [partner,setPartner] = useState(null);
  const [messages,setMessages] = useState([]);
  const [draft,setDraft] = useState("");
  const [error,setError] = useState("");
  const [busy,setBusy] = useState(false);
  const [micOn,setMicOn] = useState(true);
  const [camOn,setCamOn] = useState(true);
  const [showSettings,setShowSettings] = useState(false);
  const [reportOpen,setReportOpen] = useState(false);
  const [reportReason,setReportReason] = useState("Inappropriate behavior");
  const [reportDetails,setReportDetails] = useState("");
  const [adminOpen,setAdminOpen] = useState(false);
  const [adminToken,setAdminToken] = useState(sessionStorage.getItem("strangerly_admin_token") || "");
  const [adminLoginOpen,setAdminLoginOpen] = useState(false);
  const [adminSecret,setAdminSecret] = useState("");
  const [adminLoginBusy,setAdminLoginBusy] = useState(false);
  const [adminLoginError,setAdminLoginError] = useState("");
  const [reportEvidence,setReportEvidence] = useState("");
  const evidenceFramesRef = useRef([]);
  const waitTimerRef = useRef(null);
  const socketRef = useRef(null);
  const pcRef = useRef(null);
  const localStreamRef = useRef(null);
  const remoteVideoRef = useRef(null);
  const localVideoRef = useRef(null);
  const messagesEndRef = useRef(null);
  const [onlineCount,setOnlineCount] = useState(null);
  useEffect(() => {
    if (!user?.id) return;
    const check = () => api("/api/online", token).then(d=>setOnlineCount(d.online)).catch(()=>{});
    check(); const t = setInterval(check, 15000); return () => clearInterval(t);
  }, [user?.id, token]);
  useEffect(() => {
    connectSocket().catch(()=>{});
    return () => {
      socketRef.current?.disconnect();
      socketRef.current = null;
    };
  }, []);
  const [showFilters,setShowFilters] = useState(false);
  const [leftNote,setLeftNote] = useState(false);
  useEffect(() => { if (status !== "idle") { setLeftNote(false); setShowFilters(false); } }, [status]);
  const mediaRef = useRef(null);
  const wantCamRef = useRef(false);
  const [camReady,setCamReady] = useState(false);
  const [confirmSkip,setConfirmSkip] = useState(false);
  const modeRef = useRef(mode);
  modeRef.current = mode;
  wantCamRef.current = !!user && mode === "video";
  // Camera preview is on whenever video mode is selected, even before searching.
  useEffect(() => { if (wantCamRef.current) ensureMedia(); else stopCamera(); }, [user?.id, mode]);
  useEffect(() => { if (localVideoRef.current) localVideoRef.current.srcObject = localStreamRef.current; }, [camReady, status, mode, adminOpen]);
  useEffect(() => () => stopCamera(), []);
  useEffect(() => { setConfirmSkip(false); }, [status, partner?.id]);
  useEffect(() => { if (!confirmSkip) return; const t = setTimeout(()=>setConfirmSkip(false), 3000); return ()=>clearTimeout(t); }, [confirmSkip]);
  useEffect(() => {
    const onKey = e => {
      if (e.key !== "Escape" || e.repeat) return;
      if (adminLoginOpen) { setAdminLoginOpen(false); setAdminSecret(""); setAdminLoginError(""); return; }
      if (reportOpen || showSettings) { setReportOpen(false); setShowSettings(false); return; }
      if (!adminOpen && status === "connected") { e.preventDefault(); skip(); }
    };
    window.addEventListener("keydown", onKey); return () => window.removeEventListener("keydown", onKey);
  });

  useEffect(() => {
    let aPressed = false;
    const onKeyDown = e => {
      if (!e.ctrlKey || !e.altKey || e.repeat) return;
      const key = e.key.toLowerCase();
      if (key === "a") { aPressed = true; e.preventDefault(); return; }
      if (key === "d" && aPressed) {
        e.preventDefault();
        setAdminLoginError("");
        setAdminLoginOpen(true);
      }
    };
    const onKeyUp = e => {
      const key = e.key.toLowerCase();
      if (key === "a") aPressed = false;
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
    };
  }, []);

  useEffect(() => { messagesEndRef.current?.scrollIntoView({ behavior:"smooth" }); }, [messages]);
  // Keep a tiny, in-memory rolling buffer of the remote video only. It is never uploaded unless the user submits a report.
  useEffect(() => {
    evidenceFramesRef.current = [];
    if (status !== "connected" || mode !== "video") return;
    const timer = setInterval(() => {
      const video = remoteVideoRef.current;
      if (!video || video.readyState < 2 || !video.videoWidth) return;
      try { const canvas=document.createElement("canvas"); canvas.width=480; canvas.height=Math.max(1,Math.round(480*video.videoHeight/video.videoWidth));
        const ctx=canvas.getContext("2d"); ctx.drawImage(video,0,0,canvas.width,canvas.height);
        evidenceFramesRef.current.push({at:Date.now(),data:canvas.toDataURL("image/jpeg",0.55)});
        evidenceFramesRef.current=evidenceFramesRef.current.filter(f=>Date.now()-f.at<=3500).slice(-8);
      } catch { /* Some browsers may block frame extraction; reporting still works without an image. */ }
    },500);
    return ()=>{clearInterval(timer); evidenceFramesRef.current=[];};
  },[status,mode,partner?.id]);


  function closePeer() {
    pcRef.current?.close(); pcRef.current = null;
    if (remoteVideoRef.current) remoteVideoRef.current.srcObject = null;
  }
  function stopCamera() {
    localStreamRef.current?.getTracks().forEach(t=>t.stop()); localStreamRef.current = null;
    if (localVideoRef.current) localVideoRef.current.srcObject = null;
    setCamReady(false);
  }
  function cleanupMedia() { closePeer(); stopCamera(); }
  function skip() { if (!confirmSkip) return setConfirmSkip(true); setConfirmSkip(false); nextPartner(); }
  function stopChat() {
    if (waitTimerRef.current) { clearInterval(waitTimerRef.current); waitTimerRef.current = null; }
    setWaitCountdown(0);
    socketRef.current?.emit("cancel-search");
    socketRef.current?.emit("leave-chat");
    resetChat(); setError(""); setLeftNote(true);
  }
  function resetChat() { closePeer(); setPartner(null); setMessages([]); setStatus("idle"); }
  async function connectSocket() {
    if (socketRef.current?.connected) return socketRef.current;
    const socket = io(SOCKET_URL || "/", { auth: { token }, transports:["websocket","polling"] });
    socketRef.current = socket;
    socket.on("connect_error", e=>setError(e.message || "Could not connect to chat server."));
    socket.on("wait", d=>showCountdown(d.seconds));
    socket.on("searching", ()=>{ setStatus("searching"); setError(""); });
    socket.on("matched", async data=>{
      if (waitTimerRef.current) { clearInterval(waitTimerRef.current); waitTimerRef.current = null; }
      setWaitCountdown(0);
      setPartner(data.partner); setMessages([]); setStatus("connected"); setError("");
      pcRef.current?.close(); pcRef.current = null;
      if (modeRef.current === "video") await startPeer(data.initiator);
    });
    socket.on("safety-hold", d=>{ resetChat(); setError(d.message); });
    socket.on("partner-left", ()=>{ resetChat(); setError("Your stranger disconnected. Find someone new when you're ready."); });
    socket.on("chat-message", msg=>setMessages(old=>[...old,{...msg, own:false}]));
    socket.on("webrtc-offer", async offer=>{
      const pc = pcRef.current; if (!pc) return;
      await pc.setRemoteDescription(new RTCSessionDescription(offer));
      const answer = await pc.createAnswer(); await pc.setLocalDescription(answer);
      socket.emit("webrtc-answer", answer);
    });
    socket.on("webrtc-answer", async answer=>{ if(pcRef.current) await pcRef.current.setRemoteDescription(new RTCSessionDescription(answer)); });
    socket.on("webrtc-ice", async candidate=>{ try { await pcRef.current?.addIceCandidate(new RTCIceCandidate(candidate)); } catch(e) { console.warn(e); } });
    return socket;
  }
  async function startPeer(initiator) {
    try {
      const stream = localStreamRef.current;
      const pc = new RTCPeerConnection({ iceServers: ICE_SERVERS }); pcRef.current = pc;
      if (stream) stream.getTracks().forEach(track=>pc.addTrack(track,stream));
      else if (initiator) { pc.addTransceiver("video",{direction:"recvonly"}); pc.addTransceiver("audio",{direction:"recvonly"}); }
      pc.ontrack = e=>{ if(remoteVideoRef.current) remoteVideoRef.current.srcObject = e.streams[0]; };
      pc.onicecandidate = e=>{ if(e.candidate) socketRef.current?.emit("webrtc-ice",e.candidate); };
      if (initiator) {
        const offer = await pc.createOffer(); await pc.setLocalDescription(offer);
        socketRef.current?.emit("webrtc-offer",offer);
      }
    } catch(e) { setError("Camera/microphone permission is needed for video. You can still use text chat, or check browser permissions."); setMode("text"); }
  }
  // Camera is opened before searching, so the peer connection exists before signals arrive.
  function ensureMedia() {
    if (modeRef.current !== "video" || localStreamRef.current) return Promise.resolve(true);
    if (!mediaRef.current) mediaRef.current = navigator.mediaDevices.getUserMedia({ video:{ width:{ideal:640}, height:{ideal:480}, aspectRatio:{ideal:4/3} }, audio:true }).then(stream => {
      if (!wantCamRef.current) { stream.getTracks().forEach(t=>t.stop()); return false; }
      stream.getAudioTracks().forEach(t=>t.enabled=micOn); stream.getVideoTracks().forEach(t=>t.enabled=camOn);
      localStreamRef.current = stream; setCamReady(true); return true;
    }).catch(() => { setError("Camera and microphone are required. Allow both, close other apps using them, then try again."); setStatus("idle"); return false; })
      .finally(() => { mediaRef.current = null; });
    return mediaRef.current;
  }
  async function startMatchSearch(socket, eventName, chosen) {
    if (!(await ensureMedia()) || socket !== socketRef.current) return;
    const selectedFilters = { ...chosen, mode: modeRef.current };
    if (waitTimerRef.current) { clearInterval(waitTimerRef.current); waitTimerRef.current = null; }
    setStatus("searching");
    setError("");
    setWaitCountdown(0);
    socket.emit(eventName, selectedFilters); // the server sends "wait" if there is a delay
  }
  function showCountdown(seconds) {
    clearInterval(waitTimerRef.current);
    let remaining = seconds; setStatus("searching"); setWaitCountdown(remaining);
    waitTimerRef.current = setInterval(() => {
      remaining -= 1; setWaitCountdown(Math.max(0, remaining));
      if (remaining <= 0) { clearInterval(waitTimerRef.current); waitTimerRef.current = null; }
    }, 1000);
  }
  function cancelMatchSearch() {
    if (waitTimerRef.current) { clearInterval(waitTimerRef.current); waitTimerRef.current = null; }
    setWaitCountdown(0);
    socketRef.current?.emit("cancel-search");
    setStatus("idle");
  }
  async function findPartner() {
    setError(""); setMessages([]); setPartner(null); closePeer(); setBusy(true);
    try {
      const socket = await connectSocket();
      startMatchSearch(socket, "find-partner", filters);
    } catch(e) { setError(e.message); }
    setBusy(false);
  }
  function nextPartner() {
    closePeer(); setPartner(null); setMessages([]); setStatus("searching"); setError("");
    if (socketRef.current) startMatchSearch(socketRef.current, "next-partner", filters);
  }
  function sendMessage(e) {
    e.preventDefault(); const text = draft.trim(); if(!text || !partner) return;
    socketRef.current?.emit("chat-message",{text});
    setMessages(old=>[...old,{text,from:user.username,at:Date.now(),own:true}]); setDraft("");
  }
  async function savePreferences() {
    setShowSettings(false);
  }
  async function submitAdminLogin(e) {
    e.preventDefault();
    setAdminLoginBusy(true);
    setAdminLoginError("");
    try {
      const data = await api("/api/admin/login","",{method:"POST",body:JSON.stringify({secretKey:adminSecret})});
      sessionStorage.setItem("strangerly_admin_token",data.token);
      setAdminToken(data.token);
      setAdminSecret("");
      setAdminLoginOpen(false);
      setAdminOpen(true);
    } catch(e) {
      setAdminLoginError(e.message);
    } finally {
      setAdminLoginBusy(false);
    }
  }
  async function blockPartner() {
    if(!partner) return;
    try { await api("/api/safety/block",token,{method:"POST",body:JSON.stringify({userId:partner.id})}); resetChat(); setError("User blocked. You won't be matched with this person again."); }
    catch(e){setError(e.message);}
  }
  function openReport() {
    const targetTime=Date.now()-2000; const frames=evidenceFramesRef.current;
    const frame=frames.reduce((best,item)=>!best||Math.abs(item.at-targetTime)<Math.abs(best.at-targetTime)?item:best,null);
    setReportEvidence(frame?.data || ""); setReportOpen(true);
  }
  async function submitReport() {
    if(!partner) return;
    try { const result=await api("/api/safety/report",token,{method:"POST",body:JSON.stringify({userId:partner.id,reason:reportReason,details:reportDetails,evidence:reportEvidence})}); setReportOpen(false); setReportDetails(""); setReportEvidence(""); setError(result.temporarySafetyHold ? "Report submitted. This account is temporarily restricted pending administrator review." : "Report submitted. Thank you for helping keep Strangersly safe."); }
    catch(e){setError(e.message);}
  }
  function toggleInterest(list,setter,item) { setter(list.includes(item)?list.filter(x=>x!==item):[...list,item]); }

  if (adminOpen && adminToken) return <AdminDashboard token={adminToken} onBack={()=>setAdminOpen(false)}/>;

  return <div className="app-shell"><header className="topbar"><div className="brand"><span className="brand-mark"><Sparkles size={18}/></span> strangersly</div><div className="top-actions"><span className="online-pill"><i/> <b>{onlineCount?.toLocaleString() ?? "…"}</b> online</span><div className="user-pill"><Avatar name={user.username} small/><span>{user.username}</span></div><button className="icon-btn" title="Preferences" onClick={()=>setShowSettings(true)}><Settings2 size={18}/></button></div></header>
  <main className="main-layout"><aside className={`sidebar ${showFilters?"open":""}`}><button type="button" className="sheet-close" onClick={()=>setShowFilters(false)}><X size={18}/> Done</button><div className="welcome"><div className="eyebrow">YOUR LITTLE CORNER OF THE INTERNET</div><h1>Say hello to<br/><span>someone new.</span></h1><p>Every stranger is a story you haven't heard yet.</p></div><div className="filter-card"><div className="filter-title"><span>DISCOVER YOUR MATCH</span><Globe2 size={16}/></div><label>Country</label><CountrySelect value={filters.country} onChange={v=>setFilters({...filters,country:v})} options={COUNTRIES} anyLabel="Anywhere in the world"/><div className="free-filter-block"><label>Region</label><select value={filters.region} onChange={e=>setFilters({...filters,region:e.target.value})}><option value="">Any region</option>{REGIONS.map(r=><option key={r}>{r}</option>)}</select><label>Language</label><select value={filters.language} onChange={e=>setFilters({...filters,language:e.target.value})}><option value="">Any language</option>{LANGUAGES.map(l=><option key={l}>{l}</option>)}</select><p className="hint">Region and language matching is free for everyone.</p></div><label>Shared interests</label><div className="chip-wrap">{INTERESTS.map(i=><button key={i} className={`chip ${filters.interests.includes(i)?"selected":""}`} onClick={()=>toggleInterest(filters.interests,x=>setFilters({...filters,interests:x}),i)}>{i}</button>)}</div><p className="hint">Choose interests to find someone who shares them. Leave empty to meet anyone.</p></div><div className="find-row" style={{display:"flex",gap:8}}><button className="primary find-btn" style={{flex:1}} onClick={status==="connected"?skip:findPartner} disabled={busy||status==="searching"}><Sparkles size={17}/>{status==="searching"?"Searching…":status==="connected"?(confirmSkip?"Sure? (Esc)":"Skip (Esc)"):"Find someone"}</button>{status!=="idle"&&<button className="primary find-btn" style={{width:"auto"}} onClick={stopChat}><X size={17}/>Stop</button>}</div><div className="sidebar-note"><Shield size={15}/><span>Your safety matters. You can report or block anyone at any time.</span></div></aside>
  <section className="workspace">{error&&<div className="notice">{error}<button onClick={()=>setError("")}><X size={15}/></button></div>}
  <div className="chat-stage combined"><div className="video-col"><div className="video-grid"><div className="video-tile remote-tile">{status==="connected"?<><video ref={remoteVideoRef} autoPlay playsInline/><div className="video-name"><Avatar name={partner?.username||"?"} small/>{partner?.username||"Stranger"} {partner?.country&&<span className="with-flag"><CountryFlag country={partner.country}/>{partner.country}</span>}</div></>:<div className="empty-video"><div className="orb"><Users size={31}/></div><h3>{status==="searching"?"Looking around the world…":"Your next conversation starts here"}</h3><p>{status==="searching"?"Finding someone who matches your filters.":"Press Find someone to meet a stranger."}</p><div className="loading-dots"><i/><i/><i/></div></div>}</div><div className="video-tile local-tile">{camReady?<><video ref={localVideoRef} autoPlay muted playsInline/><div className="video-name"><Avatar name={user.username} small/>You</div></>:<div className="self-placeholder"><Avatar name={user.username}/><span>Your camera preview</span></div>}</div></div><div className="call-controls">{status==="connected"&&<><button className="control-danger" onClick={openReport} title="Report"><Flag size={17}/></button><button className="control-danger" onClick={blockPartner} title="Block"><Ban size={17}/></button><button className="next-control" onClick={skip}><SkipForward size={17}/> {confirmSkip?"Sure?":"Skip"}</button></>}</div></div><div className="text-chat"><div className="text-chat-top"><div className="chat-title">  <span className="eyebrow">STRANGERSLY CONNECTION</span><h2 className="m-only">{status==="connected"?"You're connected":status==="searching"?"Finding your person…":"Press Start to meet someone new"}</h2><h2 className="d-only">{status==="connected"?"You're connected":status==="searching"?"Finding your person…":"Ready when you are"}</h2><small>{partner?<span className="with-flag"><CountryFlag country={partner.country}/>{partner.username}  ·  {partner.country||"Around the world"}</span>:"Your messages will appear here when you connect."}</small></div>{status==="connected"&&<div className="chat-safety"><button onClick={openReport} title="Report"><Flag size={16}/></button><button onClick={blockPartner} title="Block"><Ban size={16}/></button></div>}</div><div className="messages">{messages.length===0?!partner?<div className="rules-card"><h3><b>18+</b> Before you start</h3><ul><li>You must be 18 or older</li><li>No nudity, hate speech or harassment</li><li>Your camera must show you, live</li></ul><p>Breaking the rules gets you banned</p></div>:<div className="empty-messages"><MessageCircle size={27}/><strong>{partner?"Break the ice 👋":"A blank page, a new story."}</strong><span>{partner?"Say hi and see where the conversation goes.":"Find someone to start chatting."}</span></div>:messages.map((m,i)=><div className={`message ${m.own?"own":""}`} key={i}><span>{m.own?"You":m.from}</span><p>{m.text}</p><small>{new Date(m.at).toLocaleTimeString([], {hour:"2-digit",minute:"2-digit"})}</small></div>)}<div ref={messagesEndRef}/></div>{leftNote&&<p className="left-note">You left the chat</p>}<div className="m-bar"><button type="button" onClick={()=>setShowFilters(true)} disabled={status!=="idle"}><Globe2 size={17}/> Smart Match Ã¢â€“Â¾</button></div><form className="message-form" onSubmit={sendMessage}><button type="button" className="m-start" onClick={status==="idle"?findPartner:status==="searching"?stopChat:skip} disabled={busy}>{status==="idle"?"Start":status==="searching"?"Stop":confirmSkip?"Sure?":"Skip"}</button>{status==="connected"&&<button type="button" className="m-stop" title="Stop" onClick={stopChat}><X size={18}/></button>}<input value={draft} onChange={e=>setDraft(e.target.value)} placeholder={partner?"Write a message…":"Connect with someone to chat"} disabled={!partner}/><button disabled={!partner||!draft.trim()}><Send size={17}/></button></form></div></div>
  <div className="workspace-foot"><div><Sparkles size={15}/><span>Good conversations begin with curiosity.</span></div><span>18+  ·  Reported video chats may include a recent safety frame  ·  Keep personal info private</span></div></section></main>
  {showSettings&&<div className="modal-backdrop" onClick={()=>setShowSettings(false)}><div className="modal" onClick={e=>e.stopPropagation()}><div className="modal-head"><h3>Your profile</h3><button className="icon-btn" onClick={()=>setShowSettings(false)}><X size={18}/></button></div><label>Country</label><CountrySelect value={user.country} onChange={v=>setUser({...user,country:v})} options={COUNTRIES}/><label>Primary language</label><select value={user.language || "English"} onChange={e=>setUser({...user,language:e.target.value})}>{LANGUAGES.map(l=><option key={l}>{l}</option>)}</select><label>Your interests</label><div className="chip-wrap">{INTERESTS.map(i=><button key={i} className={`chip ${user.interests.includes(i)?"selected":""}`} onClick={()=>toggleInterest(user.interests,x=>setUser({...user,interests:x}),i)}>{i}</button>)}</div><button className="primary wide" onClick={savePreferences}><Check size={17}/> Save preferences</button></div></div>}
  {reportOpen&&<div className="modal-backdrop" onClick={()=>setReportOpen(false)}><div className="modal" onClick={e=>e.stopPropagation()}><div className="modal-head"><h3>Report this user</h3><button className="icon-btn" onClick={()=>setReportOpen(false)}><X size={18}/></button></div>  <p className="modal-copy">Tell us what happened. For video chats, Strangersly can attach a still frame from approximately 2 seconds before you opened this report. The frame stays in a short in-memory buffer and is uploaded only when you submit. Both participants should be informed of this safety-evidence policy before video chat.</p>{reportEvidence&&<div className="evidence-preview"><img src={reportEvidence} alt="Report evidence preview"/><span>Evidence preview  ·  approx. 2 seconds earlier</span></div>}<label>Reason</label><select value={reportReason} onChange={e=>setReportReason(e.target.value)}>{["Inappropriate behavior","Harassment or bullying","Sexual content / suspected nudity","Spam or scam","Underage user","Threats or dangerous behavior","Other"].map(x=><option>{x}</option>)}</select><label>Additional details (optional)</label><textarea value={reportDetails} onChange={e=>setReportDetails(e.target.value)} maxLength={1000} placeholder="Share any useful context…"/><button className="primary wide" onClick={submitReport}><Flag size={16}/> Submit report</button></div></div>}
  {adminLoginOpen&&<div className="modal-backdrop" onClick={()=>{setAdminLoginOpen(false);setAdminSecret("");setAdminLoginError("");}}><div className="modal admin-login-modal" onClick={e=>e.stopPropagation()}><div className="modal-head"><h3>Administrator login</h3><button className="icon-btn" onClick={()=>{setAdminLoginOpen(false);setAdminSecret("");setAdminLoginError("");}}><X size={18}/></button></div><p className="modal-copy">Enter the server administrator secret key.</p><form onSubmit={submitAdminLogin} className="auth-form"><label>Secret key<input type="password" required autoFocus value={adminSecret} onChange={e=>setAdminSecret(e.target.value)} placeholder="Administrator secret"/></label>{adminLoginError&&<div className="error">{adminLoginError}</div>}<button className="primary wide" disabled={adminLoginBusy}>{adminLoginBusy?<LoaderCircle className="spin" size={17}/>:<Shield size={17}/>} Open dashboard</button></form></div></div>}
  </div>;
}