import { ShapeUtils, Vector2 } from './vendor/three.module.min.js';
import { ink } from './aegis-vector.js';

// Screen-space ribbons carry their local coordinates, so the same one-pixel
// core stays antialiased through a roll or a change in device pixel ratio.
const vertex = `#version 300 es
layout(location=0) in vec3 position;
layout(location=1) in vec4 ribbon;
layout(location=2) in vec4 surface;
uniform vec2 viewport;
out vec3 point;
out vec4 line;
out vec4 style;
void main() {
  point = position;
  line = ribbon;
  style = surface;
  gl_Position = vec4(position.xy / viewport * vec2(2.,-2.) + vec2(-1.,1.),0.,1.);
}`;

const fragment = `#version 300 es
precision highp float;
in vec3 point;
in vec4 line;
in vec4 style;
uniform vec4 pose;
uniform float time;
out vec4 color;

float bandEdge(vec2 local, float angle) {
  float d = local.y*.046 + local.x*.018 - .82*cos(time*2.35+pose.w)
    + .32*sin(angle*2.);
  return exp(-abs(d)*4.5);
}

void main() {
  vec2 p = (point.xy - pose.xy) / pose.z;
  float angle = style.z;
  float incidence = abs(cos(angle + pose.w - .44));
  float depth = clamp(.54 + point.z * .021, .15, 1.);
  float sweep = p.x*.019 - p.y*.009 + sin(time*2.17 + pose.w)*.54;
  float reflection = exp(-abs(sweep+.27*sin(angle*2.))*9.);
  float scan = .96 + .04*cos(gl_FragCoord.y*1.57);
  float alpha = style.y;
  vec3 ice = vec3(.55,.8,1.);
  vec3 rgb;
  if (line.w < 0.) {
    // Translucent folds with narrow travelling reflections, no scene lights.
    float fold = style.x;
    float falloff = exp(-abs(p.x)*.057);
    float facet = bandEdge(p,angle);
    float value = .022 + .09*fold + .105*incidence*depth
      + .09*falloff + reflection*(.09+.16*fold) + facet*(.07+.10*fold);
    rgb = vec3(.014,.033,.072) + ice*value*scan;
    alpha *= .86;
    if (style.w > .5) {
      float core = exp(-abs(p.x)*.67);
      rgb = vec3(1.,.085,.13) + vec3(0.,.41,.28)*core;
      alpha = style.y;
    }
  } else {
    float along = clamp(line.x/line.z,0.,1.);
    float dist = length(vec2(line.x-clamp(line.x,0.,line.z),line.y));
    float aa = max(.28, .57*fwidth(dist));
    float core = 1.-smoothstep(line.w-aa,line.w+aa,dist);
    float halo = exp(-dist*.51);
    float glint = exp(-abs(sweep)*19.);
    float strength = style.x*(.37+.27*depth+.34*incidence+.61*glint);
    rgb = mix(vec3(.25,.54,.92),vec3(.91,.975,1.),core);
    if (style.w > .5) {
      rgb = mix(vec3(1.,.025,.04),vec3(1.,.4,.38),core);
      strength = 1.1;
      halo = exp(-dist*.23);
    }
    if (style.w < -.5) {
      strength *= pow(1.-along,2.)*(1.35+.1*sin(along*27.-time*24.));
      halo = exp(-dist*.33);
    }
    alpha *= clamp(strength*(core + halo*(.26+.41*glint)),0.,1.);
    rgb *= scan + .14*glint;
  }
  color = vec4(rgb*alpha,alpha);
}`;

function link(gl) {
  const program = gl.createProgram();
  for (const [type,source] of [[gl.VERTEX_SHADER,vertex],[gl.FRAGMENT_SHADER,fragment]]) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
    gl.deleteShader(shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program,gl.LINK_STATUS)) {
    const reason = gl.getProgramInfoLog(program);
    gl.deleteProgram(program);
    throw new Error(reason);
  }
  return program;
}

export function hologram(canvas) {
  const gl = canvas.getContext('webgl2', { alpha:true, antialias:false, depth:false });
  if (!gl) return null;
  let program;
  try {
    program = link(gl);
  } catch (error) {
    console.warn('圣盾投影初始化失败，使用线稿模式',error);
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return null;
  }
  gl.useProgram(program);
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.ONE,gl.ONE_MINUS_SRC_ALPHA);
  const buffer = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER,buffer);
  const stride = 11;
  for (const [id,count,offset] of [[0,3,0],[1,4,3],[2,4,7]]) {
    gl.enableVertexAttribArray(id);
    gl.vertexAttribPointer(id,count,gl.FLOAT,false,stride*4,offset*4);
  }
  const viewport = gl.getUniformLocation(program,'viewport');
  const pose = gl.getUniformLocation(program,'pose');
  const clock = gl.getUniformLocation(program,'time');
  let data = new Float32Array(2048*stride);
  let used = 0;

  function emit(x,y,z,u,v,len,radius,weight,opacity,angle,kind) {
    if (used+stride > data.length) {
      const expanded = new Float32Array(data.length*2);
      expanded.set(data);
      data = expanded;
    }
    data[used++] = x; data[used++] = y; data[used++] = z;
    data[used++] = u; data[used++] = v; data[used++] = len; data[used++] = radius;
    data[used++] = weight; data[used++] = opacity; data[used++] = angle; data[used++] = kind;
  }

  function segment(a,b,tone,width,opacity,trail) {
    const dx = b[0]-a[0], dy = b[1]-a[1];
    const len = Math.hypot(dx,dy);
    if (len < .1) return;
    const nx = dx/len, ny = dy/len;
    const kind = trail ? -1 : tone === ink.accent ? 1 : 0;
    const strength = tone === ink.fine ? .32 : tone === ink.seam ? .59 : 1;
    const angle = Math.atan2(dy,dx);
    const pad = kind ? 16 : Math.min(9,2+len*.22);
    for (const corner of [0,1,2,2,1,3]) {
      const u = corner&1 ? len+pad : -pad;
      const v = corner&2 ? pad : -pad;
      emit(a[0]+nx*u-ny*v,a[1]+ny*u+nx*v,corner&1 ? b[2] : a[2],
        u,v,len,width*.43,strength,opacity,angle,kind);
    }
  }

  // Preserve the pen's painter order, including partially obscured engines.
  function path(points,tone,width,fill,closed,opacity,trail = false) {
    if (opacity <= 0) return;
    if (fill) {
      const triangles = ShapeUtils.triangulateShape(points.map(([x,y])=>new Vector2(x,y)),[]);
      const [a,b] = points;
      const angle = Math.atan2(b[1]-a[1],b[0]-a[0]);
      for (const tri of triangles) for (const index of tri) {
        const [x,y,z] = points[index];
        emit(x,y,z,0,0,0,-1,fill === ink.panel ? 1 : 0,opacity,angle,fill === ink.accent ? 1 : 0);
      }
    }
    if (tone) for (let i=closed ? 0 : 1; i<points.length; i++) {
      segment(points[i ? i-1 : points.length-1],points[i],tone,width,opacity,trail);
    }
  }

  function begin(w,h,t,view) {
    used = 0;
    gl.viewport(0,0,canvas.width,canvas.height);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.uniform2f(viewport,w,h);
    gl.uniform4f(pose,view.x,view.y,view.unit,view.bank);
    gl.uniform1f(clock,t);
  }
  function render() {
    gl.bufferData(gl.ARRAY_BUFFER,data.subarray(0,used),gl.STREAM_DRAW);
    gl.drawArrays(gl.TRIANGLES,0,used/stride);
  }
  function dispose() {
    gl.deleteBuffer(buffer);
    gl.deleteProgram(program);
    gl.getExtension('WEBGL_lose_context')?.loseContext();
  }
  return { path, begin, render, dispose, lost: () => gl.isContextLost() };
}
