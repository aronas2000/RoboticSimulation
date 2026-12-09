// Serialize persistence and retain edits made while a database save is in flight.
export class StudySession {
 constructor({store,getDocument,onStatus=()=>{},onError=()=>{},cache={save:async()=>{},clear:async()=>{}},sessionId=crypto.randomUUID(),autosaveDelay=1800}){
  Object.assign(this,{store,getDocument,onStatus,onError,cache,sessionId,autosaveDelay});
  this.record=null;this.dirty=false;this.sequence=Date.now();this.draftSequence=-1;this.queue=Promise.resolve();this.epoch=0;this.state='welcome';
 }
 attach(record,{dirty=false,recoveredDraft=null}={}){
  this.cancelTimers();this.epoch++;this.record={...record};this.dirty=dirty;this.recoveredDraft=recoveredDraft;
  this.sequence=Math.max(Date.now(),(recoveredDraft?.editSequence??0)+1);this.draftSequence=-1;this.state=dirty?'dirty':'saved';this.emit();if(dirty)this.schedule();
 }
 emit(){this.onStatus({record:this.record,dirty:this.dirty,state:this.state,recoverySaved:this.draftSequence===this.sequence});}
 cancelTimers(){clearTimeout(this.draftTimer);clearTimeout(this.cacheTimer);}
 enqueue(action){const next=this.queue.then(action,action);this.queue=next.catch(()=>{});return next;}
 markDirty(){if(!this.record)return;this.dirty=true;this.sequence++;this.state='dirty';this.emit();this.schedule();}
 schedule(){
  this.cancelTimers();
  this.cacheTimer=setTimeout(()=>this.buffer().catch(()=>{}),450);
  this.draftTimer=setTimeout(()=>this.writeDraft().catch(this.onError),this.autosaveDelay);
 }
 async buffer(){if(!this.record||!this.dirty)return;
  await this.cache.save(this.record.id,{document:structuredClone(this.getDocument()),baseRevision:this.record.revision,editSequence:this.sequence,sessionId:this.sessionId,updated_at:new Date().toISOString()});
 }
 writeDraft(){return this.enqueue(async()=>{
  if(!this.record||!this.dirty)return;
  const epoch=this.epoch,sequence=this.sequence,record={...this.record},document=structuredClone(this.getDocument());
  this.state='recovering';this.emit();
  try{
   await this.store.draft(record.id,{baseRevision:record.revision,editSequence:sequence,sessionId:this.sessionId,document});
   if(epoch!==this.epoch)return;
   this.draftSequence=sequence;this.state='dirty';this.emit();
  }catch(error){if(epoch===this.epoch){this.state=error.status===409?'conflict':'offline';this.emit();}throw error;}
 });}
 save(){
  this.cancelTimers();
  return this.enqueue(async()=>{
   if(!this.record||!this.dirty)return this.record;
   const epoch=this.epoch,sequence=this.sequence,record={...this.record},document=structuredClone(this.getDocument());
   this.state='saving';this.emit();
   try{
    const result=await this.store.save(record.id,{baseRevision:record.revision,editSequence:sequence,sessionId:this.sessionId,document});
    if(epoch!==this.epoch)return result.study;
    this.record=result.study;this.dirty=this.sequence!==sequence;this.state=this.dirty?'dirty':'saved';
    if(!this.dirty){
     await this.cache.clear(record.id).catch(()=>{});
     if(this.recoveredDraft)await this.store.discardDraft(record.id,this.recoveredDraft.sessionId,this.recoveredDraft.editSequence).catch(()=>{});
     this.recoveredDraft=null;
    }else this.schedule();
    this.emit();return result.study;
   }catch(error){if(epoch===this.epoch){this.state=error.status===409?'conflict':'offline';this.emit();await this.buffer().catch(()=>{});}throw error;}
  });
 }
 async discard(){
  this.cancelTimers();
  await this.enqueue(async()=>{
   if(!this.record)return;
   await this.store.discardDraft(this.record.id,this.sessionId,this.sequence);
   if(this.recoveredDraft)await this.store.discardDraft(this.record.id,this.recoveredDraft.sessionId,this.recoveredDraft.editSequence);
   await this.cache.clear(this.record.id).catch(()=>{});
   this.dirty=false;this.recoveredDraft=null;this.state='saved';this.emit();
  });
 }
 async detach(){this.cancelTimers();await this.queue;this.record=null;this.dirty=false;this.epoch++;this.state='welcome';this.emit();}
}
