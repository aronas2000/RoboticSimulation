import { verifyPath } from './path-verification.js';
self.onmessage=event=>{
  try{self.postMessage({result:verifyPath(event.data)});}
  catch(error){self.postMessage({error:error.message??String(error)});}
};
