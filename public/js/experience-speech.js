// Play provider audio when available, otherwise use on-device synthesis.
// Cancellation prevents playback or microphone restart after a role change.
export function createSpeechPlayer() {
  let epoch=0, active=null;
  function stop() {
    epoch++;
    if(active){active.pause();active=null;}
    window.speechSynthesis?.cancel();
  }
  function play(text,{audio,onEnd,rate=.96,lang='en-IN'}={}) {
    stop();
    if(!text)return;
    const id=epoch;
    let fallbackUsed=false;
    const ended=()=>{if(epoch===id)onEnd?.();};
    const fallback=()=>{
      if(epoch!==id||fallbackUsed)return;
      fallbackUsed=true;
      if(active){active.pause();active=null;}
      try {
        if(!window.speechSynthesis)return;
        const u=new SpeechSynthesisUtterance(text);u.lang=lang;u.rate=rate;u.onend=ended;
        window.speechSynthesis.speak(u);
      }catch{}
    };
    if(!audio){fallback();return;}
    try {
      const a=active=new Audio('data:audio/wav;base64,'+audio);
      a.onended=ended;a.onerror=fallback;
      a.play().catch(fallback);
    }catch{fallback();}
  }
  return {stop,play};
}
