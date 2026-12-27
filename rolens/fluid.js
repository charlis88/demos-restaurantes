/* Humo/vapor con los colores de la bandera de Venezuela donde se toca o se desliza el dedo
   (el mismo efecto de la demo de Arepa Burger). */
(function(){
if(matchMedia('(prefers-reduced-motion: reduce)').matches)return;
const canvas=document.getElementById('fx');
const gl=canvas.getContext('webgl2',{alpha:true,premultipliedAlpha:false,antialias:false,depth:false,stencil:false});
if(!gl){canvas.remove();return}
if(!gl.getExtension('EXT_color_buffer_float')){canvas.remove();return}
gl.getExtension('OES_texture_float_linear');
const CFG={SIM:128,DYE:768,VEL_DISS:1.6,DYE_DISS:1.0,PRESSURE_IT:18,CURL:16,RADIUS:.0003,FORCE:3800,INTENSITY:.55};
function sh(type,src){const s=gl.createShader(type);gl.shaderSource(s,'#version 300 es\nprecision highp float;\nprecision highp sampler2D;\n'+src);gl.compileShader(s);if(!gl.getShaderParameter(s,gl.COMPILE_STATUS))console.warn(gl.getShaderInfoLog(s));return s}
const VS=sh(gl.VERTEX_SHADER,`in vec2 p;out vec2 uv,l,r,t,b;uniform vec2 tx;void main(){uv=p*.5+.5;l=uv-vec2(tx.x,0);r=uv+vec2(tx.x,0);t=uv+vec2(0,tx.y);b=uv-vec2(0,tx.y);gl_Position=vec4(p,0,1);}`);
function prog(fs){const p=gl.createProgram();gl.attachShader(p,VS);gl.attachShader(p,sh(gl.FRAGMENT_SHADER,fs));gl.bindAttribLocation(p,0,'p');gl.linkProgram(p);const u={};const n=gl.getProgramParameter(p,gl.ACTIVE_UNIFORMS);for(let i=0;i<n;i++){const a=gl.getActiveUniform(p,i);u[a.name]=gl.getUniformLocation(p,a.name)}return{p,u}}
const IN='in vec2 uv,l,r,t,b;out vec4 o;';
const P={
 splat:prog(IN+`uniform sampler2D T;uniform float ar;uniform vec3 col;uniform vec2 pt;uniform float rad;void main(){vec2 d=uv-pt;d.x*=ar;vec3 s=exp(-dot(d,d)/rad)*col;o=vec4(texture(T,uv).xyz+s,1);}`),
 adv:prog(IN+`uniform sampler2D V,S;uniform vec2 tx;uniform float dt,diss;void main(){vec2 c=uv-dt*texture(V,uv).xy*tx;o=texture(S,c)/(1.+diss*dt);o.a=1.;}`),
 div:prog(IN+`uniform sampler2D V;void main(){float L=texture(V,l).x,R=texture(V,r).x,Tt=texture(V,t).y,B=texture(V,b).y;vec2 C=texture(V,uv).xy;if(l.x<0.)L=-C.x;if(r.x>1.)R=-C.x;if(t.y>1.)Tt=-C.y;if(b.y<0.)B=-C.y;o=vec4(.5*(R-L+Tt-B),0,0,1);}`),
 curl:prog(IN+`uniform sampler2D V;void main(){o=vec4(.5*(texture(V,r).y-texture(V,l).y-texture(V,t).x+texture(V,b).x),0,0,1);}`),
 vort:prog(IN+`uniform sampler2D V,C;uniform float k,dt;void main(){float L=texture(C,l).x,R=texture(C,r).x,Tt=texture(C,t).x,B=texture(C,b).x,c=texture(C,uv).x;vec2 f=.5*vec2(abs(Tt)-abs(B),abs(R)-abs(L));f/=length(f)+1e-4;f*=k*c;f.y*=-1.;o=vec4(texture(V,uv).xy+f*dt,0,1);}`),
 pres:prog(IN+`uniform sampler2D Pp,D;void main(){o=vec4((texture(Pp,l).x+texture(Pp,r).x+texture(Pp,b).x+texture(Pp,t).x-texture(D,uv).x)*.25,0,0,1);}`),
 grad:prog(IN+`uniform sampler2D Pp,V;void main(){vec2 v=texture(V,uv).xy-vec2(texture(Pp,r).x-texture(Pp,l).x,texture(Pp,t).x-texture(Pp,b).x);o=vec4(v,0,1);}`),
 mul:prog(IN+`uniform sampler2D T;uniform float v;void main(){o=v*texture(T,uv);}`),
 show:prog(IN+`uniform sampler2D T;uniform float k;void main(){vec3 c=texture(T,uv).rgb*k;float m=max(c.r,max(c.g,c.b));vec3 h=c/(m+1e-4);float a=clamp(m,0.,.8);o=vec4(h,a);}`)
};
gl.bindBuffer(gl.ARRAY_BUFFER,gl.createBuffer());gl.bufferData(gl.ARRAY_BUFFER,new Float32Array([-1,-1,-1,1,1,1,1,-1]),gl.STATIC_DRAW);
gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,gl.createBuffer());gl.bufferData(gl.ELEMENT_ARRAY_BUFFER,new Uint16Array([0,1,2,0,2,3]),gl.STATIC_DRAW);
gl.vertexAttribPointer(0,2,gl.FLOAT,false,0,0);gl.enableVertexAttribArray(0);
function fbo(w,h,ifmt,fmt){gl.activeTexture(gl.TEXTURE0);const t=gl.createTexture();gl.bindTexture(gl.TEXTURE_2D,t);
 for(const [k,v] of [[gl.TEXTURE_MIN_FILTER,gl.LINEAR],[gl.TEXTURE_MAG_FILTER,gl.LINEAR],[gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE],[gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE]])gl.texParameteri(gl.TEXTURE_2D,k,v);
 gl.texImage2D(gl.TEXTURE_2D,0,ifmt,w,h,0,fmt,gl.HALF_FLOAT,null);const f=gl.createFramebuffer();gl.bindFramebuffer(gl.FRAMEBUFFER,f);gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,t,0);
 gl.viewport(0,0,w,h);gl.clear(gl.COLOR_BUFFER_BIT);
 return{t,f,w,h,bind(i){gl.activeTexture(gl.TEXTURE0+i);gl.bindTexture(gl.TEXTURE_2D,t);return i}}}
function dbl(w,h,i,f){let a=fbo(w,h,i,f),b=fbo(w,h,i,f);return{w,h,get r(){return a},get w_(){return b},swap(){[a,b]=[b,a]}}}
let vel,dye,div,curl,pres,simW,simH,dyeW,dyeH;
function size(base){const ar=innerWidth/innerHeight;return ar>1?[Math.round(base*ar),base]:[base,Math.round(base/ar)]}
function init(){[simW,simH]=size(CFG.SIM);[dyeW,dyeH]=size(CFG.DYE);
 vel=dbl(simW,simH,gl.RG16F,gl.RG);dye=dbl(dyeW,dyeH,gl.RGBA16F,gl.RGBA);div=fbo(simW,simH,gl.R16F,gl.RED);curl=fbo(simW,simH,gl.R16F,gl.RED);pres=dbl(simW,simH,gl.R16F,gl.RED)}
let lastW=0,lastH=0;
function resize(){
 // en el teléfono la barra del navegador cambia la altura al bajar: solo se reinicia si cambia mucho
 if(Math.abs(innerWidth-lastW)<2&&Math.abs(innerHeight-lastH)<140&&vel)return;lastW=innerWidth;lastH=innerHeight;
 const d=Math.min(devicePixelRatio,1.5);canvas.width=Math.floor(innerWidth*d);canvas.height=Math.floor(innerHeight*d);init()}
addEventListener('resize',resize);resize();
function blit(target){if(target){gl.viewport(0,0,target.w,target.h);gl.bindFramebuffer(gl.FRAMEBUFFER,target.f)}else{gl.viewport(0,0,gl.drawingBufferWidth,gl.drawingBufferHeight);gl.bindFramebuffer(gl.FRAMEBUFFER,null)}gl.drawElements(gl.TRIANGLES,6,gl.UNSIGNED_SHORT,0)}
function use(pr,w,h){gl.useProgram(pr.p);if(pr.u.tx)gl.uniform2f(pr.u.tx,1/w,1/h);return pr.u}
function splat(x,y,dx,dy,col){
 let u=use(P.splat,simW,simH);gl.uniform1i(u.T,vel.r.bind(0));gl.uniform1f(u.ar,canvas.width/canvas.height);gl.uniform2f(u.pt,x,y);gl.uniform3f(u.col,dx,dy,0);gl.uniform1f(u.rad,CFG.RADIUS*(canvas.width>canvas.height?1:1.6));blit(vel.w_);vel.swap();
 u=use(P.splat,dyeW,dyeH);gl.uniform1i(u.T,dye.r.bind(0));gl.uniform3f(u.col,col[0],col[1],col[2]);blit(dye.w_);dye.swap();
}
function step(dt){
 gl.disable(gl.BLEND);
 let u=use(P.curl,simW,simH);gl.uniform1i(u.V,vel.r.bind(0));blit(curl);
 u=use(P.vort,simW,simH);gl.uniform1i(u.V,vel.r.bind(0));gl.uniform1i(u.C,curl.bind(1));gl.uniform1f(u.k,CFG.CURL);gl.uniform1f(u.dt,dt);blit(vel.w_);vel.swap();
 u=use(P.div,simW,simH);gl.uniform1i(u.V,vel.r.bind(0));blit(div);
 u=use(P.mul,simW,simH);gl.uniform1i(u.T,pres.r.bind(0));gl.uniform1f(u.v,.8);blit(pres.w_);pres.swap();
 u=use(P.pres,simW,simH);gl.uniform1i(u.D,div.bind(1));for(let i=0;i<CFG.PRESSURE_IT;i++){gl.uniform1i(u.Pp,pres.r.bind(0));blit(pres.w_);pres.swap()}
 u=use(P.grad,simW,simH);gl.uniform1i(u.Pp,pres.r.bind(0));gl.uniform1i(u.V,vel.r.bind(1));blit(vel.w_);vel.swap();
 u=use(P.adv,simW,simH);gl.uniform2f(u.tx,1/simW,1/simH);gl.uniform1i(u.V,vel.r.bind(0));gl.uniform1i(u.S,vel.r.bind(0));gl.uniform1f(u.dt,dt);gl.uniform1f(u.diss,CFG.VEL_DISS);blit(vel.w_);vel.swap();
 u=use(P.adv,dyeW,dyeH);gl.uniform2f(u.tx,1/simW,1/simH);gl.uniform1i(u.V,vel.r.bind(0));gl.uniform1i(u.S,dye.r.bind(1));gl.uniform1f(u.diss,CFG.DYE_DISS);blit(dye.w_);dye.swap();
}
function render(){gl.disable(gl.BLEND);const u=use(P.show,dyeW,dyeH);gl.uniform1i(u.T,dye.r.bind(0));gl.uniform1f(u.k,CFG.INTENSITY);
 gl.clearColor(0,0,0,0);gl.bindFramebuffer(gl.FRAMEBUFFER,null);gl.viewport(0,0,gl.drawingBufferWidth,gl.drawingBufferHeight);gl.clear(gl.COLOR_BUFFER_BIT);blit(null)}
const FLAG=[[1,.78,0],[.08,.3,.95],[.95,.08,.17]];
let last=performance.now(),px=null,py=null,active=0;
function onMove(x,y,touch){const nx=x/innerWidth,ny=1-y/innerHeight;if(px===null){px=nx;py=ny;
   // al tocar sale una bocanada pequeña aunque el dedo no se mueva
   for(let i=0;i<3;i++){const a=i*2.09+Math.random();splat(nx+Math.cos(a)*.006,ny+Math.sin(a)*.006,Math.cos(a)*420,Math.sin(a)*420,FLAG[i].map(v=>v*.5))}
   active=4;return}
 let dx=nx-px,dy=ny-py;const d=Math.hypot(dx,dy);px=nx;py=ny;if(d<1e-4)return;
 const ux=dx/d,uy=dy/d,ox=-uy,oy=ux,gap=(touch?.03:.022);const f=CFG.FORCE*(touch?1.3:1);
 for(let i=0;i<3;i++){const o=(i-1)*gap;const c=FLAG[i].map(v=>v*(.35+Math.min(1,d*40)*.4));splat(nx+ox*o/(innerWidth/innerHeight),ny+oy*o,dx*f,dy*f,c)}
 active=4}
// con el dedo se usan los eventos táctiles, porque al deslizar la página el navegador corta los "pointer"
addEventListener('touchstart',e=>{const t=e.changedTouches[0];px=null;onMove(t.clientX,t.clientY,true)},{passive:true});
addEventListener('touchmove',e=>{const t=e.touches[0];if(t)onMove(t.clientX,t.clientY,true)},{passive:true});
addEventListener('touchend',()=>{px=null},{passive:true});
addEventListener('pointermove',e=>{if(e.pointerType!=='touch')onMove(e.clientX,e.clientY,false)},{passive:true});
addEventListener('pointerdown',e=>{if(e.pointerType!=='touch'){px=null;onMove(e.clientX,e.clientY,true)}},{passive:true});
// solo calcula mientras hay humo en pantalla (ahorra batería)
let drawn=true;
function loop(now){const dt=Math.min(.033,(now-last)/1000);last=now;
 if(active>0){active-=dt;step(dt);render();drawn=true}else if(drawn){gl.bindFramebuffer(gl.FRAMEBUFFER,null);gl.clearColor(0,0,0,0);gl.clear(gl.COLOR_BUFFER_BIT);init();drawn=false}
 requestAnimationFrame(loop)}
requestAnimationFrame(loop);
})();
