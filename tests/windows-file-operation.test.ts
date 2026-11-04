import {expect,it,vi} from 'vitest';
import {retryFileOperation} from '../src/shared/windows-file-operation.js';
it('retries bounded transient Windows sharing errors without deleting files',async()=>{
  const op=vi.fn().mockImplementationOnce(()=>{throw Object.assign(new Error('busy'),{code:'EPERM'});}).mockImplementationOnce(()=>{throw Object.assign(new Error('busy'),{code:'EBUSY'});}).mockReturnValue('moved');
  const wait=vi.fn(async()=>{});expect(await retryFileOperation(op,wait)).toBe('moved');expect(wait.mock.calls).toEqual([[100],[200]]);expect(op).toHaveBeenCalledTimes(3);
});
it('does not retry unrelated filesystem errors',async()=>{
  const op=vi.fn(()=>{throw Object.assign(new Error('missing'),{code:'ENOENT'});}),wait=vi.fn(async()=>{});
  await expect(retryFileOperation(op,wait)).rejects.toThrow('missing');expect(op).toHaveBeenCalledTimes(1);expect(wait).not.toHaveBeenCalled();
});
it('fails safely instead of retrying permanent permission errors forever',async()=>{
  const op=vi.fn(()=>{throw Object.assign(new Error('denied'),{code:'EACCES'});}),wait=vi.fn(async()=>{});
  await expect(retryFileOperation(op,wait)).rejects.toThrow('denied');expect(op).toHaveBeenCalledTimes(8);expect(wait).toHaveBeenCalledTimes(7);
});
