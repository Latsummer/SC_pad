// Project the same contours for the hologram and Canvas fallback.
export const mix = (a, b, k) => a + (b - a) * k;
export function ramp(t, start, end) {
  const k = Math.max(0, Math.min(1, (t - start) / (end - start)));
  return k * k * (3 - 2 * k);
}

export const ink = {
  edge: '#f1f5ff', seam: '#a7b9d1', fine: '#647e9c',
  dark: '#0b1320', panel: '#152336', accent: '#ff484b',
};

function hull(points) {
  const sorted = points.slice().sort((a,b) => a[0]-b[0] || a[1]-b[1]);
  const chain = [];
  for (let pass = 0; pass < 2; pass++) {
    const start = chain.length;
    for (const p of sorted) {
      while (chain.length >= start + 2) {
        const a = chain.at(-2), b = chain.at(-1);
        if ((b[0]-a[0])*(p[1]-a[1]) > (b[1]-a[1])*(p[0]-a[0])) break;
        chain.pop();
      }
      chain.push(p);
    }
    chain.pop();
    sorted.reverse();
  }
  return chain;
}

export function pen(ctx, { x, y, pitch, bank, roll, unit, distance }, projection, t) {
  const cp = Math.cos(pitch), sp = Math.sin(pitch);
  const cb = Math.cos(bank), sb = Math.sin(bank);
  const cr = Math.cos(roll), sr = Math.sin(roll);
  function project([u,v,w = 0]) {
    const a = u*cb + w*sb;
    const b = w*cb - u*sb;
    const c = v*cp - b*sp;
    const depth = b*cp + v*sp;
    const k = unit * distance / (distance - depth);
    return [x + (a*cr - c*sr)*k, y - (a*sr + c*cr)*k, depth];
  }
  // Share the sweep across adjacent planes when hardware projection is unavailable.
  const sweep = (.5+.31*Math.sin(t*2.17 + bank));
  function wash(base, peak) {
    const g = ctx.createLinearGradient(x-unit*53,y+unit*22,x+unit*53,y-unit*22);
    g.addColorStop(0,base);
    g.addColorStop(sweep-.18,base);
    g.addColorStop(sweep,peak);
    g.addColorStop(sweep+.18,base);
    g.addColorStop(1,base);
    return g;
  }
  const facets = projection ? null : new Map([
    [ink.dark,wash('#122238bf','#36546cde')],
    [ink.panel,wash('#203551d9','#567394ee')],
    [ink.edge,wash('#9fbadc','#ffffff')],
  ]);
  function path(points, color, width, fill, closed) {
    if (projection) return projection.path(points,color,width,fill,closed,ctx.globalAlpha);
    ctx.beginPath();
    for (const p of points) ctx.lineTo(p[0], p[1]);
    if (closed) ctx.closePath();
    if (fill) {
      ctx.fillStyle = facets.get(fill) ?? fill;
      ctx.fill();
    }
    if (color) {
      if (color === ink.accent || color === ink.edge) {
        ctx.strokeStyle = color === ink.accent ? '#ff484b36' : '#a0d5ff1c';
        ctx.lineWidth = width + 2;
        ctx.stroke();
      }
      ctx.strokeStyle = facets.get(color) ?? color;
      ctx.lineWidth = width * .86;
      ctx.stroke();
    }
  }
  function trail(start, end, width) {
    const a = project(start), b = project(end);
    if (projection) return projection.path([a,b],ink.edge,width,null,false,ctx.globalAlpha,true);
    const fade = ctx.createLinearGradient(a[0],a[1],b[0],b[1]);
    fade.addColorStop(0, ink.edge);
    fade.addColorStop(.23, '#accdf4b3');
    fade.addColorStop(1, '#accdf400');
    path([a,b], fade, width);
  }
  function line(points, color = ink.seam, width = 1) {
    path(points.map(project), color, width);
  }
  function plate(points, fill = ink.dark, color = ink.edge, width = 1.4) {
    path(points.map(project), color, width, fill, true);
  }

  // Profile points define the silhouette. Only marked joints get a visible
  // seam, clipped to the camera-facing half of the cross section.
  function loft(cx, cz, profile, flatten = 1, fill = ink.dark) {
    const rings = profile.map(([v,r]) => Array.from({length: 16}, (_,i) => {
      const angle = i * Math.PI / 8;
      return project([cx + r*Math.sin(angle), v, cz + r*flatten*Math.cos(angle)]);
    }));
    const outline = hull(rings.flat());
    path(outline, null, 0, fill, true);
    profile.forEach(([, , joint], index) => {
      if (!joint) return;
      const ring = rings[index];
      const first = Math.round(-bank * 8 / Math.PI) - 4;
      const arc = Array.from({length: 9}, (_,i) => ring[(first + i + 16) % 16]);
      path(arc, joint, 1.05);
    });
    path(outline, ink.edge, 1.42, null, true);
  }
  function detail(opacity, render) {
    if (opacity <= 0) return;
    ctx.save();
    ctx.globalAlpha *= opacity;
    render();
    ctx.restore();
  }
  return { line, plate, loft, detail, trail };
}
