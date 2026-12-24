import { ramp } from './aegis-vector.js';

function escort(ctx, x, y, size, heading) {
  ctx.save();
  ctx.translate(x,y);
  ctx.rotate(heading);
  ctx.scale(size,size);
  ctx.lineWidth = 1/size;
  ctx.strokeStyle = '#7c93b1';
  ctx.beginPath();
  ctx.moveTo(-60,-7);
  for (const [u,v] of [[-32,-9],[-17,-14],[-10,-14],[-7,-8],[29,-4],[64,0],[9,6],
    [-32,10],[-60,5],[-60,-7],[9,6],[29,-4],[-32,-9],[-32,10]]) ctx.lineTo(u,v);
  ctx.stroke();
  ctx.fillStyle = '#c0cfdf';
  for (let i=-1; i<=1; i++) ctx.fillRect(-67,i*4,5,1/size);
  ctx.restore();
}

function horizon(ctx, w, h, t) {
  ctx.save();
  ctx.translate(.82*w,h*(2.55+t*.035));
  ctx.rotate(-.16+.08*Math.sin(t*1.35));
  const r = 1.91*h;
  ctx.lineWidth = 1;
  for (let i=0; i<12; i+=3) {
    ctx.beginPath();
    ctx.ellipse(0,0,r,r*(1-i*i*.0038),0,Math.PI,2*Math.PI);
    ctx.strokeStyle = i ? '#2c4059' : '#647f9a';
    ctx.stroke();
  }
  ctx.strokeStyle = '#2c4059';
  for (let i=-16; i<=16; i+=2) {
    const a = i*.072;
    ctx.beginPath();
    ctx.moveTo(r*Math.sin(a),-r*Math.cos(a));
    ctx.lineTo(r*.63*Math.sin(a),-r*.63*Math.cos(a));
    ctx.stroke();
  }
  ctx.restore();
}

function skirmish(ctx,t,w,h) {
  const scale = Math.min(w,h)/760;
  escort(ctx,w*(.16+.012*t),h*(.18+.063*t),scale,.24);
  escort(ctx,w*(.86-.012*t),h*(.13+.045*t),scale*.72,Math.PI-.25);
  for (let i=0; i<12; i++) {
    const age = (t-.37*i)/.72;
    if (age<0 || age>1) continue;
    const side = i%2 ? 1 : -1;
    const x = (.5+side*(age-.5)*.94)*w;
    const y = (.17+.1*(i%4)+age*.16)*h;
    ctx.strokeStyle = side>0 ? '#96aac7' : '#acc6ed';
    ctx.beginPath();
    ctx.moveTo(x,y);
    ctx.lineTo(x-side*.058*w,y-.01*h);
    ctx.stroke();
  }
  for (const [start,x,y] of [[.8,.79,.28],[2.1,.23,.36],[3.53,.84,.35]]) {
    const age = t-start;
    if (age<0 || age>.6) continue;
    ctx.save();
    ctx.globalAlpha *= 1-age/.6;
    ctx.strokeStyle = '#ceddf3';
    ctx.translate(x*w,y*h);
    ctx.beginPath();
    for (let i=0; i<15; i++) {
      const r = (age+.03)*(46+i*5)*scale;
      ctx.moveTo(r*.58,0);
      ctx.lineTo(r,0);
      ctx.rotate(2.4);
    }
    ctx.stroke();
    ctx.restore();
  }
}

export function drawBattle(ctx,t,w,h) {
  const fade = ramp(t,0,.42)*(1-ramp(t,3.75,5.13));
  if (!fade) return;
  ctx.save();
  ctx.globalAlpha = .36*fade;
  ctx.fillStyle = '#9cb3cf';
  const rush = ramp(t,.25,1.5)*(1-ramp(t,3.1,4.35));
  for (let i=1; i<=95; i++) {
    const speed = .06 + (i%9)*.046;
    ctx.fillRect(w*(i*.618%1),h*((i*.427+t*speed)%1),1,1+speed**3*(92+155*rush));
  }
  horizon(ctx,w,h,t);
  skirmish(ctx,t,w,h);
  ctx.restore();
}
