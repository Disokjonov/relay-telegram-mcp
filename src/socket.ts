import {Buffer} from "buffer";
import {openSocket} from "./transport.ts";

// One stream per request. GramJS sees only the approved TLS upgrade transport.
export function socketClass(signal: AbortSignal) {
  return class WorkerSocket {
    private ws: any;
    private closed = false;
    private bytes: Uint8Array = Buffer.alloc(0);
    private wake?: () => void;
    async connect(port:number, host:string, test:boolean) {
      if (test || port !== 443 || signal.aborted) throw new Error("Transport denied");
      this.ws = await openSocket(host,signal);
      this.ws.binaryType="arraybuffer";
      this.ws.addEventListener("message",(event:any)=>{
        if (!(event.data instanceof ArrayBuffer) || this.bytes.length + event.data.byteLength > 4*1024*1024) return this.close();
        this.bytes=Buffer.concat([this.bytes,Buffer.from(event.data)]);
        this.wake?.();
      });
      this.ws.addEventListener("close",()=>this.stop());
      this.ws.addEventListener("error",()=>this.close());
      signal.addEventListener("abort",()=>this.close(),{once:true});
      if (signal.aborted) this.close();
      return this;
    }
    private stop() { this.closed=true; this.wake?.(); }
    close() { this.stop(); try { this.ws?.close(1000); } catch {} }
    write(data:Uint8Array) {
      if(this.closed || signal.aborted) throw new Error("Transport closed");
      this.ws.send(data);
    }
    async readExactly(size:number) {
      if(size<0 || size>4*1024*1024) throw new Error("Frame too large");
      while(this.bytes.length<size && !this.closed) await new Promise<void>(r=>{this.wake=r;});
      if(this.closed) throw new Error("Transport closed");
      const result=this.bytes.subarray(0,size);this.bytes=this.bytes.subarray(size);
      return result;
    }
  };
}
