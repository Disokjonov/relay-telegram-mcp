import {Buffer} from "buffer/";
const encoder=new TextEncoder();
const decoder=new TextDecoder();
async function key(secret:string) {
  if(!/^[a-f0-9]{64}$/i.test(secret))throw new Error("Secret storage unavailable");
  return crypto.subtle.importKey("raw",Buffer.from(secret,"hex"),"AES-GCM",false,["encrypt","decrypt"]);
}
export async function seal(secret:string,purpose:string,value:unknown) {
  const iv=crypto.getRandomValues(new Uint8Array(12));
  const data=await crypto.subtle.encrypt({name:"AES-GCM",iv,additionalData:encoder.encode(purpose)},await key(secret),encoder.encode(JSON.stringify(value)));
  return Buffer.concat([iv,Buffer.from(data)]).toString("base64");
}
export async function unseal<T>(secret:string,purpose:string,value:string):Promise<T> {
  const bytes=Buffer.from(value,"base64");
  const data=await crypto.subtle.decrypt({name:"AES-GCM",iv:bytes.subarray(0,12),additionalData:encoder.encode(purpose)},await key(secret),bytes.subarray(12));
  return JSON.parse(decoder.decode(data));
}
