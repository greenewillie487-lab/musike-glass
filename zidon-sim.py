from pathlib import Path
import sys, subprocess, json, time, wave, struct, math
controller = Path("mobile/ios/App/App/MusikeWebViewController.swift")
probe = r'''
        #if targetEnvironment(simulator)
        let docs = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]
        let toneTest = CommandLine.arguments.contains("-toneTest")
        let started = Date()
        if toneTest {
            let url = docs.appendingPathComponent("tone.m4a")
            let control = AVPlayer(url: url)
            control.isMuted = true
            control.play()
            DispatchQueue.main.asyncAfter(deadline: .now() + 12) {
                let info = "Independent AVPlayer pos=\(control.currentTime().seconds) status=\(control.status.rawValue) item=\(control.currentItem?.status.rawValue ?? -1) reason=\(String(describing: control.reasonForWaitingToPlay)) error=\(String(describing: control.error))"
                try? info.write(to: docs.appendingPathComponent("control.txt"), atomically: true, encoding: .utf8)
                control.pause()
            }
        }
        func measureZidon() {
            let url = docs.appendingPathComponent("tone.m4a").absoluteString
            self.webView?.evaluateJavaScript("""
            (() => {
              if (\(toneTest) && !window.zTest && window.__musikeAudioEl && document.querySelector("main")) {
                const a=window.__musikeAudioEl;
                const t=window.zTest={events:[],positions:[],phase:"starting",start:Date.now()};
                try {
                  for(const name of ["playing","loadedmetadata","error","seeked","pause","waiting"])
                    a.addEventListener(name,()=>t.events.push(name));
                  a.addEventListener("timeupdate",()=>{
                    const pos=a.currentTime;
                    t.positions.push(pos);
                    if(t.phase==="starting" && pos>=1 && pos<5){
                      t.phase="seeking"; a.currentTime=10;
                    }else if(t.phase==="seeking" && pos>=10 && pos<15){
                      t.phase="pausing"; a.pause();
                      setTimeout(()=>{t.stop=a.currentTime},400);
                      setTimeout(()=>{t.paused=a.paused;t.after=a.currentTime;t.phase="resuming";a.play()},2000);
                    }else if(t.phase==="resuming" && pos>t.after+1){
                      t.phase="complete";a.pause();
                    }
                  });
                  a.src="\(url)"; a.play();
                } catch(e) { t.failure=String(e);t.phase="exception" }
              }
              const m=document.querySelector('main'), r=m?.getBoundingClientRect();
              return JSON.stringify({route:location.pathname,width:innerWidth,height:innerHeight,
                main:r?.width,left:r?.left,right:r?.right,overflow:m?.scrollWidth-m?.clientWidth,
                rail:document.querySelector('.zidon-library')?.offsetWidth || 0,
                text:m?.innerText.trim().length, audio:window.zTest})
            })()
            """) { result, error in
                let report = result as? String ?? "{}"
                let elapsed = Date().timeIntervalSince(started)
                if toneTest && (elapsed < 13 || (elapsed < 45 && !report.contains("\"phase\":\"complete\"") && !report.contains("\"phase\":\"exception\""))) {
                    DispatchQueue.main.asyncAfter(deadline: .now() + 1) { measureZidon() }
                    return
                }
                if let error { try? error.localizedDescription.write(to: docs.appendingPathComponent("probe-error.txt"), atomically: true, encoding: .utf8) }
                try? report.write(to: docs.appendingPathComponent("measurement.json"), atomically: true, encoding: .utf8)
            }
        }
        DispatchQueue.main.asyncAfter(deadline: .now() + (toneTest ? 2 : 19)) { measureZidon() }
        #endif
'''
if sys.argv[1]=='prepare':
    native=controller.with_name("MusikeAudio.swift")
    text=native.read_text()
    text=text.replace("        switch command {",r'        traceTest("cmd: " + command)'+"\n        switch command {")
    text=text.replace("        guard JSONSerialization.isValidJSONObject",r'        traceTest("event: " + event)'+"\n        guard JSONSerialization.isValidJSONObject")
    text=text.replace("    private func play() {",r'''    private func traceTest(_ msg: String) {
        guard CommandLine.arguments.contains("-toneTest") else { return }
        DispatchQueue.main.async { [weak self] in
            guard let self else { return }
            let path = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0].appendingPathComponent("native.log")
            var lines = (try? String(contentsOf: path, encoding: .utf8)) ?? ""
            lines += msg + " rate=\(self.player?.rate ?? -1) status=\(self.item?.status.rawValue ?? -1) pos=\(self.player?.currentTime().seconds ?? -1)\n"
            try? lines.write(to: path, atomically: true, encoding: .utf8)
        }
    }
    private func play() {''')
    text=text.replace('        player?.play()',r'''        player?.play()
        if CommandLine.arguments.contains("-toneTest"), let testPlayer = player {
            traceTest("outputs \(session.currentRoute.outputs.map { $0.portType.rawValue })")
            DispatchQueue.main.asyncAfter(deadline: .now()+8) { [weak self] in
                guard let self, testPlayer.currentTime().seconds == 0 else { return }
                self.traceTest("Stall \(String(describing: testPlayer.reasonForWaitingToPlay)) error \(String(describing: testPlayer.error)) item \(String(describing: self.item?.error))")
            }
        }''')
    native.write_text(text)
    code=controller.read_text()
    marker='        applyPreviewState()'
    assert code.count(marker)==1
    controller.write_text('import AVFoundation\n'+code.replace(marker,marker+probe))
    sys.exit()
def sim(*args):
    return subprocess.check_output(['xcrun','simctl',*args],text=True,timeout=360).strip()
out=Path('previews')
out.mkdir(exist_ok=True)
app=next(Path('.derived-sim/Build/Products/Release-iphonesimulator').glob('*.app'))
bundle='app.musike.ios'
devices=json.loads(sim('list','devices','available','-j'))['devices']
fail=[]
def check(ok,label):
    print('PASS' if ok else 'FAIL',label,flush=True)
    if not ok: fail.append(label)
for family in ['iPhone','iPad']:
    options=[(runtime,d) for runtime in sorted(devices,reverse=True) if '.iOS-27-' in runtime for d in devices[runtime] if d['name'].startswith(family)]
    if not options:
        print(list(devices))
        check(False,family+' iOS 27 runtime')
        continue
    runtime,d=next((x for x in options if x[1]['name']=='iPhone 17' or '11-inch' in x[1]['name']),options[0])
    u=d['udid']
    print(runtime,d['name'],flush=True)
    try:
        if d['state']!='Booted':sim('boot',u)
        subprocess.run(['open','-a','Simulator','--args','-CurrentDeviceUDID',u],timeout=30)
        sim('bootstatus',u,'-b')
        sim('install',u,str(app.resolve()))
        docs=Path(sim('get_app_container',u,bundle,'data'))/'Documents'
        docs.mkdir(exist_ok=True)
        with wave.open(str(docs/'tone.wav'),'wb') as f:
            f.setparams((1,2,44100,0,'NONE','NONE'))
            f.writeframes(b''.join(struct.pack('<h',int(900*math.sin(2*math.pi*440*i/44100))) for i in range(44100))*30)
        subprocess.run(['afconvert','-f','m4af','-d','aac',str(docs/'tone.wav'),str(docs/'tone.m4a')],check=True)
        assert (docs/'tone.m4a').stat().st_size > 1000
        for screen in ['audio','home','new','library','search']:
            name=family+'-'+screen
            route='/' if screen in ('home','audio') else '/'+screen
            args=[] if route=='/' else ['-previewRoute='+route]
            if screen=='audio':args.append('-toneTest')
            if screen=='search':args.append('-previewAppearance=light')
            sim('ui',u,'appearance','light' if screen=='search' else 'dark')
            report=docs/'measurement.json'
            if report.exists():report.unlink()
            print(name,sim('launch','--terminate-running-process',u,bundle,*args),flush=True)
            for i in range(70 if screen=="audio" else 35):
                time.sleep(1)
                if report.exists():break
            if screen!='audio':
                sim('io',u,'screenshot',str(out/(name+'.png')))
            r=json.loads(report.read_text()) if report.exists() else {}
            print(name,r,flush=True)
            (out/(name+'.json')).write_text(json.dumps(r))
            check(r.get('route')==route and r.get('text',0)>0,name+' rendered')
            check(r.get('main',0)>240 and r['left']>=-1 and r['right']<=r['width']+1 and r['overflow']<=2,name+' bounds')
            if screen=='audio':
                control=docs/'control.txt'
                print(control.read_text() if control.exists() else 'Control not recorded',flush=True)
                err=docs/'probe-error.txt'
                if err.exists():print(err.read_text())
                trace=docs/'native.log'
                print(trace.read_text() if trace.exists() else 'No native trace',flush=True)
                a=r.get('audio',{})
                p=a.get('positions',[])
                check('error' not in a.get('events',[]) and any(0<x<5 for x in p) and any(10<=x<15 for x in p),name+' play and seek')
                check(a.get('phase')=='complete' and a.get('paused') and abs(a['after']-a['stop'])<1 and p and p[-1]>a['after']+1,name+' pause and resume')
            sim('terminate',u,bundle)
    except Exception as e:
        check(False,family+' '+str(e))
    finally:
        subprocess.run(['xcrun','simctl','shutdown',u])
subprocess.run(['ditto','-c','-k','previews','Zidon-simulator.zip'],check=True)
if fail:sys.exit(str(fail))
