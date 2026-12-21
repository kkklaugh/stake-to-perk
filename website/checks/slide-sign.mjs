import assert from 'node:assert/strict';
import {bindSlideSign} from '../extras/slide-sign.mjs';
class Handle {
  constructor(){this.events=new Map();this.offsetWidth=58;this.capture=null;}
  addEventListener(name,cb){this.events.set(name,cb);}
  hasPointerCapture(id){return this.capture===id;}
  setPointerCapture(id){this.capture=id;}
  releasePointerCapture(id){if(this.capture===id)this.capture=null;}
  emit(name,event={}){this.events.get(name)?.({pointerId:1,clientX:0,isPrimary:true,button:0,detail:1,preventDefault(){},...event});}
}
const track={clientWidth:400,dataset:{},style:{value:0,setProperty(_key,v){this.value=Number(v);}}};
const handle=new Handle();let count=0;const control=bindSlideSign(track,handle,()=>count++);
control.update('quote-one',true);
handle.emit('click');assert.equal(count,0,'a tap cannot open the wallet');
handle.emit('pointerdown',{clientX:10});
handle.emit('pointermove',{clientX:190});assert.ok(track.style.value>0&&track.style.value<.94);
handle.emit('pointerup',{clientX:190});assert.equal(count,0);assert.equal(track.style.value,0);
handle.emit('pointerdown',{clientX:10});handle.emit('pointermove',{clientX:350});
assert.equal(track.dataset.complete,'true');assert.equal(count,0,'crossing threshold is not release');
handle.emit('pointermove',{clientX:100});handle.emit('pointerup',{clientX:100});assert.equal(count,0);
handle.emit('pointerdown',{clientX:10});handle.emit('pointermove',{clientX:350});handle.emit('pointercancel');assert.equal(count,0);
handle.emit('pointerdown',{clientX:10});handle.emit('pointerup',{clientX:350});
assert.equal(count,1);assert.equal(handle.disabled,true);
handle.emit('click');assert.equal(count,1);
control.update('quote-one',false);control.update('quote-one',true);
assert.equal(track.style.value,0,'cancelled wallet returns grip to start');
handle.emit('click',{detail:0});assert.equal(count,2,'keyboard/assistive activation');
control.update('quote-two',true);handle.emit('pointerdown',{clientX:10});control.update('quote-three',false);
handle.emit('pointerup',{clientX:350});assert.equal(count,2,'replaced quote cannot be confirmed');
console.log('Slide-sign fixtures: tap, partial drag, drag-back, cancel, completed release, keyboard, changed quote all passed.');
