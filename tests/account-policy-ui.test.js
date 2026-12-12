import test from 'node:test';
import assert from 'node:assert/strict';
import {JSDOM} from 'jsdom';
import {accountPolicyFields} from '../src/account-policy.js';

test('opening Settings preserves valid creation defaults and saved limits when the parent form resets',()=>{
  const dom=new JSDOM('<form></form>'),before=globalThis.document;globalThis.document=dom.window.document;
  try{
    const form=document.querySelector('form'),create=accountPolicyFields();form.append(create.root);form.reset();
    assert.deepEqual(create.read(),{accessLevel:'standard',dailyDownloads:0,dailyAudioMs:0,safeMode:false,sharedArchive:false,storageLimit:null,expiresAt:null,allowRemember:true,rememberDays:30,sessionHours:24,maxSessions:30,allowDevices:true});
    const edit=accountPolicyFields({safeMode:true,storageLimit:123,allowRemember:false,allowDevices:false,sharedArchive:true,rememberDays:7,sessionHours:3,maxSessions:2});form.append(edit.root);form.reset();
    assert.deepEqual(edit.read(),{accessLevel:'standard',dailyDownloads:0,dailyAudioMs:0,safeMode:true,sharedArchive:true,storageLimit:123,expiresAt:null,allowRemember:false,rememberDays:7,sessionHours:3,maxSessions:2,allowDevices:false});
    const priority=accountPolicyFields({accessLevel:'priority',dailyDownloads:4,dailyAudioMs:5400000}); form.append(priority.root); form.reset();
    assert.equal(priority.read().accessLevel,'priority');
    assert.equal(priority.read().dailyDownloads,4);
    assert.equal(priority.read().dailyAudioMs,5400000);
  }finally{globalThis.document=before;dom.window.close();}
});
