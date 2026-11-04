import {setTimeout as delay} from 'node:timers/promises';

// Windows may briefly keep an exited executable's directory open (e.g. AV scanning).
// Retry only transient sharing errors; never remove/replace the target to force success.
export async function retryFileOperation<T>(operation:()=>T,wait:(ms:number)=>Promise<unknown>=delay):Promise<T>{
  for(let attempt=0;;attempt++){
    try{return operation();}
    catch(error){if(attempt>=7||!['EPERM','EACCES','EBUSY'].includes(String((error as NodeJS.ErrnoException).code)))throw error;await wait(Math.min(100*2**attempt,800));}
  }
}
