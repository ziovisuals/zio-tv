import SwiftUI
import Capacitor
import AVKit
import AVFoundation

// Vue principale : le pont Capacitor, avec le lecteur natif de Zio TV branché dessus.
public struct CapacitorView: UIViewControllerRepresentable {
    public func makeUIViewController(context: Context) -> CAPBridgeViewController {
        ZioBridgeViewController()
    }

    public func updateUIViewController(_ vc: CAPBridgeViewController, context: Context) {}
}

class ZioBridgeViewController: CAPBridgeViewController {
    override func capacitorDidLoad() {
        bridge?.registerPluginInstance(ZioPlayerPlugin())
        webView?.isOpaque = false
        webView?.backgroundColor = UIColor(red: 6 / 255, green: 6 / 255, blue: 8 / 255, alpha: 1)
        webView?.scrollView.contentInsetAdjustmentBehavior = .never
    }
    override var preferredStatusBarStyle: UIStatusBarStyle { .lightContent }
}

// ---------- Lecteur natif ----------
// JS : ZioPlayer.play({ url, title, subtitle, live, startAt, canZap, headers }) / replace(...) / close() / showError({ message })
// Événements vers JS : progress, closed, ended, zap { dir }, failed { message }
@objc(ZioPlayerPlugin)
public class ZioPlayerPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "ZioPlayerPlugin"
    public let jsName = "ZioPlayer"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "play", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "replace", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "close", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "showError", returnType: CAPPluginReturnPromise)
    ]

    private var controller: ZioPlayerController?

    @objc func play(_ call: CAPPluginCall) {
        guard let req = PlayRequest(call) else { call.reject("Lien de lecture invalide"); return }
        DispatchQueue.main.async {
            try? AVAudioSession.sharedInstance().setCategory(.playback, mode: .moviePlayback)
            try? AVAudioSession.sharedInstance().setActive(true)
            if let c = self.controller { c.load(req); call.resolve(); return }
            let c = ZioPlayerController()
            c.modalPresentationStyle = .fullScreen
            c.events = { [weak self] name, data in self?.notifyListeners(name, data: data) }
            c.onGone = { [weak self] in self?.controller = nil }
            self.controller = c
            self.bridge?.viewController?.present(c, animated: true) { c.load(req) }
            call.resolve()
        }
    }

    @objc func replace(_ call: CAPPluginCall) {
        guard let req = PlayRequest(call) else { call.reject("Lien de lecture invalide"); return }
        DispatchQueue.main.async {
            guard let c = self.controller else { call.reject("Lecteur fermé"); return }
            c.load(req)
            call.resolve()
        }
    }

    @objc func close(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            self.controller?.dismiss(animated: true)
            call.resolve()
        }
    }

    @objc func showError(_ call: CAPPluginCall) {
        let msg = call.getString("message") ?? "Lecture impossible"
        DispatchQueue.main.async {
            self.controller?.showMessage(msg)
            call.resolve()
        }
    }
}

struct PlayRequest {
    let url: URL
    let title: String
    let subtitle: String
    let live: Bool
    let startAt: Double
    let canZap: Bool
    let headers: [String: String]

    init?(_ call: CAPPluginCall) {
        guard let s = call.getString("url"), let u = URL(string: s) else { return nil }
        url = u
        title = call.getString("title") ?? ""
        subtitle = call.getString("subtitle") ?? ""
        live = call.getBool("live") ?? false
        startAt = call.getDouble("startAt") ?? 0
        canZap = call.getBool("canZap") ?? false
        var h: [String: String] = [:]
        if let o = call.getObject("headers") {
            for (k, v) in o { if let v = v as? String, !v.isEmpty { h[k] = v } }
        }
        headers = h
    }
}

// Lecteur d'iOS (AirPlay, plein écran, rotation, sous-titres), avec en plus :
// glisser vers le haut / le bas pour zapper en direct, délai de démarrage, message d'erreur.
final class ZioPlayerController: AVPlayerViewController, UIGestureRecognizerDelegate {
    var events: ((String, [String: Any]) -> Void)?
    var onGone: (() -> Void)?

    private let avPlayer = AVPlayer()
    private var req: PlayRequest?
    private var statusObs: NSKeyValueObservation?
    private var timeObs: Any?
    private var endObs: NSObjectProtocol?
    private var failObs: NSObjectProtocol?
    private var startTimer: Timer?
    private var lastProgress = Date.distantPast
    private let banner = UILabel()
    private let message = UILabel()
    private var bannerTimer: Timer?
    private var finished = false

    override func viewDidLoad() {
        super.viewDidLoad()
        player = avPlayer
        allowsPictureInPicturePlayback = false
        updatesNowPlayingInfoCenter = true
        view.backgroundColor = .black

        for dir in [UISwipeGestureRecognizer.Direction.up, .down] {
            let g = UISwipeGestureRecognizer(target: self, action: #selector(swiped(_:)))
            g.direction = dir
            g.delegate = self
            g.cancelsTouchesInView = false
            view.addGestureRecognizer(g)
        }

        let overlay: UIView = contentOverlayView ?? view
        for l in [banner, message] {
            l.translatesAutoresizingMaskIntoConstraints = false
            l.textColor = .white
            l.textAlignment = .center
            l.numberOfLines = 0
            l.alpha = 0
            overlay.addSubview(l)
        }
        banner.font = .systemFont(ofSize: 22, weight: .bold)
        banner.backgroundColor = UIColor(white: 0, alpha: 0.55)
        banner.layer.cornerRadius = 14
        banner.clipsToBounds = true
        message.font = .systemFont(ofSize: 17, weight: .semibold)
        NSLayoutConstraint.activate([
            banner.centerXAnchor.constraint(equalTo: overlay.centerXAnchor),
            banner.topAnchor.constraint(equalTo: overlay.safeAreaLayoutGuide.topAnchor, constant: 60),
            banner.widthAnchor.constraint(lessThanOrEqualTo: overlay.widthAnchor, constant: -40),
            message.centerXAnchor.constraint(equalTo: overlay.centerXAnchor),
            message.centerYAnchor.constraint(equalTo: overlay.centerYAnchor),
            message.widthAnchor.constraint(lessThanOrEqualTo: overlay.widthAnchor, constant: -60)
        ])

        timeObs = avPlayer.addPeriodicTimeObserver(forInterval: CMTime(seconds: 1, preferredTimescale: 2), queue: .main) { [weak self] _ in
            MainActor.assumeIsolated { self?.tick() }
        }
    }

    func load(_ r: PlayRequest) {
        req = r
        hideMessage()
        let opts: [String: Any] = r.headers.isEmpty ? [:] : ["AVURLAssetHTTPHeaderFieldsKey": r.headers]
        let asset = AVURLAsset(url: r.url, options: opts)
        let item = AVPlayerItem(asset: asset)
        item.preferredForwardBufferDuration = r.live ? 6 : 0
        var meta: [AVMetadataItem] = [metadata(.commonIdentifierTitle, r.title)]
        if !r.subtitle.isEmpty { meta.append(metadata(.iTunesMetadataTrackSubTitle, r.subtitle)) }
        item.externalMetadata = meta

        statusObs = item.observe(\.status, options: [.new]) { [weak self] it, _ in
            DispatchQueue.main.async { self?.statusChanged(it) }
        }
        if let o = endObs { NotificationCenter.default.removeObserver(o) }
        if let o = failObs { NotificationCenter.default.removeObserver(o) }
        endObs = NotificationCenter.default.addObserver(forName: .AVPlayerItemDidPlayToEndTime, object: item, queue: .main) { [weak self] _ in
            MainActor.assumeIsolated {
                guard let self = self else { return }
                self.events?("ended", self.position())
            }
        }
        failObs = NotificationCenter.default.addObserver(forName: .AVPlayerItemFailedToPlayToEndTime, object: item, queue: .main) { [weak self] n in
            let why = (n.userInfo?[AVPlayerItemFailedToPlayToEndTimeErrorKey] as? Error)?.localizedDescription ?? "coupure"
            MainActor.assumeIsolated { self?.fail(why) }
        }

        avPlayer.replaceCurrentItem(with: item)
        if r.startAt > 1 { avPlayer.seek(to: CMTime(seconds: r.startAt, preferredTimescale: 1)) }
        avPlayer.play()
        flash(r.live ? r.title : "")

        startTimer?.invalidate()
        startTimer = Timer.scheduledTimer(withTimeInterval: 20, repeats: false) { [weak self] _ in
            MainActor.assumeIsolated {
                guard let self = self, self.avPlayer.timeControlStatus != .playing else { return }
                self.fail("pas d'image après 20 s")
            }
        }
    }

    private func metadata(_ id: AVMetadataIdentifier, _ value: String) -> AVMetadataItem {
        let m = AVMutableMetadataItem()
        m.identifier = id
        m.value = value as NSString
        m.extendedLanguageTag = "und"
        return m
    }

    private func statusChanged(_ item: AVPlayerItem) {
        guard item === avPlayer.currentItem else { return }
        if item.status == .failed { fail(item.error?.localizedDescription ?? "format non lu") }
    }

    private func fail(_ why: String) {
        startTimer?.invalidate()
        events?("failed", ["message": why])
    }

    private func tick() {
        if avPlayer.timeControlStatus == .playing { startTimer?.invalidate() }
        if Date().timeIntervalSince(lastProgress) > 10, req?.live == false {
            lastProgress = Date()
            events?("progress", position())
        }
    }

    private func position() -> [String: Any] {
        let t = avPlayer.currentTime().seconds
        let d = avPlayer.currentItem?.duration.seconds ?? 0
        return ["position": t.isFinite ? t : 0, "duration": d.isFinite ? d : 0]
    }

    @objc private func swiped(_ g: UISwipeGestureRecognizer) {
        guard let r = req, r.live, r.canZap else { return }
        events?("zap", ["dir": g.direction == .up ? 1 : -1])
    }

    func gestureRecognizer(_ g: UIGestureRecognizer, shouldRecognizeSimultaneouslyWith other: UIGestureRecognizer) -> Bool { true }

    private func flash(_ text: String) {
        bannerTimer?.invalidate()
        guard !text.isEmpty else { banner.alpha = 0; return }
        banner.text = "   " + text + "   "
        UIView.animate(withDuration: 0.2) { self.banner.alpha = 1 }
        bannerTimer = Timer.scheduledTimer(withTimeInterval: 2.5, repeats: false) { [weak self] _ in
            MainActor.assumeIsolated { UIView.animate(withDuration: 0.4) { self?.banner.alpha = 0 } }
        }
    }

    func showMessage(_ text: String) {
        message.text = text
        UIView.animate(withDuration: 0.25) { self.message.alpha = 1 }
    }

    private func hideMessage() { message.alpha = 0 }

    override func viewDidDisappear(_ animated: Bool) {
        super.viewDidDisappear(animated)
        guard !finished, isBeingDismissed || presentingViewController == nil else { return }
        finished = true
        startTimer?.invalidate()
        bannerTimer?.invalidate()
        let pos = position()
        avPlayer.pause()
        avPlayer.replaceCurrentItem(with: nil)
        if let o = timeObs { avPlayer.removeTimeObserver(o); timeObs = nil }
        if let o = endObs { NotificationCenter.default.removeObserver(o) }
        if let o = failObs { NotificationCenter.default.removeObserver(o) }
        statusObs = nil
        events?("closed", pos)
        onGone?()
    }
}
