// A camera's pictures, one after another, until a message is whole. A port of packages/weave/src/scan.ts: a still seal
// is done in one good picture, a moving one gives a piece at a time, and a seal found in one picture is followed into
// the next.

/// Part of a camera's picture, and how many times smaller it's to be made.
public struct View: Equatable, Sendable {
  public var x, y, w, h: Int
  /// 1 or more: the picture given to `see` is `w / by` across.
  public var by: Double

  public init(x: Int, y: Int, w: Int, h: Int, by: Double) {
    (self.x, self.y, self.w, self.h, self.by) = (x, y, w, h, by)
  }
}

/// What would help when nothing was read: the seal nearer the camera, all of it in the picture, a steadier hand, or more
/// light.
public enum Hint: Sendable { case closer, centre, steady, light }

public struct Seen: Sendable {
  /// What this picture was read as, placed in the camera's whole picture. While a moving seal changes from one weave
  /// to the next, it's where the seal was last read, with no frame.
  public var reading: Reading?
  /// How much of the message is in, from 0 to 1.
  public var progress: Double
  /// The message, once every piece is in. It stays until `reset`.
  public var message: [UInt8]?
  public var hint: Hint?
}

/// A seal that's lost for this many pictures is looked for afresh.
private let lost = 4
/// Pictures added together are started over after this many.
private let most = 12
/// The whole picture is looked through no larger than this on its longer side.
private let wholeSide = 720.0
/// A part of it is read no larger than this on a side, and no finer than this many pixels to a line's gap.
private let partSide = 1024.0
private let gapPixels = 8.0
private let far = 0.14
private let tooDark: Float = 25

/// Named so as not to be taken for Foundation's Scanner.
public struct SealScanner: Sendable {
  private var gather = Gather()
  private var last: Reading?
  /// Where the small picture showed something like a seal that it couldn't read: looked at sharp next.
  private var near: Near?
  private var missed = 0
  /// Pictures in a row with nothing like a seal in them.
  private var blank = 0
  /// Pictures since one was read.
  private var unread = lost + 1
  /// The last weave read was one of several.
  private var moving = false
  /// What unread pictures of one seal made of its bits, added up, and how many of them.
  private var sum: (of: Model, soft: [Float], count: Int)?
  /// The camera's picture, as `view` was last told it.
  private var width = 0
  private var height = 0
  private let options: ReadOptions
  /// How many weaves were read, each new one counted once however many pictures showed it.
  public private(set) var weaves = 0
  private var lastFrame: Frame?

  public init(_ options: ReadOptions = ReadOptions()) { self.options = options }

  /// Where a seal was last found, in the camera's picture.
  public var found: Pose? { last?.pose }

  /// What to show `see` next, of a camera picture this size: all of it made small until a seal is found, then only the
  /// part the seal is in, as sharp as its lines need.
  public mutating func view(_ width: Int, _ height: Int) -> View {
    (self.width, self.height) = (width, height)
    if let at = last.map({ Near(x: $0.pose.x, y: $0.pose.y, r: $0.pose.reach) }) ?? near {
      let half = at.r * 1.5
      // A pose can run off to nowhere before it's given up on, and an Int can't hold that.
      if half.isFinite, half < 1e6, abs(at.x) < 1e6, abs(at.y) < 1e6 {
        let x = max(0, Int((at.x - half).rounded(.down)))
        let y = max(0, Int((at.y - half).rounded(.down)))
        let w = min(width, Int((at.x + half).rounded(.up))) - x
        let h = min(height, Int((at.y + half).rounded(.up))) - y
        if w >= 48 && h >= 48 {
          let gap = last.map { (outer - inner) / Double($0.profile.lines * 2) * at.r } ?? 0
          return View(x: x, y: y, w: w, h: h, by: max(1, Double(max(w, h)) / partSide, gap / gapPixels))
        }
      }
    }
    // Nothing yet. A seal held far off is too small to make out in the whole picture made small, and the person is
    // pointing the camera at it: so between looks at the whole picture, the middle is looked at sharper, and then the
    // very middle as sharp as the camera has it.
    let all = max(1, Double(max(width, height)) / wholeSide)
    let side = min(width, height)
    let across = blank % 3 == 1 ? side : min(side, Int(wholeSide))
    let by = max(1, Double(across) / wholeSide)
    if blank % 3 == 0 || by > all / 1.3 { return View(x: 0, y: 0, w: width, h: height, by: all) }
    return View(x: (width - across) / 2, y: (height - across) / 2, w: across, h: across, by: by)
  }

  /// Looks at one picture: the part of the camera's picture that `view` asked for.
  public mutating func see(_ picture: Picture, _ view: View) -> Seen {
    let by = Double(view.w) / Double(picture.width)
    let (vx, vy) = (Double(view.x), Double(view.y))
    let here = { (n: Near) in Near(x: (n.x - vx) / by, y: (n.y - vy) / by, r: n.r / by) }
    // A moving seal can't be read while it changes, a few times a second: it's waited out where it is.
    let stay = moving && unread < lost
    let small = last == nil && near == nil && by > 1.2
    var o = options
    o.near = last == nil ? (near ?? options.near).map(here) : nil
    o.last = last
    if let last { o.last!.pose = last.pose.placed(dx: -vx, dy: -vy).placed(by: 1 / by) }
    o.stay = stay
    if unread <= lost || small { o.tries = 3 }
    var reading = readWeave(picture, o)
    if let r = reading { reading!.pose = r.pose.placed(by: by, dx: vx, dy: vy) }
    let looked = near != nil
    near = nil
    blank = reading == nil ? blank + 1 : 0
    if stay, let r = reading, r.frame == nil {
      // Its lines were between two weaves, which says nothing true of where it lies: the last good pose is kept.
      unread += 1
      return kept()
    }
    if let r = reading, r.frame == nil, r.match > 0.5 { add(&reading!) }
    if let r = reading, let frame = r.frame {
      last = r
      missed = 0
      unread = 0
      sum = nil
      if case .part = frame { moving = true } else { moving = false }
      if frame != lastFrame { weaves += 1 }
      lastFrame = frame
      gather.add(frame)
    } else {
      unread += 1
      // Found and not read: it's most likely there in the next picture too.
      if let r = reading, r.match > 0.5 {
        last = r
        missed = 0
      } else {
        missed += 1
        if missed > lost {
          last = nil
          sum = nil
        }
      }
      // Its lines may be too fine for a picture made small. The same place is looked at sharp next, once.
      if let r = reading, last == nil, !looked, by > 1.2 { near = Near(x: r.pose.x, y: r.pose.y, r: r.pose.reach) }
    }
    return stay && last != nil && reading?.frame == nil ? kept() : seen(reading, picture, view)
  }

  /// A moving seal between two weaves is being read well enough: there's nothing to tell the person, and it's shown
  /// where it was last read.
  private func kept() -> Seen {
    var reading = last
    reading?.frame = nil
    return Seen(reading: reading, progress: gather.progress, message: gather.message)
  }

  private func seen(_ reading: Reading?, _ picture: Picture, _ view: View) -> Seen {
    Seen(reading: reading, progress: gather.progress, message: gather.message, hint: reading?.frame == nil ? hint(picture, view, reading) : nil)
  }

  private func hint(_ picture: Picture, _ view: View, _ reading: Reading?) -> Hint? {
    guard let reading else {
      let some = stride(from: 0, to: picture.data.count, by: 4 * 61)
      let sum = some.reduce(Float(0)) { $0 + 0.299 * Float(picture.data[$1]) + 0.587 * Float(picture.data[$1 + 1]) + 0.114 * Float(picture.data[$1 + 2]) }
      return sum / Float(max(1, picture.width * picture.height / 61)) < tooDark ? .light : nil
    }
    let (w, h) = (Double(width > 0 ? width : view.w), Double(height > 0 ? height : view.h))
    let (x, y, r) = (reading.pose.x, reading.pose.y, reading.pose.reach)
    if reading.match <= 0.5 && near == nil {
      // Hardly a seal, in a picture as sharp as the camera has it: if it is one, it's too far off to tell.
      return Double(view.w) / Double(picture.width) <= 1.2 && r < far * min(w, h) ? .closer : nil
    }
    // Part of it is past the picture's edge, and no steadier hand will bring that back.
    if x - r < 0 || y - r < 0 || x + r > w || y + r > h { return .centre }
    return r < far * min(w, h) ? .closer : .steady
  }

  /// A picture that found a seal and couldn't read it, added to the others like it. Only a whole message is taken this
  /// way, since a piece of a moving seal has no check of its own.
  private mutating func add(_ reading: inout Reading) {
    let m = Model.of(reading.profile, reading.cut)
    if sum?.of !== m || sum!.count >= most { sum = (m, [Float](repeating: 0, count: reading.soft.count), 0) }
    for i in reading.soft.indices { sum!.soft[i] += reading.soft[i] * Float(reading.match) }
    sum!.count += 1
    if sum!.count < 2 { return }
    guard let got = readFrame(m.layout, sum!.soft), case .whole = got.frame else { return }
    reading.frame = got.frame
    reading.fixed = got.fixed
  }

  /// The camera's picture is of somewhere else now, as when its zoom changed: the seal is looked for afresh. What was
  /// read of it is kept.
  public mutating func moved() {
    last = nil
    near = nil
    missed = 0
    blank = 0
    unread = lost + 1
    sum = nil
  }

  /// Forgets what it has, to read another seal.
  public mutating func reset() { self = SealScanner(options) }
}
