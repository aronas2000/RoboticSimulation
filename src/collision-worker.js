import {scanCollisionPath} from './collision.js';
self.onmessage=event=>{
 try{const {scene,sets,program}=event.data;self.postMessage({result:scanCollisionPath(scene,sets,program)});}
 catch(error){self.postMessage({error:error.message??String(error)});}
};
