from pathlib import Path
import sys,json,subprocess,time,wave,math,struct,shutil
if sys.argv[1]=='prepare':
    p=Path("web/src/player/player.ts")
    with p.open("a") as f:f.write("""
Object.assign(window,{zidonSim:(id:string)=>{
  const audio=(window as any).__musikeAudioEl;
  const events:string[]=[];
  if(!audio)return "missing bridge";
  for(const e of ["playing","loadedmetadata","waiting","error","pause"])audio.addEventListener(e,()=>events.push(e));
  window.addEventListener("zidon-offline",e=>events.push((e as CustomEvent).detail.ok?"file OK":"file failed"));
  usePlayer.getState().playList([{id,kind:"song",title:"iOS Audio Test",artist:"Zidon",artists:[],duration:180,art:"",thumb:""} as unknown as Track]);
  return ()=>{
    const s=usePlayer.getState();
    const note=typeof s.statusText==="string"?s.statusText:"";
    return [s.status,note,audio.src.startsWith("file:")?"file":audio.src?"remote":"none",audio.readyState,Math.floor(audio.currentTime),events.slice(-9).join(",")].join("|");
  }
}});
""")
    ctrl=Path("mobile/ios/App/App/MusikeWebViewController.swift")
    marker="        applyPreviewState()"
    s=ctrl.read_text()
    assert s.count(marker)==1
    ctrl.write_text(s.replace(marker,marker+r'''
        #if targetEnvironment(simulator)
        let docs = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]
        let testID = CommandLine.arguments.last ?? ""
        func samplePlayback() {
            self.webView?.evaluateJavaScript("""
            (()=>{if(!window.zidonSim || !document.querySelector("main"))return "loading";
            if(!window.probe) window.probe=window.zidonSim('\(testID)');
            return typeof window.probe==="function"?window.probe():String(window.probe)})()
            """) { result, error in
                let line = result as? String ?? "JS error"
                try? line.write(to: docs.appendingPathComponent("state.txt"),atomically:true,encoding:.utf8)
                DispatchQueue.main.asyncAfter(deadline:.now()+1){samplePlayback()}
            }
        }
        DispatchQueue.main.asyncAfter(deadline:.now()+2){samplePlayback()}
        #endif
'''))
    folder=ctrl.parent
    for filename,changes in {
      "MusikeYouTube.swift":[("guard status == \"OK\" else {",'traceProbe("lookup "+client.name+" "+status)\n            guard status == "OK" else {')],
      "MusikeAudio.swift":[("switch command {",'if ["play","load","offline"].contains(command) { traceProbe(command) }\n        switch command {'),("defer { session.finishTasksAndInvalidate() }",'traceProbe("transfer HTTP "+String((response as? HTTPURLResponse)?.statusCode ?? 0)+" network "+String((error as NSError?)?.code ?? 0))\n            defer { session.finishTasksAndInvalidate() }'),('self.emit("error", ["message": item.error?.localizedDescription','traceProbe("AV error "+String((item.error as NSError?)?.code ?? 0)+" log "+String(item.errorLog()?.events.last?.errorStatusCode ?? 0))\n                self.emit("error", ["message": item.error?.localizedDescription')]
    }.items():
        p=folder/filename;s=p.read_text()
        for a,b in changes:
            assert a in s,a
            s=s.replace(a,b)
        p.write_text(s+"""
private func traceProbe(_ msg:String) {
    DispatchQueue.main.async {
        let url=FileManager.default.urls(for:.documentDirectory,in:.userDomainMask)[0].appendingPathComponent("probe.txt")
        let old=(try? String(contentsOf:url,encoding:.utf8)) ?? ""
        try? (old+msg+"\\n").write(to:url,atomically:true,encoding:.utf8)
    }
}
""")
    sys.exit()
def sim(*args):
    return subprocess.check_output(['xcrun','simctl',*args],text=True,timeout=300).strip()
app=next(Path('.derived-sim/Build/Products/Release-iphonesimulator').glob('*.app'))
bundle='app.musike.ios'
devices=json.loads(sim('list','devices','available','-j'))['devices']
runtime,d=next((k,d) for k in sorted(devices,reverse=True) if '.iOS-27-' in k for d in devices[k] if d['name'].startswith('iPhone'))
u=d['udid']
print(runtime,d['name'])
if d['state']!='Booted':sim('boot',u)
sim('bootstatus',u,'-b')
sim('install',u,str(app.resolve()))
docs=Path(sim('get_app_container',u,bundle,'data'))/'Documents'
offline=docs/'ZidonOffline'
offline.mkdir(exist_ok=True,parents=True)
with wave.open(str(docs/'tone.wav'),'wb') as f:
    f.setparams((1,2,44100,0,'NONE','NONE'))
    f.writeframes(b''.join(struct.pack('<h',int(900*math.sin(2*math.pi*440*i/44100))) for i in range(44100))*20)
subprocess.run(['afconvert','-f','m4af','-d','aac',str(docs/'tone.wav'),str(offline/'control0001.m4a')],check=True)
passed=[]
for track in ['control0001','wWdEfcMh1kM','TnicRhb6n4o','EMv3VgagHUc']:
    state=docs/'state.txt'; trace=docs/'probe.txt'
    for f in [state,trace]:
        if f.exists():f.unlink()
    print(track,sim('launch','--terminate-running-process',u,bundle,'-probe',track))
    prev=''
    for n in range(45 if track=='control0001' else 110):
        time.sleep(1)
        value=state.read_text() if state.exists() else ''
        if value!=prev:print(n,value);prev=value
        if value.startswith('error|'):break
        if value.startswith('playing|') and int(value.split('|')[4])>=4:
            passed.append(track);break
    print(trace.read_text() if trace.exists() else 'No native activity')
    sim('terminate',u,bundle)
print('Playback advanced',passed)
if len(passed)!=4:sys.exit('Playback verification incomplete')
