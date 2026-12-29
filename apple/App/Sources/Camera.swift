@preconcurrency import AVFoundation
import Weave

/// One look the reader took, for the screen to draw over the picture.
struct Look: Sendable {
  /// The seal's edge and its lines, as shares of the camera's picture (0 to 1 across and down, as the sensor lies).
  var edge: [CGPoint] = []
  var lines: [[CGPoint]] = []
  var progress = 0.0
  var hint: Hint?
}

/// A seal that was read, and how long it took.
struct ReadSeal: Sendable {
  let bytes: [UInt8]
  let profile: Profile
  let cut: Cut
  let took: Took
}

/// What a read took, to hold against the web's scanner.
struct Took: Sendable, Equatable {
  /// Seconds from when the camera started looking, and from when it first saw a seal.
  var sinceStart = 0.0
  var sinceFound = 0.0
  var looks = 0
  var read = 0
  /// Weaves that were new, which for a still seal is one.
  var weaves = 0
  /// Milliseconds a look took, on average.
  var each = 0.0
  var camera = ""
}

/// Which way the camera is run. A sharper picture reads a smaller or finer seal, and more pictures a second lose less
/// time waiting for the next one.
enum CameraMode: String, CaseIterable, Sendable {
  case sharp, fast

  var width: Int32 { self == .sharp ? 3840 : 1920 }
  var rate: Double { self == .sharp ? 60 : 120 }
}

/// The back camera, set up for one thing: a seal on a screen or on paper, a hand's width to an arm's length away.
///
/// What a web page can't ask a phone for, and this does: every picture at 60 a second or more, the shutter never open
/// long enough for a hand to smear the lines, focus kept to what's near, and no steadying, which costs time and moves
/// the picture about. Only the part of a picture the seal is in is ever turned into numbers.
final class Camera: NSObject, @unchecked Sendable {
  enum Trouble: Error { case notAllowed, none }

  let session = AVCaptureSession()
  /// Called on the camera's own queue.
  var onLook: (@Sendable (Look) -> Void)?
  var onRead: (@Sendable (ReadSeal) -> Void)?

  // Everything below is only touched on `queue`.
  private let queue = DispatchQueue(label: "okayed.camera", qos: .userInteractive)
  private let output = AVCaptureVideoDataOutput()
  private var device: AVCaptureDevice?
  private var mode: CameraMode?
  private var scanner = SealScanner()
  private var looking = false
  private var took = Took()
  private var spent = 0.0
  private var began = ContinuousClock.now
  private var found: ContinuousClock.Instant?
  private var lastRead = ContinuousClock.now
  private var aimed: CGPoint?
  private var refocused = ContinuousClock.now

  static func allowed() async -> Bool { await AVCaptureDevice.requestAccess(for: .video) }

  /// Starts the camera, or changes how it's run. Does nothing if it's already running that way.
  func start(_ mode: CameraMode) async throws {
    try await withCheckedThrowingContinuation { (done: CheckedContinuation<Void, any Error>) in
      queue.async {
        do {
          if self.mode != mode { try self.setUp(mode) }
          if !self.session.isRunning { self.session.startRunning() }
          done.resume()
        } catch {
          done.resume(throwing: error)
        }
      }
    }
  }

  func stop() { queue.async { if self.session.isRunning { self.session.stopRunning() } } }

  /// Starts looking for a seal, forgetting any it has.
  func look() {
    queue.async {
      self.scanner.reset()
      self.took = Took(camera: self.took.camera)
      self.spent = 0
      self.began = .now
      self.found = nil
      self.lastRead = .now
      self.zoom(1)
      self.looking = true
    }
  }

  func rest() { queue.async { self.looking = false } }

  // MARK: setting up

  private func setUp(_ mode: CameraMode) throws {
    guard let device = AVCaptureDevice.default(.builtInWideAngleCamera, for: .video, position: .back) else { throw Trouble.none }
    session.beginConfiguration()
    defer { session.commitConfiguration() }
    if self.device == nil {
      let input = try AVCaptureDeviceInput(device: device)
      guard session.canAddInput(input), session.canAddOutput(output) else { throw Trouble.none }
      // The format is picked below, and a preset would pick another.
      session.sessionPreset = .inputPriority
      session.addInput(input)
      output.videoSettings = [kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_420YpCbCr8BiPlanarFullRange]
      // While one picture is read, only the newest of those that follow is kept.
      output.alwaysDiscardsLateVideoFrames = true
      output.setSampleBufferDelegate(self, queue: queue)
      session.addOutput(output)
      self.device = device
    }
    try device.lockForConfiguration()
    defer { device.unlockForConfiguration() }
    // As many pixels as asked for or the most there are, then as many pictures a second.
    let usable = device.formats.filter { CMFormatDescriptionGetMediaSubType($0.formatDescription) == kCVPixelFormatType_420YpCbCr8BiPlanarFullRange }
    func width(_ f: AVCaptureDevice.Format) -> Int32 { CMVideoFormatDescriptionGetDimensions(f.formatDescription).width }
    func rate(_ f: AVCaptureDevice.Format) -> Double { min(mode.rate, f.videoSupportedFrameRateRanges.map(\.maxFrameRate).max() ?? 0) }
    let best = usable.filter { width($0) <= mode.width }.max { a, b in
      // Video's own shape shows less above and below, and wastes nothing: the seal is in the middle.
      (min(rate(a), 60), width(a), rate(a), a.isVideoBinned ? 0 : 1) < (min(rate(b), 60), width(b), rate(b), b.isVideoBinned ? 0 : 1)
    }
    if let best {
      device.activeFormat = best
      let each = CMTime(value: 1, timescale: CMTimeScale(rate(best)))
      device.activeVideoMinFrameDuration = each
      device.activeVideoMaxFrameDuration = each
      // Long enough to even out a screen's flicker, short enough that a hand doesn't smear a line into the next.
      device.activeMaxExposureDuration = min(CMTime(value: 1, timescale: 120), min(each, best.maxExposureDuration))
    }
    if device.isAutoFocusRangeRestrictionSupported { device.autoFocusRangeRestriction = .near }
    if device.isSmoothAutoFocusSupported { device.isSmoothAutoFocusEnabled = false }
    if device.isFocusModeSupported(.continuousAutoFocus) { device.focusMode = .continuousAutoFocus }
    if device.isExposureModeSupported(.continuousAutoExposure) { device.exposureMode = .continuousAutoExposure }
    if let connection = output.connection(with: .video), connection.isVideoStabilizationSupported { connection.preferredVideoStabilizationMode = .off }
    let size = CMVideoFormatDescriptionGetDimensions(device.activeFormat.formatDescription)
    took.camera = "\(size.width) by \(size.height), \(Int((1 / device.activeVideoMinFrameDuration.seconds).rounded())) a second"
    self.mode = mode
  }

  // MARK: pointing it

  /// Judges light and focus by where the seal is. Focus is only sent looking again when the lines can't be read, since
  /// it goes soft while it looks.
  private func aim(at p: CGPoint, refocus: Bool) {
    guard let device else { return }
    let moved = aimed.map { hypot($0.x - p.x, $0.y - p.y) > 0.12 } ?? true
    let again = refocus && refocused.duration(to: .now) > .seconds(1)
    guard moved || again, (try? device.lockForConfiguration()) != nil else { return }
    defer { device.unlockForConfiguration() }
    if moved, device.isExposurePointOfInterestSupported {
      device.exposurePointOfInterest = p
      device.exposureMode = .continuousAutoExposure
      aimed = p
    }
    if again, device.isFocusPointOfInterestSupported {
      device.focusPointOfInterest = p
      device.focusMode = .continuousAutoFocus
      refocused = .now
    }
  }

  /// Twice as near, on phones whose sensor has that much more detail to give. Anywhere else a zoom only stretches what
  /// the reader already had.
  private func zoom(_ by: CGFloat) {
    guard let device, device.videoZoomFactor != by, by == 1 || device.activeFormat.secondaryNativeResolutionZoomFactors.contains(by) else { return }
    guard (try? device.lockForConfiguration()) != nil else { return }
    device.videoZoomFactor = by
    device.unlockForConfiguration()
    scanner.moved()
  }

  private func steer(_ seen: Seen, _ width: Int, _ height: Int) {
    guard let reading = seen.reading, reading.match > 0.5 else {
      if lastRead.duration(to: .now) > .seconds(1.5) { zoom(1) }
      return
    }
    let p = CGPoint(x: reading.pose.x / Double(width), y: reading.pose.y / Double(height))
    let unread = reading.frame == nil && lastRead.duration(to: .now) > .seconds(0.3)
    aim(at: p, refocus: unread)
    // Lines nearer each other than this are hard going. The seal has to be all in the picture afterwards, too.
    let gap = (outer - inner) / Double(reading.profile.lines * 2) * reading.pose.reach
    if unread, gap < 5, abs(p.x - 0.5) < 0.18, abs(p.y - 0.5) < 0.15 { zoom(2) }
  }
}

extension Camera: AVCaptureVideoDataOutputSampleBufferDelegate {
  func captureOutput(_: AVCaptureOutput, didOutput sample: CMSampleBuffer, from _: AVCaptureConnection) {
    guard looking, let pixels = CMSampleBufferGetImageBuffer(sample) else { return }
    let start = ContinuousClock.now
    CVPixelBufferLockBaseAddress(pixels, .readOnly)
    let (width, height) = (CVPixelBufferGetWidth(pixels), CVPixelBufferGetHeight(pixels))
    let view = scanner.view(width, height)
    var shown: Picture?
    if let luma = CVPixelBufferGetBaseAddressOfPlane(pixels, 0), let chroma = CVPixelBufferGetBaseAddressOfPlane(pixels, 1) {
      shown = CameraPicture(
        width: width, height: height,
        luma: luma.assumingMemoryBound(to: UInt8.self), lumaRow: CVPixelBufferGetBytesPerRowOfPlane(pixels, 0),
        chroma: chroma.assumingMemoryBound(to: UInt8.self), chromaRow: CVPixelBufferGetBytesPerRowOfPlane(pixels, 1)
      ).shown(view)
    }
    CVPixelBufferUnlockBaseAddress(pixels, .readOnly)
    guard let shown else { return }

    let seen = scanner.see(shown, view)
    let now = ContinuousClock.now
    spent += start.duration(to: now) / .milliseconds(1)
    took.looks += 1
    if let reading = seen.reading, reading.match > 0.5, found == nil { found = start }
    if seen.reading?.frame != nil {
      took.read += 1
      lastRead = now
    }
    steer(seen, width, height)

    if let message = seen.message, let reading = seen.reading {
      looking = false
      took.sinceStart = began.duration(to: now) / .seconds(1)
      took.sinceFound = (found ?? start).duration(to: now) / .seconds(1)
      took.weaves = scanner.weaves
      took.each = spent / Double(took.looks)
      onLook?(look(seen, width, height))
      onRead?(ReadSeal(bytes: message, profile: reading.profile, cut: reading.cut, took: took))
      return
    }
    onLook?(look(seen, width, height))
  }

  private func look(_ seen: Seen, _ width: Int, _ height: Int) -> Look {
    var out = Look(progress: seen.progress, hint: seen.hint)
    guard let reading = seen.reading, reading.match > 0.5 else { return out }
    func point(_ u: Double, _ v: Double) -> CGPoint {
      let p = reading.pose.at(u, v)
      return CGPoint(x: p.x / Double(width), y: p.y / Double(height))
    }
    out.edge = (0...72).map { k in
      let t = Double(k) / 72 * 2 * .pi
      return point(1.08 * sin(t), -1.08 * cos(t))
    }
    if reading.frame != nil {
      let layout = Layout(reading.profile, reading.cut)
      let signs = [bearing(layout.cells).map(Float.init)] + (0..<(layout.lines.count - 1)).map { j in
        reading.soft[(j * layout.cells)..<((j + 1) * layout.cells)].map { $0 > 0 ? 1 : -1 }
      }
      out.lines = layout.paths(signs, steps: 4).map { $0.map { point($0.x, $0.y) } }
    }
    return out
  }
}
