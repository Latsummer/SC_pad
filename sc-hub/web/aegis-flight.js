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
  const rush = ramp(t,.28,1.1)*(1-ramp(t,3.65,4.36));
  const buffet = rush*(.55 + .55*Math.exp(-((t-2.2)**2)/.26)
    + .4*Math.exp(-((t-3.36)**2)/.05));
  const shake = axis => buffet*(noise(t*9,seed+axis) + .38*noise(t*21,seed+axis+5));
  const entry = ramp(t, 0, 1.22);
  const chase = ramp(t, .83, 2.25);
  const turn = ramp(t, 1.98, 3.47);
  const level = 1 - ramp(t, 3.28, 4.73);
  const settle = ramp(t, 4.11, 5.37);
  const span = 103 - 26*chase + 32*ramp(t, 1.72, 2.42) + 21*ramp(t, 2.42, 3.76);
  const unit = mix(Math.min(w,h)/span, size/192, settle);
  return {
    unit, distance: 186 + 75*turn,
    pitch: (-.24 - .72*chase + .41*turn)*level,
    bank: (.28 + .56*chase - 1.42*turn)*level + .024*shake(1),
    roll: (.11 - .51*chase + .62*turn)*level + .012*shake(2),
    x: w/2 + unit*mix(8*(1-entry) - 7*chase + 10*turn, -1.2, settle) + unit*.58*shake(3),
    y: h/2 - unit*mix(3 - (1-entry)*(h/(2*unit)+38), 25.48, settle) + unit*.46*shake(4),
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

function fins(draw, side, fold) {
  const x = side * (14-10*fold);
  const y = -24-6*fold;
  draw.plate([[side*3,-11,0],[x,y,0],[x,y-4,0],[side*3,-26,0]]);
  draw.line([[side*4,-17,0],[x,y-2,0]],ink.fine);
}

// The outer spar, intake and tail close onto the three slopes of each
// half of the supplied 192-unit crest. The centre of the emblem is (94.8,70.52).
function wing(draw, side, sweep, seal) {
  const hinge = 1.49*(1-sweep);
  function point(x,y,z,tx,ty) {
    const reach = Math.max(0,x-5);
    const span = Math.min(x,5)+reach*Math.cos(hinge);
    return [side*mix(span,tx,seal), mix(y-.56*reach*Math.sin(hinge),ty,seal),z*(1-seal)];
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

function fuselage(draw, split, seal) {
  const r = 1-seal;
  const body = [[34,.12],[28,2.1],[20,3.7,ink.seam],[17,3.8],[13,3.8],[2,4],
    [-10,4],[-17,4],[-22,4,ink.seam],[-26,3.7],[-31,3.1]];
  draw.detail(1-ramp(split,.18,.55), () => {
    draw.loft(0,0,body.map(([y,width,joint]) => [y,width*(1+.32*split),joint]));
  });
  const k = split*r;
  draw.detail(ramp(split,.12,.54), () => {
    const pt = (x,y,z) => [x*k, y*r, z*k];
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
  });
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
function nose(draw, split, seal) {
  const top = mix(34-split, 34.34, seal);
  const span = mix(.1, 6.68, seal);
  const shoulder = mix(2.1+split, 9.14, seal);
  const base = top - mix(6, 3.94, seal);
  draw.plate([[-span,top],[span,top],[shoulder,base],[-shoulder,base]],
    ink.accent, ink.accent, 1.5);
}

export function drawFlight(ctx, t, w, h, size, seed = 0, projection) {
  const view = camera(t,w,h,size,seed);
  projection?.begin(w,h,t,view);
  const draw = pen(ctx,view,projection,t);
  const split = ramp(t,1.52,2.63);
  const spread = ramp(t,1.76,3.38);
  const seal = ramp(t,4.08,5.3);
  const sides = view.bank > 0 ? [1,-1] : [-1,1];
  ctx.lineJoin = 'bevel';
  ctx.lineCap = 'butt';
  ctx.save();
  ctx.globalAlpha = 1-ramp(seal,.41,.97);
  draw.detail(1-ramp(split,.14,.50), () => {
    for (const side of sides) fins(draw,side,split);
  });
  plume(draw,0,-31,0,1-ramp(split,.16,.52),t);
  ctx.restore();
  if (split > 0) {
    ctx.save();
    ctx.globalAlpha = ramp(split,0,.55);
    for (const side of sides) wing(draw,side,spread,seal);
    ctx.restore();
  }
  ctx.save();
  ctx.globalAlpha = 1-ramp(seal,.32,.85);
  const power = split*(1-seal);
  const x = mix(3.4,12,split);
  pod(draw,sides[0]*x,power,t);
  fuselage(draw,split,seal);
  pod(draw,sides[1]*x,power,t);
  ctx.restore();
  if (seal > 0) {
    ctx.save();
    ctx.globalAlpha = seal;
    draw.plate([[-2.77,-34.33],[-2.77,-10.21],[0,-9.27],[2.77,-10.21],[2.77,-34.33]],ink.panel);
    ctx.restore();
  }
  nose(draw,split,seal);
  projection?.render();
}
