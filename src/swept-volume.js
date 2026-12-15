// Conservative WORLD-space swept bounds for Taelox's piecewise-linear joint
// interpolation. Distances are metres, revolute coordinates degrees, prismatic mm.
// The radius bound follows the actual parent chain, including space/home joints.
const radii=new WeakMap();
const finite=a=>Array.isArray(a)&&a.every(Number.isFinite);
export function affineMatrix(m){
 if(!m||m.length!==16||!Array.from(m).every(Number.isFinite)||Math.abs(m[3])>1e-12||Math.abs(m[7])>1e-12||Math.abs(m[11])>1e-12||Math.abs(m[15]-1)>1e-9)throw Error('Non-affine or invalid swept transform.');
 return Array.from(m,v=>v/m[15]);
}
export function transformPoint(p,m){
 return [m[0]*p[0]+m[4]*p[1]+m[8]*p[2]+m[12],m[1]*p[0]+m[5]*p[1]+m[9]*p[2]+m[13],m[2]*p[0]+m[6]*p[1]+m[10]*p[2]+m[14]];
}
export function boxCorners(body){
 if(!finite(body.min)||!finite(body.max)||body.min.length!==3||body.max.length!==3||body.min.some((v,k)=>v>body.max[k]))throw Error('Invalid swept mesh bounds.');
 return Array.from({length:8},(_,i)=>[0,1,2].map(k=>i&(1<<k)?body.max[k]:body.min[k]));
}
function localRadius(body){
 if(radii.has(body))return radii.get(body);
 const m=affineMatrix(body.transform),radius=Math.max(...boxCorners(body).map(p=>Math.hypot(...transformPoint(p,m))));
 if(!Number.isFinite(radius))throw Error('Invalid swept mesh radius.');
 radii.set(body,radius);return radius;
}
function baseScale(model){
 if(!model.baseMatrix)return 1;
 const m=affineMatrix(model.baseMatrix);
 const col=[0,4,8].map(i=>m.slice(i,i+3));
 const dot=(a,b)=>a.reduce((s,v,k)=>s+v*b[k],0);
 // Gershgorin bound on the maximum eigenvalue of A^T A; handles nonuniform
 // scale and shear and stays tight for rigid transforms.
 return Math.sqrt(Math.max(...col.map(a=>col.reduce((s,b)=>s+Math.abs(dot(a,b)),0))));
}
export function interpolateJoints(a,b,t){
 if(!finite(a)||!finite(b)||a.length!==b.length)throw Error('Invalid continuous joint knots.');
 return a.map((q,i)=>q+(b[i]-q)*t);
}
export function bodyMotionBound(body,model,q0,q1){
 if(!body.dynamic||body.link===0)return 0;
 if(!model||!Number.isInteger(body.link)||body.link<1||body.link>model.joints.length||!finite(q0)||!finite(q1)||q0.length!==model.joints.length||q1.length!==q0.length)throw Error('Unavailable swept kinematic chain.');
 let radius=localRadius(body),motion=0,i=body.link-1;
 while(i>=0){
  const joint=model.joints[i],parent=joint.parent??i-1;
  if(!Number.isInteger(parent)||parent>=i||parent< -1||!finite(joint.offset)||joint.offset.length!==3||!finite(joint.axis)||joint.axis.length!==3)throw Error('Invalid swept joint definition.');
  const norm=Math.hypot(...joint.axis),offset=Math.hypot(...joint.offset),delta=Math.abs(q1[i]-q0[i])/2;
  if(!Number.isFinite(norm)||norm<1e-8)throw Error('Invalid swept joint axis.');
  if(joint.type==='prismatic'){
   const home=model.space?model.home?.[i]:0;
   if(!Number.isFinite(home))throw Error('Missing swept reference joint pose.');
   motion+=delta/1000*norm;
   radius+=Math.max(Math.abs(q0[i]-home),Math.abs(q1[i]-home))/1000*norm+(model.space?0:offset);
  }else if(joint.type==='revolute'){
   if(Math.abs(norm-1)>1e-8)throw Error('Non-unit swept revolute axis.');
   // In space coordinates FK uses T(pivot) R T(-pivot); local FK uses T(offset) R.
   const lever=radius+(model.space?offset:0);
   motion+=lever*Math.min(2,delta*Math.PI/180);
   radius+=offset*(model.space?2:1);
  }else throw Error('Unsupported swept joint type.');
  i=parent;
 }
 const world=motion*baseScale(model);
 if(!Number.isFinite(world))throw Error('Non-finite swept displacement.');
 return world>0?world+1e-9+world*1e-12:0;
}
export function expandedWorldBox(body,matrix,radius=0){
 const m=affineMatrix(matrix),points=boxCorners(body).map(p=>transformPoint(p,m));
 if(!Number.isFinite(radius)||radius<0||points.some(p=>!finite(p)))throw Error('Invalid swept world envelope.');
 const pad=radius+1e-9;
 return {min:[0,1,2].map(k=>Math.min(...points.map(p=>p[k]))-pad),max:[0,1,2].map(k=>Math.max(...points.map(p=>p[k]))+pad)};
}
export function unionWorldBoxes(a,b){
 return a?{min:a.min.map((v,k)=>Math.min(v,b.min[k])),max:a.max.map((v,k)=>Math.max(v,b.max[k]))}:b;
}
// Keep every LIN knot; initial subdivision only improves pruning, never defines
// the collision resolution. Each returned interval has linear joint motion.
export function segmentIntervals(segment){
 const knots=segment.samples;
 if(!Array.isArray(knots)||knots.length<2)throw Error('Continuous path requires at least two joint knots.');
 const result=[],last=knots.length-1;
 for(let i=0;i<last;i++){
  const a=knots[i],b=knots[i+1];
  const delta=interpolateJoints(a,b,1).map((q,j)=>Math.abs(q-a[j]));
  const count=Math.max(1,Math.min(64,Math.ceil(Math.max(0,...delta)/10)));
  for(let j=0;j<count;j++)result.push({lo:(i+j/count)/last,hi:(i+(j+1)/count)/last,q0:interpolateJoints(a,b,j/count),q1:interpolateJoints(a,b,(j+1)/count)});
 }
 return result;
}
