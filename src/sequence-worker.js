import {compileSequence} from './sequence-schedule.js';
self.onmessage=({data})=>{
 try{self.postMessage({plan:compileSequence(data.sequence,data.operations)});}
 catch(error){self.postMessage({error:{message:error.message,code:error.code??'compile',stepIds:error.stepIds??[]}});}
};
