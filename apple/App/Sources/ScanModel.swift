import Foundation
import Observation
import OkayedExchange
import OkayedExchangeUI
import OkayedTap
import Proof
import UIKit

/// What the first screen is doing, and what came of the last seal.
@MainActor @Observable final class ScanModel {
  /// A proof that was checked, on its way to being shown.
  struct Result: Identifiable {
    let id = UUID()
    let answer: Answer
    let threads: SealThreads
    let scene: ExchangeScene
    /// When the answer lands and its words can come up.
    let lands: Date
    var took: Took?
  }

  enum Trouble { case notAllowed, noCamera }

  private(set) var result: Result?
  private(set) var trouble: Trouble?
  private(set) var hint: String?
  private(set) var asked: Challenge?
  private(set) var last: Took?
  private(set) var held: [Held] = []
  /// A seal that another phone near here is holding the rest of.
  var meeting: Handoff?
  var showing: Held?
  /// Reads timed one after another, to hold against the web's scanner (apps/scan/pace.html).
  private(set) var timed: [Took]?
  static let times = 10

  let camera = Camera()
  let overlay = Preview.Overlay()
  let checker = Checker()
  @ObservationIgnored private let cards = CardReader()
  @ObservationIgnored private var hinted = Date.distantPast
  @ObservationIgnored private var haptic = UINotificationFeedbackGenerator()

  init() {
    camera.onLook = { [weak self] look in Task { @MainActor in self?.saw(look) } }
    camera.onRead = { [weak self] seal in Task { @MainActor in await self?.read(seal) } }
  }

  // MARK: looking

  func start() async {
    Task { await checker.warmUp() }
    guard await Camera.allowed() else { return trouble = .notAllowed }
    do {
      try await camera.start(Settings.camera)
      trouble = nil
      if result == nil, meeting == nil, showing == nil { camera.look() }
    } catch {
      trouble = .noCamera
    }
  }

  func stop() {
    camera.rest()
    camera.stop()
  }

  func again() {
    result = nil
    hint = nil
    overlay.draw(Look())
    camera.look()
  }

  private func saw(_ look: Look) {
    guard result == nil else { return }
    overlay.draw(look)
    // Words that come and go with every look can't be read: one stays for a second.
    guard hinted.timeIntervalSinceNow < -1 else { return }
    let words: String? = switch look.hint {
    case .closer: "Move closer"
    case .centre: "Get all of it in"
    case .steady where look.progress == 0: "Hold still"
    case .light: "More light"
    default: nil
    }
    if words != hint { (hint, hinted) = (words, .now) }
  }

  /// Starts timing, or stops.
  func time(_ on: Bool) {
    timed = on ? [] : nil
    again()
  }

  // MARK: checking

  private func read(_ seal: ReadSeal) async {
    last = seal.took
    if let so = timed, so.count < Self.times {
      timed = so + [seal.took]
      if so.count + 1 < Self.times { camera.look() }
      return
    }
    UIImpactFeedbackGenerator(style: .medium).impactOccurred()
    let threads = SealThreads(seal.bytes, profile: seal.profile, cut: seal.cut)
    if seal.bytes.first == Handoff.kind, let handoff = Handoff(seal: seal.bytes), asked == nil {
      if let got = await fetched(seal.bytes) {
        switch got {
        case .success(let received): show(await answer { try await self.checker.check(received) }, threads, took: seal.took)
        case .failure(let host): show(Answer(verdict: .named, headline: "Found, not checked", lines: [.init(mark: .none, text: "It’s kept at \(host.name), which this phone doesn’t ask")]), threads, took: seal.took)
        }
      } else {
        // Nobody online has it, so the phone that showed the seal does.
        meeting = handoff
      }
      return
    }
    if seal.bytes.first == 10 {
      return show(Answer(verdict: .named, headline: "This connects two web pages", lines: []), threads, took: seal.took)
    }
    let challenge = asked
    show(await answer { try await self.checker.check(seal.bytes, asked: challenge) }, threads, took: seal.took)
    // A question is good for one answer: the next seal gets a new one.
    if challenge != nil { asked = try? await checker.challenge() }
  }

  private struct Elsewhere: Error { let name: String }

  /// What an online seal means, a server this phone doesn't ask, or nothing when nobody has it.
  private func fetched(_ seal: [UInt8]) async -> Swift.Result<Received, Elsewhere>? {
    // With nowhere to ask, a seal that names a server still says which one it is.
    let base = Settings.siteURL ?? URL(string: "https://nowhere.invalid")!
    if Settings.siteURL == nil, seal.count == 33 { return nil }
    do {
      return .success(try await Online(base: base).fetch(seal, timeout: 3))
    } catch Online.Trouble.unknownHost(let host) {
      return .failure(Elsewhere(name: host))
    } catch {
      return nil
    }
  }

  private func answer(_ check: () async throws -> Answer) async -> Answer {
    do { return try await check() } catch { return Answer(verdict: .bad, headline: "It couldn’t be checked") }
  }

  /// `arrives` is for a proof no camera saw: its lines come in from the edge of the screen first.
  private func show(_ answer: Answer, _ threads: SealThreads, took: Took? = nil, arrives: Bool = false) {
    let weaving = 1.9
    let lands = Date(timeIntervalSinceNow: arrives ? weaving + 0.3 : 0.35)
    let start = arrives ? Date() : Date(timeIntervalSinceNow: -weaving)
    let verdict: OkayedExchange.Verdict = answer.verdict.theirs
    // The scene wants a handoff only to tell one crossing from another.
    let scene = ExchangeScene.crossing(.init(leaving: false, seal: Handoff(rest: Data(answer.headline.utf8)), start: start, share: 1, verdict: verdict, lands: lands))
    let made = Result(answer: answer, threads: threads, scene: scene, lands: lands, took: took)
    result = made
    Task {
      try? await Task.sleep(for: .seconds(lands.timeIntervalSinceNow))
      if result?.id == made.id { haptic.notificationOccurred(answer.verdict == .good ? .success : answer.verdict == .bad ? .error : .warning) }
    }
  }

  // MARK: asking first

  func ask(_ on: Bool) async {
    asked = on ? try? await checker.challenge() : nil
    if result == nil { camera.look() }
  }

  // MARK: another phone

  /// This phone's permissions, with a status signed just now. A status is good for a minute, so while one is on show
  /// it's asked for again.
  func refreshHeld() async { held = (try? await checker.held()) ?? held }

  func check(_ arrived: Arrived) async -> OkayedExchange.Verdict {
    await answer { try await self.checker.check(Received(arrived)) }.verdict.theirs
  }

  func met(_ arrived: Arrived?) async {
    meeting = nil
    showing = nil
    guard let arrived else { return again() }
    show(await answer { try await self.checker.check(Received(arrived)) }, SealThreads(Handoff(rest: arrived.rest).seal))
  }

  // MARK: a card

  var canTap: Bool { CardReader.isAvailable && Settings.siteURL != nil }

  func tap() async {
    // A phone doesn't read cards while its camera runs.
    stop()
    let site = Settings.siteURL
    let challenge = asked.map { TapChallenge(code: $0.code, who: $0.who) }
    do {
      let proof = try await cards.read(challenge: challenge) { page in page.host() == site?.host() && page.port == site?.port ? site : nil }
      let answered = asked
      show(await answer { try await self.checker.check(proof.bytes, asked: answered) }, SealThreads(proof.bytes), arrives: true)
      if answered != nil { asked = try? await checker.challenge() }
    } catch {}
    await start()
  }
}

extension Proof.Verdict {
  var theirs: OkayedExchange.Verdict {
    switch self {
    case .good: .good
    case .named: .named
    case .old: .old
    case .bad: .bad
    }
  }
}

extension Received {
  init(_ a: Arrived) { self.init(rest: a.rest, status: a.status, present: a.present) }
}

/// What's kept between launches.
enum Settings {
  private static var store: UserDefaults { .standard }

  static var camera: CameraMode {
    get { store.string(forKey: "camera").flatMap(CameraMode.init) ?? .sharp }
    set { store.set(newValue.rawValue, forKey: "camera") }
  }

  /// The trial site, which keeps what's behind an online seal and knows its cards. A build can come with one
  /// (Local.xcconfig), so no address of anyone's is in the repository.
  static var site: String {
    get { store.string(forKey: "site") ?? Bundle.main.object(forInfoDictionaryKey: "OkayedSite") as? String ?? "" }
    set { store.set(newValue, forKey: "site") }
  }

  static var siteURL: URL? {
    let text = site.trimmingCharacters(in: .whitespaces)
    guard !text.isEmpty, let url = URL(string: text.contains("://") ? text : "https://\(text)"), url.scheme == "https", url.host() != nil else { return nil }
    return url
  }

  /// What this phone calls itself when it asks another for a proof.
  static var name: String {
    get { store.string(forKey: "name").flatMap { $0.isEmpty ? nil : $0 } ?? "An iPhone" }
    set { store.set(newValue, forKey: "name") }
  }
}
