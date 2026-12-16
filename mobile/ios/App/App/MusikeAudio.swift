import AVKit
import AVFoundation
import Capacitor
import MediaPlayer
import WebKit

/// Plays audio natively, so the music doesn't go through the web view's media stack.
///
/// WKWebView hands media to a separate process that YouTube cuts off after a few hundred kilobytes: the element
/// just pauses, with no error, about fifteen seconds in. AVPlayer uses the app's own network stack instead, which
/// reads the same URL from beginning to end. The web app drives it through the `musikeAudio` handler and gets
/// `window.__musikeAudioEvent(...)` back, so the player code doesn't have to know the difference.
final class MusikeAudio: NSObject, WKScriptMessageHandler {
    private weak var webView: WKWebView?
    /// Durations as YouTube reported them, by stream URL. AVPlayer often guesses twice the real length for these
    /// audio-only streams, which would show a seven-minute song as fourteen.
    private static var knownDurations: [String: Double] = [:]
    private var player: AVPlayer?
    private var item: AVPlayerItem?
    private var knownDuration: Double?
    /// Set once the real end was reported, so a padded stream doesn't end a second time.
    private var ended = false
    private var sleepWork: DispatchWorkItem?
    private var playbackObservation: NSKeyValueObservation?
    private var muted = false

    private func scheduleSleep(_ deadline: Double) {
        sleepWork?.cancel()
        sleepWork = nil
        guard deadline.isFinite, deadline > 0 else { return }
        let work = DispatchWorkItem { [weak self] in
            guard let self else { return }
            self.interruptedWhilePlaying = false
            self.wantsPlayback = false
            self.finishRamp()
            self.player?.pause()
            self.emit("sleep")
        }
        sleepWork = work
        DispatchQueue.main.asyncAfter(deadline: .now() + max(0, deadline / 1000 - Date().timeIntervalSince1970), execute: work)
    }
    private var ticker: Any?
    private var statusObservation: NSKeyValueObservation?
    private var endObserver: NSObjectProtocol?
    /// The system's own media volume: the hardware buttons and the app's slider are one and the same control.
    private let routePicker = AVRoutePickerView(frame: CGRect(x: -100, y: 0, width: 44, height: 44))
    private let volumeView = MPVolumeView(frame: CGRect(x: -4000, y: -100, width: 10, height: 10))
    private var volumeObservation: NSKeyValueObservation?
    private var sessionObservers: [NSObjectProtocol] = []
    private var wantsPlayback = false
    private var currentStream = false
    weak var controls: MusikePlayback?

    func trackChanging() {
        currentStream = false
        interruptedWhilePlaying = false
    }

    deinit {
        sessionObservers.forEach { NotificationCenter.default.removeObserver($0) }
    }
    /// Whether the interruption caught us mid-song — only then do we resume when the audio returns.
    private var interruptedWhilePlaying = false

    func attach(_ webView: WKWebView?) {
        self.webView = webView
        // MPVolumeView only drives the system volume from inside the view hierarchy; park it off screen.
        webView?.addSubview(routePicker)
        webView?.addSubview(volumeView)
        volumeObservation = AVAudioSession.sharedInstance().observe(\.outputVolume, options: [.new]) { [weak self] _, _ in
            self?.emitVolume()
        }
        emitVolume()
        sessionObservers.forEach { NotificationCenter.default.removeObserver($0) }
        sessionObservers.removeAll()
        let center = NotificationCenter.default
        let session = AVAudioSession.sharedInstance()
        sessionObservers.append(center.addObserver(forName: AVAudioSession.routeChangeNotification,
                                                  object: session, queue: .main) { [weak self] note in
            guard let self, let raw = note.userInfo?[AVAudioSessionRouteChangeReasonKey] as? UInt,
                  AVAudioSession.RouteChangeReason(rawValue: raw) == .oldDeviceUnavailable,
                  let old = note.userInfo?[AVAudioSessionRouteChangePreviousRouteKey] as? AVAudioSessionRouteDescription,
                  old.outputs.contains(where: { [.headphones, .bluetoothA2DP, .bluetoothHFP, .bluetoothLE].contains($0.portType) }),
                  session.currentRoute.outputs.contains(where: { $0.portType == .builtInSpeaker || $0.portType == .builtInReceiver })
            else { return }
            self.stopForUser()
        })
        if #available(iOS 27.0, *) {
            sessionObservers.append(center.addObserver(forName: AVAudioSession.didBecomeInactiveNotification,
                                                      object: session, queue: .main) { [weak self] note in
                guard let context = note.userInfo?[AVAudioSession.deactivationContextKey] as? AVAudioSession.DeactivationContext,
                      context.source != .app else { return }
                self?.interrupted()
            })
            sessionObservers.append(center.addObserver(forName: AVAudioSession.resumptionRecommendationNotification,
                                                      object: session, queue: .main) { [weak self] note in
                guard let context = note.userInfo?[AVAudioSession.resumptionContextKey] as? AVAudioSession.ResumptionContext else { return }
                self?.resumeIfAllowed(context.recommendation == .shouldResume)
            })
        } else {
            sessionObservers.append(center.addObserver(forName: AVAudioSession.interruptionNotification,
                                                      object: session, queue: .main) { [weak self] note in
                guard let info = note.userInfo, let raw = info[AVAudioSessionInterruptionTypeKey] as? UInt,
                      let type = AVAudioSession.InterruptionType(rawValue: raw) else { return }
                if type == .began { self?.interrupted() }
                if type == .ended {
                    let flags = info[AVAudioSessionInterruptionOptionKey] as? UInt ?? 0
                    self?.resumeIfAllowed(AVAudioSession.InterruptionOptions(rawValue: flags).contains(.shouldResume))
                }
            })
        }
    }

    private func interrupted() {
        // iOS may have already set rate to zero by the time this arrives.
        guard wantsPlayback, !ended, currentStream else { return }
        interruptedWhilePlaying = true
        pauseLoaded()
    }

    private func resumeIfAllowed(_ allowed: Bool) {
        guard interruptedWhilePlaying else { return }
        interruptedWhilePlaying = false
        if allowed && currentStream && !ended { play() }
    }

    private func pauseLoaded() {
        wantsPlayback = false
        finishRamp()
        player?.pause()
        controls?.nativeState(false, position: player?.currentTime().seconds)
        emit("pause")
    }

    private func stopForUser() {
        interruptedWhilePlaying = false
        if currentStream { pauseLoaded() }
    }

    // Answer hardware controls without waiting for a suspended web view.
    func handleRemote(_ action: String) -> Bool {
        guard currentStream, let player, item?.status == .readyToPlay, !ended else { return false }
        switch action {
        case "pause": stopForUser()
        case "toggle":
            if player.timeControlStatus == .paused { play() } else { stopForUser() }
        case "resume", "play":
            if player.timeControlStatus == .paused { play() }
        default: return false
        }
        return true
    }

    /// Hardware buttons, Control Center and the app slider all land here, so the web is told on every change.
    private func emitVolume() {
        emit("volumechange", ["value": Double(AVAudioSession.sharedInstance().outputVolume)])
    }

    private func setSystemVolume(_ value: Float) {
        DispatchQueue.main.async { [weak self] in
            let slider = self?.volumeView.subviews.compactMap { $0 as? UISlider }.first
            slider?.setValue(max(0, min(1, value)), animated: false)
        }
    }

    static func remember(url: String, duration: Double) {
        guard duration > 0 else { return }
        knownDurations[url] = duration
        if knownDurations.count > 40 { knownDurations.removeAll() }
    }

    // MARK: - What the web app sends

    private func offline(_ id: String, _ link: String) {
        guard id.range(of: "^[A-Za-z0-9_-]{11}$", options: .regularExpression) != nil else { return }
        let finish: (Bool) -> Void = { [weak self] ok in
            DispatchQueue.main.async {
                self?.webView?.callAsyncJavaScript(
                    "window.dispatchEvent(new CustomEvent('zidon-offline',{detail:{id,ok}}))",
                    arguments: ["id": id, "ok": ok], in: nil, in: .page, completionHandler: nil)
            }
        }
        let fm = FileManager.default
        guard let base = fm.urls(for: .documentDirectory, in: .userDomainMask).first else { finish(false); return }
        var folder = base.appendingPathComponent("ZidonOffline", isDirectory: true)
        let target = folder.appendingPathComponent(id + ".m4a")
        do {
            if link.isEmpty {
                if fm.fileExists(atPath: target.path) { try fm.removeItem(at: target) }
                finish(true)
                return
            }
            try fm.createDirectory(at: folder, withIntermediateDirectories: true)
            var flags = URLResourceValues()
            flags.isExcludedFromBackup = true
            try folder.setResourceValues(flags)
        } catch { finish(false); return }
        guard let url = URL(string: link), url.scheme == "https",
              url.host?.hasSuffix(".googlevideo.com") == true else { finish(false); return }
        var request = URLRequest(url: url)
        request.setValue("com.google.ios.youtube/20.10.4 (iPhone16,2; U; CPU iOS 18_1_0 like Mac OS X;)", forHTTPHeaderField: "User-Agent")
        let config = URLSessionConfiguration.ephemeral
        config.timeoutIntervalForResource = 160
        let session = URLSession(configuration: config)
        session.downloadTask(with: request) { file, response, error in
            defer { session.finishTasksAndInvalidate() }
            guard error == nil, let file, let http = response as? HTTPURLResponse,
                  http.statusCode == 200, http.url?.host?.hasSuffix(".googlevideo.com") == true,
                  let bytes = try? file.resourceValues(forKeys: [.fileSizeKey]).fileSize,
                  bytes > 1024, http.expectedContentLength < 0 || Int64(bytes) == http.expectedContentLength,
                  let input = try? FileHandle(forReadingFrom: file) else { finish(false); return }
            let header = input.readData(ofLength: 8)
            input.closeFile()
            guard header.suffix(4) == Data("ftyp".utf8) else { finish(false); return }
            do {
                if fm.fileExists(atPath: target.path) { _ = try fm.replaceItemAt(target, withItemAt: file) }
                else { try fm.moveItem(at: file, to: target) }
                finish(true)
            } catch { finish(false) }
        }.resume()
    }

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.name == "musikeAudio",
              let body = message.body as? [String: Any],
              let command = body["cmd"] as? String
        else { return }

        switch command {
        case "airplay":
            routePicker.layoutIfNeeded()
            routePicker.subviews.compactMap { $0 as? UIButton }.first?.sendActions(for: .touchUpInside)
        case "offline":
            guard message.frameInfo.isMainFrame, let id = body["id"] as? String, let link = body["url"] as? String else { return }
            offline(id, link)
        case "sleep":
            scheduleSleep(body["until"] as? Double ?? 0)
        case "prime":
            guard let link = body["url"] as? String, let url = URL(string: link),
                  url.scheme == "https" else { return }
            let next = makeItem(url)
            next.preferredForwardBufferDuration = 8
            preparedLink = link
            prepared = AVPlayer(playerItem: next)
        case "load":
            load(body["url"] as? String ?? "", startAt: body["startAt"] as? Double ?? 0, fade: body["fade"] as? Double ?? 0)
        case "play":
            play()
        case "pause":
            wantsPlayback = false
            finishRamp()
            interruptedWhilePlaying = false
            player?.pause()
        case "seek":
            finishRamp()
            seek(body["to"] as? Double ?? 0)
        case "volume":
            // The app slider and the hardware buttons are the same system volume on iOS.
            setSystemVolume(Float(body["value"] as? Double ?? 1))
        case "muted":
            muted = body["value"] as? Bool ?? false
            player?.isMuted = muted
            outgoing?.isMuted = muted
        default:
            break
        }
    }

    // MARK: - Playback

    private var prepared: AVPlayer?
    private var preparedLink: String?
    private var outgoing: AVPlayer?
    private var ramp: Timer?

    private func makeItem(_ url: URL) -> AVPlayerItem {
        if url.isFileURL { return AVPlayerItem(url: url) }
        let asset = AVURLAsset(url: url, options: [
            "AVURLAssetHTTPHeaderFieldsKey": [
                "User-Agent": "com.google.ios.youtube/20.10.4 (iPhone16,2; U; CPU iOS 18_1_0 like Mac OS X;)",
            ],
        ])
        let newItem = AVPlayerItem(asset: asset)
        return newItem
    }

    private func finishRamp() {
        ramp?.invalidate()
        ramp = nil
        outgoing?.pause()
        outgoing = nil
        player?.volume = 1
    }

    private func beginRamp(_ seconds: Double) {
        guard let outgoing, let player else { return }
        player.volume = 0
        let start = ProcessInfo.processInfo.systemUptime
        ramp = Timer.scheduledTimer(withTimeInterval: 0.04, repeats: true) { [weak self] timer in
            guard let self, self.player === player else { timer.invalidate(); return }
            let elapsed = ProcessInfo.processInfo.systemUptime - start
            let phase = min(1, elapsed / max(0.1, seconds)) * Double.pi / 2
            outgoing.volume = Float(cos(phase))
            player.volume = Float(sin(phase))
            if elapsed >= seconds { self.finishRamp() }
        }
    }

    private func load(_ link: String, startAt: Double, fade: Double) {
        finishRamp()
        if fade > 0, preparedLink == link, prepared?.currentItem?.status == .readyToPlay,
           player?.timeControlStatus == .playing { outgoing = player }
        tearDown()
        guard let url = URL(string: link), !link.isEmpty else {
            emit("error", ["message": "No stream"])
            return
        }
        // AVPlayer can publish currentItem asynchronously. Keep the item we made
        // so an early play or seek cannot be dropped while the player attaches it.
        let newItem: AVPlayerItem
        let newPlayer: AVPlayer
        if preparedLink == link, let primed = prepared, let first = primed.currentItem,
           first.status == .readyToPlay {
            newItem = first
            newPlayer = primed
        } else {
            newItem = makeItem(url)
            newPlayer = AVPlayer(playerItem: newItem)
        }
        prepared = nil
        preparedLink = nil
        knownDuration = Self.knownDurations[link]
        // Keep a visible amount ahead of the playhead, so the buffered part of the progress bar means something.
        newItem.preferredForwardBufferDuration = 30
        if let length = knownDuration, length > 0 { newItem.forwardPlaybackEndTime = CMTime(seconds: length, preferredTimescale: 600) }
        ended = false

        newPlayer.automaticallyWaitsToMinimizeStalling = true
        newPlayer.isMuted = muted
        player = newPlayer
        item = newItem
        currentStream = true
        if outgoing != nil { beginRamp(fade) }
        playbackObservation = newPlayer.observe(\.timeControlStatus, options: [.new]) { [weak self] source, _ in
            DispatchQueue.main.async { [weak self, weak source] in
                guard let self, let source, source === self.player else { return }
                if source.timeControlStatus == .playing && self.wantsPlayback {
                    self.controls?.nativeState(true, position: source.currentTime().seconds)
                    self.emit("playing")
                }
                if source.timeControlStatus == .waitingToPlayAtSpecifiedRate { self.emit("waiting") }
            }
        }

        statusObservation = newItem.observe(\.status, options: [.initial, .new]) { [weak self] item, _ in
            guard let self, self.item === item else { return }
            switch item.status {
            case .readyToPlay:
                let seconds = CMTimeGetSeconds(item.duration)
                self.emit("ready", ["duration": self.duration(from: seconds)])
                if startAt > 0 { self.seek(startAt) }
            case .failed:
                self.emit("error", ["message": item.error?.localizedDescription ?? "Playback failed"])
            default:
                break
            }
        }
        endObserver = NotificationCenter.default.addObserver(
            forName: .AVPlayerItemDidPlayToEndTime, object: newItem, queue: .main
        ) { [weak self] _ in
            guard let self, self.item === newItem, !self.ended else { return }
            self.ended = true
            self.emit("ended")
        }
        ticker = newPlayer.addPeriodicTimeObserver(forInterval: CMTime(seconds: 0.5, preferredTimescale: 600), queue: .main) { [weak self] time in
            guard let self, let item = self.item, item === newItem else { return }
            let position = CMTimeGetSeconds(time)
            guard position.isFinite else { return }
            self.emit("time", [
                "position": position,
                "duration": self.duration(from: CMTimeGetSeconds(item.duration)),
                "buffered": self.bufferedEnd(),
            ])
            // These audio streams carry silence past the song, and AVPlayer only calls it finished at the very end
            // of the file. The track really ends where YouTube says it does.
            if let known = self.knownDuration, !self.ended, position >= known - 0.05 {
                self.ended = true
                self.player?.pause()
                self.emit("ended")
            }
        }
    }

    private func duration(from measured: Double) -> Double {
        if let knownDuration { return knownDuration }
        return measured.isFinite ? measured : 0
    }

    private func play() {
        guard let player else { return }
        let session = AVAudioSession.sharedInstance()
        do {
            if session.category != .playback { try session.setCategory(.playback, mode: .default) }
            try session.setActive(true)
        } catch {
            pauseLoaded()
            return
        }
        interruptedWhilePlaying = false
        wantsPlayback = true
        player.play()
    }

    private func seek(_ to: Double) {
        guard let player else { return }
        ended = false
        player.seek(
            to: CMTime(seconds: max(0, to), preferredTimescale: 600),
            toleranceBefore: .zero,
            toleranceAfter: .zero
        ) { [weak self] finished in
            guard finished, self?.player === player else { return }
            // AVPlayer reports the old position until the seek lands; the web side waits for this.
            self?.emit("seeked", ["position": to])
        }
    }

    private func bufferedEnd() -> Double {
        guard let range = item?.loadedTimeRanges.last?.timeRangeValue else { return 0 }
        return CMTimeGetSeconds(CMTimeAdd(range.start, range.duration))
    }

    private func tearDown() {
        if let ticker { player?.removeTimeObserver(ticker) }
        ticker = nil
        playbackObservation = nil
        currentStream = false
        wantsPlayback = false
        interruptedWhilePlaying = false
        statusObservation = nil
        if let endObserver { NotificationCenter.default.removeObserver(endObserver) }
        endObserver = nil
        if player !== outgoing { player?.pause() }
        player = nil
        item = nil
    }

    private func emit(_ event: String, _ payload: [String: Any] = [:]) {
        guard JSONSerialization.isValidJSONObject(payload), let data = try? JSONSerialization.data(withJSONObject: payload),
              let json = String(data: data, encoding: .utf8)
        else { return }
        let js = "window.__musikeAudioEvent && window.__musikeAudioEvent('\(event)', \(json))"
        if Thread.isMainThread {
            webView?.evaluateJavaScript(js)
        } else {
            DispatchQueue.main.async { [weak self] in self?.webView?.evaluateJavaScript(js) }
        }
    }
}
