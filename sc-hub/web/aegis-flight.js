import { ink, mix, ramp, pen } from './aegis-vector.js';

// Interpolate noise in seconds so the camera follows the same path at any FPS.
function noise(time, seed) {
  const i = Math.floor(time);
  function sample(index) {
    const v = Math.sin(index*127.1 + seed*311.7)*43758.5453;
    return 2*(v-Math.floor(v))-1;
  }
  return mix(sample(i), sample(i+1), ramp(time-i, 0, 1));
}

function camera(t, w, h, size, seed) {
  const jump = 1 - (1-ramp(t,.14,.83))**2;
  const recoil = ramp(t,.42,.66) - 1.16*ramp(t,.66,1.18) + .16*ramp(t,1.18,1.68);
  const climb = ramp(t,.54,3.42);
  const bank = ramp(t,.85,2.87)*(1-ramp(t,2.87,4.66));
  const settle = ramp(t,4.11,5.37);
  const drift = noise(t*1.6,seed)*bank;
  const span = 137 - 24*ramp(t,.65,2.25) + 17*ramp(t,2.25,4.08);
  const unit = mix(Math.min(w,h)/span*(1.13-.13*jump),size/192,settle);
  return {
    unit, distance: 205 + 56*climb,
    pitch: (-1.03 + .68*climb + .07*recoil)*(1-ramp(t,3.4,4.73)),
    bank: -.33*bank + .006*drift,
    roll: .115*bank,
    x: w/2 + unit*mix(-2.4*bank, -1.2, settle),
    y: mix(h*(.72+.48*(1-jump)-.25*climb+.027*recoil),h/2-unit*25.48,settle),
  };
}

function plume(draw, x, y, z, power, t) {
  if (power < .01) return;
  for (let i = -1; i <= 1; i++) {
    const gust = noise(t*15, x+i);
    const len = (48 - 15*Math.abs(i) + 6*gust)*power;
    const start = [x+i*2*power,y,z];
    const end = [x+(i*.75+gust*.9)*power,y-len,z];
    draw.trail(start,end,i === 0 ? 1.65 : 1.1);
  }
}

// The outer spar, intake and tail close onto the three slopes of each
// half of the supplied 192-unit crest. The centre of the emblem is (94.8,70.52).
function wing(draw, side, seal, wake) {
  function point(x,y,z,tx,ty) {
    return [side*mix(x,tx,seal), mix(y,ty,seal),z*(1-seal)];
  }
  const a = point(0,33,0,0,34.34);
  const b = point(4,25,1,6.67,34.34);
  const shoulder = point(17,9,1.4,20.1,12.88);
  const c = point(48,-14,0,46,-28.8);
  const d = point(46,-19,0,40.5,-34.33);
  const notch = point(28,-17,1,23,-9.14);
  const flap = point(25,-21,1,18,-1.91);
  const e = point(17,-20,1,10.82,8.44);
  const f = point(10,-19,2,10.82,-12.91);
  const g = point(5,-28,1,5.64,-34.33);
  const j = point(0,19,2,0,22.9);
  const h = point(4,16,3,5.56,18.04);
  const l = point(15,9,2,10.82,8.44);
  // Light trails peel off the leading edges and vanish as the camera catches up.
  draw.detail(wake, () => {
    for (const p of [shoulder,c]) {
      const [x,y,z] = p;
      draw.trail(p,[x,y-36*wake,z],1.2);
    }
    draw.line([b,shoulder,c],ink.edge,2);
  });
  draw.plate([a,b,shoulder,c,d,notch,flap,e,f,g,h,j],ink.dark);
  draw.detail(1-ramp(seal,.15,.84), () => {
    draw.plate([shoulder,c,point(43,-13,0,44,-28),l],ink.panel,null);
    draw.line([h,l,point(43,-13,0,44,-28)],ink.fine,.92);
    draw.line([shoulder,c],ink.edge,1.6);
    draw.line([point(19,-15,1,14,0),notch],ink.fine,.9);
  });
  draw.plate([point(12,-4,3,10.82,-12.91),point(24,-29,9,31.75,-34.33),
    point(19,-28,9,5.64,-34.33),point(9,-20,3,5.64,-34.33)],ink.panel,ink.seam);
}

function fuselage(draw, seal) {
  const r = 1-seal;
  const pt = (x,y,z) => [x*r, y*r, z*r];
  const tip = pt(0,33,0), tail = pt(0,-25,2);
  for (const side of [-1,1]) {
    const a = pt(4*side,19,2), b = pt(8*side,2,2);
    const c = pt(5*side,-18,3), ridge = pt(0,-6,6);
    draw.plate([tip,a,b,c,tail,ridge],ink.dark,ink.seam,1.18);
    draw.plate([b,c,tail,ridge],ink.panel,ink.fine,.84);
  }
  const front = pt(0,22,3), apex = pt(0,11,8), base = pt(0,-2,5);
  const cheek = side => pt(side*3.7,12,5);
  const rear = side => pt(side*3.1,2,5.7);
  draw.plate([front,cheek(1),rear(1),base,rear(-1),cheek(-1)],ink.panel,ink.edge,1.2);
  draw.line([cheek(-1),apex,cheek(1)],ink.seam,.92);
  draw.line([front,apex,base],ink.fine,.85);
}

function pod(draw, x, power, t) {
  if (power < .04) return;
  const side = Math.sign(x);
  const pt = (u,v,z) => [x+side*u*power, -11+(v+11)*power, z*power];
  const tip = -11-19*power;
  plume(draw,x,tip,2*power,power,t);
  const intake = pt(-3,10,3), lip = pt(3.5,5,3.8);
  const root = pt(-4.6,-4,3), hip = pt(5,-8,3);
  const inner = pt(-3.3,-25,3.7), outer = pt(3.3,-25,3.7);
  const spine = pt(-1,-7,6);
  draw.plate([intake,lip,hip,outer,inner,root],ink.dark,ink.seam,1.22);
  draw.plate([lip,hip,outer,spine],ink.panel,ink.fine,.85);
  draw.line([intake,spine,inner],ink.seam,1.04);
  draw.line([intake,lip],ink.edge,1.55);
  draw.plate([inner,outer,pt(2.5,-30,2),pt(-2.5,-30,2)],ink.dark,ink.seam,1.05);
  draw.line([pt(-2.5,-30,2),pt(2.5,-30,2)],ink.edge,1.85);
}

// The pointed nose flattens into the 13.36-unit cap of the SVG crest.
function nose(draw, seal) {
  const top = mix(33, 34.34, seal);
  const span = mix(.1, 6.68, seal);
  const shoulder = mix(3.1, 9.14, seal);
  const base = top - mix(6, 3.94, seal);
  draw.plate([[-span,top],[span,top],[shoulder,base],[-shoulder,base]],
    ink.accent, ink.accent, 1.5);
}

export function drawFlight(ctx, t, w, h, size, seed = 0, projection) {
  if (t <= .14) return;
  const view = camera(t,w,h,size,seed);
  projection?.begin(w,h,t,view);
  const draw = pen(ctx,view,projection,t);
  const seal = ramp(t,4.08,5.3);
  const wake = ramp(t,.22,.41)*(1-ramp(t,.41,.87));
  ctx.save();
  ctx.lineJoin = 'bevel';
  ctx.lineCap = 'butt';
  for (const side of [-1,1]) wing(draw,side,seal,wake);
  draw.detail(1-ramp(seal,.32,.85), () => {
    pod(draw,-12,1-seal,t);
    fuselage(draw,seal);
    pod(draw,12,1-seal,t);
  });
  if (seal > 0) {
    ctx.save();
    ctx.globalAlpha = seal;
    draw.plate([[-2.77,-34.33],[-2.77,-10.21],[0,-9.27],[2.77,-10.21],[2.77,-34.33]],ink.panel);
    ctx.restore();
  }
  nose(draw,seal);
  ctx.restore();
  projection?.render();
}
