// A local script also works when the game is opened directly from disk.
// Only load the model after camera permission. No frames leave the browser.
const createWorkoutTracker=(()=>{
 let loading;
 function assets(){
  if(!loading)loading=new Promise((resolve,reject)=>{
   const script=document.createElement('script');
   script.src='workout-vision.js';
   script.onload=()=>window.workoutVisionData?resolve(window.workoutVisionData):script.onerror();
   script.onerror=()=>{loading=null;script.remove();reject(Error('Missing workout-vision.js'))};
   document.head.append(script);
  });
  return loading;
 }

 // Run synchronous pose estimation off the 3D rendering thread. The worker
 // owns the model and all frame buffers and is terminated on camera stop.
 function poseWorker(){
  function decode(data){
   if(Uint8Array.fromBase64)return Uint8Array.fromBase64(data);
   const str=atob(data),bytes=new Uint8Array(str.length);
   for(let i=0;i<str.length;i++)bytes[i]=str.charCodeAt(i);
   return bytes;
  }
  async function unpack(data){
   const bytes=decode(data);
   const stream=new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
   return new Response(stream).arrayBuffer();
  }
  const blobURL=(bytes,type)=>URL.createObjectURL(new Blob([bytes],{type}));
  async function init(packed){
   const [bundle,loader,wasm,model]=await Promise.all(packed.map(unpack));
   const scripts=blobURL(bundle,'text/javascript');
   const wasmLoaderPath=blobURL(loader,'text/javascript');
   const wasmBinaryPath=blobURL(wasm,'application/wasm');
   try{
    self.exports={};
    importScripts(scripts);
    return await self.exports.PoseLandmarker.createFromOptions({wasmLoaderPath,wasmBinaryPath},{
     baseOptions:{modelAssetBuffer:new Uint8Array(model),delegate:'CPU'},
     runningMode:'VIDEO',numPoses:1,outputSegmentationMasks:false
    });
   }finally{
    for(const url of [scripts,wasmLoaderPath,wasmBinaryPath])URL.revokeObjectURL(url);
   }
  }
  let model;
  self.onmessage=async({data})=>{
   const {image,time,epoch}=data;
   try{
    if(data.packed){
     model=await init(data.packed);
     self.postMessage({ready:true});
     return;
    }
    const poses=model.detectForVideo(image,time).landmarks;
    const points=(poses[0]||[]).map(({x,y,z,visibility})=>({
     x:x*image.width,y:y*image.height,z:z*image.width,
     visibility:x<0||x>1||y<0||y>1?0:visibility
    }));
    self.postMessage({points,time,epoch});
   }catch(error){self.postMessage({error:String(error)})}
   finally{image?.close()}
  };
 }

 return function(video,onPose,onError){
  let worker=null,closed=false,paused=false,busy=false,ready=false,epoch=0;
  let raf=0,lastTime=-1,lastFrame=-1;
  const timeout=setTimeout(()=>fail(Error('Pose tracker did not start')),30000);
  function close(){
   closed=true;
   clearTimeout(timeout);
   cancelAnimationFrame(raf);
   worker?.terminate();worker=null;
  }
  function fail(error){
   if(closed)return;
   close();
   onError(error);
  }
  async function tick(time){
   if(closed||paused||!ready)return;
   raf=requestAnimationFrame(tick);
   // Never queue a backlog of camera frames or process the same frame twice.
   if(busy||video.readyState<2||time-lastTime<50||video.currentTime===lastFrame)return;
   lastTime=time;lastFrame=video.currentTime;busy=true;
   const ticket=epoch;
   try{
    const scale=Math.min(1,640/Math.max(video.videoWidth,video.videoHeight));
    const image=await createImageBitmap(video,{resizeWidth:Math.round(video.videoWidth*scale),
     resizeHeight:Math.round(video.videoHeight*scale),resizeQuality:'low'});
    if(closed||paused||ticket!==epoch){image.close();busy=false;return}
    worker.postMessage({image,time,epoch},[image]);
   }catch(error){fail(error)}
  }
  assets().then(packed=>{
   if(closed)return;
   const url=URL.createObjectURL(new Blob(['(',poseWorker.toString(),')()'],{type:'text/javascript'}));
   try{worker=new Worker(url)}finally{URL.revokeObjectURL(url)}
   worker.onerror=e=>fail(Error(e.message));
   worker.onmessage=({data})=>{
    if(closed)return;
    if(data.error){fail(Error(data.error));return}
    if(data.ready){
     clearTimeout(timeout);ready=true;
     if(!paused)raf=requestAnimationFrame(tick);
     return;
    }
    busy=false;
    if(!paused&&epoch===data.epoch)onPose(data.points,data.time);
   };
   worker.postMessage({packed});
  }).catch(fail);
  return {
   close,
   reset(freeze){
    epoch++;paused=freeze;
    cancelAnimationFrame(raf);
    if(!paused&&ready&&!closed)raf=requestAnimationFrame(tick);
   }
  };
 };
})();
