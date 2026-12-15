// Local-space BVHs over immutable display triangles. All distances use WORLD metres.
// Surface contact is not volumetric containment or continuous collision detection.
export const CONTACT_METRES=1e-8;
function sub(a,b){return [a[0]-b[0],a[1]-b[1],a[2]-b[2]];}
function addScaled(a,b,t){return [a[0]+b[0]*t,a[1]+b[1]*t,a[2]+b[2]*t];}
function dot(a,b){return a[0]*b[0]+a[1]*b[1]+a[2]*b[2];}
function cross(a,b){return [a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];}
function normSq(a){return dot(a,a);}
function pointSegmentSq(p,a,b){const u=sub(b,a),l=normSq(u);return normSq(sub(p,addScaled(a,u,l?Math.max(0,Math.min(1,dot(sub(p,a),u)/l)):0)));}
function pointTriangleSq(p,t){
 const [a,b,c]=t,n=cross(sub(b,a),sub(c,a)),nn=normSq(n);
 if(nn>0&&dot(cross(sub(b,a),sub(p,a)),n)>=0&&dot(cross(sub(c,b),sub(p,b)),n)>=0&&dot(cross(sub(a,c),sub(p,c)),n)>=0){
  const d=dot(sub(p,a),n);return d*d/nn;
 }
 return Math.min(pointSegmentSq(p,a,b),pointSegmentSq(p,b,c),pointSegmentSq(p,c,a));
}
function segmentSegmentSq(a,b,c,d){
 const u=sub(b,a),v=sub(d,c),w=sub(c,a),n=cross(u,v),nn=normSq(n);
 let best=Math.min(pointSegmentSq(a,c,d),pointSegmentSq(b,c,d),pointSegmentSq(c,a,b),pointSegmentSq(d,a,b));
 if(nn>0){const s=dot(cross(w,v),n)/nn,t=dot(cross(w,u),n)/nn;
  if(s>=0&&s<=1&&t>=0&&t<=1)best=Math.min(best,normSq(sub(addScaled(a,u,s),addScaled(c,v,t))));}
 return best;
}
function edgeFaceHit(a,b,t){
 const n=cross(sub(t[1],t[0]),sub(t[2],t[0]));
 const da=dot(sub(a,t[0]),n),db=dot(sub(b,t[0]),n);
 if(da===db||(da>0&&db>0)||(da<0&&db<0))return false;
 const p=addScaled(a,sub(b,a),da/(da-db));
 return pointTriangleSq(p,t)<=CONTACT_METRES**2;
}
function transformPoint(p,m){
 return [m[0]*p[0]+m[4]*p[1]+m[8]*p[2]+m[12],m[1]*p[0]+m[5]*p[1]+m[9]*p[2]+m[13],m[2]*p[0]+m[6]*p[1]+m[10]*p[2]+m[14]];
}
function worldBox(view,id){
 let box=view.boxes.get(id);if(box)return box;
 const n=view.tree.nodes[id],m=view.matrix,c=n.min.map((v,k)=>v+(n.max[k]-v)*.5),h=n.max.map((v,k)=>(v-n.min[k])*.5),p=transformPoint(c,m);
 const e=[0,1,2].map(k=>Math.abs(m[k])*h[0]+Math.abs(m[4+k])*h[1]+Math.abs(m[8+k])*h[2]);
 box={min:p.map((v,k)=>v-e[k]),max:p.map((v,k)=>v+e[k])};view.boxes.set(id,box);return box;
}
function boxDistanceSq(a,b){
 let sum=0;for(let k=0;k<3;k++){const gap=Math.max(0,a.min[k]-b.max[k],b.min[k]-a.max[k]);sum+=gap*gap;}return sum;
}
function worldTriangle(view,id){
 const {positions,indices}=view.tree.mesh;
 return [0,1,2].map(k=>{const i=3*(indices?indices[3*id+k]:3*id+k);return transformPoint([positions[i],positions[i+1],positions[i+2]],view.matrix);});
}
export function readMeshGeometry(geometry,{maxTriangles,maxVertices}){
 const attr=geometry?.attributes?.position,index=geometry?.index;
 const vertices=attr?.count, count=index?index.count:vertices;
 if(!Number.isSafeInteger(vertices)||vertices<3||attr.itemSize<3||!Number.isSafeInteger(count)||count<3||count%3)throw Error('Invalid triangle buffer.');
 if(vertices>maxVertices||count/3>maxTriangles)throw Error('Triangle/vertex capture budget exceeded.');
 const positions=new Float64Array(vertices*3),indices=index?new Uint32Array(count):null;
 const min=[Infinity,Infinity,Infinity],max=[-Infinity,-Infinity,-Infinity];
 for(let i=0;i<vertices;i++){
  const p=[attr.getX(i),attr.getY(i),attr.getZ(i)];
  for(let k=0;k<3;k++){if(!Number.isFinite(p[k]))throw Error('Invalid mesh vertex.');positions[3*i+k]=p[k];min[k]=Math.min(min[k],p[k]);max[k]=Math.max(max[k],p[k]);}
 }
 if(index)for(let i=0;i<count;i++){
  const v=index.getX(i);if(!Number.isInteger(v)||v<0||v>=vertices)throw Error('Invalid triangle index.');indices[i]=v;
 }
 return {positions,indices,min,max,triangleCount:count/3};
}
export function buildMeshBVH(mesh){
 const {positions,indices}=mesh, count=(indices?.length??positions.length/3)/3;
 if(!Number.isSafeInteger(count)||count<1||positions.length%3)throw Error('Invalid mesh triangle data.');
 const order=new Uint32Array(count),bounds=new Float64Array(count*6),centers=new Float64Array(count*3),nodes=[];
 for(let i=0;i<count;i++){
  order[i]=i;
  for(let k=0;k<3;k++){
   const a=positions[3*(indices?indices[3*i]:3*i)+k],b=positions[3*(indices?indices[3*i+1]:3*i+1)+k],c=positions[3*(indices?indices[3*i+2]:3*i+2)+k];
   if(![a,b,c].every(Number.isFinite))throw Error('Invalid mesh triangle.');
   const lo=Math.min(a,b,c),hi=Math.max(a,b,c);
   bounds[6*i+k]=lo;bounds[6*i+3+k]=hi;centers[3*i+k]=lo+(hi-lo)*.5;
  }
 }
 function build(start,end){
  const min=[Infinity,Infinity,Infinity],max=[-Infinity,-Infinity,-Infinity],lo=[Infinity,Infinity,Infinity],hi=[-Infinity,-Infinity,-Infinity];
  for(let i=start;i<end;i++){const f=order[i];for(let k=0;k<3;k++){
   min[k]=Math.min(min[k],bounds[6*f+k]);max[k]=Math.max(max[k],bounds[6*f+3+k]);
   lo[k]=Math.min(lo[k],centers[3*f+k]);hi[k]=Math.max(hi[k],centers[3*f+k]);
  }}
  const id=nodes.length,node={min,max,start,end,left:-1,right:-1};nodes.push(node);
  if(end-start<=8)return id;
  const span=hi.map((v,k)=>v-lo[k]),axis=span.indexOf(Math.max(...span)),pivot=lo[axis]+span[axis]*.5;
  let split=start;
  for(let i=start;i<end;i++)if(centers[3*order[i]+axis]<pivot){const temp=order[split];order[split++]=order[i];order[i]=temp;}
  // Ensure logarithmic depth even for coincident or highly skewed centroids.
  if(Math.min(split-start,end-split)<(end-start)/8)split=start+Math.floor((end-start)/2);
  node.left=build(start,split);node.right=build(split,end);return id;
 }
 build(0,count);return {mesh,nodes,order};
}
export function meshView(tree,matrix){
 if(matrix.length!==16||!matrix.every(Number.isFinite)||Math.abs(matrix[3])>1e-12||Math.abs(matrix[7])>1e-12||Math.abs(matrix[11])>1e-12||Math.abs(matrix[15]-1)>1e-9)throw Error('Invalid affine mesh transform.');
 const affine=matrix.map(v=>v/matrix[15]);affine[3]=affine[7]=affine[11]=0;affine[15]=1;
 return {tree,matrix:affine,boxes:new Map()};
}
export function queryMeshPair(a,b,thresholdMm,budget){
 const threshold=Math.max(0,thresholdMm)/1000,limit=Math.max(threshold,CONTACT_METRES);
 let best=limit**2,found=null;
 const stack=[[0,0]];
 const result=complete=>({complete,overlap:!!found&&best<=CONTACT_METRES**2,
  distanceMm:found?Math.sqrt(best)*1000:null,triangles:found,
  lowerBoundMm:complete?(found?Math.max(0,Math.sqrt(best)-CONTACT_METRES)*1000:Math.max(0,limit-CONTACT_METRES)*1000):null});
 while(stack.length){
  if(budget.remaining<=0)return result(false);budget.remaining--;
  const [ai,bi]=stack.pop(),an=a.tree.nodes[ai],bn=b.tree.nodes[bi];
  if(boxDistanceSq(worldBox(a,ai),worldBox(b,bi))>(Math.sqrt(best)+CONTACT_METRES)**2)continue;
  if(an.left<0&&bn.left<0){
   const bt=[];
   for(let j=bn.start;j<bn.end;j++)bt.push(worldTriangle(b,b.tree.order[j]));
   for(let i=an.start;i<an.end;i++){
    const at=worldTriangle(a,a.tree.order[i]);
    for(const t of bt){
     if(budget.remaining<=0)return result(false);budget.remaining--;
     const d=triangleDistanceSq(at,t);
     if(!Number.isFinite(d))throw Error('Non-finite world-space triangle distance.');
     if(d<=best){best=d;found=[at,t];if(best<=CONTACT_METRES**2)return result(true);}
    }
   }
  }else if(bn.left<0||(an.left>=0&&an.end-an.start>=bn.end-bn.start)){
   stack.push([an.left,bi],[an.right,bi]);
  }else stack.push([ai,bn.left],[ai,bn.right]);
 }
 return result(true);
}
export function triangleDistanceSq(a,b){
 // Face piercing is required in addition to vertex/face and edge/edge distances.
 for(let i=0;i<3;i++)if(edgeFaceHit(a[i],a[(i+1)%3],b)||edgeFaceHit(b[i],b[(i+1)%3],a))return 0;
 let best=Infinity;
 for(let i=0;i<3;i++){
  best=Math.min(best,pointTriangleSq(a[i],b),pointTriangleSq(b[i],a));
  for(let j=0;j<3;j++)best=Math.min(best,segmentSegmentSq(a[i],a[(i+1)%3],b[j],b[(j+1)%3]));
 }
 return best;
}
