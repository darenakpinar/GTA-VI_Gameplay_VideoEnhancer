// Drive the real worker through rejected media, GPU loss, and allocation failure.
// Faults are injected into the isolated browser test context only.
import assert from "node:assert/strict";
import { chromium } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

const [url,valid]=process.argv.slice(2);
if(!valid) throw Error("Expected Studio URL and a supported MP4.");
const temp=await mkdtemp(path.join(os.tmpdir(),"forge-browser-faults-"));
const browser=await chromium.launch({channel:"chrome"});
try {
  const context=await browser.newContext();
  const page=await context.newPage();
  // Use the Studio origin without loading its animated UI during fixture tests.
  await page.goto(new URL("/browser-gpu/models/manifest.json",url).href);
  await page.setContent('<input type="file">');
  let fault=null;
  await context.route("**/browser-gpu/gpu.mjs",async route=>{
    const response=await route.fetch();
    let body=await response.text();
    if(fault) {
      const needle="ingest(frame, slot, pair) {";
      assert.ok(body.includes(needle));
      body=body.replace(needle,needle+(fault==="loss"?' device.destroy(); throw Error("GPU connection lost.");':' throw new DOMException("Allocation failed","GPUOutOfMemoryError");'));
    }
    await route.fulfill({response,body});
  });
  // height: the output's short edge; Studio sends the source's own for Original.
  async function attempt(file,height=720){
    await page.locator("input").setInputFiles(file);
    return page.evaluate(async(height)=>{
      const id=crypto.randomUUID(), worker=new Worker("/browser-gpu/worker.mjs",{type:"module"});
      try{
        const event=await new Promise((resolve,reject)=>{
          worker.onerror=e=>reject(Error(e.message));
          worker.onmessage=({data})=>{if(["Complete","Failed"].includes(data.stage)) resolve(data);};
          worker.postMessage({id,command:"start",file:document.querySelector("input").files[0],height,effort:100});
        });
        const dir=await (await navigator.storage.getDirectory()).getDirectoryHandle("forge-browser-renders",{create:true});
        let scratch=false;
        try{await dir.getFileHandle(id); scratch=true; await dir.removeEntry(id);}catch(e){if(e.name!=="NotFoundError") throw e;}
        return {stage:event.stage,error:event.error,published:!!event.result,scratch};
      }finally{worker.terminate();}
    },height);
  }
  // Inputs local rendering must refuse (with the reason Studio shows), leaving no scratch file.
  for(const [name,args,expected] of [
    ["hdr",["-c:v","copy","-bsf:v","h264_metadata=colour_primaries=9:transfer_characteristics=16:matrix_coefficients=9"],/HDR/],
    ["interlaced",["-flags","+ilme+ildct","-x264-params","tff=1"],/Interlaced/],
    ["15fps",["-vf","fps=15"],/Unsupported frame rate/],
    ["oversize",["-vf","scale=5760:3240,setsar=1"],/larger than 5120×2880/],
  ]){
    const file=path.join(temp,name+".mp4");
    execFileSync("ffmpeg",["-v","error","-i",valid,"-t","0.4","-an","-c:v","libx264",...args,file],{stdio:"pipe"});
    const result=await attempt(file);
    assert.match(result.error,expected);assert.ok(!result.published && !result.scratch);
  }
  // Inputs that used to be refused and now render: repeated-frame 60 FPS, VFR, HEVC.
  for(const [name,args,height] of [
    ["60",["-vf","fps=60"]],
    ["vfr",["-vf","select='not(eq(n,4))'","-fps_mode","vfr"]],
    ["hevc",["-c:v","libx265","-tag:v","hvc1","-x265-params","log-level=error"]],
    // Larger than 1080p: scaled down on the GPU to the 1920×1080 canvas.
    ["retina",["-vf","scale=2904:1694,setsar=1"],1694],
  ]){
    const file=path.join(temp,name+".mp4");
    execFileSync("ffmpeg",["-v","error","-i",valid,"-t","0.4","-an","-c:v","libx264",...args,file],{stdio:"pipe"});
    const result=await attempt(file,height);
    assert.equal(result.stage,"Complete",`${name}: ${result.error}`);
  }
  for(const kind of ["loss","oom"]){
    fault=kind;
    const result=await attempt(valid);
    assert.match(result.error,kind==="loss"?/lost/:/memory/); assert.ok(!result.published && !result.scratch);
  }
  fault=null;
  assert.equal((await attempt(valid)).stage,"Complete");
  console.log("Four refused inputs, four newly accepted inputs and both GPU faults passed. Retry produced a verified export.");
} finally {await browser.close();await rm(temp,{recursive:true,force:true});}
