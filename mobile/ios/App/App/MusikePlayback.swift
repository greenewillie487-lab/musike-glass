import AppIntents
import AVFoundation
import Capacitor
import MediaPlayer
import UIKit
import WebKit

/// The iOS side of the player: the lock screen, Control Center and the headphone buttons.
///
/// The web app talks to it over the `musikeMedia` message handler (web/src/native/media.ts) and it talks back with
/// `window.__musikeMediaAction(...)` — the same actions Android's MusikePlaybackPlugin sends, so the player code on
/// both platforms is the one already written for Android.
final class MusikePlayback: NSObject, WKScriptMessageHandler {
    private weak var webView: WKWebView?
    weak var audio: MusikeAudio?
    private static weak var active: MusikePlayback?
    private static var pending: (action: String, deadline: Date)?

    // Siri can launch us before the queue and the JS action handler exist.
    static func shortcut(_ action: String) {
        if let active, active.webView != nil {
            active.send(action)
        } else {
            pending = (action, Date().addingTimeInterval(30))
        }
    }

    private func ready() {
        Self.active = self
        guard let request = Self.pending else { return }
        Self.pending = nil
        if request.deadline > Date() { send(request.action) }
    }

    func nativeState(_ playing: Bool, position: Double?) {
        let seconds: Double = position.flatMap { $0.isFinite ? max(0, $0) : nil } ?? 0
        let duration = number(nowPlaying[MPMediaItemPropertyPlaybackDuration])
        nowPlaying[MPNowPlayingInfoPropertyElapsedPlaybackTime] = seconds
        nowPlaying[MPNowPlayingInfoPropertyPlaybackRate] = playing ? 1.0 : 0.0
        publish(state: playing ? .playing : .paused)
        host?.setPlaying(playing: playing, progress: duration > 0 ? seconds / duration : 0)
    }

    /// The view controller owns the on-screen miniplayer; the web's track/state messages drive it through here.
    weak var host: MusikeWebViewController?
    private var nowPlaying: [String: Any] = [:]
    private let covers = NSCache<NSURL, UIImage>()
    private var sources: [URL] = []
    private var tasks: [URL: URLSessionDataTask] = [:]
    private var generation = 0
    private var displayed: URL?
    private var currentImage: UIImage?

    override init() {
        super.init()
        covers.countLimit = 16
        covers.totalCostLimit = 24 * 1024 * 1024
        let session = AVAudioSession.sharedInstance()
        // Playback: the music keeps going with the screen off. Activating it happens when something plays, so the
        // app doesn't take the audio away from whatever the user was listening to before opening Musike.
        try? session.setCategory(.playback, mode: .default)
        configureCommands()
    }

    /** Called once the web view exists, so the lock screen's buttons have somewhere to go. */
    func attach(_ webView: WKWebView?) {
        self.webView = webView
    }

    // MARK: - The lock screen's buttons

    private func configureCommands() {
        let center = MPRemoteCommandCenter.shared()
        center.playCommand.addTarget { [weak self] _ in
            self?.send("play")
            return .success
        }
        center.pauseCommand.addTarget { [weak self] _ in
            self?.send("pause")
            return .success
        }
        center.togglePlayPauseCommand.addTarget { [weak self] _ in
            self?.send("toggle")
            return .success
        }
        center.nextTrackCommand.addTarget { [weak self] _ in
            self?.send("next")
            return .success
        }
        center.previousTrackCommand.addTarget { [weak self] _ in
            self?.send("previous")
            return .success
        }
        center.changePlaybackPositionCommand.addTarget { [weak self] event in
            guard let seek = event as? MPChangePlaybackPositionCommandEvent else { return .commandFailed }
            self?.send("seek", position: seek.positionTime)
            return .success
        }
    }

    private func send(_ action: String, position: Double? = nil) {
        var js = "window.__musikeMediaAction && window.__musikeMediaAction('\(action)')"
        if let position { js = "window.__musikeMediaAction && window.__musikeMediaAction('\(action)', \(position))" }
        DispatchQueue.main.async { [weak self] in
            guard let self, self.audio?.handleRemote(action) != true else { return }
            self.webView?.evaluateJavaScript(js)
        }
    }

    // MARK: - What the web app sends

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.name == "musikeMedia",
              let body = message.body as? [String: Any],
              let type = body["type"] as? String
        else { return }
        switch type {
        case "ready": ready()
        case "track": audio?.trackChanging(); setTrack(body)
        case "state": setState(body)
        default: break
        }
    }

    private func setTrack(_ body: [String: Any]) {
        nowPlaying[MPMediaItemPropertyTitle] = body["title"] as? String ?? ""
        nowPlaying[MPMediaItemPropertyArtist] = body["artist"] as? String ?? ""
        nowPlaying[MPMediaItemPropertyAlbumTitle] = body["album"] as? String ?? ""
        nowPlaying[MPNowPlayingInfoPropertyElapsedPlaybackTime] = number(body["position"])
        if number(body["duration"]) > 0 { nowPlaying[MPMediaItemPropertyPlaybackDuration] = number(body["duration"]) }
        loadArtwork(body["artwork"] as? String, thumbnail: body["thumbnail"] as? String)
        host?.updateMiniTitle(title: body["title"] as? String, artist: body["artist"] as? String)
    }

    private func setState(_ body: [String: Any]) {
        let playing = body["playing"] as? Bool ?? false
        nowPlaying[MPNowPlayingInfoPropertyElapsedPlaybackTime] = number(body["position"])
        nowPlaying[MPNowPlayingInfoPropertyPlaybackRate] = playing ? 1.0 : 0.0
        if number(body["duration"]) > 0 { nowPlaying[MPMediaItemPropertyPlaybackDuration] = number(body["duration"]) }
        publish(state: playing ? .playing : .paused)
        let duration = number(body["duration"])
        host?.setPlaying(playing: playing, progress: duration > 0 ? number(body["position"]) / duration : 0)
    }

    private func publish(state: MPNowPlayingPlaybackState? = nil) {
        MPNowPlayingInfoCenter.default().nowPlayingInfo = nowPlaying
        if let state { MPNowPlayingInfoCenter.default().playbackState = state }
    }

    private func number(_ value: Any?) -> Double {
        if let d = value as? Double { return d }
        if let n = value as? NSNumber { return n.doubleValue }
        return 0
    }

    // MARK: - Artwork

    // One request per size serves both the mini player and the lock screen.
    // All state, including the final stale-result check, lives on the main queue.
    func loadArtwork(_ link: String?, thumbnail: String?) {
        var urls: [URL] = []
        for value in [link, thumbnail] {
            if let value, let url = URL(string: value), url.scheme == "https",
               url.host != nil, !urls.contains(url) { urls.append(url) }
        }
        if sources != urls {
            generation += 1
            tasks.values.forEach { $0.cancel() }
            tasks.removeAll()
            sources = urls
            displayed = nil
            currentImage = nil
        }
        if let image = currentImage, let url = displayed {
            show(image, from: url)
        } else if let url = urls.first(where: { covers.object(forKey: $0 as NSURL) != nil }),
                  let image = covers.object(forKey: url as NSURL) {
            show(image, from: url)
        } else {
            host?.setMiniCover(nil)
            nowPlaying.removeValue(forKey: MPMediaItemPropertyArtwork)
            publish()
        }
        guard displayed != urls.first else { return }
        for url in urls where displayed != url && tasks[url] == nil {
            fetch(url, generation, retry: true)
        }
    }

    private func show(_ image: UIImage, from url: URL) {
        displayed = url
        currentImage = image
        host?.setMiniCover(image)
        nowPlaying[MPMediaItemPropertyArtwork] = MPMediaItemArtwork(boundsSize: image.size) { _ in image }
        publish()
    }

    private func fetch(_ url: URL, _ ticket: Int, retry: Bool) {
        let request = URLRequest(url: url, timeoutInterval: 8)
        let task = URLSession.shared.dataTask(with: request) { [weak self] data, response, _ in
            let status = (response as? HTTPURLResponse)?.statusCode ?? 0
            let image = (200..<300).contains(status) ? data.flatMap { UIImage(data: $0) } : nil
            DispatchQueue.main.async {
                guard let self, self.generation == ticket else { return }
                self.tasks[url] = nil
                guard self.displayed != self.sources.first else { return }
                if let image {
                    let cost = (image.cgImage?.bytesPerRow ?? 0) * (image.cgImage?.height ?? 0)
                    self.covers.setObject(image, forKey: url as NSURL, cost: cost)
                    self.show(image, from: url)
                } else if retry && (status == 0 || status >= 500 || status == 408) {
                    DispatchQueue.main.asyncAfter(deadline: .now() + 0.7) { [weak self] in
                        guard let self, self.generation == ticket, self.tasks[url] == nil,
                              self.displayed != self.sources.first, self.displayed != url else { return }
                        self.fetch(url, ticket, retry: false)
                    }
                }
            }
        }
        tasks[url] = task
        task.resume()
    }
}

@available(iOS 16.0, *)
struct ResumeZidonIntent: AppIntent {
    static var title: LocalizedStringResource = "Resume Zidon"
    static var openAppWhenRun: Bool = true
    @MainActor
    func perform() async throws -> some IntentResult {
        MusikePlayback.shortcut("resume")
        return .result()
    }
}

@available(iOS 16.0, *)
struct ZidonFavoritesIntent: AppIntent {
    static var title: LocalizedStringResource = "Play Zidon Favorites"
    static var openAppWhenRun: Bool = true
    @MainActor
    func perform() async throws -> some IntentResult {
        MusikePlayback.shortcut("favorites")
        return .result()
    }
}

@available(iOS 16.0, *)
struct ZidonShortcuts: AppShortcutsProvider {
    static var appShortcuts: [AppShortcut] {
        AppShortcut(intent: ResumeZidonIntent(), phrases: [
            "Resume \(.applicationName)",
            "Resume music in \(.applicationName)",
            "Play music in \(.applicationName)"
        ], shortTitle: "Resume Zidon", systemImageName: "play.fill")
        AppShortcut(intent: ZidonFavoritesIntent(), phrases: [
            "Play my favorites in \(.applicationName)",
            "Play favorites on \(.applicationName)"
        ], shortTitle: "Play Favorites", systemImageName: "heart.fill")
    }
}
