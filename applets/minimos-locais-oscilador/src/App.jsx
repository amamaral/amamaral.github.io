import React, { useState, useRef, useEffect, useMemo } from "react";

// ============================================================
//  Mínimos locais no ajuste por mínimos quadrados
//  Modelo: y(t) = A e^{-γt} cos(ω t + φ) + ruído
//  A e γ são "conhecidos"; ajustamos (ω, φ).
//  Superfície de χ²(ω,φ) = Σ [ (y_i - ŷ(t_i)) / σ ]²
// ============================================================

// ---------- ranges / resolução ----------
const WMIN = 2, WMAX = 14;               // janela em ω (rad/s)
const PMIN = -Math.PI, PMAX = Math.PI;   // janela em φ (rad)
const FW = 560, FH = 400;                // área do gráfico (interna)
const ML = 58, MR = 90, MT = 14, MB = 46; // margens (eixos + barra de cor)
const CW = ML + FW + MR;                 // largura total do canvas
const CH = MT + FH + MB;                 // altura total do canvas
const DW = 560, DH = 250;                // canvas dos dados

// ---------- utilitários ----------
function mulberry32(a){return function(){a|=0;a=a+0x6D2B79F5|0;let t=Math.imul(a^a>>>15,1|a);t=t+Math.imul(t^t>>>7,61|t)^t;return((t^t>>>14)>>>0)/4294967296;};}
function gauss(rng){let u=0,v=0;while(u===0)u=rng();while(v===0)v=rng();return Math.sqrt(-2*Math.log(u))*Math.cos(2*Math.PI*v);}
function wrapPi(p){let x=(p+Math.PI)%(2*Math.PI);if(x<0)x+=2*Math.PI;return x-Math.PI;}
function clamp(x,a,b){return x<a?a:x>b?b:x;}
function hexToRgb(h){const n=parseInt(h.slice(1),16);return[(n>>16)&255,(n>>8)&255,n&255];}

// colormap perceptual (viridis)
const VIR=[[68,1,84],[59,82,139],[33,145,140],[94,201,98],[253,231,37]];
function viridis(t){t=clamp(t,0,1)*(VIR.length-1);const i=Math.floor(t),f=t-i;const a=VIR[i],b=VIR[Math.min(i+1,VIR.length-1)];return[a[0]+(b[0]-a[0])*f,a[1]+(b[1]-a[1])*f,a[2]+(b[2]-a[2])*f];}
const PAL=["#5B8FF9","#61DDAA","#7262FD","#78D3F8","#9661BC","#F6903D","#008685","#F08BB4","#65789B","#E8B004","#5AD8A6","#945FB9"];
const GOLD="#FFD98A", CYAN="#22D3EE", MAG="#FF3DDB", INK="#2b3648";

// mapeamento pixel <-> parâmetro (agora com margens)
const xOf=(w)=>ML+((w-WMIN)/(WMAX-WMIN))*(FW-1);
const yOf=(p)=>MT+((PMAX-p)/(PMAX-PMIN))*(FH-1);

// prepara o canvas em alta resolução: ajusta o backing-store ao tamanho exibido
// (× devicePixelRatio) e aplica uma transformação para desenhar em coordenadas lógicas (lw × lh).
function prep(canvas,lw,lh,cssW){
  if(!canvas)return null;
  const dpr=Math.min(window.devicePixelRatio||1,2);
  const w=Math.max(1,Math.round((cssW||lw)*dpr));
  const h=Math.round(w*lh/lw);
  if(canvas.width!==w||canvas.height!==h){canvas.width=w;canvas.height=h;}
  const ctx=canvas.getContext("2d");
  ctx.setTransform(w/lw,0,0,h/lh,0,0);
  return ctx;
}

// perda bruta (soma dos quadrados dos resíduos) — usada pelo otimizador e nos leitores
function lossAt(data,A,gamma,w,p){let l=0;const {t,y,N}=data;for(let i=0;i<N;i++){const r=y[i]-A*Math.exp(-gamma*t[i])*Math.cos(w*t[i]+p);l+=r*r;}return l;}

// ---------- geração de dados ----------
function genData(p){
  const {w0,phi0,A,gamma,sigma,N,T,seed}=p;
  const rng=mulberry32(seed>>>0);
  const raw=[];for(let i=0;i<N;i++)raw.push(rng()*T);raw.sort((a,b)=>a-b); // amostragem não-uniforme
  const t=new Float64Array(N),y=new Float64Array(N);
  for(let i=0;i<N;i++){t[i]=raw[i];y[i]=A*Math.exp(-gamma*t[i])*Math.cos(w0*t[i]+phi0)+sigma*gauss(rng);}
  return {t,y,N,T,w0,phi0};
}

// ---------- superfície de χ² (cálculo separável) + periodograma ----------
function computeGrid(data,A,gamma){
  const {t,y,N}=data;
  const w=new Float64Array(N),yw=new Float64Array(N),w2=new Float64Array(N);
  let SYY=0,U=0;
  for(let i=0;i<N;i++){const wi=Math.exp(-gamma*t[i]);w[i]=wi;yw[i]=y[i]*wi;w2[i]=wi*wi;SYY+=y[i]*y[i];U+=wi*wi;}
  const grid=new Float32Array(FW*FH);
  const power=new Float64Array(FW),Parr=new Float64Array(FW),Qarr=new Float64Array(FW);
  const cph=new Float64Array(FH),sph=new Float64Array(FH),c2=new Float64Array(FH),s2=new Float64Array(FH);
  for(let j=0;j<FH;j++){const phi=PMAX-(j/(FH-1))*(PMAX-PMIN);cph[j]=Math.cos(phi);sph[j]=Math.sin(phi);c2[j]=Math.cos(2*phi);s2[j]=Math.sin(2*phi);}
  let gmin=Infinity,gmax=-Infinity;
  for(let ii=0;ii<FW;ii++){
    const om=WMIN+(ii/(FW-1))*(WMAX-WMIN);
    let P=0,Q=0,G=0,H=0;
    for(let i=0;i<N;i++){const a=om*t[i];const ca=Math.cos(a),sa=Math.sin(a);P+=yw[i]*ca;Q+=yw[i]*sa;G+=w2[i]*Math.cos(2*a);H+=w2[i]*Math.sin(2*a);}
    Parr[ii]=P;Qarr[ii]=Q;power[ii]=P*P+Q*Q;
    for(let j=0;j<FH;j++){
      const cross=cph[j]*P-sph[j]*Q;
      const quad=0.5*U+0.5*(c2[j]*G-s2[j]*H);
      const L=SYY-2*A*cross+A*A*quad;
      grid[j*FW+ii]=L;
      if(L<gmin)gmin=L;if(L>gmax)gmax=L;
    }
  }
  return {grid,gmin,gmax,power,Parr,Qarr};
}

// ---------- otimizador (Levenberg–Marquardt ou gradiente descendente) ----------
function optimize(data,A,gamma,w0,p0,method,maxIter){
  const {t,y,N}=data;
  const ex=new Float64Array(N);for(let i=0;i<N;i++)ex[i]=Math.exp(-gamma*t[i]);
  let w=w0,p=wrapPi(p0),lambda=1e-2;
  function ev(w,p){let Sww=0,Swp=0,Spp=0,gw=0,gp=0,loss=0;for(let i=0;i<N;i++){const ph=w*t[i]+p;const c=Math.cos(ph),s=Math.sin(ph);const r=y[i]-A*ex[i]*c;const Jw=A*ex[i]*t[i]*s,Jp=A*ex[i]*s;Sww+=Jw*Jw;Swp+=Jw*Jp;Spp+=Jp*Jp;gw+=Jw*r;gp+=Jp*r;loss+=r*r;}return{Sww,Swp,Spp,gw,gp,loss};}
  let cur=ev(w,p);const traj=[{w,p}];
  for(let it=0;it<maxIter;it++){
    if(method==="GD"){
      const lr=0.6;
      const dw=-lr*cur.gw/(cur.Sww+1e-9), dp=-lr*cur.gp/(cur.Spp+1e-9);
      w=w+dw;p=wrapPi(p+dp);cur=ev(w,p);traj.push({w,p});
      if(Math.abs(dw)+Math.abs(dp)<1e-8)break;
    }else{
      let ok=false,tries=0;
      while(!ok&&tries<8){
        const a=cur.Sww*(1+lambda),b=cur.Swp,d=cur.Spp*(1+lambda);const det=a*d-b*b;
        if(Math.abs(det)<1e-18){lambda*=4;tries++;continue;}
        const dw=(-cur.gw*d+b*cur.gp)/det, dp=(b*cur.gw-a*cur.gp)/det;
        const nw=w+dw,np=wrapPi(p+dp),nc=ev(nw,np);
        if(nc.loss<cur.loss){w=nw;p=np;cur=nc;lambda=Math.max(lambda*0.5,1e-9);ok=true;}
        else{lambda=Math.min(lambda*4,1e9);tries++;}
      }
      traj.push({w,p});
      if(!ok)break;
      const n=traj.length;if(it>2&&Math.abs(traj[n-1].w-traj[n-2].w)<1e-9&&Math.abs(wrapPi(traj[n-1].p-traj[n-2].p))<1e-9)break;
    }
  }
  return traj;
}

// inicialização pelo pico do periodograma
function specInit(grid){
  let bi=0,bv=-Infinity;for(let i=0;i<FW;i++)if(grid.power[i]>bv){bv=grid.power[i];bi=i;}
  const om=WMIN+(bi/(FW-1))*(WMAX-WMIN);
  return {w:om,p:wrapPi(Math.atan2(-grid.Qarr[bi],grid.Parr[bi]))};
}

// bacias de atração
function computeBasins(data,A,gamma,nx,ny,maxIter){
  const N=data.N,stride=Math.max(1,Math.ceil(N/150));
  const t=[],y=[];for(let i=0;i<N;i+=stride){t.push(data.t[i]);y.push(data.y[i]);}
  const sub={t:Float64Array.from(t),y:Float64Array.from(y),N:t.length,T:data.T};
  const la=(w,p)=>{let l=0;for(let i=0;i<sub.N;i++){const r=sub.y[i]-A*Math.exp(-gamma*sub.t[i])*Math.cos(w*sub.t[i]+p);l+=r*r;}return l;};
  const centers=[],assign=new Int32Array(nx*ny);
  const tolW=0.4*(2*Math.PI/data.T),tolP=0.4;
  for(let jy=0;jy<ny;jy++)for(let jx=0;jx<nx;jx++){
    const w0=WMIN+(jx/(nx-1))*(WMAX-WMIN),p0=PMAX-(jy/(ny-1))*(PMAX-PMIN);
    const tr=optimize(sub,A,gamma,w0,p0,"LM",maxIter),e=tr[tr.length-1],el=la(e.w,e.p);
    let f=-1;for(let k=0;k<centers.length;k++)if(Math.abs(centers[k].w-e.w)<tolW&&Math.abs(wrapPi(centers[k].p-e.p))<tolP){f=k;break;}
    if(f<0){centers.push({w:e.w,p:wrapPi(e.p),loss:el});f=centers.length-1;}
    assign[jy*nx+jx]=f;
  }
  let gi=0,gv=Infinity;for(let k=0;k<centers.length;k++)if(centers[k].loss<gv){gv=centers[k].loss;gi=k;}
  return {assign,centers,globalIdx:gi,nx,ny};
}

// ---------- desenho da superfície + eixos + barra de cor ----------
const GAMMA=0.6, STRETCH=0.6;
function fmtChi(v){const a=Math.abs(v);if(a>=1e4)return (v/1000).toFixed(0)+"k";if(a>=1000)return (v/1000).toFixed(1)+"k";if(a>=100)return v.toFixed(0);if(a>=10)return v.toFixed(0);return v.toFixed(1);}

function drawField(fctx,grid,basins,showBasins,s2){
  fctx.clearRect(0,0,CW,CH);
  fctx.fillStyle="#ffffff";fctx.fillRect(0,0,CW,CH);
  // heatmap: desenhado em um canvas auxiliar FW×FH e reescalado (respeita a transformação de alta resolução)
  const {gmin,gmax}=grid,g=grid.grid;
  const range=STRETCH*Math.max(gmax-gmin,1e-9),nB=14;
  const nf=(L)=>{let x=(L-gmin)/range;if(x<0)x=0;if(x>1)x=1;return Math.pow(x,GAMMA);};
  const heat=document.createElement("canvas");heat.width=FW;heat.height=FH;const hctx=heat.getContext("2d");
  const img=hctx.createImageData(FW,FH);
  for(let j=0;j<FH;j++)for(let i=0;i<FW;i++){
    const idx=j*FW+i,tv=nf(g[idx]),col=viridis(tv),band=Math.floor(tv*nB);
    let edge=false;
    if(i>0&&Math.floor(nf(g[idx-1])*nB)!==band)edge=true;
    if(!edge&&j>0&&Math.floor(nf(g[idx-FW])*nB)!==band)edge=true;
    let r=col[0],gg=col[1],b=col[2];if(edge){r*=0.5;gg*=0.5;b*=0.5;}
    const o=idx*4;img.data[o]=r;img.data[o+1]=gg;img.data[o+2]=b;img.data[o+3]=255;
  }
  hctx.putImageData(img,0,0);
  fctx.imageSmoothingEnabled=true;
  fctx.drawImage(heat,0,0,FW,FH,ML,MT,FW,FH);
  // bacias
  if(showBasins&&basins){
    const {assign,nx,ny,globalIdx}=basins;
    const off=document.createElement("canvas");off.width=nx;off.height=ny;const octx=off.getContext("2d");
    const oi=octx.createImageData(nx,ny);
    for(let jy=0;jy<ny;jy++)for(let jx=0;jx<nx;jx++){const k=assign[jy*nx+jx];const c=hexToRgb(k===globalIdx?GOLD:PAL[k%PAL.length]);const o=(jy*nx+jx)*4;oi.data[o]=c[0];oi.data[o+1]=c[1];oi.data[o+2]=c[2];oi.data[o+3]=255;}
    octx.putImageData(oi,0,0);
    fctx.imageSmoothingEnabled=false;fctx.globalAlpha=0.5;fctx.drawImage(off,0,0,nx,ny,ML,MT,FW,FH);fctx.globalAlpha=1;fctx.imageSmoothingEnabled=true;
  }
  // moldura fechada
  fctx.strokeStyle=INK;fctx.lineWidth=1.2;fctx.strokeRect(ML,MT,FW,FH);
  fctx.fillStyle="#3a4453";
  // ticks ω (para dentro) + rótulos
  fctx.font="12px Georgia, 'Times New Roman', serif";fctx.textAlign="center";
  for(let w=2;w<=14;w+=2){const x=xOf(w);
    fctx.beginPath();fctx.moveTo(x,MT+FH);fctx.lineTo(x,MT+FH-7);fctx.stroke();
    fctx.beginPath();fctx.moveTo(x,MT);fctx.lineTo(x,MT+7);fctx.stroke();
    fctx.fillText(String(w),x,MT+FH+16);}
  // ticks φ (para dentro) + rótulos
  fctx.textAlign="right";
  [["−π",-Math.PI],["−π/2",-Math.PI/2],["0",0],["π/2",Math.PI/2],["π",Math.PI]].forEach(([lab,v])=>{
    const y=yOf(v);
    fctx.beginPath();fctx.moveTo(ML,y);fctx.lineTo(ML+7,y);fctx.stroke();
    fctx.beginPath();fctx.moveTo(ML+FW,y);fctx.lineTo(ML+FW-7,y);fctx.stroke();
    fctx.fillText(lab,ML-6,y+4);});
  // títulos de eixo
  fctx.textAlign="center";fctx.font="13px Georgia, serif";fctx.fillStyle=INK;
  fctx.fillText("ω  (rad/s)",ML+FW/2,CH-6);
  fctx.save();fctx.translate(14,MT+FH/2);fctx.rotate(-Math.PI/2);fctx.fillText("φ  (rad)",0,0);fctx.restore();
  // barra de cor (χ²)
  const CBX=ML+FW+26,CBW=16,CBY=MT,CBH=FH;
  for(let yy=0;yy<CBH;yy++){const v=1-yy/(CBH-1);const c=viridis(v);fctx.fillStyle="rgb("+(c[0]|0)+","+(c[1]|0)+","+(c[2]|0)+")";fctx.fillRect(CBX,CBY+yy,CBW,1);}
  fctx.strokeStyle=INK;fctx.lineWidth=1;fctx.strokeRect(CBX,CBY,CBW,CBH);
  fctx.fillStyle="#3a4453";fctx.font="11px Georgia, serif";fctx.textAlign="left";
  for(let k=0;k<=4;k++){const vv=k/4;const yv=CBY+(1-vv)*CBH;const val=(gmin+range*Math.pow(vv,1/GAMMA))*s2;
    fctx.beginPath();fctx.moveTo(CBX+CBW,yv);fctx.lineTo(CBX+CBW+4,yv);fctx.stroke();
    fctx.fillText(fmtChi(val)+(k===4?"+":""),CBX+CBW+7,yv+4);}
  fctx.textAlign="center";fctx.font="13px Georgia, serif";fctx.fillStyle=INK;fctx.fillText("χ²",CBX+CBW/2,CBY-4);
}

function drawX(ctx,x,y,r){ctx.beginPath();ctx.moveTo(x-r,y-r);ctx.lineTo(x+r,y+r);ctx.moveTo(x+r,y-r);ctx.lineTo(x-r,y+r);ctx.stroke();}

// trajetória única
function drawOverlay(octx,trueW,trueP,traj,idx){
  octx.clearRect(0,0,CW,CH);
  if(traj&&traj.length){
    const upto=Math.min(idx,traj.length-1);
    octx.lineWidth=2;octx.strokeStyle="rgba(255,255,255,0.92)";octx.beginPath();
    let started=false,prevP=null;
    for(let k=0;k<=upto;k++){const pt=traj[k],X=xOf(pt.w),Y=yOf(pt.p);
      if(!started){octx.moveTo(X,Y);started=true;}
      else if(Math.abs(pt.p-prevP)>Math.PI){octx.stroke();octx.beginPath();octx.moveTo(X,Y);}
      else octx.lineTo(X,Y);
      prevP=pt.p;}
    octx.stroke();
    const s=traj[0];octx.strokeStyle="#ffffff";octx.lineWidth=2;octx.beginPath();octx.arc(xOf(s.w),yOf(s.p),5,0,2*Math.PI);octx.stroke();
    const c=traj[upto];octx.fillStyle=CYAN;octx.beginPath();octx.arc(xOf(c.w),yOf(c.p),5,0,2*Math.PI);octx.fill();octx.strokeStyle="#0e2a33";octx.lineWidth=1.2;octx.stroke();
  }
  const tx=xOf(trueW),ty=yOf(trueP);
  octx.lineWidth=4;octx.strokeStyle="rgba(0,0,0,0.55)";drawX(octx,tx,ty,7);
  octx.lineWidth=2.5;octx.strokeStyle=MAG;drawX(octx,tx,ty,7);
}

// várias trajetórias (multistart)
function drawMulti(octx,trueW,trueP,list,frac){
  octx.clearRect(0,0,CW,CH);
  list.forEach(o=>{
    const tr=o.traj,upto=Math.max(1,Math.floor(frac*(tr.length-1)));
    octx.strokeStyle=o.color;octx.globalAlpha=0.6;octx.lineWidth=1.7;octx.beginPath();
    let started=false,prevP=null;
    for(let k=0;k<=upto;k++){const pt=tr[k],X=xOf(pt.w),Y=yOf(pt.p);
      if(!started){octx.moveTo(X,Y);started=true;}
      else if(Math.abs(pt.p-prevP)>Math.PI){octx.stroke();octx.beginPath();octx.moveTo(X,Y);}
      else octx.lineTo(X,Y);prevP=pt.p;}
    octx.stroke();octx.globalAlpha=1;
    const s=tr[0];octx.strokeStyle=o.color;octx.lineWidth=1.2;octx.beginPath();octx.arc(xOf(s.w),yOf(s.p),3,0,2*Math.PI);octx.stroke();
    const e=tr[upto];octx.beginPath();octx.arc(xOf(e.w),yOf(e.p),4.5,0,2*Math.PI);octx.fillStyle=o.success?GOLD:o.color;octx.fill();octx.strokeStyle="#1b1b1b";octx.lineWidth=1;octx.stroke();
  });
  const tx=xOf(trueW),ty=yOf(trueP);
  octx.lineWidth=4;octx.strokeStyle="rgba(0,0,0,0.55)";drawX(octx,tx,ty,7);
  octx.lineWidth=2.5;octx.strokeStyle=MAG;drawX(octx,tx,ty,7);
}

// ---------- painel de dados ----------
function dataScaffold(dctx,data,A,gamma){
  dctx.clearRect(0,0,DW,DH);
  const {t,y,N,T}=data;
  let ymin=Infinity,ymax=-Infinity;for(let i=0;i<N;i++){if(y[i]<ymin)ymin=y[i];if(y[i]>ymax)ymax=y[i];}
  const pad=0.15*((ymax-ymin)||1);ymin-=pad;ymax+=pad;
  const L=46,R=12,Tp=12,B=28,pw=DW-L-R,ph=DH-Tp-B;
  const X=(tt)=>L+(tt/T)*pw, Y=(v)=>Tp+(1-(v-ymin)/(ymax-ymin))*ph;
  dctx.strokeStyle=INK;dctx.lineWidth=1.2;dctx.strokeRect(L,Tp,pw,ph); // caixa fechada
  dctx.fillStyle="#5a6675";dctx.font="11px Georgia, 'Times New Roman', serif";
  const nx=5;for(let k=0;k<=nx;k++){const tv=T*k/nx,xx=X(tv);dctx.beginPath();dctx.moveTo(xx,Tp+ph);dctx.lineTo(xx,Tp+ph-6);dctx.stroke();dctx.beginPath();dctx.moveTo(xx,Tp);dctx.lineTo(xx,Tp+6);dctx.stroke();dctx.textAlign="center";dctx.fillText(tv.toFixed(0),xx,Tp+ph+13);} // ticks para dentro
  const nyk=4;for(let k=0;k<=nyk;k++){const v=ymin+(ymax-ymin)*k/nyk,yy=Y(v);dctx.beginPath();dctx.moveTo(L,yy);dctx.lineTo(L+6,yy);dctx.stroke();dctx.beginPath();dctx.moveTo(L+pw,yy);dctx.lineTo(L+pw-6,yy);dctx.stroke();dctx.textAlign="right";dctx.fillText(v.toFixed(1),L-4,yy+3);}
  const M=420;
  dctx.strokeStyle="rgba(90,120,160,0.55)";dctx.lineWidth=1.5;dctx.beginPath();
  for(let i=0;i<=M;i++){const tt=T*i/M,v=A*Math.exp(-gamma*tt)*Math.cos(data.w0*tt+data.phi0);i?dctx.lineTo(X(tt),Y(v)):dctx.moveTo(X(tt),Y(v));}dctx.stroke();
  dctx.fillStyle="#1f2a37";for(let i=0;i<N;i++){dctx.beginPath();dctx.arc(X(t[i]),Y(y[i]),2.2,0,2*Math.PI);dctx.fill();}
  dctx.fillStyle="#5a6675";dctx.textAlign="center";dctx.fillText("t",L+pw/2,DH-3);
  dctx.save();dctx.translate(11,Tp+ph/2);dctx.rotate(-Math.PI/2);dctx.fillText("y(t)",0,0);dctx.restore();
  return {X,Y,T,M};
}
function drawData(dctx,data,A,gamma,w,p){
  const {X,Y,T,M}=dataScaffold(dctx,data,A,gamma);
  dctx.strokeStyle="#E8543F";dctx.lineWidth=2;dctx.beginPath();
  for(let i=0;i<=M;i++){const tt=T*i/M,v=A*Math.exp(-gamma*tt)*Math.cos(w*tt+p);i?dctx.lineTo(X(tt),Y(v)):dctx.moveTo(X(tt),Y(v));}dctx.stroke();
}
function drawDataMulti(dctx,data,A,gamma,list,frac){
  const {X,Y,T,M}=dataScaffold(dctx,data,A,gamma);
  list.forEach(o=>{const tr=o.traj,e=tr[Math.max(1,Math.floor(frac*(tr.length-1)))];
    dctx.strokeStyle=o.color;dctx.globalAlpha=o.success?0.9:0.4;dctx.lineWidth=o.success?1.9:1.1;dctx.beginPath();
    for(let i=0;i<=M;i++){const tt=T*i/M,v=A*Math.exp(-gamma*tt)*Math.cos(e.w*tt+e.p);i?dctx.lineTo(X(tt),Y(v)):dctx.moveTo(X(tt),Y(v));}dctx.stroke();dctx.globalAlpha=1;});
}

// ============================================================
function Ctrl({label,val,min,max,step,onChange,fmt}){
  return (
    <div className="mb-2">
      <div className="flex justify-between text-xs text-slate-600 mb-1"><span>{label}</span><span className="font-mono text-slate-800">{fmt?fmt(val):val}</span></div>
      <input type="range" min={min} max={max} step={step} value={val} onChange={e=>onChange(parseFloat(e.target.value))} className="w-full accent-rose-600"/>
    </div>
  );
}
function Btn({onClick,children,active,disabled}){
  return <button onClick={onClick} disabled={disabled} className={"text-xs px-2.5 py-1.5 rounded border transition "+(disabled?"opacity-40 cursor-not-allowed border-slate-300 text-slate-400 ":active?"bg-slate-800 text-white border-slate-800 ":"bg-white text-slate-700 border-slate-300 hover:border-slate-500 hover:bg-slate-50 ")}>{children}</button>;
}
// glifos da legenda
const GCross=({c})=> <svg width="14" height="14" style={{verticalAlign:"-2px"}}><line x1="3" y1="3" x2="11" y2="11" stroke={c} strokeWidth="2.4"/><line x1="11" y1="3" x2="3" y2="11" stroke={c} strokeWidth="2.4"/></svg>;
const GRing=({c})=> <svg width="14" height="14" style={{verticalAlign:"-2px"}}><circle cx="7" cy="7" r="4.5" fill="none" stroke={c} strokeWidth="2"/></svg>;
const GDot=({c})=> <svg width="14" height="14" style={{verticalAlign:"-2px"}}><circle cx="7" cy="7" r="4.5" fill={c} stroke="#0e2a33" strokeWidth="1"/></svg>;
const GLine=()=> <svg width="20" height="14" style={{verticalAlign:"-2px"}}><line x1="1" y1="7" x2="19" y2="7" stroke="#7262FD" strokeWidth="2.2"/></svg>;

export default function App(){
  const [P,setP]=useState({w0:8,phi0:0.8,A:1,gamma:0,sigma:0.35,N:120,T:10,seed:7});
  const set=(k)=>(v)=>setP(s=>({...s,[k]:v}));
  const [method,setMethod]=useState("LM");
  const [maxIter,setMaxIter]=useState(120);
  const [nStarts,setNStarts]=useState(12);
  const [current,setCurrent]=useState({w:8,p:0.8});
  const [traj,setTraj]=useState([]);
  const [multi,setMulti]=useState(null);
  const [basins,setBasins]=useState(null);
  const [showBasins,setShowBasins]=useState(false);
  const [computing,setComputing]=useState(false);

  const fieldRef=useRef(null),overlayRef=useRef(null),dataRef=useRef(null),rafRef=useRef(0);
  const fieldWrapRef=useRef(null),dataWrapRef=useRef(null);
  const [fieldW,setFieldW]=useState(0),[dataW,setDataW]=useState(0);
  const fieldWRef=useRef(CW),dataWRef=useRef(DW);
  useEffect(()=>{fieldWRef.current=fieldW||CW;},[fieldW]);
  useEffect(()=>{dataWRef.current=dataW||DW;},[dataW]);

  // mede a largura exibida dos gráficos e re-renderiza quando a janela muda (preenchimento + nitidez)
  useEffect(()=>{
    const fc=fieldWrapRef.current,dc=dataWrapRef.current;
    if(fc)setFieldW(fc.clientWidth);
    if(dc)setDataW(dc.clientWidth);
    if(typeof ResizeObserver==="undefined")return;
    const ro=new ResizeObserver(entries=>{for(const e of entries){if(e.target===fc)setFieldW(e.contentRect.width);if(e.target===dc)setDataW(e.contentRect.width);}});
    if(fc)ro.observe(fc);if(dc)ro.observe(dc);
    return ()=>ro.disconnect();
  },[]);

  const data=useMemo(()=>genData(P),[P.w0,P.phi0,P.A,P.gamma,P.sigma,P.N,P.T,P.seed]);
  const grid=useMemo(()=>computeGrid(data,P.A,P.gamma),[data,P.A,P.gamma]);

  const sigEff=Math.max(P.sigma,0.02), s2=1/(sigEff*sigEff);
  const chiNow=lossAt(data,P.A,P.gamma,current.w,current.p)*s2;
  const chiRed=chiNow/Math.max(P.N-2,1);

  // reset ao mudar dados
  useEffect(()=>{cancelAnimationFrame(rafRef.current);setCurrent({w:P.w0,p:P.phi0});setTraj([]);setMulti(null);setBasins(null);setShowBasins(false);},[data]);

  function redraw(){
    const fw=fieldWRef.current,dw=dataWRef.current;
    const fctx=prep(fieldRef.current,CW,CH,fw);if(fctx)drawField(fctx,grid,basins,showBasins,s2);
    const octx=prep(overlayRef.current,CW,CH,fw);if(octx){if(multi)drawMulti(octx,P.w0,P.phi0,multi,1);else drawOverlay(octx,P.w0,P.phi0,traj,traj.length-1);}
    const dctx=prep(dataRef.current,DW,DH,dw);if(dctx){if(multi)drawDataMulti(dctx,data,P.A,P.gamma,multi,1);else drawData(dctx,data,P.A,P.gamma,current.w,current.p);}
  }
  useEffect(()=>{redraw();},[grid,basins,showBasins,s2,fieldW,dataW,multi,traj,current,P.A,P.gamma,P.w0,P.phi0]);

  function animate(tr){
    cancelAnimationFrame(rafRef.current);
    if(!tr||!tr.length)return;
    let idx=0;const step=Math.max(1,Math.floor(tr.length/60));
    const loop=()=>{
      const octx=prep(overlayRef.current,CW,CH,fieldWRef.current);drawOverlay(octx,P.w0,P.phi0,tr,idx);
      const dctx=prep(dataRef.current,DW,DH,dataWRef.current);const pt=tr[Math.min(idx,tr.length-1)];drawData(dctx,data,P.A,P.gamma,pt.w,pt.p);
      if(idx>=tr.length-1){setCurrent({w:pt.w,p:pt.p});setTraj(tr.slice());return;}
      idx=Math.min(idx+step,tr.length-1);rafRef.current=requestAnimationFrame(loop);
    };loop();
  }
  function animateMulti(list){
    cancelAnimationFrame(rafRef.current);
    const maxLen=Math.max.apply(null,list.map(o=>o.traj.length));
    let f=0;const df=1/clamp(maxLen,30,90);
    const loop=()=>{
      const octx=prep(overlayRef.current,CW,CH,fieldWRef.current);drawMulti(octx,P.w0,P.phi0,list,f);
      const dctx=prep(dataRef.current,DW,DH,dataWRef.current);drawDataMulti(dctx,data,P.A,P.gamma,list,f);
      if(f>=1){setMulti(list);return;}
      f=Math.min(1,f+df);rafRef.current=requestAnimationFrame(loop);
    };loop();
  }
  function runFrom(w,p){setMulti(null);const tr=optimize(data,P.A,P.gamma,w,p,method,maxIter);animate(tr);}
  function multiRun(){
    cancelAnimationFrame(rafRef.current);setTraj([]);
    const K=nStarts, lossTrue=lossAt(data,P.A,P.gamma,P.w0,P.phi0), list=[];
    for(let k=0;k<K;k++){
      const w=WMIN+((k+0.5)/K)*(WMAX-WMIN);
      const p=PMIN+Math.random()*(PMAX-PMIN);
      const tr=optimize(data,P.A,P.gamma,w,p,method,maxIter);
      const e=tr[tr.length-1],el=lossAt(data,P.A,P.gamma,e.w,e.p);
      list.push({traj:tr,color:PAL[k%PAL.length],success:el<lossTrue*1.15+1e-9});
    }
    animateMulti(list);
  }
  function onClick(e){
    const r=e.currentTarget.getBoundingClientRect();const sx=CW/r.width,sy=CH/r.height;
    const px=(e.clientX-r.left)*sx-ML, py=(e.clientY-r.top)*sy-MT;
    if(px<-12||px>FW+12||py<-12||py>FH+12)return;
    runFrom(clamp(WMIN+(clamp(px,0,FW-1)/(FW-1))*(WMAX-WMIN),WMIN,WMAX),clamp(PMAX-(clamp(py,0,FH-1)/(FH-1))*(PMAX-PMIN),PMIN,PMAX));
  }
  function randomStart(){runFrom(WMIN+Math.random()*(WMAX-WMIN),PMIN+Math.random()*(PMAX-PMIN));}
  function reset(){cancelAnimationFrame(rafRef.current);setTraj([]);setMulti(null);setCurrent({w:P.w0,p:P.phi0});}
  function newNoise(){setP(s=>({...s,seed:(s.seed+1)%100000}));}
  function specRun(){const s=specInit(grid);runFrom(s.w,s.p);}
  function toggleBasins(){
    if(showBasins){setShowBasins(false);return;}
    if(basins){setShowBasins(true);return;}
    setComputing(true);
    setTimeout(()=>{const b=computeBasins(data,P.A,P.gamma,66,48,60);setBasins(b);setShowBasins(true);setComputing(false);},20);
  }

  const dW=current.w-P.w0, dP=wrapPi(current.p-P.phi0);
  const fmtR=(v)=>v.toFixed(2);
  const successCount=multi?multi.filter(o=>o.success).length:0;

  return (
    <div className="w-full min-h-screen bg-slate-100 p-4 text-slate-800" style={{fontFamily:"system-ui, sans-serif"}}>
      <div className="max-w-[1800px] mx-auto">
        <h1 className="text-lg font-semibold text-slate-900">Mínimos locais no ajuste por mínimos quadrados</h1>
        <p className="text-sm text-slate-600 mt-1">Este exemplo mostra por que o ajuste por mínimos quadrados pode falhar: dependendo da <span className="font-medium">condição inicial</span>, o otimizador converge para um <span className="font-medium">mínimo local</span> e devolve uma solução errada para <span className="font-mono">(ω,φ)</span>. Clique na figura para escolher um ponto de partida e ver para onde ele desce — ou use o <span className="font-medium">multistart</span> para lançar várias partidas de uma vez.</p>
        <div className="mt-2 p-2 rounded bg-white border border-slate-200 text-sm" style={{fontFamily:"Georgia, serif"}}>
          modelo:&nbsp; ŷ(t) = A·e<sup>−γt</sup>·cos(ω t + φ)&nbsp;&nbsp;·&nbsp;&nbsp;χ²(ω,φ) = Σ<sub>i</sub> [ ( y<sub>i</sub> − ŷ(t<sub>i</sub>) ) ⁄ σ ]²&nbsp;&nbsp;<span className="text-slate-500">(A, γ conhecidos; ajusta-se ω, φ)</span>
        </div>

        <div className="flex flex-wrap gap-4 mt-4 items-start">
          {/* visuais */}
          <div className="flex-1 basis-[420px] min-w-[300px] space-y-3">
            <div>
              <div className="text-xs text-slate-500 mb-1">Superfície de <span className="font-mono">χ²(ω,φ)</span> — eixo horizontal: ω · eixo vertical: φ · cor: valor de χ²</div>
              <div ref={fieldWrapRef} className="relative w-full rounded overflow-hidden border border-slate-300 bg-white shadow-sm" style={{aspectRatio:CW+" / "+CH, cursor:"crosshair"}}>
                <canvas ref={fieldRef} width={CW} height={CH} style={{position:"absolute",inset:0,width:"100%",height:"100%"}}/>
                <canvas ref={overlayRef} width={CW} height={CH} onClick={onClick} style={{position:"absolute",inset:0,width:"100%",height:"100%"}}/>
              </div>
              {/* legenda dos símbolos */}
              <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-600 mt-1.5">
                <span className="inline-flex items-center gap-1"><GCross c={MAG}/> verdadeiro (ω₀,φ₀)</span>
                <span className="inline-flex items-center gap-1"><GRing c="#64748b"/> ponto de partida</span>
                <span className="inline-flex items-center gap-1"><GDot c={CYAN}/> posição atual</span>
                <span className="inline-flex items-center gap-1"><GDot c={GOLD}/> chegou ao mínimo global</span>
                <span className="inline-flex items-center gap-1"><GLine/> trajetórias (multistart)</span>
                <span className="text-slate-400">escuro = χ² baixo (vale)</span>
              </div>
            </div>
            <div>
              <div className="text-xs text-slate-500 mb-1">Dados e ajuste&nbsp; <span style={{color:"#8AA3C0"}}>— sinal verdadeiro</span> &nbsp; <span style={{color:"#E8543F"}}>— ajuste ŷ(t)</span>{multi&&<span className="text-slate-400"> · cada linha colorida = um ajuste do multistart</span>}</div>
              <div ref={dataWrapRef} className="w-full rounded border border-slate-300 bg-white shadow-sm" style={{aspectRatio:"560 / 250"}}>
                <canvas ref={dataRef} width={DW} height={DH} style={{display:"block",width:"100%",height:"100%"}}/>
              </div>
            </div>
          </div>

          {/* controles */}
          <div className="basis-[300px] max-w-[320px] grow-0 shrink-0 space-y-3">
            <div className="p-3 rounded bg-white border border-slate-200">
              <div className="text-xs font-semibold text-slate-700 mb-2 uppercase tracking-wide">Sinal</div>
              <Ctrl label="ω₀ (rad/s)" val={P.w0} min={4} max={12} step={0.05} onChange={set("w0")} fmt={fmtR}/>
              <Ctrl label="φ₀ (rad)" val={P.phi0} min={-Math.PI} max={Math.PI} step={0.02} onChange={set("phi0")} fmt={fmtR}/>
              <Ctrl label="A" val={P.A} min={0.2} max={2} step={0.05} onChange={set("A")} fmt={fmtR}/>
              <Ctrl label="γ (amortecimento)" val={P.gamma} min={0} max={0.4} step={0.005} onChange={set("gamma")} fmt={(v)=>v.toFixed(3)}/>
              <Ctrl label="σ (ruído)" val={P.sigma} min={0} max={1} step={0.01} onChange={set("sigma")} fmt={fmtR}/>
              <Ctrl label="N (pontos)" val={P.N} min={40} max={260} step={1} onChange={(v)=>set("N")(Math.round(v))} fmt={(v)=>String(Math.round(v))}/>
              <Ctrl label="T (janela)" val={P.T} min={6} max={16} step={0.2} onChange={set("T")} fmt={(v)=>v.toFixed(1)}/>
            </div>

            <div className="p-3 rounded bg-white border border-slate-200">
              <div className="text-xs font-semibold text-slate-700 mb-2 uppercase tracking-wide">Otimizador</div>
              <div className="flex gap-2 mb-2">
                <Btn active={method==="LM"} onClick={()=>setMethod("LM")}>Levenberg–Marquardt</Btn>
                <Btn active={method==="GD"} onClick={()=>setMethod("GD")}>Grad. desc.</Btn>
              </div>
              <Ctrl label="iterações máx." val={maxIter} min={20} max={300} step={1} onChange={(v)=>setMaxIter(Math.round(v))} fmt={(v)=>String(Math.round(v))}/>
              <Ctrl label="trajetórias (multistart)" val={nStarts} min={4} max={24} step={1} onChange={(v)=>setNStarts(Math.round(v))} fmt={(v)=>String(Math.round(v))}/>
              <div className="flex flex-wrap gap-2 mt-2">
                <Btn onClick={multiRun} active={!!multi}>Multistart</Btn>
                <Btn onClick={randomStart}>Início aleatório</Btn>
                <Btn onClick={specRun}>Inicializar pelo espectro</Btn>
                <Btn onClick={reset}>Reiniciar</Btn>
                <Btn onClick={newNoise}>Novo ruído</Btn>
                <Btn onClick={toggleBasins} active={showBasins} disabled={computing}>{computing?"calculando…":showBasins?"Ocultar bacias":"Mostrar bacias"}</Btn>
              </div>
            </div>

            <div className="p-3 rounded bg-white border border-slate-200 text-sm">
              <div className="text-xs font-semibold text-slate-700 mb-2 uppercase tracking-wide">Estado</div>
              {multi ? (
                <div className="text-xs leading-snug">
                  <div className="font-mono mb-1"><span className="text-slate-500">partidas:</span> {nStarts} &nbsp; <span className="text-slate-500">no mínimo global:</span> <span className={successCount>0?"text-emerald-600":"text-rose-600"}>{successCount}</span>/{nStarts}</div>
                  <div className="text-slate-500">Pontos em <span style={{color:"#C79A3A"}}>dourado</span> convergiram ao mínimo global; os demais ficaram presos em mínimos locais. Mesmo problema, mesma otimização — só muda a condição inicial.</div>
                </div>
              ) : (
                <>
                  <div className="grid grid-cols-2 gap-x-3 gap-y-1 font-mono text-xs">
                    <span className="text-slate-500">ω atual</span><span>{current.w.toFixed(3)}</span>
                    <span className="text-slate-500">φ atual</span><span>{wrapPi(current.p).toFixed(3)}</span>
                    <span className="text-slate-500">Δω</span><span className={Math.abs(dW)<0.1?"text-emerald-600":"text-rose-600"}>{dW>=0?"+":""}{dW.toFixed(3)}</span>
                    <span className="text-slate-500">Δφ</span><span className={Math.abs(dP)<0.1?"text-emerald-600":"text-rose-600"}>{dP>=0?"+":""}{dP.toFixed(3)}</span>
                    <span className="text-slate-500">χ²</span><span>{chiNow.toFixed(0)}</span>
                    <span className="text-slate-500">χ² / (N−2)</span><span className={chiRed<1.5?"text-emerald-600":"text-rose-600"}>{chiRed.toFixed(2)}</span>
                  </div>
                  <div className="mt-2 text-xs text-slate-500 leading-snug">
                    {Math.abs(dW)<0.1&&Math.abs(dP)<0.1 ? "Convergiu no mínimo global — o ajuste segue o sinal verdadeiro e χ²/(N−2) ≈ 1." : "Preso em um mínimo local — o ajuste erra a frequência/fase e χ²/(N−2) ≫ 1. Clique em outra região perto do ✕."}
                  </div>
                </>
              )}
            </div>

            <div className="p-3 rounded bg-slate-50 border border-slate-200 text-xs text-slate-600 leading-relaxed">
              <div className="font-semibold text-slate-700 mb-1">O que observar</div>
              O pente de mínimos ao longo de ω tem espaçamento ~2π/T (resolução de Fourier). No mínimo global, χ²/(N−2) ≈ 1 (o ajuste "explica" o ruído); num mínimo local, χ² é muito maior. Aumente <span className="font-mono">T</span> → mais dentes no pente e bacia global mais estreita; aumente <span className="font-mono">σ</span> → superfície mais rugosa. O <span className="font-medium">multistart</span> mostra quantas partidas caem no mínimo certo; "inicializar pelo espectro" cai direto na bacia global — o truque prático (periodograma → refino local).
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
