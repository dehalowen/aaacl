/**
 * Ability Arena League (AAL) — Real-Time 3D WebGL2 GLSL Black Hole & Deep-Space Engine.
 *
 * Pure inline WebGL2 (GLSL ES 3.00) raymarching shader with automatic WebGL1 (GLSL ES 1.00)
 * and lightweight Canvas2D fallbacks. Zero external CDNs, 100% CSP-nonce compliant,
 * zero extra server RAM on Render Free.
 */

const SHARED_FRAGMENT_BODY = `
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif

uniform vec2 uResolution;
uniform float uTime;
uniform vec2 uMouse;
uniform float uScroll;
uniform float uScrollVel;
uniform float uQuality;
uniform float uEnergy;
uniform vec2 uPulsePos;
uniform float uPulseTime;

float hash21(vec2 p) {
  p = fract(p * vec2(234.34, 435.345));
  p += dot(p, p + 34.23);
  return fract(p.x * p.y);
}

float hash31(vec3 p) {
  p = fract(p * 0.1031);
  p += dot(p, p.yzx + 33.33);
  return fract((p.x + p.y) * p.z);
}

float noise3(vec3 x) {
  vec3 i = floor(x);
  vec3 f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  float n000 = hash31(i + vec3(0.0, 0.0, 0.0));
  float n100 = hash31(i + vec3(1.0, 0.0, 0.0));
  float n010 = hash31(i + vec3(0.0, 1.0, 0.0));
  float n110 = hash31(i + vec3(1.0, 1.0, 0.0));
  float n001 = hash31(i + vec3(0.0, 0.0, 1.0));
  float n101 = hash31(i + vec3(1.0, 0.0, 1.0));
  float n011 = hash31(i + vec3(0.0, 1.0, 1.0));
  float n111 = hash31(i + vec3(1.0, 1.0, 1.0));
  return mix(
    mix(mix(n000, n100, f.x), mix(n010, n110, f.x), f.y),
    mix(mix(n001, n101, f.x), mix(n011, n111, f.x), f.y),
    f.z
  );
}

float fbm(vec3 p) {
  float v = 0.0;
  float a = 0.52;
  for (int i = 0; i < 4; i++) {
    v += a * noise3(p);
    p = p * 2.04 + vec3(1.7, 9.2, 4.3);
    a *= 0.5;
  }
  return v;
}

mat2 rot2(float a) {
  float c = cos(a);
  float s = sin(a);
  return mat2(c, -s, s, c);
}

vec3 starLayer(vec3 rd, float scale, float density, float t, float warp) {
  vec3 dir = rd;
  // Subtle radial stretch during rapid scroll hyperspace warp
  float edge = length(rd.xy);
  dir.z -= warp * edge * 0.28;
  dir = normalize(dir);
  vec2 sp = vec2(atan(dir.x, dir.z), asin(clamp(dir.y, -0.999, 0.999))) * scale;
  vec2 id = floor(sp);
  vec2 gv = fract(sp) - 0.5;
  float rnd = hash21(id);
  if (rnd < density) return vec3(0.0);
  vec2 off = vec2(fract(rnd * 17.3) - 0.5, fract(rnd * 41.7) - 0.5) * 0.62;
  vec2 d = gv - off;
  d.x /= (1.0 + warp * 2.4 * smoothstep(0.12, 0.85, edge));
  float dist = length(d);
  float twinkle = 0.65 + 0.35 * sin(t * (1.8 + fract(rnd * 11.1) * 3.2) + rnd * 62.8);
  float core = smoothstep(0.095, 0.008, dist) * twinkle;
  float tint = fract(rnd * 91.7);
  vec3 col = tint < 0.45
    ? vec3(0.95, 0.96, 1.0)
    : (tint < 0.8 ? vec3(0.84, 0.72, 1.0) : vec3(0.72, 0.92, 1.0));
  return col * core * (0.45 + 0.85 * fract(rnd * 7.7));
}

vec3 deepSpaceBackdrop(vec3 rd, vec2 uv, float t, float warp) {
  vec3 col = vec3(0.018, 0.014, 0.038);

  // Volumetric nebula wisps (#14092B / #2E1065 / #090518)
  float neb1 = fbm(rd * 2.4 + vec3(t * 0.018, -t * 0.012, 0.0));
  float neb2 = fbm(rd * 4.6 - vec3(t * 0.014, t * 0.01, 2.3));
  col += vec3(0.08, 0.035, 0.17) * smoothstep(0.32, 0.85, neb1) * 0.95;
  col += vec3(0.18, 0.06, 0.39) * smoothstep(0.45, 0.9, neb2) * 0.55;
  col += vec3(0.035, 0.02, 0.095) * (1.0 - abs(rd.y)) * 0.6;

  // Dual-layer 3D parallax starfield
  col += starLayer(rd, 26.0, 0.86, t, warp) * 0.95;
  col += starLayer(rd * vec3(1.0, 1.0, 1.0) + vec3(0.37, 0.19, 0.11), 46.0, 0.91, t * 1.3, warp) * 0.62;

  // Occasional diagonal plasma meteors aligned near the 12-degree AAL slash axis
  float mCycle = floor(t * 0.22);
  float mPhase = fract(t * 0.22);
  if (mPhase < 0.28) {
    float p = mPhase / 0.28;
    float seed = hash21(vec2(mCycle, 7.13));
    vec2 mUv = uv;
    mUv *= rot2(-0.21); // ~12 degrees
    float laneY = mix(-0.45, 0.52, seed);
    float headX = mix(-1.45, 1.45, p);
    float dx = mUv.x - headX;
    float dy = abs(mUv.y - laneY);
    float trail = smoothstep(-0.34, 0.0, dx) * step(dx, 0.015);
    float beam = exp(-dy * 155.0) * trail * sin(p * 3.14159);
    col += vec3(0.88, 0.72, 1.0) * beam * 0.85;
  }

  return col;
}

vec4 renderBlackHole(vec2 fragCoord) {
  vec2 uv = (fragCoord - 0.5 * uResolution) / min(uResolution.x, uResolution.y);

  // Click gravity-well lensing ripple (600ms smooth relativistic ring)
  float rippleAge = uTime - uPulseTime;
  if (uPulseTime > 0.0 && rippleAge >= 0.0 && rippleAge < 0.65) {
    float k = rippleAge / 0.65;
    vec2 pUv = (uPulsePos - 0.5) * vec2(uResolution.x / min(uResolution.x, uResolution.y), uResolution.y / min(uResolution.x, uResolution.y));
    float d = length(uv - pUv);
    float ringR = mix(0.03, 0.75, 1.0 - pow(max(1.0 - k, 0.0), 3.0));
    float ringD = (d - ringR) * 28.0;
    float wave = exp(-(ringD * ringD)) * (1.0 - k);
    vec2 pDiff = uv - pUv;
    float pLen = length(pDiff);
    vec2 pDir = pLen > 1e-4 ? pDiff / pLen : vec2(1.0, 0.0);
    uv += pDir * wave * 0.024;
  }

  // Interactive 3D camera: smooth yaw/pitch from mouse + scroll dive
  float yaw = uMouse.x * 0.28;      // ~ +/- 16 deg
  float pitch = uMouse.y * 0.16 + 0.16 + uScroll * 0.34;
  float camDist = mix(6.2, 4.9, uScroll);

  vec3 ro = vec3(0.0, 0.0, -camDist);
  ro.yz *= rot2(pitch);
  ro.xz *= rot2(yaw);

  // Subtle vertical framing offset so hero emblem sits harmoniously in front
  vec3 target = vec3(0.0, -0.18 + uScroll * 0.32, 0.0);
  vec3 fwd = normalize(target - ro);
  vec3 right = normalize(cross(vec3(0.0, 1.0, 0.0), fwd));
  vec3 up = cross(fwd, right);

  vec3 rd = normalize(fwd * 1.48 + right * uv.x + up * uv.y);

  float rs = 0.88; // Schwarzschild horizon radius
  float diskInner = rs * 1.38;
  float diskOuter = rs * 4.45;
  float swirlSpeed = 0.48 + uEnergy * 0.26;
  float maxSteps = uQuality < 0.7 ? 42.0 : (uQuality < 0.9 ? 58.0 : 76.0);

  vec3 pos = ro;
  vec3 dir = rd;
  vec3 accum = vec3(0.0);
  float trans = 1.0;
  float minR = 100.0;
  bool hitHorizon = false;

  for (int i = 0; i < 76; i++) {
    if (float(i) >= maxSteps) break;
    float r = length(pos);
    minR = min(minR, r);

    if (r < rs) {
      hitHorizon = true;
      break;
    }
    if (r > 18.0) break;

    // Gravitational ray deflection (Einstein bending)
    float grav = (1.52 * rs) / max(r * r * r, 0.22);
    float dt = clamp(r * 0.115, 0.045, 0.36);
    vec3 prevPos = pos;
    dir = normalize(dir - pos * grav * dt);
    pos += dir * dt;

    // Volumetric swirling accretion disk plane (tilted ~10 deg to match AAL slash)
    float planePrev = prevPos.y + prevPos.x * 0.14;
    float planeCurr = pos.y + pos.x * 0.14;
    float diskBand = exp(-abs(planeCurr) * 5.8);

    if ((planePrev * planeCurr <= 0.0 || diskBand > 0.08) && r > diskInner && r < diskOuter) {
      float radial = clamp((r - diskInner) / (diskOuter - diskInner), 0.0, 1.0);
      float angle = atan(pos.z, pos.x);
      float spiral = angle + (3.6 / (r + 0.35)) - uTime * swirlSpeed;

      vec3 sampleP = vec3(cos(spiral) * r * 1.15, planeCurr * 4.0, sin(spiral) * r * 1.15);
      float turb = fbm(sampleP * 1.25 + vec3(0.0, uTime * 0.12, 0.0));
      float rings = 0.62 + 0.38 * sin(r * 13.5 - uTime * 1.4 + turb * 5.2);

      // Relativistic Doppler beaming (approaching side glows incandescent white-violet)
      vec3 horiz = vec3(-pos.z, 0.0, pos.x);
      float hLen = length(horiz);
      vec3 tangent = hLen > 1e-4 ? horiz / hLen : vec3(1.0, 0.0, 0.0);
      float doppler = clamp(dot(tangent, -dir) * 0.5 + 0.5, 0.0, 1.0);
      float beamBoost = mix(0.55, 1.95, pow(max(doppler, 0.0), 1.65));

      // Palette: white-violet inner core -> #A855F7 -> #6326F6 -> dark crimson-violet outer edge
      vec3 innerCol = vec3(0.97, 0.94, 1.0);
      vec3 midCol = vec3(0.66, 0.33, 0.97);
      vec3 indigoCol = vec3(0.39, 0.15, 0.96);
      vec3 outerCol = vec3(0.34, 0.07, 0.28);

      vec3 diskCol = mix(innerCol, midCol, smoothstep(0.0, 0.32, radial));
      diskCol = mix(diskCol, indigoCol, smoothstep(0.28, 0.68, radial));
      diskCol = mix(diskCol, outerCol, smoothstep(0.65, 1.0, radial));

      float edgeFade = smoothstep(0.0, 0.11, radial) * (1.0 - smoothstep(0.62, 1.0, radial));
      float density = diskBand * edgeFade * (0.42 + 0.85 * turb) * rings;
      float alpha = clamp(density * dt * 1.55, 0.0, 0.72);

      accum += trans * diskCol * beamBoost * (1.05 + uEnergy * 0.32) * alpha * 1.45;
      trans *= (1.0 - alpha * 0.65);
      if (trans < 0.04) break;
    }
  }

  // Crisp glowing Einstein photon ring at critical lensing radius
  float pRingDist = (minR - rs * 1.13) * 14.5;
  float photonRing = exp(-(pRingDist * pRingDist));
  vec3 photonCol = vec3(0.97, 0.94, 1.0) * photonRing * (0.92 + uEnergy * 0.25);

  vec3 bg = hitHorizon ? vec3(0.008, 0.006, 0.015) : deepSpaceBackdrop(dir, uv, uTime, uScrollVel);
  vec3 finalCol = bg * trans + accum + photonCol * (hitHorizon ? 0.55 : 1.0);

  // Subtle click ripple halo highlight
  if (uPulseTime > 0.0 && rippleAge >= 0.0 && rippleAge < 0.65) {
    float k = rippleAge / 0.65;
    vec2 pUv = (uPulsePos - 0.5) * vec2(uResolution.x / min(uResolution.x, uResolution.y), uResolution.y / min(uResolution.x, uResolution.y));
    float d = length(uv - pUv);
    float ringR = mix(0.03, 0.75, 1.0 - pow(max(1.0 - k, 0.0), 3.0));
    float gDist = (d - ringR) * 34.0;
    float glow = exp(-(gDist * gDist)) * (1.0 - k);
    finalCol += vec3(0.75, 0.52, 0.99) * glow * 0.42;
  }

  // Tone-mapping (ACES-inspired filmic curve)
  finalCol = (finalCol * (2.51 * finalCol + 0.03)) / (finalCol * (2.43 * finalCol + 0.59) + 0.14);
  finalCol = pow(clamp(finalCol, 0.0, 1.0), vec3(0.95));

  // Readability dimming below hero fold so leaderboards, tables, and text stay razor sharp
  float readabilityDim = mix(1.0, 0.40, smoothstep(0.08, 0.55, uScroll));
  finalCol *= readabilityDim;

  return vec4(finalCol, 1.0);
}
`;

export const AAL_SPACE_VERTEX_GLSL3 = `#version 300 es
in vec2 aPos;
void main() {
  gl_Position = vec4(aPos, 0.0, 1.0);
}`;

export const AAL_SPACE_FRAGMENT_GLSL3 = `#version 300 es
${SHARED_FRAGMENT_BODY}
out vec4 outColor;
void main() {
  outColor = renderBlackHole(gl_FragCoord.xy);
}`;

export const AAL_SPACE_VERTEX_GLSL1 = `
attribute vec2 aPos;
void main() {
  gl_Position = vec4(aPos, 0.0, 1.0);
}`;

export const AAL_SPACE_FRAGMENT_GLSL1 = `
${SHARED_FRAGMENT_BODY}
void main() {
  gl_FragColor = renderBlackHole(gl_FragCoord.xy);
}`;

/**
 * Generates the self-contained client-side 3D WebGL2 Black Hole + Canvas2D fallback runtime script.
 * Safe for inline `<script nonce="...">` execution with zero external dependencies.
 */
export function buildAalSpace3DScript(): string {
  const vs3 = JSON.stringify(AAL_SPACE_VERTEX_GLSL3);
  const fs3 = JSON.stringify(AAL_SPACE_FRAGMENT_GLSL3);
  const vs1 = JSON.stringify(AAL_SPACE_VERTEX_GLSL1);
  const fs1 = JSON.stringify(AAL_SPACE_FRAGMENT_GLSL1);

  return `(function(){
  var canvas=document.getElementById('eh-canvas');
  if(!canvas)return;
  var reduced=window.matchMedia&&window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var fine=window.matchMedia&&window.matchMedia('(hover: hover) and (pointer: fine)').matches;
  var liveMatches=Math.max(0,Number(canvas.getAttribute('data-live-matches')||0));
  var energy=Math.min(1.0,liveMatches*0.28);

  var fxKey='aal_fx_mode';
  var fxMode='ultra';
  try{
    var saved=window.localStorage.getItem(fxKey);
    if(saved==='lite'||saved==='ultra')fxMode=saved;
  }catch(e){}

  var toggleBtn=document.getElementById('aal-fx-toggle');
  function syncToggleLabel(){
    if(!toggleBtn)return;
    toggleBtn.textContent=fxMode==='lite'?'3D: LITE':'3D: ULTRA';
    toggleBtn.setAttribute('aria-pressed',fxMode==='ultra'?'true':'false');
  }
  syncToggleLabel();

  var rafId=0,paused=false,disposed=false,using2D=false;
  var gl=null,isWebGL2=false,prog=null,buf=null,uLoc={};
  var renderScale=1.0,qualityTier=1.0;
  var mx=0,my=0,tx=0,ty=0,scrollNorm=0,scrollVel=0,lastScrollY=window.scrollY||0;
  var pulseX=0.5,pulseY=0.5,pulseTime=-10.0;
  var startTime=performance.now(),lastFrame=startTime;
  var slowMs=0;

  function computeDpr(){
    var mob=window.innerWidth<768;
    var cap=mob?1.0:1.25;
    return Math.min(window.devicePixelRatio||1,cap)*renderScale;
  }

  function resizeCanvas(){
    var dpr=computeDpr();
    var w=Math.max(1,Math.floor(window.innerWidth*dpr));
    var h=Math.max(1,Math.floor(window.innerHeight*dpr));
    if(canvas.width!==w||canvas.height!==h){
      canvas.width=w;canvas.height=h;
    }
    if(gl&&!using2D){gl.viewport(0,0,w,h);}
  }

  // Lightweight Canvas2D Black Hole + Starfield Fallback (used on LITE mode, unsupported WebGL, or webglcontextlost)
  function render2DFallback(tSec){
    var ctx=canvas.getContext('2d');
    if(!ctx)return;
    var w=canvas.width,h=canvas.height;
    var cx=w*0.5+mx*24,cy=h*0.38+my*16-scrollNorm*h*0.12;
    var r=Math.min(w,h)*0.19;
    var dim=1.0-Math.min(0.6,scrollNorm*0.85);
    ctx.fillStyle='#05040A';
    ctx.fillRect(0,0,w,h);
    ctx.save();
    ctx.globalAlpha=dim;
    var neb=ctx.createRadialGradient(cx,cy,r*0.2,cx,cy,r*3.4);
    neb.addColorStop(0,'rgba(248,240,255,0.22)');
    neb.addColorStop(0.26,'rgba(168,85,247,0.34)');
    neb.addColorStop(0.55,'rgba(99,38,246,0.16)');
    neb.addColorStop(1,'rgba(5,4,10,0)');
    ctx.fillStyle=neb;ctx.fillRect(0,0,w,h);
    // Tilted accretion disk ellipse
    ctx.save();
    ctx.translate(cx,cy);ctx.rotate(-0.18);
    ctx.beginPath();ctx.ellipse(0,0,r*2.4,r*0.52,0,0,Math.PI*2);
    var dg=ctx.createLinearGradient(-r*2.4,0,r*2.4,0);
    dg.addColorStop(0,'rgba(243,232,255,0.75)');
    dg.addColorStop(0.5,'rgba(168,85,247,0.55)');
    dg.addColorStop(1,'rgba(109,40,217,0.28)');
    ctx.strokeStyle=dg;ctx.lineWidth=Math.max(4,r*0.18);ctx.stroke();
    ctx.restore();
    // Event horizon shadow + Einstein photon ring
    ctx.beginPath();ctx.arc(cx,cy,r*0.64,0,Math.PI*2);
    ctx.fillStyle='#05040A';ctx.fill();
    ctx.lineWidth=Math.max(2,r*0.045);ctx.strokeStyle='rgba(243,232,255,0.88)';ctx.stroke();
    // Deterministic crisp stars
    for(var i=0;i<56;i++){
      var sx=((Math.sin(i*12.9898)*43758.5453)%1+1)%1*w;
      var sy=((Math.sin(i*78.233)*24634.6345)%1+1)%1*h;
      var tw=reduced?0.7:(0.45+0.45*Math.sin(tSec*1.8+i));
      ctx.fillStyle='rgba(233,213,255,'+(tw*0.65).toFixed(2)+')';
      ctx.fillRect(sx,sy,1.5,1.5);
    }
    ctx.restore();
  }

  function compile(ctx,type,src){
    var sh=ctx.createShader(type);
    if(!sh)return null;
    ctx.shaderSource(sh,src);
    ctx.compileShader(sh);
    if(!ctx.getShaderParameter(sh,ctx.COMPILE_STATUS)){
      ctx.deleteShader(sh);return null;
    }
    return sh;
  }

  function initWebGL(){
    if(fxMode==='lite'){using2D=true;return false;}
    try{
      gl=canvas.getContext('webgl2',{alpha:false,antialias:false,depth:false,stencil:false,powerPreference:'high-performance'});
      if(gl){isWebGL2=true;}
      else{
        gl=canvas.getContext('webgl',{alpha:false,antialias:false,depth:false,stencil:false,powerPreference:'high-performance'});
        isWebGL2=false;
      }
    }catch(e){gl=null;}
    if(!gl){using2D=true;return false;}

    var vs=compile(gl,gl.VERTEX_SHADER,isWebGL2?${vs3}:${vs1});
    var fs=compile(gl,gl.FRAGMENT_SHADER,isWebGL2?${fs3}:${fs1});
    if(!vs||!fs){using2D=true;return false;}

    prog=gl.createProgram();
    gl.attachShader(prog,vs);gl.attachShader(prog,fs);
    gl.linkProgram(prog);
    gl.deleteShader(vs);gl.deleteShader(fs);
    if(!gl.getProgramParameter(prog,gl.LINK_STATUS)){
      gl.deleteProgram(prog);prog=null;using2D=true;return false;
    }
    gl.useProgram(prog);

    buf=gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER,buf);
    gl.bufferData(gl.ARRAY_BUFFER,new Float32Array([-1,-1,3,-1,-1,3]),gl.STATIC_DRAW);
    var loc=gl.getAttribLocation(prog,'aPos');
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc,2,gl.FLOAT,false,0,0);

    uLoc={
      uResolution:gl.getUniformLocation(prog,'uResolution'),
      uTime:gl.getUniformLocation(prog,'uTime'),
      uMouse:gl.getUniformLocation(prog,'uMouse'),
      uScroll:gl.getUniformLocation(prog,'uScroll'),
      uScrollVel:gl.getUniformLocation(prog,'uScrollVel'),
      uQuality:gl.getUniformLocation(prog,'uQuality'),
      uEnergy:gl.getUniformLocation(prog,'uEnergy'),
      uPulsePos:gl.getUniformLocation(prog,'uPulsePos'),
      uPulseTime:gl.getUniformLocation(prog,'uPulseTime')
    };
    using2D=false;
    return true;
  }

  function drawGL(tSec){
    if(!gl||!prog)return;
    gl.uniform2f(uLoc.uResolution,canvas.width,canvas.height);
    gl.uniform1f(uLoc.uTime,tSec);
    gl.uniform2f(uLoc.uMouse,mx,my);
    gl.uniform1f(uLoc.uScroll,scrollNorm);
    gl.uniform1f(uLoc.uScrollVel,scrollVel);
    gl.uniform1f(uLoc.uQuality,qualityTier);
    gl.uniform1f(uLoc.uEnergy,energy);
    gl.uniform2f(uLoc.uPulsePos,pulseX,pulseY);
    gl.uniform1f(uLoc.uPulseTime,pulseTime);
    gl.drawArrays(gl.TRIANGLES,0,3);
  }

  function disposeWebGL(){
    if(rafId){cancelAnimationFrame(rafId);rafId=0;}
    if(gl){
      try{
        if(buf){gl.deleteBuffer(buf);buf=null;}
        if(prog){gl.deleteProgram(prog);prog=null;}
        var loseExt=gl.getExtension('WEBGL_lose_context');
        if(loseExt)loseExt.loseContext();
      }catch(e){}
      gl=null;prog=null;buf=null;
    }
  }

  function replaceCanvas(){
    if(!canvas||!canvas.parentNode)return canvas;
    canvas.removeEventListener('webglcontextlost',onContextLost);
    var fresh=canvas.cloneNode(false);
    canvas.parentNode.replaceChild(fresh,canvas);
    canvas=fresh;
    canvas.addEventListener('webglcontextlost',onContextLost,false);
    return canvas;
  }

  function onContextLost(ev){
    ev.preventDefault();
    if(rafId){cancelAnimationFrame(rafId);rafId=0;}
    using2D=true;
    gl=null;prog=null;buf=null;
    replaceCanvas();
    resizeCanvas();
    render2DFallback((performance.now()-startTime)*0.001);
  }
  canvas.addEventListener('webglcontextlost',onContextLost,false);

  function onScroll(){
    var sy=window.scrollY||0;
    var max=Math.max(1,document.documentElement.scrollHeight-window.innerHeight);
    scrollNorm=Math.max(0,Math.min(1,sy/max));
    if(!reduced){
      var dy=Math.abs(sy-lastScrollY);
      scrollVel=Math.min(1.0,scrollVel+dy*0.012);
    }
    lastScrollY=sy;
  }

  function onPointerMove(e){
    tx=((e.clientX/Math.max(1,window.innerWidth))-0.5)*2.0;
    ty=((e.clientY/Math.max(1,window.innerHeight))-0.5)*2.0;
  }

  function onSpaceClick(e){
    if(reduced||using2D)return;
    if(e.target&&e.target.closest&&e.target.closest('a,button,input,select,.cmd-modal'))return;
    pulseX=e.clientX/Math.max(1,window.innerWidth);
    pulseY=1.0-(e.clientY/Math.max(1,window.innerHeight));
    pulseTime=(performance.now()-startTime)*0.001;
  }

  function onVisChange(){
    paused=document.hidden;
    if(!paused&&!reduced&&!disposed&&!rafId){
      lastFrame=performance.now();
      rafId=requestAnimationFrame(tick);
    }
  }

  window.addEventListener('resize',resizeCanvas,{passive:true});
  window.addEventListener('scroll',onScroll,{passive:true});
  document.addEventListener('visibilitychange',onVisChange);
  if(!reduced&&fine){
    window.addEventListener('pointermove',onPointerMove,{passive:true});
    document.addEventListener('click',onSpaceClick,{passive:true});
  }

  if(toggleBtn){
    toggleBtn.addEventListener('click',function(ev){
      fxMode=fxMode==='ultra'?'lite':'ultra';
      try{window.localStorage.setItem(fxKey,fxMode);}catch(e){}
      syncToggleLabel();
      if(window.aalSparkBurst)window.aalSparkBurst(ev.clientX,ev.clientY);
      if(fxMode==='lite'){
        disposeWebGL();
        replaceCanvas();
        using2D=true;
        resizeCanvas();
        render2DFallback((performance.now()-startTime)*0.001);
      }else{
        disposeWebGL();
        replaceCanvas();
        if(initWebGL()){
          resizeCanvas();
          if(reduced){drawGL(0.0);}
          else if(!paused&&!disposed&&!rafId){lastFrame=performance.now();rafId=requestAnimationFrame(tick);}
        }else{
          replaceCanvas();
          using2D=true;
          resizeCanvas();
          render2DFallback((performance.now()-startTime)*0.001);
        }
      }
    });
  }

  initWebGL();
  resizeCanvas();
  onScroll();

  function tick(now){
    rafId=0;
    if(paused||disposed)return;
    var dt=now-lastFrame;
    lastFrame=now;

    // Adaptive 60 FPS Governor: step down scale & raymarch tier if avg frame > 20ms for > 1s
    if(!using2D&&dt>20&&dt<250){
      slowMs+=dt;
      if(slowMs>1000){
        slowMs=0;
        if(renderScale>0.8){renderScale=0.78;qualityTier=0.78;resizeCanvas();}
        else if(renderScale>0.65){renderScale=0.62;qualityTier=0.62;resizeCanvas();}
      }
    }else if(dt<=18){
      slowMs=Math.max(0,slowMs-dt*0.5);
    }

    mx+=(tx-mx)*0.055;
    my+=(ty-my)*0.055;
    scrollVel*=0.86;
    if(scrollVel<0.002)scrollVel=0;

    var tSec=(now-startTime)*0.001;
    if(using2D){render2DFallback(tSec);}
    else{drawGL(tSec);}

    if(!reduced){rafId=requestAnimationFrame(tick);}
  }

  if(reduced){
    // Static crisp single frame for prefers-reduced-motion
    if(using2D){render2DFallback(0.0);}
    else{drawGL(0.0);}
  }else{
    rafId=requestAnimationFrame(tick);
  }

  function dispose(){
    disposed=true;
    if(rafId){cancelAnimationFrame(rafId);rafId=0;}
    window.removeEventListener('resize',resizeCanvas);
    window.removeEventListener('scroll',onScroll);
    document.removeEventListener('visibilitychange',onVisChange);
    window.removeEventListener('pointermove',onPointerMove);
    document.removeEventListener('click',onSpaceClick);
    canvas.removeEventListener('webglcontextlost',onContextLost);
    disposeWebGL();
  }
  window.addEventListener('pagehide',dispose,{once:true});
})();`;
}
